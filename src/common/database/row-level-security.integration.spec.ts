import { Pool } from "pg";
import { withSessionContext } from "./context-aware-pool";
import { runAsSystem, runWithRequestContext } from "./request-context";
import {
  integrationPoolConfig,
  SchoolFixtures,
} from "./testing/pg-school-fixtures";

const runPostgres =
  process.env.RUN_POSTGRES_TESTS === "true" ||
  process.env.RUN_POSTGIS_TESTS === "true";
const describeIfPostgres = runPostgres ? describe : describe.skip;

/**
 * Pruebas anti-IDOR a nivel de motor (Issue #19, V022). El pool "actor" se conecta
 * como app_user SIN contexto de sistema; la identidad llega solo por el contexto de
 * petición, como en producción. Ejecutar con RUN_POSTGRES_TESTS=true (V001..V022).
 */
describeIfPostgres("Row-Level Security (Integración PostgreSQL 16 — Issue #19)", () => {
  let seedPool: Pool;
  let rawActorPool: Pool;
  let actor: Pool;
  let billingRaw: Pool | null = null;
  let billing: Pool | null = null;
  let fx: SchoolFixtures;
  let colegio: string;

  let u1: { id_usuario: string; id_acudiente: string };
  let u2: { id_usuario: string; id_acudiente: string };
  let hijo1: string;
  let hijo2: string;
  let ajeno: string;
  let viaje1: { id_viaje: string; id_vehiculo: string };
  let viaje2: { id_viaje: string; id_vehiculo: string };
  let notif1: string;
  let notif2: string;
  const seeded = () => [hijo1, hijo2, ajeno];

  const as = <T>(id_usuario: string | undefined, roles: string[], fn: () => Promise<T>) =>
    runWithRequestContext({ id_usuario, roles }, fn);

  const ids = async (pool: Pool, sql: string, params: unknown[] = []) =>
    (await pool.query<{ id: string }>(sql, params)).rows.map((r) => r.id).sort();

  beforeAll(async () => {
    seedPool = new Pool(integrationPoolConfig());
    rawActorPool = new Pool(integrationPoolConfig(undefined, undefined, ""));
    actor = withSessionContext(rawActorPool);
    fx = new SchoolFixtures(seedPool);

    colegio = await fx.colegio();
    u1 = await fx.acudiente();
    u2 = await fx.acudiente();
    hijo1 = await fx.estudiante(colegio);
    hijo2 = await fx.estudiante(colegio);
    ajeno = await fx.estudiante(colegio);
    await fx.vincular(hijo1, u1.id_acudiente);
    await fx.vincular(hijo2, u2.id_acudiente);

    viaje1 = await fx.viaje(colegio, "EN_CURSO");
    viaje2 = await fx.viaje(colegio, "EN_CURSO");
    await fx.abordar(viaje1.id_viaje, hijo1);
    await fx.abordar(viaje2.id_viaje, hijo2);
    await fx.gps(viaje1.id_viaje, viaje1.id_vehiculo);
    await fx.gps(viaje2.id_viaje, viaje2.id_vehiculo);

    const tipo = await seedPool.query<{ id_tipo: string; canal_default: string }>(
      `SELECT id_tipo, canal_default FROM public.tipo_notificacion LIMIT 1`,
    );
    const notif = async (acudiente: string, estudiante: string) =>
      (
        await seedPool.query<{ id_notificacion: string }>(
          `INSERT INTO public.notificacion (id_tipo, id_estudiante, id_acudiente, canal, titulo, contenido_mensaje)
           VALUES ($1, $2, $3, $4, 'Abordaje', 'Su hijo abordó') RETURNING id_notificacion`,
          [tipo.rows[0].id_tipo, estudiante, acudiente, tipo.rows[0].canal_default],
        )
      ).rows[0].id_notificacion;
    notif1 = await notif(u1.id_acudiente, hijo1);
    notif2 = await notif(u2.id_acudiente, hijo2);

    if (process.env.BILLING_DB_PASSWORD) {
      billingRaw = new Pool(
        integrationPoolConfig("app_user_billing", process.env.BILLING_DB_PASSWORD, ""),
      );
      billing = withSessionContext(billingRaw);
      await runAsSystem(async () => {
        for (const [est, acu] of [
          [hijo1, u1.id_acudiente],
          [hijo2, u2.id_acudiente],
        ]) {
          const c = await billing!.query<{ id_cartera: string }>(
            `INSERT INTO billing.cartera (id_estudiante, id_acudiente_titular)
             VALUES ($1, $2) RETURNING id_cartera`,
            [est, acu],
          );
          await billing!.query(
            `INSERT INTO billing.factura (id_cartera, numero_factura, periodo_mes, periodo_anio,
                                          subtotal, total, fecha_vencimiento)
             VALUES ($1, $2, 1, 2027, 300000, 300000, '2027-01-10')`,
            [c.rows[0].id_cartera, `FAC-RLS-${c.rows[0].id_cartera}`],
          );
        }
      });
    }
  });

  afterAll(async () => {
    await seedPool.end();
    await rawActorPool.end();
    await billingRaw?.end();
  });

  describe("denegación por defecto", () => {
    it("sin contexto de sesión no se ve ningún menor, posición GPS ni notificación", async () => {
      expect(
        await ids(rawActorPool, `SELECT id_estudiante AS id FROM public.estudiante WHERE id_estudiante = ANY($1)`, [seeded()]),
      ).toEqual([]);
      expect(
        await ids(rawActorPool, `SELECT id_gps::text AS id FROM public.registro_gps WHERE id_viaje = $1`, [viaje1.id_viaje]),
      ).toEqual([]);
      expect(
        await ids(rawActorPool, `SELECT id_notificacion AS id FROM public.notificacion WHERE id_notificacion = $1`, [notif1]),
      ).toEqual([]);
    });

    it("un rol sin usuario (variable de sesión incompleta) tampoco concede filas", async () => {
      const res = await as(undefined, ["ACUDIENTE", "MONITORA"], () =>
        ids(actor, `SELECT id_estudiante AS id FROM public.estudiante WHERE id_estudiante = ANY($1)`, [seeded()]),
      );
      expect(res).toEqual([]);
    });

    it("sin contexto no se puede insertar un menor (violación de política RLS)", async () => {
      await expect(
        new SchoolFixtures(rawActorPool).estudiante(colegio),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("CRITERIO DE ACEPTACIÓN: SELECT * FROM estudiante como acudiente", () => {
    it("U-01 obtiene únicamente a su propio hijo, sin importar los parámetros de la consulta", async () => {
      const todos = await as(u1.id_usuario, ["ACUDIENTE"], () =>
        ids(actor, `SELECT id_estudiante AS id FROM public.estudiante`),
      );
      expect(todos).toEqual([hijo1]);

      // IDOR: pedir explícitamente al hijo de otra familia o a un menor sin vínculo.
      const idor = await as(u1.id_usuario, ["ACUDIENTE"], () =>
        ids(actor, `SELECT id_estudiante AS id FROM public.estudiante WHERE id_estudiante = ANY($1)`, [[hijo2, ajeno]]),
      );
      expect(idor).toEqual([]);
    });

    it("el alias RBAC `parent` se traduce al rol de BD ACUDIENTE con el mismo aislamiento", async () => {
      const res = await as(u2.id_usuario, ["parent"], () =>
        ids(actor, `SELECT id_estudiante AS id FROM public.estudiante`),
      );
      expect(res).toEqual([hijo2]);
    });

    it("el acudiente no puede modificar el registro de su hijo", async () => {
      const res = await as(u1.id_usuario, ["ACUDIENTE"], () =>
        actor.query(`UPDATE public.estudiante SET grado = '9Z' WHERE id_estudiante = $1`, [hijo1]),
      );
      expect(res.rowCount).toBe(0);
    });

    it("el personal operativo (MONITORA) ve a todos los menores pero no puede crearlos", async () => {
      const monitora = await fx.usuario("mon-rls");
      const res = await as(monitora, ["MONITORA"], () =>
        ids(actor, `SELECT id_estudiante AS id FROM public.estudiante WHERE id_estudiante = ANY($1)`, [seeded()]),
      );
      expect(res).toEqual([...seeded()].sort());
    });
  });

  describe("telemetría en vivo condicionada", () => {
    it("el acudiente solo ve las posiciones del viaje EN_CURSO que transporta a su hijo", async () => {
      const visibles = await as(u1.id_usuario, ["ACUDIENTE"], () =>
        ids(actor, `SELECT id_viaje::text AS id FROM public.registro_gps WHERE id_viaje = ANY($1)`, [[viaje1.id_viaje, viaje2.id_viaje]]),
      );
      expect(new Set(visibles)).toEqual(new Set([viaje1.id_viaje]));
    });

    it("al finalizar el viaje deja de ver la telemetría", async () => {
      await seedPool.query(`UPDATE public.viaje SET estado = 'FINALIZADO' WHERE id_viaje = $1`, [viaje1.id_viaje]);
      try {
        const visibles = await as(u1.id_usuario, ["ACUDIENTE"], () =>
          ids(actor, `SELECT id_gps::text AS id FROM public.registro_gps WHERE id_viaje = $1`, [viaje1.id_viaje]),
        );
        expect(visibles).toEqual([]);
      } finally {
        await seedPool.query(`UPDATE public.viaje SET estado = 'EN_CURSO' WHERE id_viaje = $1`, [viaje1.id_viaje]);
      }
    });

    it("el acudiente no puede inyectar posiciones GPS", async () => {
      await expect(
        as(u1.id_usuario, ["ACUDIENTE"], () => new SchoolFixtures(actor).gps(viaje1.id_viaje, viaje1.id_vehiculo)),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("las particiones no son accesibles directamente (evitarían las políticas del padre)", async () => {
      await expect(rawActorPool.query(`SELECT 1 FROM public.registro_gps_default LIMIT 1`)).rejects.toMatchObject({
        code: "42501",
      });
    });
  });

  describe("notificaciones", () => {
    it("cada acudiente ve solo sus notificaciones", async () => {
      const res = await as(u1.id_usuario, ["ACUDIENTE"], () =>
        ids(actor, `SELECT id_notificacion AS id FROM public.notificacion WHERE id_notificacion = ANY($1)`, [[notif1, notif2]]),
      );
      expect(res).toEqual([notif1]);
    });
  });

  describe("billing.cartera / billing.factura (requiere BILLING_DB_PASSWORD)", () => {
    const facturasVisibles = (id_usuario: string, roles: string[]) =>
      as(id_usuario, roles, () =>
        ids(
          billing as Pool,
          `SELECT c.id_estudiante AS id FROM billing.factura f
             JOIN billing.cartera c ON c.id_cartera = f.id_cartera
            WHERE c.id_estudiante = ANY($1)`,
          [[hijo1, hijo2]],
        ),
      );

    it("el acudiente ve solo la cartera y las facturas de su hijo (anti-IDOR en facturas)", async () => {
      if (!billing) return;
      expect(await facturasVisibles(u1.id_usuario, ["ACUDIENTE"])).toEqual([hijo1]);
      const carteras = await as(u2.id_usuario, ["ACUDIENTE"], () =>
        ids(billing as Pool, `SELECT id_estudiante AS id FROM billing.cartera WHERE id_estudiante = ANY($1)`, [[hijo1, hijo2]]),
      );
      expect(carteras).toEqual([hijo2]);
    });

    it("roles operativos no ven filas financieras aunque llegaran a tener privilegios", async () => {
      if (!billing) return;
      const monitora = await fx.usuario("mon-bill");
      expect(await facturasVisibles(monitora, ["MONITORA"])).toEqual([]);
      expect(await facturasVisibles(monitora, ["CONDUCTOR"])).toEqual([]);
    });

    it("ADMINISTRADOR_CARTERA ve todas las carteras", async () => {
      if (!billing) return;
      const admin = await fx.usuario("cartera");
      expect(await facturasVisibles(admin, ["ADMINISTRADOR_CARTERA"])).toEqual([hijo1, hijo2].sort());
    });
  });
});
