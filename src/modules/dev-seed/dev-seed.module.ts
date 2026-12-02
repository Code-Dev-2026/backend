import { Module } from "@nestjs/common";
import { AttendanceModule } from "../attendance/attendance.module";
import { AuthModule } from "../auth/auth.module";
import { BillingModule } from "../billing/billing.module";
import { CustodyModule } from "../custody/custody.module";
import { OfflineModule } from "../offline/offline.module";
import { PassengersModule } from "../passengers/passengers.module";
import { RoutesModule } from "../routes/routes.module";
import { StudentsModule } from "../students/students.module";
import { DemoScenario } from "./demo-scenario";
import { DevDataSeeder } from "./dev-data.seeder";

/** Datos de prueba para desarrollo (inactivo en producción). */
@Module({
  imports: [
    AuthModule,
    StudentsModule,
    RoutesModule,
    CustodyModule,
    AttendanceModule,
    PassengersModule,
    OfflineModule,
    BillingModule,
  ],
  providers: [DemoScenario, DevDataSeeder],
  exports: [DemoScenario],
})
export class DevSeedModule {}
