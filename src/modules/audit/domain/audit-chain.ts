import { createHash } from "crypto";
import { AuditLedgerEntry } from "./audit-ledger.types";

/** Hash del bloque génesis (V008). */
export const GENESIS_HASH = "0".repeat(64);

type ChainLink = Pick<
  AuditLedgerEntry,
  | "secuencia"
  | "tabla"
  | "operacion"
  | "registro_id"
  | "usuario_id"
  | "fecha_hora_utc"
  | "datos_anteriores_canonico"
  | "datos_nuevos_canonico"
  | "hash_sha256_anterior"
>;

/**
 * Payload determinista del eslabón, idéntico al de `fn_trg_encadenar_bitacora`:
 * `secuencia|tabla|operacion|registro_id|usuario_id|fecha_iso_utc_us|datos_anteriores|datos_nuevos|hash_anterior`
 */
export function canonicalLinkPayload(link: ChainLink): string {
  return [
    String(link.secuencia),
    link.tabla,
    link.operacion,
    link.registro_id ?? "",
    link.usuario_id ?? "",
    link.fecha_hora_utc,
    link.datos_anteriores_canonico ?? "{}",
    link.datos_nuevos_canonico ?? "{}",
    link.hash_sha256_anterior,
  ].join("|");
}

export function computeLinkHash(link: ChainLink): string {
  return createHash("sha256")
    .update(canonicalLinkPayload(link), "utf8")
    .digest("hex");
}

/** ISO-8601 UTC con microsegundos, como `to_char(... 'US')` en PostgreSQL. */
export function toMicrosecondIso(date: Date): string {
  return date.toISOString().replace(/\.(\d{3})Z$/, ".$1000Z");
}
