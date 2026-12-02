import { Injectable } from "@nestjs/common";
import { uuidv7 } from "@common/utils/uuidv7";
import {
  EmitFacturaResult,
  IBillingRepository,
  RegisterPagoResult,
} from "../domain/billing-repository.port";
import { invoiceStatus, money, saldoFactura } from "../domain/billing.policies";
import {
  BillingDomainError,
  Cartera,
  CarteraEstado,
  CarteraStatusSnapshot,
  EmitFacturaInput,
  Factura,
  OpenCarteraInput,
  Pago,
  RegisterPagoInput,
} from "../domain/billing.types";

/** Adaptador en memoria del esquema `billing` (desarrollo y pruebas). */
@Injectable()
export class InMemoryBillingRepository implements IBillingRepository {
  private readonly carteras = new Map<string, Cartera>();
  private readonly facturas = new Map<string, Omit<Factura, "pagado">>();
  private readonly pagos = new Map<string, Pago>();

  async openCartera(input: OpenCarteraInput): Promise<Cartera> {
    if (await this.findCarteraByEstudiante(input.id_estudiante)) {
      throw new BillingDomainError(
        "CARTERA_DUPLICADA",
        "El estudiante ya tiene una cartera abierta.",
      );
    }
    const cartera: Cartera = {
      id_cartera: uuidv7(),
      ...input,
      saldo_pendiente: 0,
      saldo_a_favor: 0,
      estado_cartera: "AL_DIA",
      dias_mora: 0,
      fecha_corte: null,
    };
    this.carteras.set(cartera.id_cartera, cartera);
    return { ...cartera };
  }

  async findCarteraById(id: string): Promise<Cartera | null> {
    const c = this.carteras.get(id);
    return c ? { ...c } : null;
  }

  async findCarteraByEstudiante(idEstudiante: string): Promise<Cartera | null> {
    const c = [...this.carteras.values()].find(
      (x) => x.id_estudiante === idEstudiante,
    );
    return c ? { ...c } : null;
  }

  async listCarteras(estado?: CarteraEstado): Promise<Cartera[]> {
    return [...this.carteras.values()]
      .filter((c) => !estado || c.estado_cartera === estado)
      .map((c) => ({ ...c }));
  }

  async saveCarteraStatus(
    id: string,
    status: CarteraStatusSnapshot,
  ): Promise<Cartera> {
    const current = this.carteras.get(id);
    if (!current) {
      throw new BillingDomainError("CARTERA_NO_ENCONTRADA", "Cartera inexistente.");
    }
    const updated = { ...current, ...status };
    this.carteras.set(id, updated);
    return { ...updated };
  }

  async emitFactura(input: EmitFacturaInput): Promise<EmitFacturaResult> {
    const existing = [...this.facturas.values()].find(
      (f) =>
        f.id_cartera === input.id_cartera &&
        f.periodo_anio === input.periodo_anio &&
        f.periodo_mes === input.periodo_mes &&
        f.estado_factura !== "ANULADA",
    );
    if (existing) {
      return { factura: this.withPaid(existing), creada: false };
    }
    const factura = {
      id_factura: uuidv7(),
      ...input,
      estado_factura: "EMITIDA" as const,
    };
    this.facturas.set(factura.id_factura, factura);
    return { factura: this.withPaid(factura), creada: true };
  }

  async findFactura(id: string): Promise<Factura | null> {
    const f = this.facturas.get(id);
    return f ? this.withPaid(f) : null;
  }

  async listFacturas(idCartera: string): Promise<Factura[]> {
    return [...this.facturas.values()]
      .filter((f) => f.id_cartera === idCartera)
      .sort((a, b) =>
        a.periodo_anio - b.periodo_anio || a.periodo_mes - b.periodo_mes,
      )
      .map((f) => this.withPaid(f));
  }

  async registerPago(
    input: RegisterPagoInput,
    fechaCorte: string,
  ): Promise<RegisterPagoResult> {
    const previous = [...this.pagos.values()].find(
      (p) => p.referencia_transaccion === input.referencia_transaccion,
    );
    if (previous) {
      if (previous.id_factura !== input.id_factura || previous.monto !== input.monto) {
        throw new BillingDomainError(
          "REFERENCIA_DUPLICADA",
          "La referencia de transacción ya fue usada en otro pago.",
        );
      }
      const factura = await this.findFactura(previous.id_factura);
      return { pago: { ...previous }, factura: factura as Factura, creado: false };
    }

    const stored = this.facturas.get(input.id_factura);
    if (!stored) {
      throw new BillingDomainError("FACTURA_NO_ENCONTRADA", "Factura inexistente.");
    }
    const factura = this.withPaid(stored);
    if (factura.estado_factura === "ANULADA" || factura.estado_factura === "PAGADA") {
      throw new BillingDomainError(
        "FACTURA_NO_PAGABLE",
        `La factura está ${factura.estado_factura}.`,
      );
    }
    if (money(input.monto) > saldoFactura(factura)) {
      throw new BillingDomainError(
        "PAGO_EXCEDE_SALDO",
        `El pago excede el saldo de la factura (${saldoFactura(factura)}).`,
      );
    }

    const pago: Pago = {
      id_pago: uuidv7(),
      id_factura: input.id_factura,
      monto: money(input.monto),
      metodo_pago: input.metodo_pago,
      referencia_transaccion: input.referencia_transaccion,
      fecha_pago: new Date().toISOString(),
      estado_pago: "APROBADO",
    };
    this.pagos.set(pago.id_pago, pago);
    const paid = this.withPaid(stored);
    stored.estado_factura = invoiceStatus(paid, fechaCorte);
    return { pago: { ...pago }, factura: this.withPaid(stored), creado: true };
  }

  private withPaid(f: Omit<Factura, "pagado">): Factura {
    const pagado = money(
      [...this.pagos.values()]
        .filter((p) => p.id_factura === f.id_factura && p.estado_pago === "APROBADO")
        .reduce((acc, p) => acc + p.monto, 0),
    );
    return { ...f, pagado };
  }
}
