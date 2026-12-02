import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuthenticatedUser } from "@common/decorators/current-user.decorator";
import { DEMO_DOCS, DEMO_IDS, DEMO_QR } from "@common/demo/demo-ids";
import { HashService } from "@common/crypto/hash.service";
import { RoleEnum } from "@common/enums/role.enum";
import { TripStateEnum } from "@common/enums/trip-state.enum";
import { ATTENDANCE_REPOSITORY } from "../attendance/domain/attendance-repository.port";
import { DisembarkOutcomeType } from "../attendance/domain/disembark.types";
import { AttendanceService } from "../attendance/attendance.service";
import { DeliveryValidationService } from "../attendance/delivery-validation.service";
import { DisembarkUseCase } from "../attendance/disembark.use-case";
import { InMemoryAttendanceRepository } from "../attendance/infrastructure/in-memory-attendance.repository";
import { IUserRepository, USER_REPOSITORY } from "../auth/domain/user.repository";
import { UsersService } from "../auth/users.service";
import { BillingService } from "../billing/billing.service";
import { CUSTODY_REPOSITORY } from "../custody/domain/custody-repository.port";
import { FsmCustodyState, TripDirection } from "../custody/domain/custody.types";
import { InMemoryCustodyRepository } from "../custody/infrastructure/in-memory-custody.repository";
import { JudicialAlertsService } from "../custody/judicial-alerts/judicial-alerts.service";
import { DEVICE_REGISTRY } from "../offline/domain/offline-sync.ports";
import { InMemoryDeviceRegistry } from "../offline/infrastructure/in-memory-offline-sync.repositories";
import { OCCASIONAL_PASSENGER_REPOSITORY } from "../passengers/domain/occasional-passenger-repository.port";
import { InMemoryOccasionalPassengerRepository } from "../passengers/infrastructure/in-memory-occasional-passenger.repository";
import { OccasionalBookingService } from "../passengers/occasional-booking.service";
import { ZoneType } from "../routes/domain/route.entity";
import { GeoJsonPolygon, SAN_BENITO_SCHOOL_ID } from "../routes/domain/geo.types";
import { GeoZonesService } from "../routes/geo-zones.service";
import { RouteAssignmentService } from "../routes/route-assignment.service";
import { RoutesService } from "../routes/routes.service";
import { StudentsService } from "../students/students.service";
import { DemoScenario } from "./demo-scenario";
import { DEV_ROUTES, DEV_SEED_ROLES, DEV_STUDENTS } from "./dev-data.fixtures";

/** Empresa transportadora por defecto (TransportCompaniesService). */
export const DEV_TRANSPORT_COMPANY_ID = DEMO_IDS.EMPRESA;

/** Actor técnico con el que se registran los datos de prueba. */
const SEED_ACTOR: AuthenticatedUser = {
  id_usuario: "00000000-0000-7000-8000-00000000dev0",
  email: "seed@camino-seguro.local",
  roles: [RoleEnum.COORDINADORA_CONVIVENCIA],
  mfa_autenticado: true,
};

const STUDENT_REFS = [
  DEMO_IDS.ESTUDIANTE_1,
  DEMO_IDS.ESTUDIANTE_2,
  DEMO_IDS.ESTUDIANTE_3,
  DEMO_IDS.ESTUDIANTE_4,
  DEMO_IDS.ESTUDIANTE_5,
  DEMO_IDS.ESTUDIANTE_6,
];
const ROUTE_REFS = [DEMO_IDS.RUTA_MANANA, DEMO_IDS.RUTA_TARDE];
const STOP_REFS: Array<Array<string | undefined>> = [
  [DEMO_IDS.PARADA_1, DEMO_IDS.PARADA_2, DEMO_IDS.PARADA_3],
  [undefined, undefined, DEMO_IDS.PARADA_TARDE_3],
];

/** Coordenadas de la sede (dentro de la geocerca escolar). */
const SAN_BENITO_GPS = { latitud: 4.8133, longitud: -75.6961 };
/** Coordenadas de un domicilio en Pereira (fuera de la sede). */
const HOME_GPS = { latitud: 4.8087, longitud: -75.6906 };

/**
 * Carga datos de prueba al arrancar, SOLO fuera de producción y solo con
 * DEV_SEED_DATA=true. Pasa por los servicios de aplicación (hash Argon2id,
 * cifrado AES-256-GCM, validación GeoJSON, bitácora), y arma un escenario
 * coherente para que cada ejemplo de Swagger funcione al pulsar "Execute":
 *
 * - Un usuario por rol (usuario+rol@dominio → todos los OTP al mismo buzón).
 * - 6 estudiantes, 3 rutas (una eliminable), paradas, una asignación y zonas.
 * - Viaje de mañana en curso (custodia), viaje de tarde en curso (abordaje y
 *   descenso por QR) y viaje programado (pasajeros ocasionales).
 * - Coordinadora, acudientes vinculados, alerta judicial, solicitud de cupo
 *   pendiente de aprobar y dispositivo móvil de la monitora (sync offline).
 *
 * Los adaptadores PostgreSQL no se tocan: el escenario operativo solo se
 * arma sobre los repositorios en memoria.
 */
@Injectable()
export class DevDataSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(DevDataSeeder.name);
  private readonly summary: string[] = [];

  constructor(
    private readonly config: ConfigService,
    private readonly users: UsersService,
    private readonly students: StudentsService,
    private readonly routes: RoutesService,
    private readonly scenario: DemoScenario,
    @Optional() private readonly assignments?: RouteAssignmentService,
    @Optional() private readonly zones?: GeoZonesService,
    @Optional() private readonly judicialAlerts?: JudicialAlertsService,
    @Optional() private readonly occasional?: OccasionalBookingService,
    @Optional() private readonly attendance?: AttendanceService,
    @Optional() private readonly disembark?: DisembarkUseCase,
    @Optional() private readonly delivery?: DeliveryValidationService,
    @Optional() private readonly hash?: HashService,
    @Optional() @Inject(USER_REPOSITORY) private readonly userRepo?: IUserRepository,
    @Optional() @Inject(CUSTODY_REPOSITORY) private readonly custodyRepo?: unknown,
    @Optional() @Inject(ATTENDANCE_REPOSITORY) private readonly attendanceRepo?: unknown,
    @Optional() @Inject(OCCASIONAL_PASSENGER_REPOSITORY) private readonly passengerRepo?: unknown,
    @Optional() @Inject(DEVICE_REGISTRY) private readonly deviceRegistry?: unknown,
    @Optional() private readonly billing?: BillingService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>("NODE_ENV") === "production") return;
    if (this.config.get<string>("DEV_SEED_DATA") !== "true") return;

    const usuarios = await this.seedUsers();
    const estudiantes = await this.seedStudents();
    const { rutas, paradas } = await this.seedRoutes();
    this.summary.push(`${usuarios} usuarios`, `${estudiantes} estudiantes`, `${rutas} rutas`, `${paradas} paradas`);

    await this.step("asignación y zonas", () => this.seedAssignmentAndZones());
    await this.step("custodia", () => this.seedCustody());
    await this.step("asistencia", () => this.seedAttendance());
    await this.step("pasajeros ocasionales", () => this.seedOccasional());
    await this.step("alerta judicial", () => this.seedJudicialAlert());
    await this.step("dispositivo offline", () => this.seedDevice());
    await this.step("cartera y facturación", () => this.seedBilling());

    this.logger.warn(`Datos de prueba (solo desarrollo): ${this.summary.join(", ")}.`);
  }

  // ---------------------------------------------------------------- usuarios

  private seedEmail(alias?: string): string | undefined {
    const base = this.config.get<string>("DEV_SEED_USER_EMAIL");
    if (!base || !base.includes("@")) return undefined;
    if (!alias) return base.toLowerCase();
    const [local, domain] = base.split("@");
    return `${local}+${alias}@${domain}`.toLowerCase();
  }

  private async userId(email: string | undefined): Promise<string | undefined> {
    if (!email || !this.userRepo) return undefined;
    return (await this.userRepo.findByEmail(email))?.id_usuario;
  }

  /**
   * Usuarios con un rol dado. El usuario principal (DEV_SEED_USER_EMAIL) va
   * primero: es con el que se entra a Swagger, así que recibe los perfiles
   * que usan los ejemplos (p. ej. DEMO_IDS.COORDINADORA).
   */
  private async userIdsWithRole(rol: string, aliases: string[]): Promise<string[]> {
    const ids = new Set<string>();
    if (this.config.get<string>("DEV_SEED_USER_ROLE") === rol) {
      const id = await this.userId(this.seedEmail());
      if (id) ids.add(id);
    }
    for (const alias of aliases) {
      const id = await this.userId(this.seedEmail(alias));
      if (id) ids.add(id);
    }
    for (const entry of (this.config.get<string>("DEV_SEED_EXTRA_USERS") ?? "").split(";")) {
      const [email, , extraRol] = entry.split("|").map((p) => p?.trim());
      if (email && (extraRol || "RECTORIA") === rol) {
        const id = await this.userId(email.toLowerCase());
        if (id) ids.add(id);
      }
    }
    return [...ids];
  }

  private async seedUsers(): Promise<number> {
    const password = this.config.get<string>("DEV_SEED_USER_PASSWORD");
    if (!this.seedEmail() || !password) return 0;

    let creados = 0;
    for (const { rol, alias } of DEV_SEED_ROLES) {
      const email = this.seedEmail(alias)!;
      if (await this.tryCreate(() => this.users.create({ email, password, rol }))) {
        creados++;
        this.logger.log(`Usuario de prueba: ${email} [${rol}]`);
      }
    }
    return creados;
  }

  // ------------------------------------------------------ expedientes y rutas

  private async seedStudents(): Promise<number> {
    let creados = 0;
    for (const [i, student] of DEV_STUDENTS.entries()) {
      const created = await this.tryCreate(() =>
        this.students.create({ ...student, id_colegio: SAN_BENITO_SCHOOL_ID }, SEED_ACTOR),
      );
      if (created) {
        creados++;
        this.scenario.link(STUDENT_REFS[i], created.id_estudiante);
      }
    }
    return creados;
  }

  private async seedRoutes(): Promise<{ rutas: number; paradas: number }> {
    let rutas = 0;
    let paradas = 0;
    for (const [i, { paradas: stops, ...route }] of DEV_ROUTES.entries()) {
      const created = await this.tryCreate(() =>
        this.routes.createRoute({
          ...route,
          id_colegio: SAN_BENITO_SCHOOL_ID,
          id_empresa: DEV_TRANSPORT_COMPANY_ID,
        }),
      );
      if (!created) continue;
      rutas++;
      this.scenario.link(ROUTE_REFS[i], created.id_ruta);
      for (const [j, stop] of stops.entries()) {
        const s = await this.tryCreate(() => this.routes.addStop(created.id_ruta, stop));
        if (s) {
          paradas++;
          const ref = STOP_REFS[i]?.[j];
          if (ref) this.scenario.link(ref, s.id_parada);
        }
      }
    }

    // Ruta sin paradas ni asignaciones, pensada para probar DELETE /routes/{id}
    const disposable = await this.tryCreate(() =>
      this.routes.createRoute({
        codigo: "RUTA-DEV-ELIMINABLE",
        nombre: "Ruta de prueba (se puede eliminar)",
        jornada: DEV_ROUTES[0].jornada,
        origen_nombre: "Parque Olaya Herrera, Pereira",
        destino_nombre: "Colegio San Benito del Otún",
        polilinea_oficial: {
          type: "LineString",
          coordinates: [
            [-75.7005, 4.8105],
            [-75.6771, 4.8069],
          ],
        },
        id_colegio: SAN_BENITO_SCHOOL_ID,
        id_empresa: DEV_TRANSPORT_COMPANY_ID,
      }),
    );
    if (disposable) {
      rutas++;
      this.scenario.link(DEMO_IDS.RUTA_ELIMINABLE, disposable.id_ruta);
    }
    return { rutas, paradas };
  }

  private async seedAssignmentAndZones(): Promise<void> {
    const assignment = await this.assignments?.assignStudentToRoute({
      id_estudiante: this.scenario.resolve(DEMO_IDS.ESTUDIANTE_5),
      id_ruta: this.scenario.resolve(DEMO_IDS.RUTA_MANANA),
      id_parada_subida: this.scenario.resolve(DEMO_IDS.PARADA_1),
      id_parada_bajada: this.scenario.resolve(DEMO_IDS.PARADA_3),
      ciclo_horario: "AMBOS" as never,
    });
    this.scenario.link(DEMO_IDS.ASIGNACION, assignment?.id_asignacion);

    const square = (lng: number, lat: number, d: number): GeoJsonPolygon => ({
      type: "Polygon",
      coordinates: [
        [
          [lng - d, lat - d],
          [lng + d, lat - d],
          [lng + d, lat + d],
          [lng - d, lat + d],
          [lng - d, lat - d],
        ],
      ],
    });
    const zona = await this.zones?.createZone({
      codigo: "SOMBRA-DEV-CIRCUNVALAR",
      nombre: "Sombra celular Avenida Circunvalar",
      tipo_zona: ZoneType.SOMBRA_CELULAR,
      poligono: square(-75.6842, 4.8098, 0.002),
      descripcion: "Tramo con baja cobertura móvil (datos de prueba).",
    });
    this.scenario.link(DEMO_IDS.ZONA, zona?.id_zona);

    const eliminable = await this.zones?.createZone({
      codigo: "ZONA-DEV-ELIMINABLE",
      nombre: "Zona de prueba (se puede eliminar)",
      tipo_zona: ZoneType.PERIMETRO_MUNICIPAL,
      poligono: square(-75.7208, 4.7921, 0.003),
    });
    this.scenario.link(DEMO_IDS.ZONA_ELIMINABLE, eliminable?.id_zona);
    this.summary.push("1 asignación", "2 zonas");
  }

  // --------------------------------------------------------- operación diaria

  private async seedCustody(): Promise<void> {
    if (!(this.custodyRepo instanceof InMemoryCustodyRepository)) return;
    const repo = this.custodyRepo;
    const today = new Date().toISOString().slice(0, 10);
    await repo.registerTrip({
      id_viaje: DEMO_IDS.VIAJE_MANANA,
      id_ruta: this.scenario.resolve(DEMO_IDS.RUTA_MANANA),
      fecha: today,
      tipo_recorrido: TripDirection.MANANA,
      estado: TripStateEnum.EN_CURSO,
    });
    for (const ref of [DEMO_IDS.ESTUDIANTE_1, DEMO_IDS.ESTUDIANTE_2]) {
      await repo.enrollStudentInTrip(
        DEMO_IDS.VIAJE_MANANA,
        this.scenario.resolve(ref),
        FsmCustodyState.NO_INICIADO,
      );
    }
    this.summary.push("viaje de mañana con 2 matrículas de custodia");
  }

  private async seedAttendance(): Promise<void> {
    if (!(this.attendanceRepo instanceof InMemoryAttendanceRepository) || !this.hash) return;
    const repo = this.attendanceRepo;
    const idRuta = this.scenario.resolve(DEMO_IDS.RUTA_MANANA);

    repo.registerSchoolCoordinator({
      id_coordinador: DEMO_IDS.COORDINADORA,
      id_colegio: SAN_BENITO_SCHOOL_ID,
      nombres: "Beatriz",
      apellidos: "Salazar",
      cargo: "Coordinadora de Convivencia",
    });
    repo.registerTrip({
      id_viaje: DEMO_IDS.VIAJE_TARDE,
      id_ruta: idRuta,
      estado: TripStateEnum.EN_CURSO,
      jornada: "TARDE",
      capacidad_nominal: 20,
      total_a_bordo: 0,
    });

    const qr: Array<[string, string]> = [
      [DEMO_IDS.ESTUDIANTE_1, DEMO_QR.ESTUDIANTE_1],
      [DEMO_IDS.ESTUDIANTE_2, DEMO_QR.ESTUDIANTE_2],
      [DEMO_IDS.ESTUDIANTE_3, DEMO_QR.ESTUDIANTE_3],
    ];
    for (const [ref, qrRaw] of qr) {
      const id = this.scenario.resolve(ref);
      repo.registerStudent({
        id_estudiante: id,
        id_colegio: SAN_BENITO_SCHOOL_ID,
        activo: true,
        qr_token_hash: this.hash.sha256(qrRaw),
        id_acudiente_titular: null,
      });
      repo.registerRouteAssignment({
        id_estudiante: id,
        id_ruta: idRuta,
        ciclo_horario: "AMBOS",
        activa: true,
      });
      if (this.delivery) {
        repo.registerGuardianLink({
          id_acudiente: "018e38d9-3f00-7200-a000-000000008001",
          id_estudiante: id,
          nombres: "Laura",
          apellidos: "Restrepo",
          documento_blind_index: this.delivery.computeDocumentBlindIndex(
            DEMO_DOCS.ACUDIENTE_ESTUDIANTE_1,
          ),
          parentesco: "MADRE",
          es_tutor_principal: true,
          orden_notificacion: 1,
        });
      }
    }

    // Estudiante 2: abordó y su entrega falló → queda para "finalizar-sede".
    if (this.attendance && this.disembark) {
      await this.attendance.registerBoarding({
        id_viaje: DEMO_IDS.VIAJE_TARDE,
        qr_token: DEMO_QR.ESTUDIANTE_2,
        coordenadas_gps: SAN_BENITO_GPS,
      });
      await this.disembark.executeDisembark({
        id_viaje: DEMO_IDS.VIAJE_TARDE,
        id_estudiante: this.scenario.resolve(DEMO_IDS.ESTUDIANTE_2),
        resultado_entrega: DisembarkOutcomeType.DESEMBARQUE_FALLIDO_RETORNO,
        coordenadas_gps: HOME_GPS,
        observaciones_fallido: "Ningún adulto autorizado en el domicilio (datos de prueba).",
      });
    }
    this.summary.push("viaje de tarde en curso con 3 estudiantes y QR");
  }

  private async seedOccasional(): Promise<void> {
    if (!(this.passengerRepo instanceof InMemoryOccasionalPassengerRepository)) return;
    const repo = this.passengerRepo;
    const idRutaTarde = this.scenario.resolve(DEMO_IDS.RUTA_TARDE);
    const inicio = new Date(Date.now() + 7 * 24 * 3_600_000);
    inicio.setHours(13, 0, 0, 0);

    repo.registerTrip({
      id_viaje: DEMO_IDS.VIAJE_PROGRAMADO,
      id_ruta: idRutaTarde,
      id_colegio: SAN_BENITO_SCHOOL_ID,
      jornada: "TARDE",
      estado: TripStateEnum.PROGRAMADO,
      hora_inicio_programada: inicio,
      capacidad_nominal: 20,
    });
    for (const ref of STUDENT_REFS) {
      repo.registerStudent({
        id_estudiante: this.scenario.resolve(ref),
        id_colegio: SAN_BENITO_SCHOOL_ID,
        activo: true,
      });
    }
    // Estudiantes 5 y 6 van en esa ruta y avisaron que faltan: liberan 2 cupos.
    for (const ref of [DEMO_IDS.ESTUDIANTE_5, DEMO_IDS.ESTUDIANTE_6]) {
      const id = this.scenario.resolve(ref);
      repo.registerRouteAssignment({ id_estudiante: id, id_ruta: idRutaTarde, ciclo_horario: "AMBOS", activa: true });
      repo.registerAbsence({
        id_viaje: DEMO_IDS.VIAJE_PROGRAMADO,
        id_estudiante: id,
        reportado_por_acudiente: "018e38d9-3f00-7200-a000-000000008001",
        cupo_liberado: true,
      });
    }

    const acudientes = await this.userIdsWithRole(RoleEnum.ACUDIENTE, ["acudiente"]);
    for (const [n, idUsuario] of acudientes.entries()) {
      for (const ref of [DEMO_IDS.ESTUDIANTE_1, DEMO_IDS.ESTUDIANTE_3]) {
        repo.registerGuardianLink({
          id_acudiente: `018e38d9-3f00-7200-a000-00000000${(8001 + n).toString().padStart(4, "0")}`,
          id_usuario: idUsuario,
          id_estudiante: this.scenario.resolve(ref),
        });
      }
    }

    const coordinadoras = [
      ...(await this.userIdsWithRole(RoleEnum.COORDINADORA_CONVIVENCIA, ["coordinacion"])),
      ...(await this.userIdsWithRole(RoleEnum.RECTORIA, ["rectoria"])),
    ];
    for (const [n, idUsuario] of coordinadoras.entries()) {
      repo.registerCoordinator({
        // La primera es la coordinadora de los ejemplos (DEMO_IDS.COORDINADORA)
        id_coordinador:
          n === 0
            ? DEMO_IDS.COORDINADORA
            : `018e38d9-3f00-7200-a000-00000000${(9001 + n).toString().padStart(4, "0")}`,
        id_usuario: idUsuario,
        id_colegio: SAN_BENITO_SCHOOL_ID,
      });
    }

    // Solicitud de cupo del estudiante 3, pendiente de aprobar
    if (this.occasional && acudientes[0]) {
      const solicitud = await this.occasional.requestOccasionalSeat({
        id_viaje: DEMO_IDS.VIAJE_PROGRAMADO,
        id_estudiante: this.scenario.resolve(DEMO_IDS.ESTUDIANTE_3),
        solicitado_por_usuario: acudientes[0],
        motivo: "Visita a la casa de un compañero (datos de prueba).",
      });
      this.scenario.link(DEMO_IDS.SOLICITUD_OCASIONAL, solicitud.id_pasajero_ocasional);
    }
    this.summary.push("viaje programado con 2 cupos libres y 1 solicitud pendiente");
  }

  private async seedJudicialAlert(): Promise<void> {
    if (!this.judicialAlerts) return;
    const alerta = await this.judicialAlerts.createAlert(
      {
        id_estudiante: this.scenario.resolve(DEMO_IDS.ESTUDIANTE_4),
        juzgado_emisor: "Comisaría Segunda de Familia de Pereira",
        radicado_medida: "CFP-DEV-2026-00001",
        individuo_restringido_nombre: "Jorge Iván Ramírez",
        individuo_restringido_documento: DEMO_DOCS.RESTRINGIDO_ESTUDIANTE_4,
        orden_judicial_resumen:
          "Medida de protección vigente: prohibido retirar al menor (datos de prueba).",
        foto_individuo_referencia: "vault://judicial/CFP-DEV-2026-00001/foto.jpg",
      } as never,
      SEED_ACTOR.id_usuario,
    );
    this.scenario.link(DEMO_IDS.ALERTA_JUDICIAL, (alerta as { id_alerta?: string }).id_alerta);
    this.summary.push("1 alerta judicial");
  }

  private async seedDevice(): Promise<void> {
    if (!(this.deviceRegistry instanceof InMemoryDeviceRegistry)) return;
    const [monitora] = await this.userIdsWithRole(RoleEnum.MONITORA, ["monitora"]);
    if (!monitora) return;
    this.deviceRegistry.registerDevice({
      id_dispositivo: DEMO_IDS.DISPOSITIVO_MONITORA,
      id_usuario: monitora,
      activo: true,
    });
    this.summary.push("dispositivo móvil de la monitora");
  }

  /**
   * Cartera del estudiante 1 con la factura de enero de 2027 pendiente
   * (para registrar pagos). El estudiante 2 queda sin cartera para probar
   * `POST /billing/carteras`.
   */
  private async seedBilling(): Promise<void> {
    if (!this.billing) return;
    const [acudiente] = await this.userIdsWithRole(RoleEnum.ACUDIENTE, ["acudiente"]);
    if (acudiente) this.scenario.link(DEMO_IDS.ACUDIENTE_TITULAR, acudiente);
    const titular = this.scenario.resolve(DEMO_IDS.ACUDIENTE_TITULAR);
    await this.billing.abrirCartera(this.scenario.resolve(DEMO_IDS.ESTUDIANTE_1), titular);
    const { factura } = await this.billing.emitirFactura({
      id_estudiante: this.scenario.resolve(DEMO_IDS.ESTUDIANTE_1),
      periodo_mes: 1,
      periodo_anio: 2027,
      subtotal: 350000,
      descuento: 0,
      fecha_vencimiento: "2027-02-10",
    });
    this.scenario.link(DEMO_IDS.FACTURA, factura.id_factura);
    this.summary.push("1 cartera con factura pendiente");
  }

  // ------------------------------------------------------------------- util

  private async step(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      this.logger.warn(`Datos de prueba "${name}" omitidos: ${(error as Error).message}`);
    }
  }

  /** Un dato que ya existe o es inválido no debe tumbar el arranque. */
  private async tryCreate<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (error) {
      this.logger.debug(`Dato de prueba omitido: ${(error as Error).message}`);
      return undefined;
    }
  }
}
