import { ConfigService } from "@nestjs/config";
import { AuditService } from "../audit/audit.service";
import { InMemoryAuditLedgerRepository } from "../audit/infrastructure/in-memory-audit-ledger.repository";
import { BillingService } from "./billing.service";
import { BillingDomainError } from "./domain/billing.types";
import { InMemoryBillingRepository } from "./infrastructure/in-memory-billing.repository";

const STUDENT = "018e38d9-3f00-7200-a000-000000001801";
const GUARDIAN = "018e38d9-3f00-7200-a000-000000001802";

describe("BillingService (Issue #18)", () => {
  let now: Date;
  let repository: InMemoryBillingRepository;
  let ledger: InMemoryAuditLedgerRepository;
  let service: BillingService;

  beforeEach(() => {
    now = new Date("2027-01-05T12:00:00Z");
    repository = new InMemoryBillingRepository();
    ledger = new InMemoryAuditLedgerRepository();
    service = new BillingService(
      repository,
      () => now,
      { get: () => 90 } as unknown as ConfigService,
      new AuditService(ledger),
    );
  });

  const emitirEnero = () =>
    service.emitirFactura({
      id_estudiante: STUDENT,
      periodo_mes: 1,
      periodo_anio: 2027,
      subtotal: 350000,
      descuento: 50000,
      fecha_vencimiento: "2027-01-10",
    });

  it("abre cartera, emite la factura mensual de forma idempotente y calcula el total", async () => {
    await service.abrirCartera(STUDENT, GUARDIAN);
    const first = await emitirEnero();
    const second = await emitirEnero();

    expect(first.creada).toBe(true);
    expect(first.factura).toMatchObject({ total: 300000, estado_factura: "EMITIDA", pagado: 0 });
    expect(second).toEqual({ factura: first.factura, creada: false });
    await expect(service.abrirCartera(STUDENT, GUARDIAN)).rejects.toMatchObject({
      code: "CARTERA_DUPLICADA",
    });
  });

  it("pasa a EN_MORA con 60 días de atraso y vuelve a AL_DIA al pagar", async () => {
    await service.abrirCartera(STUDENT, GUARDIAN);
    const { factura } = await emitirEnero();

    now = new Date("2027-03-11T12:00:00Z");
    let cuenta = await service.estadoCuenta(STUDENT);
    expect(cuenta.cartera).toMatchObject({
      estado_cartera: "EN_MORA",
      dias_mora: 60,
      saldo_pendiente: 300000,
    });

    const parcial = await service.registrarPago({
      id_factura: factura.id_factura,
      monto: 100000,
      metodo_pago: "PSE",
      referencia_transaccion: "PSE-0001",
    });
    expect(parcial.factura.estado_factura).toBe("PAGO_PARCIAL");

    const total = await service.registrarPago({
      id_factura: factura.id_factura,
      monto: 200000,
      metodo_pago: "TRANSFERENCIA",
      referencia_transaccion: "TRF-0002",
    });
    expect(total.factura).toMatchObject({ estado_factura: "PAGADA", pagado: 300000 });

    cuenta = await service.estadoCuenta(STUDENT);
    expect(cuenta.cartera).toMatchObject({ estado_cartera: "AL_DIA", dias_mora: 0, saldo_pendiente: 0 });
  });

  it("pagos idempotentes por referencia; rechaza pagos mayores al saldo y referencias reutilizadas", async () => {
    await service.abrirCartera(STUDENT, GUARDIAN);
    const { factura } = await emitirEnero();
    const pago = {
      id_factura: factura.id_factura,
      monto: 100000,
      metodo_pago: "PSE" as const,
      referencia_transaccion: "PSE-IDEM",
    };

    const a = await service.registrarPago(pago);
    const b = await service.registrarPago(pago);
    expect(b.creado).toBe(false);
    expect(b.pago.id_pago).toBe(a.pago.id_pago);
    expect(b.factura.pagado).toBe(100000);

    await expect(
      service.registrarPago({ ...pago, monto: 5 }),
    ).rejects.toMatchObject({ code: "REFERENCIA_DUPLICADA" });
    await expect(
      service.registrarPago({ ...pago, referencia_transaccion: "X-9", monto: 200000.01 }),
    ).rejects.toMatchObject({ code: "PAGO_EXCEDE_SALDO" });
  });

  it("corte masivo: recalcula todas las carteras", async () => {
    await service.abrirCartera(STUDENT, GUARDIAN);
    await emitirEnero();
    await service.abrirCartera("018e38d9-3f00-7200-a000-000000001803", GUARDIAN);

    now = new Date("2027-05-01T00:00:00Z");
    await expect(service.recalcularTodas()).resolves.toEqual({
      total: 2,
      por_estado: { SUSPENDIDO: 1, AL_DIA: 1 },
    });
    expect(await service.listarCarteras("SUSPENDIDO")).toHaveLength(1);
  });

  it("deja traza forense sin montos (los valores no salen del esquema billing)", async () => {
    await service.abrirCartera(STUDENT, GUARDIAN);
    const { factura } = await emitirEnero();
    await service.registrarPago({
      id_factura: factura.id_factura,
      monto: 300000,
      metodo_pago: "PSE",
      referencia_transaccion: "PSE-AUD",
    });

    const events = (await ledger.readChain(1, 100)).map((e) =>
      JSON.parse(e.datos_nuevos_canonico ?? "{}"),
    );
    expect(events.map((e) => e.tipo_evento)).toEqual([
      "BILLING_CARTERA_ABIERTA",
      "BILLING_FACTURA_EMITIDA",
      "BILLING_PAGO_REGISTRADO",
    ]);
    expect(JSON.stringify(events)).not.toMatch(/300000|monto|saldo|total/);
  });

  it("estado de cuenta de un estudiante sin cartera → CARTERA_NO_ENCONTRADA", async () => {
    await expect(service.estadoCuenta(STUDENT)).rejects.toBeInstanceOf(BillingDomainError);
  });
});
