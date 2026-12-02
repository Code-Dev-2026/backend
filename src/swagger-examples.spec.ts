import * as fs from "fs";
import * as path from "path";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { AllExceptionsFilter } from "@common/filters/all-exceptions.filter";
import { TransformInterceptor } from "@common/interceptors/transform.interceptor";
import { AppModule } from "./app.module";
import { MailerService } from "./modules/mailer/mailer.service";
import { buildSwaggerDocument } from "./swagger";

type Schema = Record<string, any>;

const ROLE_ALIASES = [
  "coordinacion",
  "rectoria",
  "gerencia",
  "operaciones",
  "cartera",
  "monitora",
  "conductor",
  "acudiente",
];
const SAMPLE_CSV = path.join(__dirname, "..", "docs", "demo", "matriculas-ejemplo.csv");

/**
 * Reproduce "Try it out → Execute" de Swagger en TODOS los endpoints, con los
 * datos de prueba cargados (DEV_SEED_DATA): arma cada petición solo con los
 * ejemplos del documento OpenAPI (igual que Swagger UI: ejemplo, o primer
 * valor del enum, o "string"/0/true) y exige que ninguna falle (< 400).
 *
 * Si un DTO o un parámetro cambia y su ejemplo deja de funcionar, esta
 * prueba lo detecta.
 */
describe("Ejemplos de Swagger (Try it out → Execute)", () => {
  let app: INestApplication;
  let doc: Schema;
  let seedEmail = "";
  let seedPassword = "";
  const otpCodes: string[] = [];

  beforeAll(async () => {
    process.env.DEV_SEED_DATA = "true";
    process.env.DEV_SEED_USER_EMAIL ??= "demo@sanbenito.edu.co";
    process.env.DEV_SEED_USER_PASSWORD ??= "ContrasenaSegura2026";
    process.env.DEV_SEED_USER_ROLE ??= "COORDINADORA_CONVIVENCIA";

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailerService)
      .useValue({
        sendOtpCode: async (_to: string, code: string) => otpCodes.push(code),
        send: async () => undefined,
      })
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();
    doc = buildSwaggerDocument(app);

    const config = app.get(ConfigService);
    seedEmail = config.get<string>("DEV_SEED_USER_EMAIL")!;
    seedPassword = config.get<string>("DEV_SEED_USER_PASSWORD")!;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  const deref = (s: Schema): Schema =>
    s?.$ref ? doc.components.schemas[s.$ref.split("/").pop()] : s;

  /** Mismo criterio que Swagger UI para generar el cuerpo de ejemplo. */
  function sample(input: Schema): unknown {
    const s = deref(input);
    if (!s) return undefined;
    if (s.example !== undefined) return s.example;
    if (s.allOf) return sample(s.allOf[0]);
    if (s.oneOf) return sample(s.oneOf[0]);
    if (s.enum) return s.default ?? s.enum[0];
    if (s.type === "array") return [sample(s.items ?? {})];
    if (s.type === "object" || s.properties) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries<Schema>(s.properties ?? {})) {
        out[k] = v.example !== undefined ? v.example : sample(v);
      }
      return out;
    }
    if (s.type === "string") {
      if (s.format === "uuid") return "3fa85f64-5717-4562-b3fc-2c963f66afa6";
      if (s.format === "date-time") return new Date().toISOString();
      return "string";
    }
    if (s.type === "integer" || s.type === "number") return s.default ?? 0;
    if (s.type === "boolean") return s.default ?? true;
    return undefined;
  }

  async function accessToken(email: string): Promise<string> {
    const login = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email, password: seedPassword });
    const verify = await request(app.getHttpServer())
      .post("/api/v1/auth/verify-otp")
      .send({ mfaToken: login.body?.data?.mfaToken, code: otpCodes.at(-1) });
    return verify.body?.data?.accessToken;
  }

  it("cada endpoint responde sin error con su ejemplo y los datos de prueba", async () => {
    const [local, domain] = seedEmail.split("@");
    const tokens: Array<[string, string]> = [["principal", await accessToken(seedEmail)]];
    for (const alias of ROLE_ALIASES) {
      tokens.push([alias, await accessToken(`${local}+${alias}@${domain}`)]);
    }
    expect(tokens.every(([, t]) => typeof t === "string")).toBe(true);

    const results: string[] = [];
    const failures: string[] = [];

    for (const [route, operations] of Object.entries<Schema>(doc.paths)) {
      if (/\/auth\/(login|verify-otp|refresh)$/.test(route)) continue;

      for (const [method, op] of Object.entries<Schema>(operations)) {
        let url = route;
        const query: Record<string, unknown> = {};
        for (const p of op.parameters ?? []) {
          const ex = p.example ?? p.schema?.example;
          if (p.in === "path") url = url.replace(`{${p.name}}`, String(ex ?? `{${p.name}}`));
          if (p.in === "query" && ex !== undefined) query[p.name] = ex;
        }
        const content = op.requestBody?.content ?? {};
        const json = content["application/json"]?.schema;
        const multipart = content["multipart/form-data"]?.schema;

        const execute = (token: string) => {
          let req = (request(app.getHttpServer()) as any)[method](url)
            .query(query)
            .set("Authorization", `Bearer ${token}`);
          if (multipart) {
            req = req.attach("file", SAMPLE_CSV);
            for (const [k, v] of Object.entries<Schema>(deref(multipart).properties ?? {})) {
              if (v.format !== "binary") req = req.field(k, String(sample(v)));
            }
            return req;
          }
          return json ? req.send(sample(json)) : req;
        };

        // Como en Swagger: se prueba con la cuenta principal y, si el rol no
        // alcanza (403), con la cuenta del rol que corresponde.
        let res = await execute(tokens[0][1]);
        let who = tokens[0][0];
        for (const [alias, token] of tokens.slice(1)) {
          if (res.status !== 403) break;
          res = await execute(token);
          who = alias;
        }

        const line = `${res.status} [${who}] ${method.toUpperCase()} ${route}`;
        results.push(line);
        if (res.status >= 400) {
          failures.push(`${line} → ${JSON.stringify(res.body?.message ?? res.body)}`);
        }
      }
    }

    if (process.env.SWAGGER_EXAMPLES_REPORT) {
      fs.writeFileSync(process.env.SWAGGER_EXAMPLES_REPORT, results.join("\n"));
    }
    expect(failures).toEqual([]);
  }, 600_000);
});
