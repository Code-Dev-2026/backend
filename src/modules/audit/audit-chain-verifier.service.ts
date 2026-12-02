import { Inject, Injectable } from "@nestjs/common";
import { computeLinkHash, GENESIS_HASH } from "./domain/audit-chain";
import {
  AUDIT_LEDGER_REPOSITORY,
  IAuditLedgerRepository,
} from "./domain/audit-ledger.port";
import { ChainVerificationResult } from "./domain/audit-ledger.types";

const PAGE_SIZE = 1000;

export interface DualVerificationResult {
  /** Recalculo independiente en la aplicación (Node.js `crypto`). */
  aplicacion: ChainVerificationResult;
  /** `fn_verificar_integridad_bitacora` en PostgreSQL; `null` sin motor SQL. */
  motor_sql: ChainVerificationResult | null;
  /** Íntegra solo si ambas verificaciones coinciden en que lo es. */
  cadena_integra: boolean;
}

/**
 * SRP (Issue #17): recalcula y contrasta los eslabones de la bitácora. No formatea
 * reportes ni registra eventos. Recorre la cadena en páginas para no cargarla entera.
 */
@Injectable()
export class AuditChainVerifier {
  constructor(
    @Inject(AUDIT_LEDGER_REPOSITORY)
    private readonly ledger: IAuditLedgerRepository,
  ) {}

  async verify(limite: number): Promise<DualVerificationResult> {
    const [aplicacion, motor_sql] = await Promise.all([
      this.recompute(limite),
      this.ledger.verifyInEngine(limite),
    ]);
    return {
      aplicacion,
      motor_sql,
      cadena_integra:
        aplicacion.cadena_integra && (motor_sql?.cadena_integra ?? true),
    };
  }

  /** Recorre hasta `limite` eslabones comprobando secuencia, enlace y hash. */
  async recompute(limite: number): Promise<ChainVerificationResult> {
    let expectedPrevious = GENESIS_HASH;
    let expectedSequence = 1;
    let verified = 0;

    while (verified < limite) {
      const page = await this.ledger.readChain(
        expectedSequence,
        Math.min(PAGE_SIZE, limite - verified),
      );
      if (page.length === 0) {
        break;
      }

      for (const entry of page) {
        verified += 1;
        if (entry.secuencia !== expectedSequence) {
          return this.failure(
            verified,
            entry.secuencia,
            `Salto de secuencia. Esperada: ${expectedSequence}, Hallada: ${entry.secuencia}`,
          );
        }
        if (entry.hash_sha256_anterior !== expectedPrevious) {
          return this.failure(
            verified,
            entry.secuencia,
            `Ruptura de enlace hash previo. Esperado: ${expectedPrevious}, Hallado: ${entry.hash_sha256_anterior}`,
          );
        }
        const recalculated = computeLinkHash(entry);
        if (recalculated !== entry.hash_sha256_actual) {
          return this.failure(
            verified,
            entry.secuencia,
            `Hash manipulado o corrupto en secuencia ${entry.secuencia}. Calculado: ${recalculated}, Almacenado: ${entry.hash_sha256_actual}`,
          );
        }
        expectedPrevious = entry.hash_sha256_actual;
        expectedSequence += 1;
      }
    }

    return {
      total_verificados: verified,
      cadena_integra: true,
      secuencia_fallo: null,
      motivo_fallo: "Cadena criptografica integra sin alteraciones",
      ultimo_hash: verified > 0 ? expectedPrevious : null,
    };
  }

  private failure(
    total: number,
    secuencia: number,
    motivo: string,
  ): ChainVerificationResult {
    return {
      total_verificados: total,
      cadena_integra: false,
      secuencia_fallo: secuencia,
      motivo_fallo: motivo,
      ultimo_hash: null,
    };
  }
}
