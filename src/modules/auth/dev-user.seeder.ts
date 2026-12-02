import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { UsersService } from "./users.service";

/**
 * Crea un usuario de prueba al arrancar, SOLO fuera de producción y solo si
 * DEV_SEED_USER_EMAIL y DEV_SEED_USER_PASSWORD están definidos en el entorno.
 * Permite probar el login con OTP por correo mientras los usuarios viven en
 * memoria (no hay endpoint de registro).
 */
@Injectable()
export class DevUserSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(DevUserSeeder.name);

  constructor(
    private readonly config: ConfigService,
    private readonly users: UsersService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>("NODE_ENV") === "production") return;

    const email = this.config.get<string>("DEV_SEED_USER_EMAIL");
    const password = this.config.get<string>("DEV_SEED_USER_PASSWORD");
    if (!email || !password) return;

    const rol = this.config.get<string>("DEV_SEED_USER_ROLE") ?? "RECTORIA";
    try {
      await this.users.create({ email, password, rol });
      this.logger.warn(`Usuario de prueba (solo desarrollo) creado: ${email} [${rol}]`);
    } catch (error) {
      this.logger.error(
        `No se pudo crear el usuario de prueba: ${(error as Error).message}`,
      );
    }
  }
}
