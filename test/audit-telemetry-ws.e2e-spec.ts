import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import * as request from "supertest";
import { io, Socket } from "socket.io-client";
import { AppModule } from "../src/app.module";
import { uuidv7 } from "../src/common/utils/uuidv7";
import { AuditService } from "../src/modules/audit/audit.service";
import { AUDIT_LEDGER_REPOSITORY } from "../src/modules/audit/domain/audit-ledger.port";
import { InMemoryAuditLedgerRepository } from "../src/modules/audit/infrastructure/in-memory-audit-ledger.repository";
import { TokenService } from "../src/modules/auth/token.service";
import { CustodyService } from "../src/modules/custody/custody.service";
import {
  FsmCustodyState,
  TripDirection,
} from "../src/modules/custody/domain/custody.types";
import { COORDINATION_ROUTE_SECURITY_ALERT_EVENT } from "../src/modules/geo-monitoring/domain/geo-monitoring.constants";
import { ROUTE_GEOMETRY_REPOSITORY } from "../src/modules/geo-monitoring/domain/route-geometry-repository.port";
import { InMemoryRouteGeometryRepository } from "../src/modules/geo-monitoring/infrastructure/in-memory-route-geometry.repository";
import { GUARDIAN_LINK_REPOSITORY } from "../src/modules/realtime/domain/realtime-ports";
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  TELEMETRY_NAMESPACE,
} from "../src/modules/realtime/domain/realtime.constants";
import { InMemoryGuardianLinkRepository } from "../src/modules/realtime/infrastructure/in-memory-guardian-link.repository";
import { TELEMETRY_REPOSITORY } from "../src/modules/telemetry/domain/telemetry-repository.port";
import { InMemoryTelemetryRepository } from "../src/modules/telemetry/infrastructure/in-memory-telemetry.repository";

function waitForSocketEvent<T = unknown>(
  socket: Socket,
  event: string,
  timeoutMs = 4000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout esperando evento WebSocket "${event}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

describe("Auditoria Forense, Desvios de Ruta (>300m) y WebSocket /telemetria (e2e)", () => {
  const ORIGINAL_ENV = { ...process.env };

  let app: INestApplication;
  let baseUrl: string;
  let tokenService: TokenService;
  let auditService: AuditService;
  let auditLedger: InMemoryAuditLedgerRepository;
  let telemetryRepo: InMemoryTelemetryRepository;
  let routeGeometryRepo: InMemoryRouteGeometryRepository;
  let guardianLinks: InMemoryGuardianLinkRepository;
  let custodyService: CustodyService;

  let coordinadoraToken: string;
  let coordinadoraNoMfaToken: string;
  let conductorToken: string;
  let monitoraToken: string;
  let acudienteVinculadoToken: string;
  let acudienteAjenoToken: string;

  const ID_USR_ACU_VINCULADO = "018e38d9-3f00-7200-a000-000000009011";
  const ID_USR_ACU_AJENO = "018e38d9-3f00-7200-a000-000000009012";
  const ID_ACUDIENTE_VINCULADO = "018e38d9-3f00-7200-a000-000000009021";

  const http = () => request(app.getHttpServer());

  const connectSocket = (
    namespace: string,
    auth?: Record<string, unknown>,
  ): Promise<Socket> =>
    new Promise<Socket>((resolve, reject) => {
      const socket = io(`${baseUrl}${namespace}`, {
        transports: ["websocket"],
        forceNew: true,
        auth,
      });
      const timer = setTimeout(() => {
        socket.disconnect();
        reject(new Error(`Timeout conectando a ${namespace}`));
      }, 3000);
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once("connect_error", (err) => {
        clearTimeout(timer);
        socket.disconnect();
        reject(err);
      });
    });

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "e2e-audit-ws-jwt-secret-0123456789abcdef";
    process.env.RATE_LIMIT_MAX = "10000";
    process.env.AUTH_RATE_LIMIT_MAX = "10000";
    process.env.DEV_SEED_DATA = "false";
    process.env.MQTT_ENABLED = "false";
    process.env.TELEMETRY_BATCH_FLUSH_MS = "20";
    process.env.ATTENDANCE_USE_POSTGRES = "false";
    process.env.CUSTODY_USE_POSTGRES = "false";
    process.env.AUDIT_USE_POSTGRES = "false";
    process.env.TELEMETRY_USE_POSTGRES = "false";
    process.env.GEO_USE_POSTGIS = "false";
    process.env.REALTIME_USE_POSTGRES = "false";
    process.env.NOTIFICATIONS_USE_POSTGRES = "false";
    process.env.OFFLINE_USE_POSTGRES = "false";
    process.env.BILLING_USE_POSTGRES = "false";

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.listen(0, "127.0.0.1");
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    tokenService = app.get(TokenService);
    auditService = app.get(AuditService);
    auditLedger = app.get<InMemoryAuditLedgerRepository>(
      AUDIT_LEDGER_REPOSITORY,
    );
    telemetryRepo = app.get<InMemoryTelemetryRepository>(TELEMETRY_REPOSITORY);
    routeGeometryRepo = app.get<InMemoryRouteGeometryRepository>(
      ROUTE_GEOMETRY_REPOSITORY,
    );
    guardianLinks = app.get<InMemoryGuardianLinkRepository>(
      GUARDIAN_LINK_REPOSITORY,
    );
    custodyService = app.get(CustodyService);

    coordinadoraToken = await tokenService.signAccessToken(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000009001",
        email: "coordinacion.audit@caminoseguro.edu.co",
        roles: ["COORDINADORA_CONVIVENCIA"],
      },
      true,
    );
    coordinadoraNoMfaToken = await tokenService.signAccessToken(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000009001",
        email: "coordinacion.audit@caminoseguro.edu.co",
        roles: ["COORDINADORA_CONVIVENCIA"],
      },
      false,
    );
    conductorToken = await tokenService.signAccessToken(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000009002",
        email: "conductor.e2e@caminoseguro.edu.co",
        roles: ["CONDUCTOR"],
      },
      true,
    );
    monitoraToken = await tokenService.signAccessToken(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000009003",
        email: "monitora.audit@caminoseguro.edu.co",
        roles: ["MONITORA"],
      },
      true,
    );
    acudienteVinculadoToken = await tokenService.signAccessToken(
      {
        id_usuario: ID_USR_ACU_VINCULADO,
        email: "acudiente.vinculado@correo.co",
        roles: ["ACUDIENTE"],
      },
      true,
    );
    acudienteAjenoToken = await tokenService.signAccessToken(
      {
        id_usuario: ID_USR_ACU_AJENO,
        email: "acudiente.ajeno@correo.co",
        roles: ["ACUDIENTE"],
      },
      true,
    );
  }, 30_000);

  afterAll(async () => {
    await app.close();
    process.env = ORIGINAL_ENV;
  });

  describe("Telemetria GPS, calculo de desvios (> 300 m) y alertas WebSocket", () => {
    it("rechaza ingesta GPS de rol ACUDIENTE con 403 y descarta lecturas con precision > 30 m", async () => {
      await http()
        .post("/telemetria/gps")
        .set("Authorization", `Bearer ${acudienteVinculadoToken}`)
        .send({
          placa: "WKK123",
          latitud: 4.8143,
          longitud: -75.6946,
          velocidad_kmh: 35,
          precision_metros: 8,
          rumbo_grados: 90,
          odometro_km: 12000,
          timestamp: "2026-12-02T15:00:00.000Z",
        })
        .expect(403);

      const lowAccuracy = await http()
        .post("/telemetria/gps")
        .set("Authorization", `Bearer ${conductorToken}`)
        .send({
          placa: "WKK123",
          latitud: 4.8143,
          longitud: -75.6946,
          velocidad_kmh: 35,
          precision_metros: 45,
          rumbo_grados: 90,
          odometro_km: 12000,
          timestamp: "2026-12-02T15:00:01.000Z",
        })
        .expect(200);

      expect(lowAccuracy.body.status).toBe("DISCARDED_LOW_ACCURACY");
      expect(lowAccuracy.body.stored).toBe(false);
    });

    it("detecta desvio > 300 m tras 3 lecturas consecutivas fuera de polilinea y emite alerta critica WebSocket", async () => {
      const idViaje = uuidv7();
      const idVehiculo = uuidv7();
      const idRuta = uuidv7();
      const placa = "E2E301";

      telemetryRepo.seedVehicleContext({
        id_vehiculo: idVehiculo,
        placa,
        id_viaje: idViaje,
      });
      routeGeometryRepo.seedTrip({
        id_viaje: idViaje,
        id_ruta: idRuta,
        codigo_ruta: "R-E2E-DESVIO",
        polilinea_oficial: [
          [-75.6946, 4.8143],
          [-75.7046, 4.8143],
        ],
      });

      const coordSocket = await connectSocket("/asistencia");
      try {
        await new Promise((resolve) =>
          coordSocket.emit("subscribe:coordination", {}, resolve),
        );

        const alertPromise = waitForSocketEvent<{
          id_viaje: string;
          tipo_incidente: string;
          severidad: string;
          metricas: { distancia_metros: number; umbral_metros: number };
        }>(coordSocket, COORDINATION_ROUTE_SECURITY_ALERT_EVENT, 5000);

        // 3 lecturas consecutivas desplazadas ~520 m al norte (> 300 m)
        const timestamps = [
          "2026-12-02T15:10:00.000Z",
          "2026-12-02T15:10:05.000Z",
          "2026-12-02T15:10:10.000Z",
        ];
        for (const ts of timestamps) {
          const res = await http()
            .post("/telemetria/gps")
            .set("Authorization", `Bearer ${conductorToken}`)
            .send({
              placa,
              id_viaje: idViaje,
              latitud: 4.819,
              longitud: -75.6996,
              velocidad_kmh: 40,
              precision_metros: 7,
              rumbo_grados: 0,
              odometro_km: 15000,
              timestamp: ts,
            })
            .expect(200);
          expect(res.body.status).toBe("STORED");
        }

        const alert = await alertPromise;
        expect(alert.id_viaje).toBe(idViaje);
        expect(alert.tipo_incidente).toBe("DESVIO_RUTA_SIGNIFICATIVO");
        expect(alert.severidad).toBe("CRITICO");
        expect(alert.metricas.umbral_metros).toBe(300);
        expect(alert.metricas.distancia_metros).toBeGreaterThan(300);

        const incidents = routeGeometryRepo
          .listIncidents()
          .filter((i) => i.id_viaje === idViaje);
        expect(incidents).toHaveLength(1);
        expect(incidents[0].tipo_incidente).toBe("DESVIO_RUTA_SIGNIFICATIVO");
      } finally {
        coordSocket.disconnect();
      }
    });
  });

  describe("WebSocket /telemetria (autenticacion JWT y aislamiento familiar RNF-02)", () => {
    it("rechaza handshake sin JWT (TOKEN_REQUIRED) y con JWT invalido (TOKEN_INVALID)", async () => {
      await expect(connectSocket(TELEMETRY_NAMESPACE)).rejects.toMatchObject({
        data: { code: "TOKEN_REQUIRED" },
      });

      await expect(
        connectSocket(TELEMETRY_NAMESPACE, { token: "token.invalido.jwt" }),
      ).rejects.toMatchObject({
        data: { code: "TOKEN_INVALID" },
      });
    });

    it("impide suscripcion a acudiente ajeno y transmite GPS en vivo al acudiente del menor A_BORDO_VEHICULO", async () => {
      const idViaje = uuidv7();
      const idVehiculo = uuidv7();
      const idEstudiante = uuidv7();
      const placa = "E2E401";

      telemetryRepo.seedVehicleContext({
        id_vehiculo: idVehiculo,
        placa,
        id_viaje: idViaje,
      });
      await custodyService.enrollStudentInTrip(idViaje, idEstudiante, false);
      await custodyService.executeTransition({
        id_viaje: idViaje,
        id_estudiante: idEstudiante,
        estado_destino: FsmCustodyState.EN_ESPERA_ABORDAJE,
        tipo_recorrido: TripDirection.TARDE,
      });
      await custodyService.executeTransition({
        id_viaje: idViaje,
        id_estudiante: idEstudiante,
        estado_destino: FsmCustodyState.A_BORDO_VEHICULO,
        tipo_recorrido: TripDirection.TARDE,
      });

      guardianLinks.registerLink({
        id_usuario: ID_USR_ACU_VINCULADO,
        id_acudiente: ID_ACUDIENTE_VINCULADO,
        id_estudiante: idEstudiante,
      });

      const ajenoSocket = await connectSocket(TELEMETRY_NAMESPACE, {
        token: acudienteAjenoToken,
      });
      const vinculadoSocket = await connectSocket(TELEMETRY_NAMESPACE, {
        token: acudienteVinculadoToken,
      });

      try {
        const ajenoAck = await new Promise<{
          subscribed: boolean;
          motivo: string;
        }>((resolve) =>
          ajenoSocket.emit(
            CLIENT_EVENTS.SUBSCRIBE,
            { id_viaje: idViaje },
            resolve,
          ),
        );
        expect(ajenoAck.subscribed).toBe(false);
        expect(ajenoAck.motivo).toBe("SIN_VINCULO_CON_VIAJE");

        const vinculadoAck = await new Promise<{
          subscribed: boolean;
          transmitiendo: boolean;
          estudiantes: Array<{
            id_estudiante: string;
            estado_custodia: string;
          }>;
        }>((resolve) =>
          vinculadoSocket.emit(
            CLIENT_EVENTS.SUBSCRIBE,
            { id_viaje: idViaje },
            resolve,
          ),
        );
        expect(vinculadoAck.subscribed).toBe(true);
        expect(vinculadoAck.transmitiendo).toBe(true);
        expect(vinculadoAck.estudiantes).toContainEqual({
          id_estudiante: idEstudiante,
          estado_custodia: "A_BORDO_VEHICULO",
        });

        const gpsPromise = waitForSocketEvent<{
          id_viaje: string;
          placa: string;
          latitud: number;
          longitud: number;
        }>(vinculadoSocket, SERVER_EVENTS.GPS, 4000);

        await http()
          .post("/telemetria/gps")
          .set("Authorization", `Bearer ${conductorToken}`)
          .send({
            placa,
            id_viaje: idViaje,
            latitud: 4.8143,
            longitud: -75.695,
            velocidad_kmh: 28,
            precision_metros: 5,
            rumbo_grados: 180,
            odometro_km: 15010,
            timestamp: "2026-12-02T15:20:00.000Z",
          })
          .expect(200);

        const frame = await gpsPromise;
        expect(frame.id_viaje).toBe(idViaje);
        expect(frame.placa).toBe(placa);
        expect(frame.latitud).toBe(4.8143);
      } finally {
        ajenoSocket.disconnect();
        vinculadoSocket.disconnect();
      }
    });
  });

  describe("Auditoria forense inmutable (/admin/auditoria)", () => {
    it("exige rol directivo y MFA (403 a MONITORA, 401 sin MFA) y emite constancia firmada Ed25519 y reporte PDF", async () => {
      await auditService.logCriticalEvent({
        tipo_evento: "EVENTO_E2E_AUDITORIA",
        payload: { origen: "e2e-suite" },
      });

      await http()
        .get("/admin/auditoria/verificar-integridad")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .expect(403);

      await http()
        .get("/admin/auditoria/verificar-integridad")
        .set("Authorization", `Bearer ${coordinadoraNoMfaToken}`)
        .expect(401);

      const cert = await http()
        .get("/admin/auditoria/verificar-integridad?formato=json&limite=500")
        .set("Authorization", `Bearer ${coordinadoraToken}`)
        .expect(200);

      expect(cert.body.tipo).toBe("CONSTANCIA_INTEGRIDAD_BITACORA");
      expect(cert.body.verificacion.cadena_integra).toBe(true);
      expect(cert.body.verificacion.aplicacion.total_verificados).toBeGreaterThanOrEqual(
        1,
      );
      expect(cert.body.resumen_criptografico).toMatch(/^[0-9a-f]{64}$/);
      expect(cert.body.firma).toMatchObject({
        algoritmo: "Ed25519",
      });

      const reportJson = await http()
        .get("/admin/auditoria/reporte-probatorio?formato=json&limite=100")
        .set("Authorization", `Bearer ${coordinadoraToken}`)
        .expect(200);

      expect(reportJson.body.tipo).toBe("REPORTE_PROBATORIO_BITACORA");
      expect(reportJson.body.verificacion.cadena_integra).toBe(true);
      expect(reportJson.body.total_entradas).toBeGreaterThanOrEqual(1);

      const reportPdf = await http()
        .get("/admin/auditoria/reporte-probatorio?formato=pdf&limite=100")
        .set("Authorization", `Bearer ${coordinadoraToken}`)
        .expect(200);

      expect(reportPdf.headers["content-type"]).toContain("application/pdf");
      expect(reportPdf.body.toString("ascii", 0, 5)).toBe("%PDF-");
    });

    it("detecta manipulacion directa en la cadena SHA-256 de la bitacora forense", async () => {
      const entries = await auditLedger.readChain(1, 100);
      expect(entries.length).toBeGreaterThanOrEqual(1);
      const target = entries[entries.length - 1];
      const originalPayload = target.datos_nuevos_canonico;

      auditLedger.tamperForTesting(target.secuencia, {
        datos_nuevos_canonico: '{"manipulado":true}',
      });

      try {
        const tampered = await http()
          .get("/admin/auditoria/verificar-integridad?formato=json&limite=500")
          .set("Authorization", `Bearer ${coordinadoraToken}`)
          .expect(200);

        expect(tampered.body.verificacion.cadena_integra).toBe(false);
        expect(tampered.body.verificacion.aplicacion.secuencia_fallo).toBe(
          target.secuencia,
        );
      } finally {
        // Restaurar el eslabon para dejar el estado limpio
        auditLedger.tamperForTesting(target.secuencia, {
          datos_nuevos_canonico: originalPayload,
        });
      }
    });
  });
});
