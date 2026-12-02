import { ExecutionContext, Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { AuthenticatedUser } from "../decorators/current-user.decorator";

interface ThrottledRequest {
  user?: AuthenticatedUser;
  ip?: string;
  socket?: { remoteAddress?: string };
}

/**
 * Rate limiting por usuario autenticado y, si no lo hay, por IP (Issue #19).
 * Se registra después de los guards de autenticación (SecurityHardeningModule se
 * importa tras AuthModule), así `request.user` ya está verificado. Así, varias
 * monitoras detrás del mismo NAT del colegio no comparten cuota, y un atacante
 * sin token queda limitado por su IP.
 */
@Injectable()
export class UserAwareThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    const request = req as ThrottledRequest;
    if (request.user?.id_usuario) {
      return `usuario:${request.user.id_usuario}`;
    }
    return `ip:${request.ip ?? request.socket?.remoteAddress ?? "desconocida"}`;
  }

  /** Solo HTTP: los WebSocket tienen su propio control en el handshake. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== "http") {
      return true;
    }
    return super.canActivate(context);
  }
}
