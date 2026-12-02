import type { Pool, PoolClient, PoolConfig } from "pg";
import { ROLE_EQUIVALENCES, RoleEnum } from "../enums/role.enum";
import { getRequestContext, RequestSecurityContext } from "./request-context";

/** Variables de sesión de PostgreSQL que consume la base de datos. */
export const SESSION_SETTING = {
  USER_ID: "app.current_user_id",
  CLIENT_IP: "app.client_ip",
  USER_AGENT: "app.user_agent",
  ROLE: "app.current_user_role",
} as const;

/** Rol con el que corren los procesos internos (MQTT, jobs) en las políticas RLS. */
export const SYSTEM_DB_ROLE = "SISTEMA";

/** Roles tal como los conoce la base de datos (tabla `rol`, V002). */
const DB_ROLES = new Set<string>([
  RoleEnum.COORDINADORA_CONVIVENCIA,
  RoleEnum.RECTORIA,
  RoleEnum.GERENCIA_TRANSPORTE,
  RoleEnum.JEFE_OPERACIONES,
  RoleEnum.ADMINISTRADOR_CARTERA,
  RoleEnum.MONITORA,
  RoleEnum.CONDUCTOR,
  RoleEnum.ACUDIENTE,
]);

/**
 * Traduce los roles del JWT (incluidos alias RBAC como `ADMIN` o `parent`) a los
 * roles canónicos de BD que evalúan las políticas RLS (Issue #19). Un alias nunca
 * produce `SISTEMA`: ese rol solo lo asigna `runAsSystem`.
 */
export function canonicalDbRoles(roles: readonly string[]): string[] {
  const result = new Set<string>();
  for (const role of roles) {
    if (DB_ROLES.has(role)) {
      // Un rol de BD es exactamente él mismo: no hereda los de sus alias.
      result.add(role);
      continue;
    }
    (ROLE_EQUIVALENCES[role] ?? [])
      .filter((r) => DB_ROLES.has(r))
      .forEach((r) => result.add(r));
  }
  return [...result].sort();
}

export type SessionSettings = Array<[string, string]>;

/** Traduce la identidad de la petición a variables de sesión de PostgreSQL. */
export function sessionSettingsFor(
  context: RequestSecurityContext | undefined,
): SessionSettings | null {
  if (!context) {
    return null;
  }
  return [
    [SESSION_SETTING.USER_ID, context.id_usuario ?? ""],
    [SESSION_SETTING.CLIENT_IP, context.ip ?? ""],
    [SESSION_SETTING.USER_AGENT, context.user_agent ?? ""],
    [
      SESSION_SETTING.ROLE,
      context.sistema ? SYSTEM_DB_ROLE : canonicalDbRoles(context.roles).join(","),
    ],
  ];
}

/**
 * Fija las variables con alcance de transacción (`set_config(..., true)`, equivalente
 * a `SET LOCAL`): se descartan solas en COMMIT/ROLLBACK y nunca se filtran a la
 * siguiente petición que reutilice la conexión del pool.
 */
export async function applySessionSettings(
  client: Pick<PoolClient, "query">,
  settings: SessionSettings,
): Promise<void> {
  const calls = settings.map(
    (_, i) => `set_config($${i * 2 + 1}, $${i * 2 + 2}, true)`,
  );
  await client.query(
    `SELECT ${calls.join(", ")}`,
    settings.flatMap(([name, value]) => [name, value]),
  );
}

const TRANSACTION_START = /^\s*(BEGIN|START\s+TRANSACTION)\b/i;

type QueryArgs = Parameters<Pool["query"]>;

async function queryWithinContext(
  pool: Pool,
  settings: SessionSettings,
  args: QueryArgs,
): Promise<unknown> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    await applySessionSettings(client, settings);
    const result = await (client.query as (...a: unknown[]) => Promise<unknown>)(
      ...args,
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    client.release(broken ? true : undefined);
  }
}

/**
 * Cliente dedicado: tras cada `BEGIN` aplica las variables de la petición, así las
 * transacciones explícitas de los repositorios también quedan contextualizadas.
 */
function contextualClient(client: PoolClient, settings: SessionSettings): PoolClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop !== "query") {
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return async (...args: unknown[]) => {
        const result = await (
          target.query as (...a: unknown[]) => Promise<unknown>
        )(...args);
        if (typeof args[0] === "string" && TRANSACTION_START.test(args[0])) {
          await applySessionSettings(target, settings);
        }
        return result;
      };
    },
  });
}

/**
 * Envuelve un `pg.Pool` para que cada consulta lleve la identidad de la petición
 * en curso (`DbSessionContextInterceptor`). Sin contexto (arranque, pruebas) la
 * consulta pasa tal cual al pool.
 */
export function withSessionContext(pool: Pool): Pool {
  return new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === "query") {
        return (...args: QueryArgs) => {
          const settings = sessionSettingsFor(getRequestContext());
          if (!settings) {
            return (target.query as (...a: unknown[]) => unknown)(...args);
          }
          return queryWithinContext(target, settings, args);
        };
      }
      if (prop === "connect") {
        return async () => {
          const client = await target.connect();
          const settings = sessionSettingsFor(getRequestContext());
          return settings ? contextualClient(client, settings) : client;
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Crea un `pg.Pool` contextualizado a partir de su configuración. */
export function createContextAwarePool(config: PoolConfig): Pool {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool: PgPool } = require("pg") as typeof import("pg");
  return withSessionContext(new PgPool(config));
}
