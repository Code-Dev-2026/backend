import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import * as request from "supertest";
import { io, Socket } from "socket.io-client";
import { AppModule } from "../src/app.module";
import { BlindIndexService } from "../src/common/crypto/blind-index.service";
import { HashService } from "../src/common/crypto/hash.service";
import { TripStateEnum } from "../src/common/enums/trip-state.enum";
import { uuidv7 } from "../src/common/utils/uuidv7";
import { ATTENDANCE_REPOSITORY } from "../src/modules/attendance/domain/attendance-repository.port";
import {
  DisembarkOutcomeType,
  ReceptorType,
} from "../src/modules/attendance/domain/disembark.types";
import { InMemoryAttendanceRepository } from "../src/modules/attendance/infrastructure/in-memory-attendance.repository";
import { TokenService } from "../src/modules/auth/token.service";
import { CustodyService } from "../src/modules/custody/custody.service";
import {
  FsmCustodyState,
  TripDirection,
} from "../src/modules/custody/domain/custody.types";

function waitForSocketEvent<T = unknown>(
  socket: Socket,
  event: string,
  timeoutMs = 3000,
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

describe("Abordaje QR, Sobrecupo, Doble Escaneo, Custodia y Desembarque (e2e)", () => {
  const ORIGINAL_ENV = { ...process.env };

  let app: INestApplication;
  let baseUrl: string;
  let attendanceRepo: InMemoryAttendanceRepository;
  let custodyService: CustodyService;
  let hashService: HashService;
  let blindIndex: BlindIndexService;
  let tokenService: TokenService;

  let monitoraToken: string;
  let coordinadoraToken: string;
  let acudienteToken: string;

  const ID_COLEGIO = "018e38d9-3f00-7200-a000-000000008100";
  const ID_RUTA = "018e38d9-3f00-7200-a000-000000008200";
  const ID_COORDINADOR = "018e38d9-3f00-7200-a000-000000008301";
  const ID_ACUDIENTE_1 = "018e38d9-3f00-7200-a000-000000008401";
  const ID_ACUDIENTE_2 = "018e38d9-3f00-7200-a000-000000008402";
  const DOC_ACUDIENTE_1 = "1088100001";
  const DOC_NO_AUTORIZADO = "1088999999";
  const DOC_JUDICIAL_BLOQUEADO = "1088777777";

  const http = () => request(app.getHttpServer());

  const createIsolatedTripScenario = async (capacidadNominal: number) => {
    const idViaje = uuidv7();
    const students = [1, 2, 3, 4].map((idx) => {
      const idEstudiante = uuidv7();
      const rawQr = `QR-E2E-${idViaje}-${idx}`;
      return {
        idEstudiante,
        rawQr,
        qrHash: hashService.sha256(rawQr),
      };
    });

    attendanceRepo.registerTrip({
      id_viaje: idViaje,
      id_ruta: ID_RUTA,
      estado: TripStateEnum.EN_CURSO,
      jornada: "TARDE",
      capacidad_nominal: capacidadNominal,
      total_a_bordo: 0,
    });

    attendanceRepo.registerSchoolCoordinator({
      id_coordinador: ID_COORDINADOR,
      id_colegio: ID_COLEGIO,
      nombres: "Ana",
      apellidos: "Coordinadora",
      cargo: "Coordinadora de Convivencia",
    });

    for (const s of students) {
      attendanceRepo.registerStudent({
        id_estudiante: s.idEstudiante,
        id_colegio: ID_COLEGIO,
        activo: true,
        qr_token_hash: s.qrHash,
        id_acudiente_titular: ID_ACUDIENTE_1,
      });
      attendanceRepo.registerRouteAssignment({
        id_estudiante: s.idEstudiante,
        id_ruta: ID_RUTA,
        ciclo_horario: "AMBOS",
        activa: true,
      });
      attendanceRepo.registerGuardianLink({
        id_estudiante: s.idEstudiante,
        id_acudiente: ID_ACUDIENTE_1,
        nombres: "Maria",
        apellidos: "TutorUno",
        parentesco: "MADRE",
        documento_blind_index: blindIndex.generateIndex(DOC_ACUDIENTE_1),
        es_tutor_principal: true,
        orden_notificacion: 1,
      });
      await custodyService.enrollStudentInTrip(idViaje, s.idEstudiante, false);
    }

    return { idViaje, students };
  };

  const connectAttendanceSocket = async (): Promise<Socket> => {
    const socket = io(`${baseUrl}/asistencia`, {
      transports: ["websocket"],
      forceNew: true,
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timeout conectando a /asistencia")),
        3000,
      );
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once("connect_error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    return socket;
  };

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "e2e-invariantes-jwt-secret-0123456789abcdef";
    process.env.RATE_LIMIT_MAX = "10000";
    process.env.AUTH_RATE_LIMIT_MAX = "10000";
    process.env.DEV_SEED_DATA = "false";
    process.env.MQTT_ENABLED = "false";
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

    attendanceRepo = app.get<InMemoryAttendanceRepository>(
      ATTENDANCE_REPOSITORY,
    );
    custodyService = app.get(CustodyService);
    hashService = app.get(HashService);
    blindIndex = app.get(BlindIndexService);
    tokenService = app.get(TokenService);

    monitoraToken = await tokenService.signAccessToken(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000008001",
        email: "monitora.e2e@caminoseguro.edu.co",
        roles: ["MONITORA"],
      },
      true,
    );
    coordinadoraToken = await tokenService.signAccessToken(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000008002",
        email: "coordinacion.e2e@caminoseguro.edu.co",
        roles: ["COORDINADORA_CONVIVENCIA"],
      },
      true,
    );
    acudienteToken = await tokenService.signAccessToken(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000008003",
        email: "acudiente.e2e@correo.co",
        roles: ["ACUDIENTE"],
      },
      true,
    );
  }, 30_000);

  afterAll(async () => {
    await app.close();
    process.env = ORIGINAL_ENV;
  });

  it("ejecuta ciclo completo de abordaje QR, sobrecupo, doble escaneo, custodia WORM, alerta judicial, desembarque y retorno seguro a sede con WebSockets", async () => {
    const { idViaje, students } = await createIsolatedTripScenario(2);
    const [est1, est2, est3] = students;

    // Registrar alerta judicial activa contra un individuo restringido para est1
    attendanceRepo.registerJudicialAlert({
      id_alerta: uuidv7(),
      id_estudiante: est1.idEstudiante,
      individuo_blind_index: blindIndex.generateIndex(DOC_JUDICIAL_BLOQUEADO),
      radicado_medida: "RAD-E2E-2026-001",
      activa: true,
      eliminado_soft: false,
    });

    // Conectar cliente WebSocket de Coordinacion en /asistencia
    const coordSocket = await connectAttendanceSocket();
    try {
      const joinAck = await new Promise<{ subscribed: boolean; room: string }>(
        (resolve) => {
          coordSocket.emit("subscribe:coordination", {}, resolve);
        },
      );
      expect(joinAck).toEqual({ subscribed: true, room: "coordinacion" });

      // 1. Controles de seguridad ASVS V1.1 (401 sin token, 403 rol no autorizado)
      await http()
        .post("/asistencia/abordaje")
        .send({
          id_viaje: idViaje,
          qr_token: est1.rawQr,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(401);

      await http()
        .post("/asistencia/abordaje")
        .set("Authorization", `Bearer ${acudienteToken}`)
        .send({
          id_viaje: idViaje,
          qr_token: est1.rawQr,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(403);

      // 2. Abordaje normal est1 (1/2) + evento WebSocket student:boarded
      const boardedPromise = waitForSocketEvent<{
        id_viaje: string;
        id_estudiante: string;
        total_a_bordo: number;
      }>(coordSocket, "student:boarded");

      const board1 = await http()
        .post("/asistencia/abordaje")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .set("X-Idempotency-Key", `e2e-board-${est1.idEstudiante}`)
        .send({
          id_viaje: idViaje,
          qr_token: est1.rawQr,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(200);

      expect(board1.body).toMatchObject({
        aprobado: true,
        codigo: "ABORDAJE_EXITOSO",
        id_viaje: idViaje,
        id_estudiante: est1.idEstudiante,
        estado_custodia: "A_BORDO_VEHICULO",
        total_a_bordo: 1,
        capacidad_nominal: 2,
      });

      const boardedEvent = await boardedPromise;
      expect(boardedEvent.id_viaje).toBe(idViaje);
      expect(boardedEvent.id_estudiante).toBe(est1.idEstudiante);
      expect(boardedEvent.total_a_bordo).toBe(1);

      // 3. Abordaje normal est2 (2/2 - capacidad nominal llena)
      const board2 = await http()
        .post("/asistencia/abordaje")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .set("X-Idempotency-Key", `e2e-board-${est2.idEstudiante}`)
        .send({
          id_viaje: idViaje,
          qr_token: est2.rawQr,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(200);

      expect(board2.body.aprobado).toBe(true);
      expect(board2.body.total_a_bordo).toBe(2);

      // 4. Sobrecupo (RN-02): est3 rechazado con DENEGADO_SOBRECUPO + alerta WebSocket
      const overcapAlertPromise = waitForSocketEvent<{
        id_viaje: string;
        id_estudiante: string;
      }>(coordSocket, "coordination:overcapacity_alert");

      const board3 = await http()
        .post("/asistencia/abordaje")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .set("X-Idempotency-Key", `e2e-board-${est3.idEstudiante}`)
        .send({
          id_viaje: idViaje,
          qr_token: est3.rawQr,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(200);

      expect(board3.body).toMatchObject({
        aprobado: false,
        codigo: "DENEGADO_SOBRECUPO",
        total_a_bordo: 2,
        capacidad_nominal: 2,
      });
      expect(board3.body.id_incidente).toEqual(expect.any(String));

      const overcapEvent = await overcapAlertPromise;
      expect(overcapEvent.id_viaje).toBe(idViaje);
      expect(overcapEvent.id_estudiante).toBe(est3.idEstudiante);

      // 5. Doble escaneo (RN-05) y reintento idempotente
      const doubleScan = await http()
        .post("/asistencia/abordaje")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .set("X-Idempotency-Key", `e2e-board-doble-${est1.idEstudiante}`)
        .send({
          id_viaje: idViaje,
          qr_token: est1.rawQr,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(200);

      expect(doubleScan.body).toMatchObject({
        aprobado: false,
        codigo: "ABORDAJE_PREVIO_EXISTE",
        duplicado_por_idempotencia: false,
        total_a_bordo: 2,
      });

      const idempotentRetry = await http()
        .post("/asistencia/abordaje")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .set("X-Idempotency-Key", `e2e-board-${est1.idEstudiante}`)
        .send({
          id_viaje: idViaje,
          qr_token: est1.rawQr,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(200);

      expect(idempotentRetry.body).toMatchObject({
        aprobado: false,
        codigo: "ABORDAJE_PREVIO_EXISTE",
        duplicado_por_idempotencia: true,
        total_a_bordo: 2,
      });

      // 6. Cadena de custodia FSM y verificacion criptografica WORM
      await http()
        .post("/custody/transitions")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est1.idEstudiante,
          estado_destino: FsmCustodyState.NO_INICIADO,
          tipo_recorrido: TripDirection.TARDE,
          disparador_evento: "REGRESION_NO_PERMITIDA",
        })
        .expect(422);

      const custodyVerify = await http()
        .get("/custody/integrity/verify")
        .set("Authorization", `Bearer ${coordinadoraToken}`)
        .expect(200);
      expect(custodyVerify.body.cadena_integra).toBe(true);
      expect(custodyVerify.body.total_verificados).toBeGreaterThanOrEqual(4);

      // 7. Bloqueo preventivo por alerta judicial activa (403 + evento WebSocket)
      const judicialAlertPromise = waitForSocketEvent<{
        id_viaje: string;
        id_estudiante: string;
        radicado_medida: string;
      }>(coordSocket, "coordination:judicial_alert");

      const blockedJudicial = await http()
        .post("/asistencia/descenso")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est1.idEstudiante,
          resultado_entrega: DisembarkOutcomeType.ENTREGADO_EXITOSO,
          tipo_receptor: ReceptorType.ACUDIENTE,
          documento_receptor: DOC_JUDICIAL_BLOQUEADO,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.7046 },
        })
        .expect(403);

      expect(JSON.stringify(blockedJudicial.body)).toContain(
        "ALERTA_JUDICIAL_BLOQUEANTE",
      );
      const judicialEvent = await judicialAlertPromise;
      expect(judicialEvent.id_estudiante).toBe(est1.idEstudiante);
      expect(judicialEvent.radicado_medida).toBe("RAD-E2E-2026-001");

      // 8. Receptor no autorizado rechazado con 403
      await http()
        .post("/asistencia/descenso")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est1.idEstudiante,
          resultado_entrega: DisembarkOutcomeType.ENTREGADO_EXITOSO,
          tipo_receptor: ReceptorType.ACUDIENTE,
          documento_receptor: DOC_NO_AUTORIZADO,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.7046 },
        })
        .expect(403);

      // 9. Desembarque exitoso de est1 a acudiente acreditado (2 -> 1) + idempotencia
      const disembarkEventPromise = waitForSocketEvent<{
        id_viaje: string;
        id_estudiante: string;
        total_a_bordo: number;
      }>(coordSocket, "student:disembarked");

      const disembark1 = await http()
        .post("/asistencia/descenso")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .set("X-Idempotency-Key", `e2e-desc-${est1.idEstudiante}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est1.idEstudiante,
          resultado_entrega: DisembarkOutcomeType.ENTREGADO_EXITOSO,
          tipo_receptor: ReceptorType.ACUDIENTE,
          documento_receptor: DOC_ACUDIENTE_1,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.7046 },
        })
        .expect(200);

      expect(disembark1.body).toMatchObject({
        aprobado: true,
        codigo: "DESCENSO_EXITOSO",
        estado_custodia: "ENTREGADO_ACUDIENTE",
        total_a_bordo: 1,
      });

      const disembarkEvent = await disembarkEventPromise;
      expect(disembarkEvent.id_estudiante).toBe(est1.idEstudiante);
      expect(disembarkEvent.total_a_bordo).toBe(1);

      const disembarkRetry = await http()
        .post("/asistencia/descenso")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .set("X-Idempotency-Key", `e2e-desc-${est1.idEstudiante}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est1.idEstudiante,
          resultado_entrega: DisembarkOutcomeType.ENTREGADO_EXITOSO,
          tipo_receptor: ReceptorType.ACUDIENTE,
          documento_receptor: DOC_ACUDIENTE_1,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.7046 },
        })
        .expect(200);

      expect(disembarkRetry.body.duplicado_por_idempotencia).toBe(true);
      expect(disembarkRetry.body.total_a_bordo).toBe(1);

      // 10. Desembarque fallido / retorno seguro a sede (RF-11) para est2
      const failedDeliveryPromise = waitForSocketEvent<{
        id_viaje: string;
        id_estudiante: string;
      }>(coordSocket, "coordination:failed_delivery_alert");

      const failedDisembark = await http()
        .post("/asistencia/descenso")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est2.idEstudiante,
          resultado_entrega: DisembarkOutcomeType.DESEMBARQUE_FALLIDO_RETORNO,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.7046 },
          observaciones_fallido: "Ningun adulto autorizado comparecio.",
        })
        .expect(200);

      expect(failedDisembark.body).toMatchObject({
        aprobado: false,
        codigo: "DESEMBARQUE_FALLIDO_RETORNO",
        estado_custodia: "RETORNO_SEDE_POR_FALLA_ENTREGA",
        total_a_bordo: 1,
      });
      await failedDeliveryPromise;

      // 11. Separacion de funciones (ASVS V4.1): MONITORA no puede cerrar custodia en sede (403)
      await http()
        .post("/asistencia/custodia/finalizar-sede")
        .set("Authorization", `Bearer ${monitoraToken}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est2.idEstudiante,
          recibido_por_coordinador: ID_COORDINADOR,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
        })
        .expect(403);

      // 12. Coordinadora cierra custodia formal en sede -> aforo llega a 0 y emite acta SHA-256
      const schoolReturnPromise = waitForSocketEvent<{
        id_viaje: string;
        id_estudiante: string;
        total_a_bordo: number;
      }>(coordSocket, "custody:school_return_completed");

      const finalized = await http()
        .post("/asistencia/custodia/finalizar-sede")
        .set("Authorization", `Bearer ${coordinadoraToken}`)
        .send({
          id_viaje: idViaje,
          id_estudiante: est2.idEstudiante,
          recibido_por_coordinador: ID_COORDINADOR,
          coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
          observaciones: "Recibido en coordinacion bajo acta formal E2E.",
        })
        .expect(200);

      expect(finalized.body).toMatchObject({
        finalizado: true,
        codigo: "CUSTODIA_SEDE_FINALIZADA",
        estado_custodia: "EN_COLEGIO",
        total_a_bordo: 0,
      });
      expect(finalized.body.id_acta).toEqual(expect.any(String));
      expect(finalized.body.firma_digital_hash).toMatch(/^[0-9a-f]{64}$/);

      const schoolReturnEvent = await schoolReturnPromise;
      expect(schoolReturnEvent.total_a_bordo).toBe(0);
    } finally {
      coordSocket.disconnect();
    }
  });

  it("resiste abordaje concurrente bajo estres: solo 1 estudiante ocupa el unico cupo disponible (RN-02 / ASVS V11.1)", async () => {
    const { idViaje, students } = await createIsolatedTripScenario(1);
    attendanceRepo.setSimulatedIoDelayMs(15);

    try {
      const responses = await Promise.all(
        students.map((s, idx) =>
          http()
            .post("/asistencia/abordaje")
            .set("Authorization", `Bearer ${monitoraToken}`)
            .set("X-Idempotency-Key", `stress-${idViaje}-${idx}`)
            .send({
              id_viaje: idViaje,
              qr_token: s.rawQr,
              coordenadas_gps: { latitud: 4.8143, longitud: -75.6946 },
            })
            .expect(200),
        ),
      );

      const approved = responses.filter((r) => r.body.aprobado === true);
      const denied = responses.filter(
        (r) => r.body.codigo === "DENEGADO_SOBRECUPO",
      );

      expect(approved).toHaveLength(1);
      expect(denied).toHaveLength(3);
      expect(approved[0].body.total_a_bordo).toBe(1);
      for (const r of denied) {
        expect(r.body.total_a_bordo).toBe(1);
        expect(r.body.id_incidente).toEqual(expect.any(String));
      }
    } finally {
      attendanceRepo.setSimulatedIoDelayMs(0);
    }
  });

  // Mantener referencia de ID_ACUDIENTE_2 para futuras extensiones sin lint warnings
  it("rechaza payload de abordaje con coordenadas WGS84 fuera de rango con 400", async () => {
    const { idViaje, students } = await createIsolatedTripScenario(2);
    expect(ID_ACUDIENTE_2).toBeDefined();

    await http()
      .post("/asistencia/abordaje")
      .set("Authorization", `Bearer ${monitoraToken}`)
      .send({
        id_viaje: idViaje,
        qr_token: students[0].rawQr,
        coordenadas_gps: { latitud: 120.5, longitud: -75.6946 },
      })
      .expect(400);
  });
});
