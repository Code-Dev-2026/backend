import { AsyncLocalStorage } from "async_hooks";

/**
 * Identidad verificada que viaja desde la petición HTTP (o un proceso interno)
 * hasta la sesión de PostgreSQL (Issues #17 y #19).
 */
export interface RequestSecurityContext {
  /** UUID del usuario autenticado; ausente en procesos internos. */
  id_usuario?: string;
  /** Roles del JWT tal como los emite el módulo de autenticación. */
  roles: string[];
  ip?: string;
  user_agent?: string;
  /** Proceso interno del backend (MQTT, jobs programados), sin usuario humano. */
  sistema?: boolean;
}

const storage = new AsyncLocalStorage<RequestSecurityContext>();

export function getRequestContext(): RequestSecurityContext | undefined {
  return storage.getStore();
}

export function runWithRequestContext<T>(
  context: RequestSecurityContext,
  fn: () => T,
): T {
  return storage.run(context, fn);
}

/**
 * Ejecuta `fn` como proceso interno del backend. Úsese solo en puntos de entrada
 * que no nacen de una petición de usuario (suscriptor MQTT, jobs programados).
 */
export function runAsSystem<T>(fn: () => T): T {
  return storage.run({ roles: [], sistema: true }, fn);
}
