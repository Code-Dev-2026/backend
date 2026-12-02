import { CallHandler, ExecutionContext } from "@nestjs/common";
import { defer, firstValueFrom } from "rxjs";
import {
  buildRequestSecurityContext,
  DbSessionContextInterceptor,
  normalizeIp,
} from "./db-session-context.interceptor";
import { getRequestContext, runAsSystem } from "./request-context";

const httpContext = (request: object) =>
  ({
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

describe("DbSessionContextInterceptor (Issue #17)", () => {
  const interceptor = new DbSessionContextInterceptor();

  it("expone usuario, roles, IP y User-Agent al código asíncrono del handler", async () => {
    const request = {
      user: { id_usuario: "u-1", email: "a@b.co", roles: ["MONITORA"] },
      ip: "::ffff:192.168.1.20",
      headers: { "user-agent": "app-monitora/2.1" },
    };
    const handler: CallHandler = {
      handle: () =>
        defer(async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return getRequestContext();
        }),
    };

    const seen = await firstValueFrom(
      interceptor.intercept(httpContext(request), handler),
    );

    expect(seen).toEqual({
      id_usuario: "u-1",
      roles: ["MONITORA"],
      ip: "192.168.1.20",
      user_agent: "app-monitora/2.1",
    });
    expect(getRequestContext()).toBeUndefined();
  });

  it("no altera contextos que no son HTTP (WebSocket, microservicios)", async () => {
    const handler: CallHandler = { handle: () => defer(async () => getRequestContext()) };
    const ws = { getType: () => "ws" } as unknown as ExecutionContext;
    await expect(
      firstValueFrom(interceptor.intercept(ws, handler)),
    ).resolves.toBeUndefined();
  });

  it("peticiones sin usuario (rutas públicas) llevan contexto sin identidad", () => {
    expect(
      buildRequestSecurityContext({ ip: "10.1.1.1", headers: {} }),
    ).toEqual({ id_usuario: undefined, roles: [], ip: "10.1.1.1", user_agent: undefined });
  });

  it("recorta el User-Agent a 512 caracteres y descarta IPs no válidas", () => {
    const ctx = buildRequestSecurityContext({
      ip: "no-es-ip; DROP TABLE",
      headers: { "user-agent": "x".repeat(2000) },
    });
    expect(ctx.user_agent).toHaveLength(512);
    expect(ctx.ip).toBeUndefined();
    expect(normalizeIp("2001:db8::1")).toBe("2001:db8::1");
  });

  it("runAsSystem marca procesos internos", () => {
    expect(runAsSystem(() => getRequestContext())).toEqual({
      roles: [],
      sistema: true,
    });
  });
});
