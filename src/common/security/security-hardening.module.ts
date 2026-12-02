import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { UserAwareThrottlerGuard } from "./user-aware-throttler.guard";

const DEFAULT_TTL_MS = 60_000;

/**
 * Límite estricto contra fuerza bruta para login / OTP / refresh, usado con
 * `@Throttle({ default: AUTH_THROTTLE })`. Se resuelve en cada petición desde el
 * entorno, que ConfigModule ya cargó y validó.
 */
export const AUTH_THROTTLE = {
  limit: () => Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10),
  ttl: () => Number(process.env.RATE_LIMIT_TTL_MS ?? DEFAULT_TTL_MS),
};

/**
 * Rate limiting global (Issue #19, ASVS V2.2 / V11.1): RATE_LIMIT_MAX peticiones
 * por RATE_LIMIT_TTL_MS, por usuario o por IP. Debe importarse en `AppModule`
 * **después** de `AuthModule`: así el guard corre tras la autenticación y puede
 * limitar por usuario.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          name: "default",
          ttl: Number(config.get<number>("RATE_LIMIT_TTL_MS") ?? DEFAULT_TTL_MS),
          limit: Number(config.get<number>("RATE_LIMIT_MAX") ?? 120),
        },
      ],
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: UserAwareThrottlerGuard }],
})
export class SecurityHardeningModule {}
