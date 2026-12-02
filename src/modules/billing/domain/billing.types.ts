export type CarteraEstado =
  | "AL_DIA"
  | "EN_MORA"
  | "SUSPENDIDO"
  | "EXONERADO"
  | "INACTIVO";

export type FacturaEstado =
  | "EMITIDA"
  | "PAGADA"
  | "PAGO_PARCIAL"
  | "ANULADA"
  | "VENCIDA";

export const METODOS_PAGO = [
  "TRANSFERENCIA",
  "PSE",
  "TARJETA_CREDITO",
  "EFECTIVO_CONVENIO",
  "DESCUENTO_NOMINA",
] as const;
export type MetodoPago = (typeof METODOS_PAGO)[number];

export interface Cartera {
  id_cartera: string;
  id_estudiante: string;
  id_acudiente_titular: string;
  saldo_pendiente: number;
  saldo_a_favor: number;
  estado_cartera: CarteraEstado;
  dias_mora: number;
  fecha_corte: string | null;
}

export interface Factura {
  id_factura: string;
  id_cartera: string;
  numero_factura: string;
  periodo_mes: number;
  periodo_anio: number;
  subtotal: number;
  descuento: number;
  total: number;
  fecha_emision: string;
  fecha_vencimiento: string;
  estado_factura: FacturaEstado;
  /** Suma de pagos aprobados (derivado, no es columna). */
  pagado: number;
}

export interface Pago {
  id_pago: string;
  id_factura: string;
  monto: number;
  metodo_pago: MetodoPago;
  referencia_transaccion: string;
  fecha_pago: string;
  estado_pago: "PENDIENTE" | "APROBADO" | "RECHAZADO" | "REVERSADO";
}

export interface OpenCarteraInput {
  id_estudiante: string;
  id_acudiente_titular: string;
}

export interface EmitFacturaInput {
  id_cartera: string;
  numero_factura: string;
  periodo_mes: number;
  periodo_anio: number;
  subtotal: number;
  descuento: number;
  total: number;
  fecha_emision: string;
  fecha_vencimiento: string;
}

export interface RegisterPagoInput {
  id_factura: string;
  monto: number;
  metodo_pago: MetodoPago;
  referencia_transaccion: string;
  comprobante_url?: string;
}

export interface CarteraStatusSnapshot {
  estado_cartera: CarteraEstado;
  dias_mora: number;
  saldo_pendiente: number;
  fecha_corte: string;
}

/** Errores de dominio traducibles a HTTP por el controlador. */
export class BillingDomainError extends Error {
  constructor(
    readonly code:
      | "CARTERA_NO_ENCONTRADA"
      | "CARTERA_DUPLICADA"
      | "FACTURA_NO_ENCONTRADA"
      | "FACTURA_NO_PAGABLE"
      | "PAGO_EXCEDE_SALDO"
      | "REFERENCIA_DUPLICADA"
      | "REFERENCIA_INEXISTENTE",
    message: string,
  ) {
    super(message);
  }
}
