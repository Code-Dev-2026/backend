import { Injectable, OnModuleDestroy } from "@nestjs/common";
import type { Pool, PoolConfig } from "pg";
import { createContextAwarePool } from "@common/database/context-aware-pool";
import { IAuditLedgerRepository } from "../domain/audit-ledger.port";
import {
  AppendAuditEntryInput,
  AuditEntryFilter,
  AuditLedgerEntry,
  ChainVerificationResult,
} from "../domain/audit-ledger.types";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Columnas en su forma canónica (la tabla va con alias `b`: así `ORDER BY b.secuencia`
 * ordena por el BIGINT y no por el alias de texto, que sería orden lexicográfico): exactamente el texto que el trigger usó para el hash.
 */
const COLUMNS = `id_auditoria, secuencia::text AS secuencia, tabla, operacion,
  registro_id::text AS registro_id, usuario_id::text AS usuario_id,
  host(ip_origen) AS ip_origen, user_agent,
  to_char(fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS fecha_hora_utc,
  datos_anteriores::text AS datos_anteriores_canonico,
  datos_nuevos::text AS datos_nuevos_canonico,
  hash_sha256_anterior, hash_sha256_actual`;

type LedgerRow = Omit<AuditLedgerEntry, "secuencia"> & { secuencia: string };

const toEntry = (row: LedgerRow): AuditLedgerEntry => ({
  ...row,
  secuencia: Number(row.secuencia),
});

const uuidOrNull = (value?: string): string | null =>
  value && UUID_PATTERN.test(value) ? value : null;

/**
 * `bitacora_auditoria` en PostgreSQL 16 (V008 + V020). La secuencia, el sello de
 * tiempo, el candado consultivo y el SHA-256 los aplica `fn_trg_encadenar_bitacora`;
 * aquí solo se inserta y se lee. El pool es contextualizado: el trigger toma el
 * usuario, la IP y el User-Agent de la petición desde las variables de sesión.
 */
@Injectable()
export class PostgresAuditLedgerRepository
  implements IAuditLedgerRepository, OnModuleDestroy
{
  constructor(
    private readonly pool: Pool,
    private readonly ownsPool = false,
  ) {}

  static fromConfig(config: PoolConfig): PostgresAuditLedgerRepository {
    return new PostgresAuditLedgerRepository(
      createContextAwarePool(config),
      true,
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }

  async append(input: AppendAuditEntryInput): Promise<AuditLedgerEntry> {
    const res = await this.pool.query<LedgerRow>(
      `INSERT INTO public.bitacora_auditoria (
         tabla, operacion, registro_id, usuario_id, ip_origen, user_agent,
         datos_anteriores, datos_nuevos,
         hash_sha256_anterior, hash_sha256_actual, secuencia
       )
       VALUES ($1, $2, $3::uuid, $4::uuid, $5::inet, $6, $7::jsonb, $8::jsonb, '', '', 0)
       RETURNING ${COLUMNS}`,
      [
        input.tabla,
        input.operacion,
        uuidOrNull(input.registro_id),
        uuidOrNull(input.usuario_id),
        input.ip_origen ?? null,
        input.user_agent?.slice(0, 512) ?? null,
        input.datos_anteriores ? JSON.stringify(input.datos_anteriores) : null,
        input.datos_nuevos ? JSON.stringify(input.datos_nuevos) : null,
      ],
    );
    return toEntry(res.rows[0]);
  }

  async readChain(
    desdeSecuencia: number,
    limite: number,
  ): Promise<AuditLedgerEntry[]> {
    const res = await this.pool.query<LedgerRow>(
      `SELECT ${COLUMNS}
         FROM public.bitacora_auditoria b
        WHERE b.secuencia >= $1
        ORDER BY b.secuencia ASC
        LIMIT $2`,
      [desdeSecuencia, limite],
    );
    return res.rows.map(toEntry);
  }

  async findEntries(filter: AuditEntryFilter): Promise<AuditLedgerEntry[]> {
    const res = await this.pool.query<LedgerRow>(
      `SELECT ${COLUMNS}
         FROM public.bitacora_auditoria b
        WHERE ($1::timestamptz IS NULL OR fecha_hora >= $1::timestamptz)
          AND ($2::timestamptz IS NULL OR fecha_hora <= $2::timestamptz)
          AND ($3::varchar IS NULL OR tabla = $3::varchar)
          AND ($4::uuid IS NULL OR registro_id = $4::uuid)
        ORDER BY b.secuencia ASC
        LIMIT $5`,
      [
        filter.desde?.toISOString() ?? null,
        filter.hasta?.toISOString() ?? null,
        filter.tabla ?? null,
        uuidOrNull(filter.registro_id),
        filter.limite,
      ],
    );
    return res.rows.map(toEntry);
  }

  async verifyInEngine(limite: number): Promise<ChainVerificationResult> {
    const res = await this.pool.query<{
      total_verificados: string;
      cadena_integra: boolean;
      secuencia_fallo: string | null;
      motivo_fallo: string;
    }>(
      `SELECT total_verificados::text, cadena_integra,
              secuencia_fallo::text, motivo_fallo
         FROM public.fn_verificar_integridad_bitacora($1)`,
      [limite],
    );
    const row = res.rows[0];
    const last = await this.pool.query<{ hash_sha256_actual: string }>(
      `SELECT hash_sha256_actual
         FROM public.bitacora_auditoria b
        ORDER BY b.secuencia ASC
        OFFSET GREATEST($1::int - 1, 0) LIMIT 1`,
      [Math.min(limite, Number(row.total_verificados))],
    );
    return {
      total_verificados: Number(row.total_verificados),
      cadena_integra: row.cadena_integra,
      secuencia_fallo:
        row.secuencia_fallo === null ? null : Number(row.secuencia_fallo),
      motivo_fallo: row.motivo_fallo,
      ultimo_hash:
        row.cadena_integra && Number(row.total_verificados) > 0
          ? (last.rows[0]?.hash_sha256_actual ?? null)
          : null,
    };
  }
}
