import {
  computeCarteraStatus,
  invoiceNumber,
  invoiceStatus,
  saldoFactura,
} from "./domain/billing.policies";
import { Factura } from "./domain/billing.types";

const factura = (overrides: Partial<Factura>): Factura => ({
  id_factura: "f",
  id_cartera: "c",
  numero_factura: "n",
  periodo_mes: 1,
  periodo_anio: 2027,
  subtotal: 300000,
  descuento: 0,
  total: 300000,
  fecha_emision: "2027-01-01",
  fecha_vencimiento: "2027-01-10",
  estado_factura: "EMITIDA",
  pagado: 0,
  ...overrides,
});

describe("Políticas de cartera (Issue #18, RF-18)", () => {
  it("AL_DIA sin facturas vencidas abiertas", () => {
    expect(
      computeCarteraStatus([factura({})], "2027-01-10", "AL_DIA", 90),
    ).toEqual({
      estado_cartera: "AL_DIA",
      dias_mora: 0,
      saldo_pendiente: 300000,
      fecha_corte: "2027-01-10",
    });
  });

  it("EN_MORA con 60 días de atraso (escenario de la issue)", () => {
    const status = computeCarteraStatus(
      [factura({ fecha_vencimiento: "2027-01-10" })],
      "2027-03-11",
      "AL_DIA",
      90,
    );
    expect(status).toMatchObject({ estado_cartera: "EN_MORA", dias_mora: 60 });
  });

  it("SUSPENDIDO al alcanzar el umbral configurable; la mora la marca la factura abierta más antigua", () => {
    const status = computeCarteraStatus(
      [
        factura({ id_factura: "a", fecha_vencimiento: "2027-01-10" }),
        factura({ id_factura: "b", fecha_vencimiento: "2027-03-10", pagado: 100000 }),
      ],
      "2027-04-10",
      "EN_MORA",
      90,
    );
    expect(status).toEqual({
      estado_cartera: "SUSPENDIDO",
      dias_mora: 90,
      saldo_pendiente: 500000,
      fecha_corte: "2027-04-10",
    });
  });

  it("facturas pagadas o anuladas no generan mora", () => {
    const status = computeCarteraStatus(
      [
        factura({ id_factura: "a", pagado: 300000, estado_factura: "PAGADA" }),
        factura({ id_factura: "b", estado_factura: "ANULADA" }),
      ],
      "2027-12-31",
      "EN_MORA",
      90,
    );
    expect(status).toMatchObject({ estado_cartera: "AL_DIA", dias_mora: 0, saldo_pendiente: 0 });
  });

  it("respeta los estados administrativos manuales (EXONERADO, INACTIVO)", () => {
    expect(
      computeCarteraStatus([factura({})], "2027-12-31", "EXONERADO", 90).estado_cartera,
    ).toBe("EXONERADO");
    expect(
      computeCarteraStatus([factura({})], "2027-12-31", "INACTIVO", 90).estado_cartera,
    ).toBe("INACTIVO");
  });

  it("estado de la factura según lo pagado y la fecha de corte", () => {
    expect(invoiceStatus(factura({}), "2027-01-10")).toBe("EMITIDA");
    expect(invoiceStatus(factura({}), "2027-01-11")).toBe("VENCIDA");
    expect(invoiceStatus(factura({ pagado: 1 }), "2027-02-01")).toBe("PAGO_PARCIAL");
    expect(invoiceStatus(factura({ pagado: 300000 }), "2027-02-01")).toBe("PAGADA");
    expect(invoiceStatus(factura({ estado_factura: "ANULADA" }), "2027-02-01")).toBe("ANULADA");
    expect(saldoFactura({ total: 100.1, pagado: 50.05 })).toBe(50.05);
  });

  it("numeración de factura legible por periodo", () => {
    expect(invoiceNumber("018e38d9-3f00-7200-a000-00000000abcd", 2027, 3)).toBe(
      "FAC-202703-00000000ABCD",
    );
  });
});
