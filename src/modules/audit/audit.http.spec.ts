import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { CryptoModule } from "@common/crypto/crypto.module";
import { DbSessionContextInterceptor } from "@common/database/db-session-context.interceptor";
import { AllExceptionsFilter } from "@common/filters/all-exceptions.filter";
import { TransformInterceptor } from "@common/interceptors/transform.interceptor";
import { AuthModule } from "../auth/auth.module";
import { TokenService } from "../auth/token.service";
import { AuditReportGenerator } from "./audit-report-generator.service";
import { AuditModule } from "./audit.module";
import { AuditService } from "./audit.service";
import { AUDIT_LEDGER_REPOSITORY } from "./domain/audit-ledger.port";
import { InMemoryAuditLedgerRepository } from "./infrastructure/in-memory-audit-ledger.repository";
import { EvidenceSigner } from "./infrastructure/evidence-signer";

const COORDINADORA = "018e38d9-3f00-7200-a000-000000001701";
const MONITORA = "018e38d9-3f00-7200-a000-000000001702";
const STUDENT = "018e38d9-3f00-7200-a000-000000001703";

const binaryParser = (
  res: request.Response,
  cb: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe("Auditoría forense — /admin/auditoria (Integración HTTP Issue #17)", () => {
  let app: INestApplication;
  let tokens: TokenService;
  let ledger: InMemoryAuditLedgerRepository;
  let audit: AuditService;
  let coordinadoraMfa: string;

  const token = (roles: string[], id: string, mfa: boolean) =>
    tokens
      .signAccessToken({ id_usuario: id, email: `${id}@test.co`, roles }, mfa)
      .then((t) => `Bearer ${t}`);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              JWT_SECRET: "secreto-propio-de-prueba-0123456789-abcdef",
              NODE_ENV: "test",
              AUDIT_USE_POSTGRES: "false",
            }),
          ],
        }),
        CryptoModule,
        AuthModule,
        AuditModule,
      ],
      providers: [
        { provide: APP_INTERCEPTOR, useClass: DbSessionContextInterceptor },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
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

    tokens = moduleRef.get(TokenService);
    ledger = moduleRef.get(AUDIT_LEDGER_REPOSITORY);
    audit = moduleRef.get(AuditService);
    coordinadoraMfa = await token(["COORDINADORA_CONVIVENCIA"], COORDINADORA, true);

    for (let i = 0; i < 25; i += 1) {
      await audit.logCriticalEvent({
        tipo_evento: "CUSTODY_TRANSITION",
        id_estudiante: STUDENT,
        payload: { paso: i },
      });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  describe("control de acceso", () => {
    it("401 sin token", async () => {
      await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad")
        .expect(401);
    });

    it("403 para roles operativos (MONITORA)", async () => {
      await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad")
        .set("Authorization", await token(["MONITORA"], MONITORA, false))
        .expect(403);
    });

    it("401 a la coordinadora sin segundo factor (MFA obligatorio)", async () => {
      await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad")
        .set(
          "Authorization",
          await token(["COORDINADORA_CONVIVENCIA"], COORDINADORA, false),
        )
        .expect(401);
    });

    it("se retiró POST /audit/event: nadie puede fabricar eslabones desde la API", async () => {
      await request(app.getHttpServer())
        .post("/audit/event")
        .set("Authorization", coordinadoraMfa)
        .send({ tipo_evento: "FALSO", payload: {} })
        .expect(404);
    });
  });

  describe("GET /admin/auditoria/verificar-integridad", () => {
    it("emite constancia JSON firmada con la cadena íntegra", async () => {
      const res = await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad?limite=500")
        .set("Authorization", coordinadoraMfa)
        .set("User-Agent", "perito-http/1.0")
        .expect(200);

      const cert = res.body.data;
      expect(cert).toMatchObject({
        tipo: "CONSTANCIA_INTEGRIDAD_BITACORA",
        emitido_por: COORDINADORA,
        limite_solicitado: 500,
        verificacion: { cadena_integra: true, motor_sql: null },
      });
      expect(cert.verificacion.aplicacion.total_verificados).toBeGreaterThanOrEqual(25);
      expect(AuditReportGenerator.digestOf(cert)).toBe(cert.resumen_criptografico);
      expect(EvidenceSigner.verify(cert.resumen_criptografico, cert.firma)).toBe(true);
    });

    it("la emisión queda en la bitácora con actor, IP y User-Agent de la petición", async () => {
      await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad")
        .set("Authorization", coordinadoraMfa)
        .set("User-Agent", "perito-http/2.0")
        .expect(200);

      const chain = await ledger.readChain(1, 10_000);
      const last = chain[chain.length - 1];
      expect(last.usuario_id).toBe(COORDINADORA);
      expect(last.user_agent).toBe("perito-http/2.0");
      expect(last.ip_origen).toMatch(/^(127\.0\.0\.1|::1)$/);
      expect(JSON.parse(last.datos_nuevos_canonico ?? "{}")).toMatchObject({
        tipo_evento: "EVIDENCIA_FORENSE_EMITIDA",
        payload: { clase_evidencia: "CONSTANCIA_INTEGRIDAD_BITACORA" },
      });
    });

    it("entrega la constancia en PDF sin envoltorio JSON", async () => {
      const res = await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad?formato=pdf")
        .set("Authorization", coordinadoraMfa)
        .buffer(true)
        .parse(binaryParser)
        .expect(200);

      expect(res.headers["content-type"]).toContain("application/pdf");
      expect(res.headers["content-disposition"]).toMatch(
        /attachment; filename="constancia-integridad-[0-9a-f]{12}\.pdf"/,
      );
      const pdf = (res.body as Buffer).toString("latin1");
      expect(pdf.startsWith("%PDF-1.4")).toBe(true);
      expect(pdf).toContain("CADENA INTEGRA");
    });

    it("informa la cadena comprometida si alguien altera un eslabón", async () => {
      ledger.tamperForTesting(10, { datos_nuevos_canonico: '{"alterado":true}' });

      const res = await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad")
        .set("Authorization", coordinadoraMfa)
        .expect(200);

      expect(res.body.data.verificacion).toMatchObject({
        cadena_integra: false,
        aplicacion: { secuencia_fallo: 10 },
      });
    });

    it("400 ante parámetros inválidos", async () => {
      await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad?limite=0")
        .set("Authorization", coordinadoraMfa)
        .expect(400);
      await request(app.getHttpServer())
        .get("/admin/auditoria/verificar-integridad?formato=xml")
        .set("Authorization", coordinadoraMfa)
        .expect(400);
    });
  });

  describe("GET /admin/auditoria/reporte-probatorio", () => {
    it("reporte JSON filtrado por registro con firma verificable", async () => {
      const res = await request(app.getHttpServer())
        .get(
          `/admin/auditoria/reporte-probatorio?formato=json&registro_id=${STUDENT}&limite=5`,
        )
        .set("Authorization", coordinadoraMfa)
        .expect(200);

      const report = res.body.data;
      expect(report.tipo).toBe("REPORTE_PROBATORIO_BITACORA");
      expect(report.total_entradas).toBe(5);
      expect(report.entradas.every((e: { registro_id: string }) => e.registro_id === STUDENT)).toBe(true);
      expect(report.filtros).toMatchObject({ registro_id: STUDENT, limite: 5 });
      expect(EvidenceSigner.verify(report.resumen_criptografico, report.firma)).toBe(true);
    });

    it("PDF por defecto", async () => {
      const res = await request(app.getHttpServer())
        .get("/admin/auditoria/reporte-probatorio?tabla=evento_aplicacion&limite=3")
        .set("Authorization", coordinadoraMfa)
        .buffer(true)
        .parse(binaryParser)
        .expect(200);
      expect(res.headers["content-type"]).toContain("application/pdf");
      expect((res.body as Buffer).toString("latin1")).toContain("REPORTE PROBATORIO");
    });

    it("400 con rango de fechas invertido o tabla con caracteres no permitidos", async () => {
      await request(app.getHttpServer())
        .get(
          "/admin/auditoria/reporte-probatorio?desde=2026-12-02T00:00:00Z&hasta=2026-12-01T00:00:00Z",
        )
        .set("Authorization", coordinadoraMfa)
        .expect(400);
      await request(app.getHttpServer())
        .get("/admin/auditoria/reporte-probatorio?tabla=x';DROP")
        .set("Authorization", coordinadoraMfa)
        .expect(400);
    });
  });
});
