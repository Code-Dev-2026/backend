import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuthenticatedUser } from "@common/decorators/current-user.decorator";
import { RoleEnum } from "@common/enums/role.enum";
import { UsersService } from "../auth/users.service";
import { RoutesService } from "../routes/routes.service";
import { SAN_BENITO_SCHOOL_ID } from "../routes/domain/geo.types";
import { StudentsService } from "../students/students.service";
import { DEV_ROUTES, DEV_SEED_ROLES, DEV_STUDENTS } from "./dev-data.fixtures";

/** Empresa transportadora por defecto (TransportCompaniesService). */
export const DEV_TRANSPORT_COMPANY_ID = "018e38d9-3f00-7200-a000-000000000003";

/** Actor técnico con el que se registran los expedientes de prueba. */
const SEED_ACTOR: AuthenticatedUser = {
  id_usuario: "00000000-0000-7000-8000-00000000dev0",
  email: "seed@camino-seguro.local",
  roles: [RoleEnum.COORDINADORA_CONVIVENCIA],
  mfa_autenticado: true,
};

/**
 * Carga datos de prueba al arrancar, SOLO fuera de producción y solo con
 * DEV_SEED_DATA=true. Pasa por los servicios de aplicación (no escribe en
 * los repositorios directamente), así que se respetan las mismas reglas que
 * por HTTP: hash Argon2id, cifrado AES-256-GCM de expedientes, validación
 * GeoJSON de rutas y bitácora de auditoría.
 *
 * - Un usuario por rol. Los correos se derivan de DEV_SEED_USER_EMAIL con
 *   sub-direcciones (usuario+monitora@dominio), así en Gmail todos los OTP
 *   llegan al mismo buzón. Contraseña: DEV_SEED_USER_PASSWORD.
 * - Estudiantes del Colegio San Benito del Otún.
 * - Rutas escolares en Pereira con sus paradas.
 */
@Injectable()
export class DevDataSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(DevDataSeeder.name);

  constructor(
    private readonly config: ConfigService,
    private readonly users: UsersService,
    private readonly students: StudentsService,
    private readonly routes: RoutesService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>("NODE_ENV") === "production") return;
    if (this.config.get<string>("DEV_SEED_DATA") !== "true") return;

    const usuarios = await this.seedUsers();
    const estudiantes = await this.seedStudents();
    const { rutas, paradas } = await this.seedRoutes();

    this.logger.warn(
      `Datos de prueba (solo desarrollo): ${usuarios} usuarios, ${estudiantes} estudiantes, ${rutas} rutas, ${paradas} paradas.`,
    );
  }

  private async seedUsers(): Promise<number> {
    const base = this.config.get<string>("DEV_SEED_USER_EMAIL");
    const password = this.config.get<string>("DEV_SEED_USER_PASSWORD");
    if (!base || !password || !base.includes("@")) return 0;

    const [local, domain] = base.split("@");
    let creados = 0;
    for (const { rol, alias } of DEV_SEED_ROLES) {
      const email = `${local}+${alias}@${domain}`;
      if (await this.tryCreate(() => this.users.create({ email, password, rol }))) {
        creados++;
        this.logger.log(`Usuario de prueba: ${email} [${rol}]`);
      }
    }
    return creados;
  }

  private async seedStudents(): Promise<number> {
    let creados = 0;
    for (const student of DEV_STUDENTS) {
      const ok = await this.tryCreate(() =>
        this.students.create(
          { ...student, id_colegio: SAN_BENITO_SCHOOL_ID },
          SEED_ACTOR,
        ),
      );
      if (ok) creados++;
    }
    return creados;
  }

  private async seedRoutes(): Promise<{ rutas: number; paradas: number }> {
    let rutas = 0;
    let paradas = 0;
    for (const { paradas: stops, ...route } of DEV_ROUTES) {
      const created = await this.tryCreate(() =>
        this.routes.createRoute({
          ...route,
          id_colegio: SAN_BENITO_SCHOOL_ID,
          id_empresa: DEV_TRANSPORT_COMPANY_ID,
        }),
      );
      if (!created) continue;
      rutas++;
      for (const stop of stops) {
        if (await this.tryCreate(() => this.routes.addStop(created.id_ruta, stop))) {
          paradas++;
        }
      }
    }
    return { rutas, paradas };
  }

  /** Un dato que ya existe o es inválido no debe tumbar el arranque. */
  private async tryCreate<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (error) {
      this.logger.debug(`Dato de prueba omitido: ${(error as Error).message}`);
      return undefined;
    }
  }
}
