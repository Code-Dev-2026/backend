import { Injectable } from "@nestjs/common";
import { uuidv7 } from "@common/utils/uuidv7";
import {
  computeLinkHash,
  GENESIS_HASH,
  toMicrosecondIso,
} from "../domain/audit-chain";
import { IAuditLedgerRepository } from "../domain/audit-ledger.port";
import {
  AppendAuditEntryInput,
  AuditEntryFilter,
  AuditLedgerEntry,
  ChainVerificationResult,
} from "../domain/audit-ledger.types";

/**
 * Bitácora en memoria para desarrollo y pruebas. Replica el encadenamiento del
 * trigger de PostgreSQL (mismo payload canónico); el JSON canónico es el de
 * `JSON.stringify`. No es persistente: en producción usar AUDIT_USE_POSTGRES=true.
 */
@Injectable()
export class InMemoryAuditLedgerRepository implements IAuditLedgerRepository {
  private readonly entries: AuditLedgerEntry[] = [];

  constructor(private readonly now: () => Date = () => new Date()) {}

  async append(input: AppendAuditEntryInput): Promise<AuditLedgerEntry> {
    const previous = this.entries[this.entries.length - 1];
    const link = {
      id_auditoria: uuidv7(),
      secuencia: (previous?.secuencia ?? 0) + 1,
      tabla: input.tabla,
      operacion: input.operacion,
      registro_id: input.registro_id ?? null,
      usuario_id: input.usuario_id ?? null,
      ip_origen: input.ip_origen ?? null,
      user_agent: input.user_agent ?? null,
      fecha_hora_utc: toMicrosecondIso(this.now()),
      datos_anteriores_canonico: input.datos_anteriores
        ? JSON.stringify(input.datos_anteriores)
        : null,
      datos_nuevos_canonico: input.datos_nuevos
        ? JSON.stringify(input.datos_nuevos)
        : null,
      hash_sha256_anterior: previous?.hash_sha256_actual ?? GENESIS_HASH,
    };
    const entry: AuditLedgerEntry = {
      ...link,
      hash_sha256_actual: computeLinkHash(link),
    };
    this.entries.push(entry);
    return { ...entry };
  }

  async readChain(
    desdeSecuencia: number,
    limite: number,
  ): Promise<AuditLedgerEntry[]> {
    return this.entries
      .filter((e) => e.secuencia >= desdeSecuencia)
      .slice(0, limite)
      .map((e) => ({ ...e }));
  }

  async findEntries(filter: AuditEntryFilter): Promise<AuditLedgerEntry[]> {
    return this.entries
      .filter((e) => {
        const at = new Date(e.fecha_hora_utc).getTime();
        return (
          (!filter.desde || at >= filter.desde.getTime()) &&
          (!filter.hasta || at <= filter.hasta.getTime()) &&
          (!filter.tabla || e.tabla === filter.tabla) &&
          (!filter.registro_id || e.registro_id === filter.registro_id)
        );
      })
      .slice(0, filter.limite)
      .map((e) => ({ ...e }));
  }

  async verifyInEngine(): Promise<ChainVerificationResult | null> {
    return null;
  }

  /** Solo pruebas: simula una manipulación directa saltándose el WORM. */
  tamperForTesting(
    secuencia: number,
    patch: Partial<AuditLedgerEntry>,
  ): void {
    const index = this.entries.findIndex((e) => e.secuencia === secuencia);
    if (index >= 0) {
      this.entries[index] = { ...this.entries[index], ...patch };
    }
  }

  /** Solo pruebas: simula el borrado de un eslabón. */
  removeForTesting(secuencia: number): void {
    const index = this.entries.findIndex((e) => e.secuencia === secuencia);
    if (index >= 0) {
      this.entries.splice(index, 1);
    }
  }
}
