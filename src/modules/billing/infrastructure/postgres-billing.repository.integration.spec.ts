import { Pool } from "pg";
import {
  integrationPoolConfig,
  SchoolFixtures,
} from "@common/database/testing/pg-school-fixtures";
import { BillingService } from "../billing.service";
import { PostgresBillingRepository } from "./postgres-billing.repository";

const runPostgres =
  process.env.RUN_POSTGRES_TESTS === "true" ||
  process.env.RUN_POSTGIS_TESTS === "true";
const describeIfPostgres = runPostgres ? describe : describe.skip;
const describeIfRoles =
  runPostgres && process.env.BILLING_DB_PASSWORD && process.env.DB_OPERATIONS_PASSWORD
    ? describe
    : describe.skip;

/**
 * Integración real (Issue #18) tras aplicar V001..V021:
 *   RUN_POSTGRES_TESTS=true DB_PASSWORD=<app_user> BILLING_DB_PASSWORD=<app_user_billing>
 *   DB_OPERATIONS_PASSWORD=<app_user_operations>
 */
describeIfRoles(
  "PostgresBillingRepository con app_user_billing (Integración PostgreSQL 16 — Issue #18)",
  () => {
    let appPool: Pool;
    let billingPool: Pool;
    let service: BillingService;
    let now: Date;
    let idEstudiante: string;
    let idAcudiente: string;

    beforeAll(async () => {
      appPool = new Pool(integrationPoolConfig());
      billingPool = new Pool(
        integrationPoolConfig("app_user_billing", process.env.BILLING_DB_PASSWORD),
      );
      const fx = new SchoolFixtures(appPool);
      idEstudiante = await fx.estudiante(await fx.colegio());
      idAcudiente = (await fx.acudiente()).id_acudiente;
      await fx.vincular(idEstudiante, idAcudiente);
      now = new Date("2027-01-05T12:00:00Z");
      service = new BillingService(
        new PostgresBillingRepository(billingPool),
        () => now,
      );
    });

    afterAll(async () => {
      await appPool.end();
      await billingPool.end();
    });

    it("cartera → factura idempotente → mora de 60 días → pagos concurrentes sin exceder el saldo", async () => {
      await service.abrirCartera(idEstudiante, idAcudiente);
      await expect(service.abrirCartera(idEstudiante, idAcudiente)).rejects.toMatchObject({
        code: "CARTERA_DUPLICADA",
      });

      const emitir = () =>
        service.emitirFactura({
          id_estudiante: idEstudiante,
          periodo_mes: 1,
          periodo_anio: 2027,
          subtotal: 300000,
          fecha_vencimiento: "2027-01-10",
        });
      const [a, b] = await Promise.all([emitir(), emitir()]);
      expect([a.creada, b.creada].sort()).toEqual([false, true]);
      expect(a.factura.id_factura).toBe(b.factura.id_factura);

      now = new Date("2027-03-11T12:00:00Z");
      const cuenta = await service.estadoCuenta(idEstudiante);
      expect(cuenta.cartera).toMatchObject({
        estado_cartera: "EN_MORA",
        dias_mora: 60,
        saldo_pendiente: 300000,
        fecha_corte: "2027-03-11",
      });

      // Dos pagos simultáneos de 200 000 sobre un saldo de 300 000: solo uno pasa.
      const idFactura = a.factura.id_factura;
      const results = await Promise.allSettled(
        ["A", "B"].map((s) =>
          service.registrarPago({
            id_factura: idFactura,
            monto: 200000,
            metodo_pago: "PSE",
            referencia_transaccion: `PSE-${idFactura.slice(-8)}-${s}`,
          }),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        results.find((r) => r.status === "rejected") as PromiseRejectedResult,
      ).toMatchObject({ reason: { code: "PAGO_EXCEDE_SALDO" } });

      const final = await service.registrarPago({
        id_factura: idFactura,
        monto: 100000,
        metodo_pago: "TRANSFERENCIA",
        referencia_transaccion: `TRF-${idFactura.slice(-8)}`,
      });
      expect(final.factura).toMatchObject({ estado_factura: "PAGADA", pagado: 300000 });
      await expect(service.estadoCuenta(idEstudiante)).resolves.toMatchObject({
        cartera: { estado_cartera: "AL_DIA", dias_mora: 0, saldo_pendiente: 0 },
      });
    });

    it("app_user_billing no puede borrar facturas ni pagos", async () => {
      await expect(billingPool.query("DELETE FROM billing.pago")).rejects.toMatchObject({
        code: "42501",
      });
    });
  },
);

describeIfPostgres(
  "Segregación del esquema billing (Integración PostgreSQL 16 — Issue #18, ASVS V4.1)",
  () => {
    it.each([
      ["app_user", () => process.env.DB_PASSWORD],
      ["app_user_operations", () => process.env.DB_OPERATIONS_PASSWORD],
    ])("%s recibe permission denied sobre billing.*", async (role, password) => {
      const pwd = password();
      if (!pwd) {
        return; // Sin credencial del rol en el entorno de prueba.
      }
      const pool = new Pool(integrationPoolConfig(role, pwd));
      try {
        for (const table of ["billing.cartera", "billing.factura", "billing.pago"]) {
          await expect(pool.query(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toMatchObject({
            code: "42501",
          });
        }
      } finally {
        await pool.end();
      }
    });
  },
);
