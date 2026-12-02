import type { Pool } from "pg";
import {
  canonicalDbRoles,
  sessionSettingsFor,
  withSessionContext,
} from "./context-aware-pool";
import { runWithRequestContext } from "./request-context";

type Call = { text: string; values?: unknown[] };

function fakePool(options: { failOn?: string } = {}) {
  const calls: Call[] = [];
  const released: Array<boolean | undefined> = [];
  const run = async (text: string, values?: unknown[]) => {
    calls.push({ text, values });
    if (options.failOn && text.includes(options.failOn)) {
      throw new Error("fallo simulado");
    }
    return { rows: [{ ok: true }] };
  };
  const pool = {
    query: jest.fn(run),
    connect: jest.fn(async () => ({
      query: jest.fn(run),
      release: jest.fn((destroy?: boolean) => released.push(destroy)),
    })),
    end: jest.fn(async () => undefined),
  };
  return { pool: pool as unknown as Pool, raw: pool, calls, released };
}

const CTX = {
  id_usuario: "018e38d9-3f00-7200-a000-000000000017",
  roles: ["COORDINADORA_CONVIVENCIA"],
  ip: "10.0.0.7",
  user_agent: "jest",
};

describe("withSessionContext (Issue #17)", () => {
  it("sin contexto de petición delega la consulta tal cual al pool", async () => {
    const { pool, raw, calls } = fakePool();
    await withSessionContext(pool).query("SELECT 1");
    expect(raw.query).toHaveBeenCalledWith("SELECT 1");
    expect(raw.connect).not.toHaveBeenCalled();
    expect(calls).toEqual([{ text: "SELECT 1", values: undefined }]);
  });

  it("con contexto envuelve la consulta en una transacción con set_config local", async () => {
    const { pool, calls, released } = fakePool();
    const wrapped = withSessionContext(pool);

    await runWithRequestContext(CTX, () =>
      wrapped.query("SELECT $1::int", [7]),
    );

    expect(calls.map((c) => c.text)).toEqual([
      "BEGIN",
      "SELECT set_config($1, $2, true), set_config($3, $4, true), set_config($5, $6, true), set_config($7, $8, true)",
      "SELECT $1::int",
      "COMMIT",
    ]);
    expect(calls[1].values).toEqual([
      "app.current_user_id",
      CTX.id_usuario,
      "app.client_ip",
      "10.0.0.7",
      "app.user_agent",
      "jest",
      "app.current_user_role",
      "COORDINADORA_CONVIVENCIA",
    ]);
    expect(calls[2].values).toEqual([7]);
    expect(released).toEqual([undefined]);
  });

  it("revierte la transacción y propaga el error si la consulta falla", async () => {
    const { pool, calls, released } = fakePool({ failOn: "INSERT" });
    const wrapped = withSessionContext(pool);

    await expect(
      runWithRequestContext(CTX, () => wrapped.query("INSERT INTO x")),
    ).rejects.toThrow("fallo simulado");
    expect(calls.map((c) => c.text)).toContain("ROLLBACK");
    expect(calls.map((c) => c.text)).not.toContain("COMMIT");
    expect(released).toEqual([undefined]);
  });

  it("en clientes dedicados aplica el contexto justo después de BEGIN", async () => {
    const { pool, calls } = fakePool();
    const wrapped = withSessionContext(pool);

    await runWithRequestContext(CTX, async () => {
      const client = await wrapped.connect();
      await client.query("SELECT 0");
      await client.query("BEGIN");
      await client.query("UPDATE t SET a = 1");
      await client.query("COMMIT");
      client.release();
    });

    expect(calls.map((c) => c.text)).toEqual([
      "SELECT 0",
      "BEGIN",
      expect.stringContaining("set_config($1, $2, true)"),
      "UPDATE t SET a = 1",
      "COMMIT",
    ]);
  });

  it("deja pasar el resto de la API del pool (end)", async () => {
    const { pool, raw } = fakePool();
    await withSessionContext(pool).end();
    expect(raw.end).toHaveBeenCalled();
  });

  it("procesos internos: rol SISTEMA sin usuario (los vacíos la BD los trata como NULL)", () => {
    expect(sessionSettingsFor({ roles: [], sistema: true })).toEqual([
      ["app.current_user_id", ""],
      ["app.client_ip", ""],
      ["app.user_agent", ""],
      ["app.current_user_role", "SISTEMA"],
    ]);
    expect(sessionSettingsFor(undefined)).toBeNull();
  });

  describe("canonicalDbRoles (Issue #19)", () => {
    it("traduce alias RBAC a roles de BD", () => {
      expect(canonicalDbRoles(["parent"])).toEqual(["ACUDIENTE"]);
      expect(canonicalDbRoles(["ADMIN"])).toEqual(["COORDINADORA_CONVIVENCIA"]);
      expect(canonicalDbRoles(["monitor", "driver"])).toEqual(["CONDUCTOR", "MONITORA"]);
    });

    it("un rol de BD no hereda los roles de sus alias", () => {
      expect(canonicalDbRoles(["COORDINADORA_CONVIVENCIA"])).toEqual(["COORDINADORA_CONVIVENCIA"]);
    });

    it("descarta roles desconocidos y nunca produce SISTEMA desde un token", () => {
      expect(canonicalDbRoles(["SISTEMA", "root", "ACUDIENTE,MONITORA"])).toEqual([]);
      expect(
        sessionSettingsFor({ id_usuario: "u", roles: ["SISTEMA"] })?.find(([k]) => k === "app.current_user_role"),
      ).toEqual(["app.current_user_role", ""]);
    });
  });
});
