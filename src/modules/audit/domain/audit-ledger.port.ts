import {
  AppendAuditEntryInput,
  AuditEntryFilter,
  AuditLedgerEntry,
  ChainVerificationResult,
} from "./audit-ledger.types";

export const AUDIT_LEDGER_REPOSITORY = Symbol("AUDIT_LEDGER_REPOSITORY");

/** Puerto de persistencia de la bitácora forense WORM (append-only). */
export interface IAuditLedgerRepository {
  /** Agrega un eslabón; el motor asigna secuencia, sello de tiempo y hashes. */
  append(input: AppendAuditEntryInput): Promise<AuditLedgerEntry>;

  /** Página de la cadena en orden de secuencia, desde `desdeSecuencia` inclusive. */
  readChain(desdeSecuencia: number, limite: number): Promise<AuditLedgerEntry[]>;

  findEntries(filter: AuditEntryFilter): Promise<AuditLedgerEntry[]>;

  /**
   * Verificación ejecutada dentro del motor (`fn_verificar_integridad_bitacora`).
   * `null` si el adaptador no tiene un motor propio (memoria).
   */
  verifyInEngine(limite: number): Promise<ChainVerificationResult | null>;
}
