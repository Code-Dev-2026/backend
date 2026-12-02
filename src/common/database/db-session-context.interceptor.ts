import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { Observable } from "rxjs";
import { AuthenticatedUser } from "../decorators/current-user.decorator";
import { RequestSecurityContext, runWithRequestContext } from "./request-context";

interface HttpRequestLike {
  user?: AuthenticatedUser;
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

const MAX_USER_AGENT = 512;

/**
 * Interceptor global (Issue #17): traslada la identidad verificada por los guards
 * (usuario, roles, IP y User-Agent) al contexto asíncrono de la petición. Los pools
 * de PostgreSQL creados con `createContextAwarePool` lo leen y lo fijan en cada
 * transacción con `set_config(..., true)`, de modo que la bitácora forense registra
 * quién y desde dónde originó cada cambio, y RLS filtra por usuario (Issue #19).
 *
 * Corre después de los guards: `request.user` ya fue validado por `JwtAuthGuard`.
 */
@Injectable()
export class DbSessionContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") {
      return next.handle();
    }

    const securityContext = buildRequestSecurityContext(
      context.switchToHttp().getRequest<HttpRequestLike>(),
    );

    return new Observable((subscriber) =>
      runWithRequestContext(securityContext, () =>
        next.handle().subscribe(subscriber),
      ),
    );
  }
}

export function buildRequestSecurityContext(
  request: HttpRequestLike,
): RequestSecurityContext {
  const userAgent = request.headers?.["user-agent"];
  return {
    id_usuario: request.user?.id_usuario,
    roles: request.user?.roles ?? [],
    ip: normalizeIp(request.ip ?? request.socket?.remoteAddress),
    user_agent:
      typeof userAgent === "string"
        ? userAgent.slice(0, MAX_USER_AGENT)
        : undefined,
  };
}

/** `::ffff:10.0.0.1` → `10.0.0.1`; descarta valores que no parecen IP. */
export function normalizeIp(ip: string | undefined): string | undefined {
  if (!ip) {
    return undefined;
  }
  const value = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  return /^[0-9a-fA-F:.]+$/.test(value) ? value : undefined;
}
