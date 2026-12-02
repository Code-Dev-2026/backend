import {
  CarteraEstado,
  CarteraStatusSnapshot,
  Factura,
  FacturaEstado,
} from "./billing.types";

const DAY_MS = 86_400_000;

/** Redondeo monetario a centavos (NUMERIC(12,2)). */
export const money = (value: number): number =>
  Math.round(value * 100) / 100;

export const saldoFactura = (f: Pick<Factura, "total" | "pagado">): number =>
  money(Math.max(0, f.total - f.pagado));

const isOpen = (f: Factura): boolean =>
  f.estado_factura !== "ANULADA" && saldoFactura(f) > 0;

const daysBetween = (fromIso: string, toIso: string): number =>
  Math.floor(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) /
      DAY_MS,
  );

/** Estado de una factura según lo pagado y la fecha de corte. */
export function invoiceStatus(
  factura: Pick<Factura, "total" | "pagado" | "fecha_vencimiento" | "estado_factura">,
  fechaCorte: string,
): FacturaEstado {
  if (factura.estado_factura === "ANULADA") {
    return "ANULADA";
  }
  if (factura.pagado >= factura.total) {
    return "PAGADA";
  }
  if (factura.pagado > 0) {
    return "PAGO_PARCIAL";
  }
  return daysBetween(factura.fecha_vencimiento, fechaCorte) > 0
    ? "VENCIDA"
    : "EMITIDA";
}

/** Estados administrativos fijados a mano que el recálculo respeta. */
const MANUAL_STATES: ReadonlySet<CarteraEstado> = new Set([
  "EXONERADO",
  "INACTIVO",
]);

/**
 * Estado de cartera (RF-18):
 * - `AL_DIA`: ninguna factura abierta vencida.
 * - `EN_MORA`: la factura abierta más antigua venció hace 1..(umbral-1) días.
 * - `SUSPENDIDO`: mora >= umbral. Suspende la **cuenta** (p. ej. nuevas
 *   condiciones comerciales), **nunca** el servicio de ruta del menor (RN-01).
 */
export function computeCarteraStatus(
  facturas: Factura[],
  fechaCorte: string,
  estadoActual: CarteraEstado,
  diasSuspension: number,
): CarteraStatusSnapshot {
  const abiertas = facturas.filter(isOpen);
  const saldo_pendiente = money(
    abiertas.reduce((acc, f) => acc + saldoFactura(f), 0),
  );
  const dias_mora = abiertas.reduce(
    (max, f) => Math.max(max, daysBetween(f.fecha_vencimiento, fechaCorte)),
    0,
  );

  let estado_cartera: CarteraEstado;
  if (MANUAL_STATES.has(estadoActual)) {
    estado_cartera = estadoActual;
  } else if (dias_mora <= 0) {
    estado_cartera = "AL_DIA";
  } else if (dias_mora < diasSuspension) {
    estado_cartera = "EN_MORA";
  } else {
    estado_cartera = "SUSPENDIDO";
  }

  return {
    estado_cartera,
    dias_mora: Math.max(0, dias_mora),
    saldo_pendiente,
    fecha_corte: fechaCorte,
  };
}

/**
 * `FAC-AAAAMM-<12 últimos hex de la cartera>`: legible y único por periodo (los
 * últimos dígitos de un UUIDv7 son aleatorios; los primeros son marca de tiempo).
 */
export function invoiceNumber(
  idCartera: string,
  anio: number,
  mes: number,
): string {
  return `FAC-${anio}${String(mes).padStart(2, "0")}-${idCartera
    .replace(/-/g, "")
    .slice(-12)
    .toUpperCase()}`;
}
