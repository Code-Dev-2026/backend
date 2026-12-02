import { Injectable, OnModuleDestroy } from "@nestjs/common";
import type { Pool, PoolClient, PoolConfig } from "pg";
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

const CARTERA_COLUMNS = `id_cartera, id_estudiante, id_acudiente_titular,
  saldo_pendiente::float8 AS saldo_pendiente, saldo_a_favor::float8 AS saldo_a_favor,
  estado_cartera, dias_mora, to_char(fecha_corte, 'YYYY-MM-DD') AS fecha_corte`;

const FACTURA_COLUMNS = `f.id_factura, f.id_cartera, f.numero_factura, f.periodo_mes, f.periodo_anio,
  f.subtotal::float8 AS subtotal, f.descuento::float8 AS descuento, f.total::float8 AS total,
  to_char(f.fecha_emision, 'YYYY-MM-DD') AS fecha_emision,
  to_char(f.fecha_vencimiento, 'YYYY-MM-DD') AS fecha_vencimiento, f.estado_factura,
  COALESCE((SELECT SUM(p.monto) FROM billing.pago p
             WHERE p.id_factura = f.id_factura AND p.estado_pago = 'APROBADO'), 0)::float8 AS pagado`;

const PAGO_COLUMNS = `id_pago, id_factura, monto::float8 AS monto, metodo_pago,
  referencia_transaccion, fecha_pago, estado_pago`;

type PagoRow = Omit<Pago, "fecha_pago"> & { fecha_pago: Date };
const toPago = (row: PagoRow): Pago => ({
  ...row,
  fecha_pago: row.fecha_pago.toISOString(),
});

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Esquema `billing` en PostgreSQL (V009 + V021). Se conecta con el rol dedicado
 * `app_user_billing` (BILLING_DB_USER): el rol de la API operativa no tiene
 * privilegios sobre `billing.*` (RNF-02, ASVS V4.1).
 */
@Injectable()
export class PostgresBillingRepository
  implements IBillingRepository, OnModuleDestroy
{
  constructor(
    private readonly pool: Pool,
    private readonly ownsPool = false,
  ) {}

  static fromConfig(config: PoolConfig): PostgresBillingRepository {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Pool: PgPool } = require("pg") as typeof import("pg");
    return new PostgresBillingRepository(new PgPool(config), true);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }

  async openCartera(input: OpenCarteraInput): Promise<Cartera> {
    try {
      const res = await this.pool.query<Cartera>(
        `INSERT INTO billing.cartera (id_estudiante, id_acudiente_titular)
         VALUES ($1::uuid, $2::uuid)
         RETURNING ${CARTERA_COLUMNS}`,
        [input.id_estudiante, input.id_acudiente_titular],
      );
      return res.rows[0];
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "23505") {
        throw new BillingDomainError(
          "CARTERA_DUPLICADA",
          "El estudiante ya tiene una cartera abierta.",
        );
      }
      if (code === "23503") {
        throw new BillingDomainError(
          "REFERENCIA_INEXISTENTE",
          "El estudiante o el acudiente titular no existen.",
        );
      }
      throw error;
    }
  }

  async findCarteraById(id: string): Promise<Cartera | null> {
    if (!UUID_PATTERN.test(id)) return null;
    const res = await this.pool.query<Cartera>(
      `SELECT ${CARTERA_COLUMNS} FROM billing.cartera WHERE id_cartera = $1::uuid`,
      [id],
    );
    return res.rows[0] ?? null;
  }

  async findCarteraByEstudiante(idEstudiante: string): Promise<Cartera | null> {
    if (!UUID_PATTERN.test(idEstudiante)) return null;
    const res = await this.pool.query<Cartera>(
      `SELECT ${CARTERA_COLUMNS} FROM billing.cartera WHERE id_estudiante = $1::uuid`,
      [idEstudiante],
    );
    return res.rows[0] ?? null;
  }

  async listCarteras(estado?: CarteraEstado): Promise<Cartera[]> {
    const res = await this.pool.query<Cartera>(
      `SELECT ${CARTERA_COLUMNS} FROM billing.cartera
        WHERE ($1::varchar IS NULL OR estado_cartera = $1::varchar)
        ORDER BY dias_mora DESC, id_cartera`,
      [estado ?? null],
    );
    return res.rows;
  }

  async saveCarteraStatus(
    id: string,
    status: CarteraStatusSnapshot,
  ): Promise<Cartera> {
    const res = await this.pool.query<Cartera>(
      `UPDATE billing.cartera
          SET estado_cartera = $2, dias_mora = $3, saldo_pendiente = $4, fecha_corte = $5::date
        WHERE id_cartera = $1::uuid
        RETURNING ${CARTERA_COLUMNS}`,
      [id, status.estado_cartera, status.dias_mora, status.saldo_pendiente, status.fecha_corte],
    );
    if (!res.rows[0]) {
      throw new BillingDomainError("CARTERA_NO_ENCONTRADA", "Cartera inexistente.");
    }
    return res.rows[0];
  }

  async emitFactura(input: EmitFacturaInput): Promise<EmitFacturaResult> {
    const inserted = await this.pool.query<{ id_factura: string }>(
      `INSERT INTO billing.factura (
         id_cartera, numero_factura, periodo_mes, periodo_anio, subtotal, descuento,
         total, fecha_emision, fecha_vencimiento
       )
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::date, $9::date)
       -- Sin destino: cubre el índice parcial por periodo y el UNIQUE de numero_factura
       -- (determinista por cartera y periodo) ante emisiones simultáneas.
       ON CONFLICT DO NOTHING
       RETURNING id_factura`,
      [
        input.id_cartera,
        input.numero_factura,
        input.periodo_mes,
        input.periodo_anio,
        input.subtotal,
        input.descuento,
        input.total,
        input.fecha_emision,
        input.fecha_vencimiento,
      ],
    );
    if (inserted.rows[0]) {
      return {
        factura: (await this.findFactura(inserted.rows[0].id_factura)) as Factura,
        creada: true,
      };
    }
    const existing = await this.pool.query<Factura>(
      `SELECT ${FACTURA_COLUMNS} FROM billing.factura f
        WHERE f.id_cartera = $1::uuid AND f.periodo_anio = $2 AND f.periodo_mes = $3
          AND f.estado_factura <> 'ANULADA'`,
      [input.id_cartera, input.periodo_anio, input.periodo_mes],
    );
    return { factura: existing.rows[0], creada: false };
  }

  async findFactura(id: string): Promise<Factura | null> {
    if (!UUID_PATTERN.test(id)) return null;
    const res = await this.pool.query<Factura>(
      `SELECT ${FACTURA_COLUMNS} FROM billing.factura f WHERE f.id_factura = $1::uuid`,
      [id],
    );
    return res.rows[0] ?? null;
  }

  async listFacturas(idCartera: string): Promise<Factura[]> {
    const res = await this.pool.query<Factura>(
      `SELECT ${FACTURA_COLUMNS} FROM billing.factura f
        WHERE f.id_cartera = $1::uuid
        ORDER BY f.periodo_anio, f.periodo_mes`,
      [idCartera],
    );
    return res.rows;
  }

  async registerPago(
    input: RegisterPagoInput,
    fechaCorte: string,
  ): Promise<RegisterPagoResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await this.registerPagoTx(client, input, fechaCorte);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if ((error as { code?: string }).code === "23505") {
        // Carrera con otro pago que usó la misma referencia en otra factura.
        throw new BillingDomainError(
          "REFERENCIA_DUPLICADA",
          "La referencia de transacción ya fue usada en otro pago.",
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async registerPagoTx(
    client: PoolClient,
    input: RegisterPagoInput,
    fechaCorte: string,
  ): Promise<RegisterPagoResult> {
    if (!UUID_PATTERN.test(input.id_factura)) {
      throw new BillingDomainError("FACTURA_NO_ENCONTRADA", "Factura inexistente.");
    }
    // Bloqueo de la factura: pagos simultáneos se serializan y no exceden el saldo.
    const locked = await client.query<{ id_factura: string }>(
      `SELECT id_factura FROM billing.factura WHERE id_factura = $1::uuid FOR UPDATE`,
      [input.id_factura],
    );
    if (!locked.rows[0]) {
      throw new BillingDomainError("FACTURA_NO_ENCONTRADA", "Factura inexistente.");
    }

    const previous = await client.query<PagoRow>(
      `SELECT ${PAGO_COLUMNS} FROM billing.pago WHERE referencia_transaccion = $1`,
      [input.referencia_transaccion],
    );
    if (previous.rows[0]) {
      const prev = toPago(previous.rows[0]);
      if (prev.id_factura !== input.id_factura || prev.monto !== money(input.monto)) {
        throw new BillingDomainError(
          "REFERENCIA_DUPLICADA",
          "La referencia de transacción ya fue usada en otro pago.",
        );
      }
      return { pago: prev, factura: await this.readFactura(client, input.id_factura), creado: false };
    }

    const factura = await this.readFactura(client, input.id_factura);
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

    const pago = await client.query<PagoRow>(
      `INSERT INTO billing.pago (id_factura, monto, metodo_pago, referencia_transaccion, comprobante_url)
       VALUES ($1::uuid, $2, $3, $4, $5)
       RETURNING ${PAGO_COLUMNS}`,
      [
        input.id_factura,
        money(input.monto),
        input.metodo_pago,
        input.referencia_transaccion,
        input.comprobante_url ?? null,
      ],
    );
    const paid = await this.readFactura(client, input.id_factura);
    await client.query(
      `UPDATE billing.factura SET estado_factura = $2 WHERE id_factura = $1::uuid`,
      [input.id_factura, invoiceStatus(paid, fechaCorte)],
    );
    return {
      pago: toPago(pago.rows[0]),
      factura: await this.readFactura(client, input.id_factura),
      creado: true,
    };
  }

  private async readFactura(client: PoolClient, id: string): Promise<Factura> {
    const res = await client.query<Factura>(
      `SELECT ${FACTURA_COLUMNS} FROM billing.factura f WHERE f.id_factura = $1::uuid`,
      [id],
    );
    return res.rows[0];
  }
}
