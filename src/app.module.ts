import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { envValidationSchema } from "@config/env.validation";

// Módulo Transversal Criptográfico (ADR-002)
import { CryptoModule } from "@common/crypto/crypto.module";
// Identidad de la petición hacia la sesión de PostgreSQL (RLS, Issue #19)
import { DbSessionContextInterceptor } from "@common/database/db-session-context.interceptor";
// Rate limiting por usuario / IP (Issue #19)
import { SecurityHardeningModule } from "@common/security/security-hardening.module";

// Módulos de Dominio (Sprints 1 al 4)
import { AuthModule } from "./modules/auth/auth.module";
import { StudentsModule } from "./modules/students/students.module";
import { SchoolsModule } from "./modules/schools/schools.module";
import { TransportCompaniesModule } from "./modules/transport-companies/transport-companies.module";
import { RoutesModule } from "./modules/routes/routes.module";
import { TripsModule } from "./modules/trips/trips.module";
import { CustodyModule } from "./modules/custody/custody.module";
import { AttendanceModule } from "./modules/attendance/attendance.module";
import { PassengersModule } from "./modules/passengers/passengers.module";
import { TelemetryModule } from "./modules/telemetry/telemetry.module";
import { GeoMonitoringModule } from "./modules/geo-monitoring/geo-monitoring.module";
import { TrackingModule } from "./modules/tracking/tracking.module";
import { RealtimeModule } from "./modules/realtime/realtime.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { OfflineModule } from "./modules/offline/offline.module";
import { AuditModule } from "./modules/audit/audit.module";
import { BillingModule } from "./modules/billing/billing.module";
import { DevSeedModule } from "./modules/dev-seed/dev-seed.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envValidationSchema,
      validationOptions: {
        abortEarly: false,
      },
    }),
    CryptoModule,
    // Sprint 1
    AuthModule,
    // Después de AuthModule: el throttler corre tras autenticar y limita por usuario.
    SecurityHardeningModule,
    StudentsModule,
    SchoolsModule,
    TransportCompaniesModule,
    // Sprint 2
    RoutesModule,
    TripsModule,
    CustodyModule,
    AttendanceModule,
    // Sprint 3
    PassengersModule,
    TelemetryModule,
    GeoMonitoringModule,
    TrackingModule,
    RealtimeModule,
    NotificationsModule,
    // Sprint 4
    OfflineModule,
    AuditModule,
    BillingModule,
    // Datos de prueba (solo desarrollo, DEV_SEED_DATA=true)
    DevSeedModule,
  ],
  providers: [
    // Usuario, IP, User-Agent y roles de cada petición hacia la sesión de BD
    // (bitácora forense #17 y políticas RLS #19)
    { provide: APP_INTERCEPTOR, useClass: DbSessionContextInterceptor },
  ],
})
export class AppModule {}
