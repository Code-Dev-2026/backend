import {
  Body,
  Controller,
  Get,
  INestApplication,
  Post,
  ValidationPipe,
} from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { CryptoModule } from "@common/crypto/crypto.module";
import { Public } from "@common/decorators/public.decorator";
import { AllExceptionsFilter } from "@common/filters/all-exceptions.filter";
import { AuthModule } from "../../modules/auth/auth.module";
import { TokenService } from "../../modules/auth/token.service";
import { BillingModule } from "../../modules/billing/billing.module";
import { StudentsModule } from "../../modules/students/students.module";
import { applyHttpHardening } from "./http-hardening";
import { SecurityHardeningModule } from "./security-hardening.module";

@Controller("eco")
class EchoController {
  @Public()
  @Get()
  ping() {
    return { ok: true };
  }

  @Post()
  echo(@Body() body: unknown) {
    return { size: JSON.stringify(body).length };
  }
}

const uuid = (n: number) => `018e38d9-3f00-7200-a019-${String(n).padStart(12, "0")}`;
const ALLOWED = "https://app.caminoseguro.edu.co";

describe("Hardening HTTP y anti-IDOR (Integración HTTP Issue #19)", () => {
  let app: INestApplication;
  let tokens: TokenService;
  const envBackup = { ...process.env };

  const bearer = (roles: string[], id: string, mfa = false) =>
    tokens
      .signAccessToken({ id_usuario: id, email: `${id}@t.co`, roles }, mfa)
      .then((t) => `Bearer ${t}`);

  beforeAll(async () => {
    process.env.AUTH_RATE_LIMIT_MAX = "3";
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              JWT_SECRET: "secreto-propio-de-prueba-0123456789-abcdef",
              NODE_ENV: "test",
              RATE_LIMIT_MAX: 5,
              RATE_LIMIT_TTL_MS: 60_000,
              APP_BLIND_INDEX_HMAC_KEY: Buffer.from("http-hmac-key-32-bytes-issue-19!").toString("base64"),
              APP_ENCRYPTION_MASTER_KEY: Buffer.from("http-aes-key-32-bytes-issue-019!").toString("base64"),
            }),
          ],
        }),
        CryptoModule,
        AuthModule,
        SecurityHardeningModule,
        StudentsModule,
        BillingModule,
      ],
      controllers: [EchoController],
    }).compile();

    const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    applyHttpHardening(nest, {
      apiPrefix: "api/v1",
      allowedOrigins: [ALLOWED],
      trustProxy: 0,
      bodyLimit: "1kb",
      swaggerEnabled: true,
    });
    nest.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    nest.useGlobalFilters(new AllExceptionsFilter());
    app = await nest.init();
    tokens = moduleRef.get(TokenService);
  });

  afterAll(async () => {
    process.env = { ...envBackup };
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  describe("cabeceras de seguridad (ASVS V14.4)", () => {
    it("sin x-powered-by, CSP estricta, anti-clickjacking, HSTS, nosniff y sin caché", async () => {
      const res = await http().get("/eco").expect(200);
      expect(res.headers["x-powered-by"]).toBeUndefined();
      expect(res.headers["content-security-policy"]).toBe(
        "default-src 'none';frame-ancestors 'none';base-uri 'none';form-action 'none'",
      );
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
      expect(res.headers["referrer-policy"]).toBe("no-referrer");
      expect(res.headers["cross-origin-resource-policy"]).toBe("same-site");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["permissions-policy"]).toContain("geolocation=()");
    });

    it("la documentación Swagger recibe una CSP propia que le permite cargar", async () => {
      const res = await http().get("/api/v1/docs/").expect(404);
      expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
      expect(res.headers["x-frame-options"]).toBe("DENY");
    });
  });

  describe("CORS restrictivo", () => {
    it("el origen de la lista blanca recibe Access-Control-Allow-Origin", async () => {
      const res = await http().get("/eco").set("Origin", ALLOWED).expect(200);
      expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
    });

    it("un origen no autorizado no recibe cabeceras CORS (ni en preflight)", async () => {
      const simple = await http().get("/eco").set("Origin", "https://evil.example");
      expect(simple.headers["access-control-allow-origin"]).toBeUndefined();
      const preflight = await http()
        .options("/eco")
        .set("Origin", "https://evil.example")
        .set("Access-Control-Request-Method", "POST");
      expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();
    });
  });

  describe("límites de entrada", () => {
    it("413 si el cuerpo supera HTTP_BODY_LIMIT", async () => {
      await http()
        .post("/eco")
        .set("Authorization", await bearer(["MONITORA"], uuid(50)))
        .send({ relleno: "x".repeat(2048) })
        .expect(413);
    });

    it("inyección de operadores tipo NoSQL ({\"$gt\": \"\"}) en login → 400 por validación de tipos", async () => {
      await http()
        .post("/auth/login")
        .set("X-Forwarded-For", "203.0.113.99")
        .send({ email: { $gt: "" }, password: { $ne: null } })
        .expect(400);
    });
  });

  describe("rate limiting por usuario / IP", () => {
    it("429 al superar RATE_LIMIT_MAX; la cuota es por usuario autenticado", async () => {
      const a = await bearer(["MONITORA"], uuid(1));
      const b = await bearer(["MONITORA"], uuid(2));

      for (let i = 0; i < 5; i += 1) {
        await http().post("/eco").set("Authorization", a).send({ i }).expect(201);
      }
      const blocked = await http().post("/eco").set("Authorization", a).send({}).expect(429);
      expect(blocked.headers["retry-after"]).toBeDefined();

      // Mismo origen de red (mismo NAT del colegio), otro usuario: cuota propia.
      await http().post("/eco").set("Authorization", b).send({}).expect(201);
    });

    it("las peticiones anónimas se limitan por IP", async () => {
      // El cupo anónimo de esta IP es independiente del de los usuarios anteriores.
      const statuses: number[] = [];
      for (let i = 0; i < 7; i += 1) {
        statuses.push((await http().get("/eco")).status);
      }
      expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    });

    it("login con límite estricto contra fuerza bruta (AUTH_RATE_LIMIT_MAX)", async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        statuses.push(
          (await http().post("/auth/login").send({ email: "x@y.co", password: "incorrecta-123" })).status,
        );
      }
      expect(statuses.slice(0, 2).every((s) => s !== 429)).toBe(true);
      expect(statuses).toContain(429);
    });
  });

  describe("anti-IDOR en endpoints de estudiantes y facturas", () => {
    it("un acudiente no puede consultar expedientes de estudiantes por id", async () => {
      await http()
        .get(`/students/${uuid(900)}`)
        .set("Authorization", await bearer(["ACUDIENTE"], uuid(901)))
        .expect(403);
    });

    it("un acudiente no puede consultar el estado de cuenta ni las facturas de ningún estudiante", async () => {
      await http()
        .get(`/billing/estudiantes/${uuid(900)}/estado-cuenta`)
        .set("Authorization", await bearer(["ACUDIENTE"], uuid(902)))
        .expect(403);
    });
  });
});
