import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { CryptoModule } from "@common/crypto/crypto.module";
import { HashService } from "@common/crypto/hash.service";
import { TripStateEnum } from "@common/enums/trip-state.enum";
import { AllExceptionsFilter } from "@common/filters/all-exceptions.filter";
import { AttendanceModule } from "../attendance/attendance.module";
import { ATTENDANCE_REPOSITORY } from "../attendance/domain/attendance-repository.port";
import { InMemoryAttendanceRepository } from "../attendance/infrastructure/in-memory-attendance.repository";
import { AuthModule } from "../auth/auth.module";
import { TokenService } from "../auth/token.service";
import { TripsModule } from "../trips/trips.module";
import { BillingModule } from "./billing.module";
import { BILLING_CLOCK } from "./billing.service";

const uuid = (n: number) => `018e38d9-3f00-7200-a018-${String(n).padStart(12, "0")}`;

const SCHOOL = uuid(1);
const ROUTE = uuid(2);
const TRIP = uuid(3);
const STUDENT = uuid(10);
const GUARDIAN = uuid(11);
const ADMIN_CARTERA = uuid(900);
const MONITORA = uuid(901);
const QR = "QR-ISSUE18-MORA60";

describe("Facturación /billing e inmunidad operativa (Integración HTTP Issue #18)", () => {
  let app: INestApplication;
  let tokens: TokenService;
  let attendance: InMemoryAttendanceRepository;
  let now: Date;
  let adminAuth: string;

  const token = (roles: string[], id: string) =>
    tokens
      .signAccessToken({ id_usuario: id, email: `${id}@test.co`, roles }, false)
      .then((t) => `Bearer ${t}`);

  beforeAll(async () => {
    now = new Date("2027-01-05T12:00:00Z");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              JWT_SECRET: "secreto-propio-de-prueba-0123456789-abcdef",
              NODE_ENV: "test",
              BILLING_USE_POSTGRES: "false",
              ATTENDANCE_USE_POSTGRES: "false",
              CUSTODY_USE_POSTGRES: "false",
              NOTIFICATIONS_USE_POSTGRES: "false",
              CUSTODY_MORNING_JOB_ENABLED: "false",
              APP_BLIND_INDEX_HMAC_KEY: Buffer.from("http-hmac-key-32-bytes-issue-18!").toString("base64"),
              APP_ENCRYPTION_MASTER_KEY: Buffer.from("http-aes-key-32-bytes-issue-018!").toString("base64"),
            }),
          ],
        }),
        CryptoModule,
        AuthModule,
        AttendanceModule,
        TripsModule,
        BillingModule,
      ],
    })
      .overrideProvider(BILLING_CLOCK)
      .useValue(() => now)
      .compile();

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
    await app.init();

    tokens = moduleRef.get(TokenService);
    attendance = moduleRef.get(ATTENDANCE_REPOSITORY);
    adminAuth = await token(["ADMINISTRADOR_CARTERA"], ADMIN_CARTERA);

    const hash = moduleRef.get(HashService);
    attendance.registerTrip({
      id_viaje: TRIP,
      id_ruta: ROUTE,
      estado: TripStateEnum.EN_CURSO,
      jornada: "MANANA",
      capacidad_nominal: 15,
      total_a_bordo: 0,
    });
    attendance.registerStudent({
      id_estudiante: STUDENT,
      id_colegio: SCHOOL,
      activo: true,
      qr_token_hash: hash.sha256(QR),
      id_acudiente_titular: GUARDIAN,
    });
    attendance.registerRouteAssignment({
      id_estudiante: STUDENT,
      id_ruta: ROUTE,
      ciclo_horario: "AMBOS",
      activa: true,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  describe("segregación de roles (ASVS V4.1)", () => {
    it.each(["MONITORA", "CONDUCTOR", "ACUDIENTE", "COORDINADORA_CONVIVENCIA"])(
      "%s recibe 403 en /billing/*",
      async (role) => {
        const auth = await token([role], uuid(950));
        await http().get("/billing/carteras").set("Authorization", auth).expect(403);
        await http()
          .get(`/billing/estudiantes/${STUDENT}/estado-cuenta`)
          .set("Authorization", auth)
          .expect(403);
      },
    );

    it("401 sin token", async () => {
      await http().get("/billing/carteras").expect(401);
    });

    it("se retiró /billing-isolation, que exponía la cartera a cualquier usuario autenticado", async () => {
      await http()
        .get(`/billing-isolation/student/${STUDENT}/status`)
        .set("Authorization", await token(["MONITORA"], MONITORA))
        .expect(404);
    });
  });

  describe("gestión de cartera (ADMINISTRADOR_CARTERA)", () => {
    let idFactura: string;

    it("abre cartera (201) y rechaza duplicados (409)", async () => {
      const res = await http()
        .post("/billing/carteras")
        .set("Authorization", adminAuth)
        .send({ id_estudiante: STUDENT, id_acudiente_titular: GUARDIAN })
        .expect(201);
      expect(res.body).toMatchObject({ estado_cartera: "AL_DIA", dias_mora: 0 });

      const dup = await http()
        .post("/billing/carteras")
        .set("Authorization", adminAuth)
        .send({ id_estudiante: STUDENT, id_acudiente_titular: GUARDIAN })
        .expect(409);
      expect(JSON.stringify(dup.body)).toContain("CARTERA_DUPLICADA");
    });

    it("emite la factura mensual de forma idempotente", async () => {
      const body = {
        id_estudiante: STUDENT,
        periodo_mes: 1,
        periodo_anio: 2027,
        subtotal: 300000,
        fecha_vencimiento: "2027-01-10",
      };
      const first = await http().post("/billing/facturas").set("Authorization", adminAuth).send(body).expect(201);
      const second = await http().post("/billing/facturas").set("Authorization", adminAuth).send(body).expect(201);
      expect(first.body.creada).toBe(true);
      expect(second.body).toMatchObject({ creada: false, factura: { id_factura: first.body.factura.id_factura } });
      idFactura = first.body.factura.id_factura;
    });

    it("400 ante datos inválidos (descuento > subtotal, mes 13, campos extra)", async () => {
      const base = {
        id_estudiante: STUDENT,
        periodo_mes: 2,
        periodo_anio: 2027,
        subtotal: 100,
        fecha_vencimiento: "2027-02-10",
      };
      await http().post("/billing/facturas").set("Authorization", adminAuth).send({ ...base, descuento: 101 }).expect(400);
      await http().post("/billing/facturas").set("Authorization", adminAuth).send({ ...base, periodo_mes: 13 }).expect(400);
      await http().post("/billing/facturas").set("Authorization", adminAuth).send({ ...base, total: 1 }).expect(400);
    });

    it("60 días después la cartera está EN_MORA", async () => {
      now = new Date("2027-03-11T12:00:00Z");
      const res = await http()
        .get(`/billing/estudiantes/${STUDENT}/estado-cuenta`)
        .set("Authorization", adminAuth)
        .expect(200);
      expect(res.body.cartera).toMatchObject({ estado_cartera: "EN_MORA", dias_mora: 60 });
      expect(res.body.facturas[0]).toMatchObject({ estado_factura: "EMITIDA" });
    });

    it("CRITERIO DE ACEPTACIÓN: con 60 días de mora la monitora escanea y el abordaje se autoriza con normalidad, sin mensajes de cobro", async () => {
      const res = await http()
        .post("/asistencia/abordaje")
        .set("Authorization", await token(["MONITORA"], MONITORA))
        .send({
          id_viaje: TRIP,
          qr_token: QR,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(200);

      expect(JSON.stringify(res.body)).toMatch(/ABORDAJE_EXITOSO|A_BORDO_VEHICULO/);
      expect(JSON.stringify(res.body)).not.toMatch(/mora|cartera|saldo|factura|deuda|pago|cobro/i);
      const ocupacion = await attendance.getTripOccupancy(TRIP);
      expect(ocupacion?.total_a_bordo).toBe(1);
    });

    it("registra pagos: 422 si excede el saldo, 409 si la referencia se reutiliza, AL_DIA al saldar", async () => {
      const pay = (monto: number, ref: string) =>
        http()
          .post("/billing/pagos")
          .set("Authorization", adminAuth)
          .send({ id_factura: idFactura, monto, metodo_pago: "PSE", referencia_transaccion: ref });

      await pay(300000.01, "PSE-EXCEDE").expect(422);
      const ok = await pay(300000, "PSE-0300").expect(201);
      expect(ok.body.factura).toMatchObject({ estado_factura: "PAGADA" });
      await pay(300000, "PSE-0300").expect(201); // reintento idempotente
      await pay(10, "PSE-0300").expect(409);

      const cuenta = await http()
        .get(`/billing/estudiantes/${STUDENT}/estado-cuenta`)
        .set("Authorization", adminAuth)
        .expect(200);
      expect(cuenta.body.cartera).toMatchObject({ estado_cartera: "AL_DIA", saldo_pendiente: 0 });
    });

    it("404 para estudiantes sin cartera y corte masivo", async () => {
      await http()
        .get(`/billing/estudiantes/${uuid(77)}/estado-cuenta`)
        .set("Authorization", adminAuth)
        .expect(404);
      const corte = await http().post("/billing/carteras/recalcular").set("Authorization", adminAuth).expect(200);
      expect(corte.body).toEqual({ total: 1, por_estado: { AL_DIA: 1 } });
    });
  });
});
