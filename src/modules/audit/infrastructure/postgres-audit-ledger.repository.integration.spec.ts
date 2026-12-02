import { Pool } from "pg";
import { withSessionContext } from "@common/database/context-aware-pool";
import { runWithRequestContext } from "@common/database/request-context";
import { AuditChainVerifier } from "../audit-chain-verifier.service";
import { AuditService } from "../audit.service";
import { PostgresAuditLedgerRepository } from "./postgres-audit-ledger.repository";

const runPostgres =
  process.env.RUN_POSTGRES_TESTS === "true" ||
  process.env.RUN_POSTGIS_TESTS === "true";
const describeIfPostgres = runPostgres ? describe : describe.skip;

/**
 * Integración real contra PostgreSQL 16 (Issue #17): encadenamiento del trigger,
 * candado consultivo, WORM y verificación doble (motor SQL vs. recalculo en Node).
 * Ejecutar con RUN_POSTGRES_TESTS=true tras aplicar V001..V020 (rol app_user).
 */
describeIfPostgres(
  "PostgresAuditLedgerRepository (Integración PostgreSQL 16 — Issue #17)",
  () => {
    let rawPool: Pool;
    let secondRawPool: Pool;
    let repository: PostgresAuditLedgerRepository;
    let verifier: AuditChainVerifier;

    const poolConfig = () => ({
      host: process.env.DB_HOST ?? "localhost",
      port: Number(process.env.DB_PORT ?? 5432),
      database: process.env.DB_NAME ?? "camino_seguro_db",
      user: process.env.DB_USER ?? "app_user",
      password: process.env.DB_PASSWORD ?? "",
    });

    const totalLinks = async () =>
      Number(
        (
          await rawPool.query<{ n: string }>(
            "SELECT COUNT(*)::text AS n FROM public.bitacora_auditoria",
          )
        ).rows[0].n,
      );

    beforeAll(() => {
      rawPool = new Pool(poolConfig());
      secondRawPool = new Pool(poolConfig());
      repository = new PostgresAuditLedgerRepository(
        withSessionContext(rawPool),
        false,
      );
      verifier = new AuditChainVerifier(repository);
    });

    afterAll(async () => {
      await rawPool.end();
      await secondRawPool.end();
    });

    it("el trigger fija secuencia, sello del servidor y hash; el contexto de sesión aporta actor, IP y User-Agent", async () => {
      const entry = await runWithRequestContext(
        {
          id_usuario: "018e38d9-3f00-7200-a000-000000001717",
          roles: ["COORDINADORA_CONVIVENCIA"],
          ip: "10.17.0.1",
          user_agent: "jest-integracion",
        },
        () =>
          repository.append({
            tabla: "evento_aplicacion",
            operacion: "INSERT",
            datos_nuevos: { prueba: "contexto" },
          }),
      );

      expect(entry).toMatchObject({
        usuario_id: "018e38d9-3f00-7200-a000-000000001717",
        ip_origen: "10.17.0.1",
        user_agent: "jest-integracion",
      });
      expect(entry.secuencia).toBeGreaterThan(0);
      expect(entry.hash_sha256_actual).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.fecha_hora_utc).toMatch(/\.\d{6}Z$/);
    });

    it("500 operaciones (también concurrentes desde dos instancias) → fn_verificar_integridad_bitacora íntegra y recalculo idéntico en Node", async () => {
      const other = new PostgresAuditLedgerRepository(
        withSessionContext(secondRawPool),
        false,
      );
      const service = new AuditService(repository);
      const otherService = new AuditService(other);

      await Promise.all(
        Array.from({ length: 500 }, (_, i) =>
          (i % 2 === 0 ? service : otherService).logCriticalEvent({
            tipo_evento: "PRUEBA_CONCURRENTE",
            payload: { i, texto: "ñandú — “comillas”", anidado: { b: [1, 2], a: null } },
          }),
        ),
      );

      const total = await totalLinks();
      const result = await verifier.verify(total);

      expect(result.motor_sql).toMatchObject({
        cadena_integra: true,
        total_verificados: total,
      });
      expect(result.aplicacion).toMatchObject({
        cadena_integra: true,
        total_verificados: total,
      });
      expect(result.aplicacion.ultimo_hash).toBe(result.motor_sql?.ultimo_hash);

      const seq = await rawPool.query<{ min: string; max: string; n: string }>(
        `SELECT MIN(secuencia)::text AS min, MAX(secuencia)::text AS max, COUNT(*)::text AS n
           FROM public.bitacora_auditoria`,
      );
      expect(Number(seq.rows[0].max) - Number(seq.rows[0].min) + 1).toBe(
        Number(seq.rows[0].n),
      );
    });

    it("el cliente no puede retro-fechar eslabones: el sello es del servidor", async () => {
      const res = await rawPool.query<{ fecha_hora: Date }>(
        `INSERT INTO public.bitacora_auditoria
           (tabla, operacion, datos_nuevos, fecha_hora, secuencia, hash_sha256_anterior, hash_sha256_actual)
         VALUES ('evento_aplicacion', 'INSERT', '{"retro":true}', '2001-01-01T00:00:00Z', 0, '', '')
         RETURNING fecha_hora`,
      );
      expect(Date.now() - res.rows[0].fecha_hora.getTime()).toBeLessThan(60_000);
    });

    it.each([
      ["UPDATE", "UPDATE public.bitacora_auditoria SET datos_nuevos = '{\"x\":1}'"],
      ["DELETE", "DELETE FROM public.bitacora_auditoria"],
      ["TRUNCATE", "TRUNCATE public.bitacora_auditoria"],
    ])("rechaza %s desde la API (privilegio revocado o trigger WORM)", async (_, sql) => {
      await expect(rawPool.query(sql)).rejects.toMatchObject({
        code: expect.stringMatching(/^(42501|55000)$/),
      });
    });

    it("los incidentes quedan auditados automáticamente por trigger", async () => {
      const before = await totalLinks();
      const viaje = await rawPool.query<{ id_viaje: string }>(
        "SELECT id_viaje FROM public.viaje LIMIT 1",
      );
      if (!viaje.rows[0]) {
        return; // Sin viajes sembrados no hay FK válida para un incidente.
      }
      const inc = await rawPool.query<{ id_incidente: string }>(
        `INSERT INTO public.incidente (id_viaje, tipo_incidente, severidad, descripcion)
         VALUES ($1, 'OTRO', 'BAJA', 'prueba issue 17') RETURNING id_incidente`,
        [viaje.rows[0].id_viaje],
      ).catch(() => null);
      if (!inc) {
        return;
      }
      const audited = await rawPool.query(
        `SELECT 1 FROM public.bitacora_auditoria
          WHERE tabla = 'incidente' AND operacion = 'INSERT' AND registro_id = $1`,
        [inc.rows[0].id_incidente],
      );
      expect(audited.rowCount).toBe(1);
      expect(await totalLinks()).toBe(before + 1);
    });
  },
);
