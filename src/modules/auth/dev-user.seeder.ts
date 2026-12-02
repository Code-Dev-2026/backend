import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { UsersService } from "./users.service";

interface SeedUser {
  email: string;
  password: string;
  rol: string;
}

/**
 * Parsea DEV_SEED_EXTRA_USERS: usuarios separados por ";" y cada uno con
 * el formato correo|contraseña|ROL (el rol es opcional, por defecto RECTORIA).
 */
export function parseExtraUsers(raw: string | undefined): SeedUser[] {
  if (!raw) return [];
  return raw
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [email, password, rol] = entry.split("|").map((p) => p.trim());
      return { email, password, rol: rol || "RECTORIA" };
    })
    .filter((u) => u.email && u.password);
}

/**
 * Crea usuarios de prueba al arrancar, SOLO fuera de producción:
 * - el principal (DEV_SEED_USER_EMAIL / _PASSWORD / _ROLE), y
 * - los adicionales de DEV_SEED_EXTRA_USERS.
 * Permite probar el login con OTP por correo mientras los usuarios viven en
 * memoria.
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

    const seeds: SeedUser[] = [];
    const email = this.config.get<string>("DEV_SEED_USER_EMAIL");
    const password = this.config.get<string>("DEV_SEED_USER_PASSWORD");
    if (email && password) {
      const rol = this.config.get<string>("DEV_SEED_USER_ROLE") || "RECTORIA";
      seeds.push({ email, password, rol });
    }
    seeds.push(...parseExtraUsers(this.config.get<string>("DEV_SEED_EXTRA_USERS")));

    for (const seed of seeds) {
      try {
        await this.users.create(seed);
        this.logger.warn(
          `Usuario de prueba (solo desarrollo) creado: ${seed.email} [${seed.rol}]`,
        );
      } catch (error) {
        this.logger.error(
          `No se pudo crear el usuario de prueba ${seed.email}: ${(error as Error).message}`,
        );
      }
    }
  }
}
