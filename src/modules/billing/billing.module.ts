import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditModule } from "../audit/audit.module";
import { BillingController } from "./billing.controller";
import { BILLING_CLOCK, BillingService } from "./billing.service";
import { BILLING_REPOSITORY } from "./domain/billing-repository.port";
import { InMemoryBillingRepository } from "./infrastructure/in-memory-billing.repository";
import { PostgresBillingRepository } from "./infrastructure/postgres-billing.repository";

/**
 * Subdominio financiero aislado (Issue #18). Solo depende de la bitácora forense.
 * Ningún módulo logístico lo importa (RN-01, verificado por pruebas de arquitectura).
 * Con BILLING_USE_POSTGRES=true usa el rol dedicado `app_user_billing`.
 */
@Module({
  imports: [AuditModule],
  controllers: [BillingController],
  providers: [
    {
      provide: BILLING_REPOSITORY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<string>("BILLING_USE_POSTGRES") === "true"
          ? PostgresBillingRepository.fromConfig({
              host: config.get<string>("DB_HOST", "localhost"),
              port: config.get<number>("DB_PORT", 5432),
              database: config.get<string>("DB_NAME", "camino_seguro_db"),
              user: config.get<string>("BILLING_DB_USER", "app_user_billing"),
              password: config.get<string>("BILLING_DB_PASSWORD"),
            })
          : new InMemoryBillingRepository(),
    },
    { provide: BILLING_CLOCK, useValue: () => new Date() },
    BillingService,
  ],
  // Solo para los datos de prueba (DevSeedModule); ningún módulo logístico lo importa.
  exports: [BillingService],
})
export class BillingModule {}
