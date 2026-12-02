/** Operaciones admitidas por `bitacora_auditoria.operacion` (V008). */
export type AuditOperation = "INSERT" | "UPDATE" | "DELETE" | "TRUNCATE";

/** Alta de un eslabón; la secuencia, el sello de tiempo y los hashes los fija el motor. */
export interface AppendAuditEntryInput {
  tabla: string;
  operacion: AuditOperation;
  registro_id?: string;
  usuario_id?: string;
  ip_origen?: string;
  user_agent?: string;
  datos_anteriores?: Record<string, unknown> | null;
  datos_nuevos?: Record<string, unknown> | null;
}

/**
 * Eslabón tal como quedó sellado. Los campos `*_canonico` y `fecha_hora_utc` son
 * exactamente los textos que entraron al SHA-256 (en PostgreSQL, `jsonb::text` y
 * `to_char(... 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`), para recalcular sin ambigüedad.
 */
export interface AuditLedgerEntry {
  id_auditoria: string;
  secuencia: number;
  tabla: string;
  operacion: AuditOperation;
  registro_id: string | null;
  usuario_id: string | null;
  ip_origen: string | null;
  user_agent: string | null;
  fecha_hora_utc: string;
  datos_anteriores_canonico: string | null;
  datos_nuevos_canonico: string | null;
  hash_sha256_anterior: string;
  hash_sha256_actual: string;
}

export interface AuditEntryFilter {
  desde?: Date;
  hasta?: Date;
  tabla?: string;
  registro_id?: string;
  limite: number;
}

/** Resultado de recorrer la cadena (formato de `fn_verificar_integridad_bitacora`). */
export interface ChainVerificationResult {
  total_verificados: number;
  cadena_integra: boolean;
  secuencia_fallo: number | null;
  motivo_fallo: string;
  ultimo_hash: string | null;
}
