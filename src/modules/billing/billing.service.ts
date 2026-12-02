import { Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "../audit/audit.service";
import {
  BILLING_REPOSITORY,
  EmitFacturaResult,
  IBillingRepository,
  RegisterPagoResult,
} from "./domain/billing-repository.port";
import {
  computeCarteraStatus,
  invoiceNumber,
  money,
} from "./domain/billing.policies";
import {
  BillingDomainError,
  Cartera,
  CarteraEstado,
  Factura,
  MetodoPago,
} from "./domain/billing.types";

export const BILLING_CLOCK = "BILLING_CLOCK";

export interface EmitirFacturaCommand {
  id_estudiante: string;
  periodo_mes: number;
  periodo_anio: number;
  subtotal: number;
  descuento?: number;
  fecha_vencimiento: string;
}

export interface RegistrarPagoCommand {
  id_factura: string;
  monto: number;
  metodo_pago: MetodoPago;
  referencia_transaccion: string;
  comprobante_url?: string;
}

export interface EstadoCuentaEstudiante {
  cartera: Cartera;
  facturas: Factura[];
}

/**
 * Facturación mensual, cartera y pagos (Issue #18, RF-18).
 *
 * RN-01 — Inmunidad operativa: este servicio es administrativo. Ningún caso de uso
 * de custodia, abordaje, descenso o viajes lo importa ni consulta `billing.*`
 * (verificado por `billing-immunity.architecture.spec.ts`). El estado de cartera,
 * incluido `SUSPENDIDO`, jamás condiciona el transporte del menor.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(BILLING_REPOSITORY) private readonly repository: IBillingRepository,
    @Inject(BILLING_CLOCK) private readonly clock: () => Date,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async abrirCartera(
    id_estudiante: string,
    id_acudiente_titular: string,
  ): Promise<Cartera> {
    const cartera = await this.repository.openCartera({
      id_estudiante,
      id_acudiente_titular,
    });
    await this.trace("BILLING_CARTERA_ABIERTA", { id_cartera: cartera.id_cartera });
    return cartera;
  }

  async estadoCuenta(id_estudiante: string): Promise<EstadoCuentaEstudiante> {
    const cartera = await this.requireCartera(id_estudiante);
    return {
      cartera: await this.recalcular(cartera),
      facturas: await this.repository.listFacturas(cartera.id_cartera),
    };
  }

  listarCarteras(estado?: CarteraEstado): Promise<Cartera[]> {
    return this.repository.listCarteras(estado);
  }

  async emitirFactura(cmd: EmitirFacturaCommand): Promise<EmitFacturaResult> {
    const cartera = await this.requireCartera(cmd.id_estudiante);
    const descuento = money(cmd.descuento ?? 0);
    const subtotal = money(cmd.subtotal);
    const result = await this.repository.emitFactura({
      id_cartera: cartera.id_cartera,
      numero_factura: invoiceNumber(cartera.id_cartera, cmd.periodo_anio, cmd.periodo_mes),
      periodo_mes: cmd.periodo_mes,
      periodo_anio: cmd.periodo_anio,
      subtotal,
      descuento,
      total: money(Math.max(0, subtotal - descuento)),
      fecha_emision: this.today(),
      fecha_vencimiento: cmd.fecha_vencimiento,
    });
    if (result.creada) {
      await this.recalcular(cartera);
      await this.trace("BILLING_FACTURA_EMITIDA", {
        id_cartera: cartera.id_cartera,
        id_factura: result.factura.id_factura,
        periodo: `${cmd.periodo_anio}-${cmd.periodo_mes}`,
      });
    }
    return result;
  }

  async registrarPago(cmd: RegistrarPagoCommand): Promise<RegisterPagoResult> {
    const result = await this.repository.registerPago(cmd, this.today());
    if (result.creado) {
      const cartera = await this.repository.findCarteraById(result.factura.id_cartera);
      if (cartera) {
        await this.recalcular(cartera);
      }
      await this.trace("BILLING_PAGO_REGISTRADO", {
        id_factura: result.factura.id_factura,
        id_pago: result.pago.id_pago,
        estado_factura: result.factura.estado_factura,
      });
    }
    return result;
  }

  /** Corte de cartera: recalcula estado, días de mora y saldo de todas las cuentas. */
  async recalcularTodas(): Promise<{ total: number; por_estado: Record<string, number> }> {
    const carteras = await this.repository.listCarteras();
    const por_estado: Record<string, number> = {};
    for (const cartera of carteras) {
      const updated = await this.recalcular(cartera);
      por_estado[updated.estado_cartera] = (por_estado[updated.estado_cartera] ?? 0) + 1;
    }
    return { total: carteras.length, por_estado };
  }

  private async recalcular(cartera: Cartera): Promise<Cartera> {
    const facturas = await this.repository.listFacturas(cartera.id_cartera);
    const status = computeCarteraStatus(
      facturas,
      this.today(),
      cartera.estado_cartera,
      Number(this.config?.get<number>("BILLING_SUSPENSION_DAYS") ?? 90),
    );
    return this.repository.saveCarteraStatus(cartera.id_cartera, status);
  }

  private async requireCartera(id_estudiante: string): Promise<Cartera> {
    const cartera = await this.repository.findCarteraByEstudiante(id_estudiante);
    if (!cartera) {
      throw new BillingDomainError(
        "CARTERA_NO_ENCONTRADA",
        "El estudiante no tiene cartera abierta.",
      );
    }
    return cartera;
  }

  /** Solo identificadores y estados: los montos no salen del esquema billing. */
  private async trace(tipo_evento: string, payload: Record<string, unknown>) {
    await this.audit?.logCriticalEvent({ tipo_evento, payload });
  }

  private today(): string {
    return this.clock().toISOString().slice(0, 10);
  }
}
