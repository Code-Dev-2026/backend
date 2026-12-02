import {
  Cartera,
  CarteraEstado,
  CarteraStatusSnapshot,
  EmitFacturaInput,
  Factura,
  OpenCarteraInput,
  Pago,
  RegisterPagoInput,
} from "./billing.types";

export const BILLING_REPOSITORY = Symbol("BILLING_REPOSITORY");

export interface EmitFacturaResult {
  factura: Factura;
  /** `false` si ya existía una factura vigente del mismo periodo (idempotente). */
  creada: boolean;
}

export interface RegisterPagoResult {
  pago: Pago;
  factura: Factura;
  /** `false` si la referencia ya estaba registrada con los mismos datos. */
  creado: boolean;
}

/**
 * Persistencia del subdominio financiero (esquema `billing`). Ningún módulo
 * logístico (custodia, abordaje, descenso, viajes) depende de este puerto.
 */
export interface IBillingRepository {
  openCartera(input: OpenCarteraInput): Promise<Cartera>;
  findCarteraById(idCartera: string): Promise<Cartera | null>;
  findCarteraByEstudiante(idEstudiante: string): Promise<Cartera | null>;
  listCarteras(estado?: CarteraEstado): Promise<Cartera[]>;
  saveCarteraStatus(
    idCartera: string,
    status: CarteraStatusSnapshot,
  ): Promise<Cartera>;

  emitFactura(input: EmitFacturaInput): Promise<EmitFacturaResult>;
  findFactura(idFactura: string): Promise<Factura | null>;
  listFacturas(idCartera: string): Promise<Factura[]>;

  /**
   * Registra un pago aprobado de forma atómica: bloquea la factura, valida que no
   * exceda el saldo, inserta el pago y actualiza el estado de la factura.
   */
  registerPago(
    input: RegisterPagoInput,
    fechaCorte: string,
  ): Promise<RegisterPagoResult>;
}
