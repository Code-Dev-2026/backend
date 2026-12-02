import { NestFactory } from "@nestjs/core";
import { ValidationPipe, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SwaggerModule } from "@nestjs/swagger";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { buildSwaggerDocument } from "./swagger";
import { AllExceptionsFilter } from "@common/filters/all-exceptions.filter";
import { LoggingInterceptor } from "@common/interceptors/logging.interceptor";
import { TransformInterceptor } from "@common/interceptors/transform.interceptor";
import { SanitizingLogger } from "@common/security/sanitizing-logger";
import {
  applyHttpHardening,
  parseAllowedOrigins,
} from "@common/security/http-hardening";

async function bootstrap() {
  const logger = new Logger("Bootstrap");
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  // Todos los logs (propios y de Nest) pasan por el sanitizador de PII
  app.useLogger(new SanitizingLogger());

  const configService = app.get(ConfigService);
  const port = configService.get<number>("PORT", 3000);
  const apiPrefix = configService.get<string>("API_PREFIX", "api/v1");
  const nodeEnv = configService.get<string>("NODE_ENV", "development");

  const swaggerEnabled =
    (configService.get<string>("SWAGGER_ENABLED") ??
      (nodeEnv === "production" ? "false" : "true")) === "true";

  // 1-2. Hardening HTTP (Issue #19): Helmet/CSP, CORS por lista blanca, sin
  // x-powered-by, límites de cuerpo y proxy de confianza explícito.
  applyHttpHardening(app, {
    apiPrefix,
    allowedOrigins: parseAllowedOrigins(
      configService.get<string>(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost:3000,http://localhost:5173",
      ),
    ),
    trustProxy: Number(configService.get<number>("TRUST_PROXY", 0)),
    bodyLimit: configService.get<string>("HTTP_BODY_LIMIT", "100kb"),
    swaggerEnabled,
  });

  // 3. Prefijo Global de Rutas
  app.setGlobalPrefix(apiPrefix);

  // 4. Pipes de Validación Globales
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // 5. Filtro Global de Excepciones
  app.useGlobalFilters(new AllExceptionsFilter());

  // 6. Interceptores Globales
  app.useGlobalInterceptors(
    new LoggingInterceptor(),
    new TransformInterceptor(),
  );

  // 7. Documentación OpenAPI / Swagger (desactivada por defecto en producción).
  // El documento se genera en la primera visita (fábrica perezosa), cuando los
  // datos de prueba (DEV_SEED_DATA) ya están cargados, para que los ejemplos
  // apunten a ellos.
  if (swaggerEnabled) {
    let document: ReturnType<typeof buildSwaggerDocument> | undefined;
    SwaggerModule.setup(`${apiPrefix}/docs`, app, () => (document ??= buildSwaggerDocument(app)), {
      swaggerOptions: {
        persistAuthorization: true,
        docExpansion: "none",
        filter: true,
      },
    });
  }

  await app.listen(port);
  logger.log(
    `🚀 Servidor backend iniciado en el puerto ${port} [Ambiente: ${nodeEnv}]`,
  );
  if (swaggerEnabled) {
    logger.log(
      `📚 Documentación Swagger activa en: http://localhost:${port}/${apiPrefix}/docs`,
    );
  }
}

void bootstrap();
