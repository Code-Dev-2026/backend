import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RoutesModule } from "../routes/routes.module";
import { StudentsModule } from "../students/students.module";
import { DevDataSeeder } from "./dev-data.seeder";

/** Datos de prueba para desarrollo (inactivo en producción). */
@Module({
  imports: [AuthModule, StudentsModule, RoutesModule],
  providers: [DevDataSeeder],
})
export class DevSeedModule {}
