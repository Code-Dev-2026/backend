import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditChainVerifier } from "./audit-chain-verifier.service";
import { AuditIntegrityVerificationJob } from "./audit-integrity-verification.job";
import { AuditReportGenerator } from "./audit-report-generator.service";
import { AuditController } from "./audit.controller";
import { AuditService } from "./audit.service";
import { AUDIT_LEDGER_REPOSITORY } from "./domain/audit-ledger.port";
import {
  FORENSIC_CLOCK,
  ForensicEvidenceService,
} from "./forensic-evidence.service";
import { EvidenceSigner } from "./infrastructure/evidence-signer";
import { InMemoryAuditLedgerRepository } from "./infrastructure/in-memory-audit-ledger.repository";
import { PostgresAuditLedgerRepository } from "./infrastructure/postgres-audit-ledger.repository";

/**
 * Bitácora forense encadenada SHA-256 con inmutabilidad WORM (Issue #17).
 * Con AUDIT_USE_POSTGRES=true escribe en `bitacora_auditoria` (V008 + V020).
 */
@Module({
  controllers: [AuditController],
  providers: [
    {
      provide: AUDIT_LEDGER_REPOSITORY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<string>("AUDIT_USE_POSTGRES") === "true"
          ? PostgresAuditLedgerRepository.fromConfig({
              host: config.get<string>("DB_HOST", "localhost"),
              port: config.get<number>("DB_PORT", 5432),
              database: config.get<string>("DB_NAME", "camino_seguro_db"),
              user: config.get<string>("DB_USER", "app_user"),
              password: config.get<string>("DB_PASSWORD"),
            })
          : new InMemoryAuditLedgerRepository(),
    },
    { provide: FORENSIC_CLOCK, useValue: () => new Date() },
    AuditService,
    AuditChainVerifier,
    EvidenceSigner,
    AuditReportGenerator,
    ForensicEvidenceService,
    AuditIntegrityVerificationJob,
  ],
  exports: [AuditService],
})
export class AuditModule {}
