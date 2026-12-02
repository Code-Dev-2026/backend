import { INestApplication } from "@nestjs/common";
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from "@nestjs/swagger";
import { DemoScenario } from "./modules/dev-seed/demo-scenario";

/**
 * Construye el documento OpenAPI. Debe llamarse después de `app.init()`
 * para que los ejemplos apunten a los datos de prueba ya cargados
 * (DemoScenario sustituye los IDs de referencia por los IDs reales).
 */
export function buildSwaggerDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle("Backend API Core")
    .setDescription(
      "Servicio base API en NestJS con arquitectura limpia.\n\n" +
        "**Probar:** `POST /auth/login` → código al correo → `POST /auth/verify-otp` → " +
        "pegar el `accessToken` en **Authorize**. Con `DEV_SEED_DATA=true` los ejemplos " +
        "ya apuntan a datos de prueba existentes: basta con *Try it out → Execute*.",
    )
    .setVersion("1.0.0")
    // Botón "Authorize": pegar el accessToken obtenido en /auth/verify-otp
    .addBearerAuth({
      type: "http",
      scheme: "bearer",
      bearerFormat: "JWT",
      description: "Access Token entregado por POST /auth/verify-otp",
    })
    .build();

  const document = SwaggerModule.createDocument(app, config);
  try {
    return app.get(DemoScenario, { strict: false }).applyTo(document);
  } catch {
    return document;
  }
}
