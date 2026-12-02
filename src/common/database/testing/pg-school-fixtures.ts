import * as crypto from "crypto";
import type { Pool, PoolConfig } from "pg";

/**
 * Siembra mínima para pruebas de integración contra PostgreSQL: colegio, usuarios,
 * acudientes y estudiantes con los NOT NULL de V002/V003/V011 satisfechos.
 * Solo para `*.integration.spec.ts`; nunca se usa en código de producción.
 */
/** Contexto de sesión de proceso interno, fijado al abrir la conexión (Issue #19). */
export const SYSTEM_SESSION_OPTIONS = "-c app.current_user_role=SISTEMA";

export function integrationPoolConfig(
  user = process.env.DB_USER ?? "app_user",
  password = process.env.DB_PASSWORD ?? "",
  options: string | undefined = SYSTEM_SESSION_OPTIONS,
): PoolConfig {
  return {
    options,
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME ?? "camino_seguro_db",
    user,
    password,
  };
}

const AES_DUMMY = `v1:${"a".repeat(24)}:${"b".repeat(32)}:${"c".repeat(16)}`;
const sha256 = (value: string) =>
  crypto.createHash("sha256").update(value, "utf8").digest("hex");

export class SchoolFixtures {
  readonly tag = crypto.randomBytes(4).toString("hex");
  private seq = 0;

  constructor(private readonly pool: Pool) {}

  private next(): string {
    this.seq += 1;
    return `${this.tag}-${this.seq}`;
  }

  async colegio(): Promise<string> {
    const id = this.next();
    const res = await this.pool.query<{ id_colegio: string }>(
      `INSERT INTO public.colegio (nombre, nit, direccion, telefono)
       VALUES ($1, $2, 'Pereira', '3000000000') RETURNING id_colegio`,
      [`Colegio fixture ${id}`, `900-${id}`],
    );
    return res.rows[0].id_colegio;
  }

  async usuario(prefix = "u"): Promise<string> {
    const res = await this.pool.query<{ id_usuario: string }>(
      `INSERT INTO public.usuario (email, password_hash)
       VALUES ($1, 'hash_test') RETURNING id_usuario`,
      [`${prefix}-${this.next()}@fixture.test`],
    );
    return res.rows[0].id_usuario;
  }

  async acudiente(idUsuario?: string): Promise<{ id_acudiente: string; id_usuario: string }> {
    const usuario = idUsuario ?? (await this.usuario("acu"));
    const res = await this.pool.query<{ id_acudiente: string }>(
      `INSERT INTO public.acudiente (
         id_usuario, nombres, apellidos, documento_cifrado, documento_blind_index,
         telefono_principal_cifrado, telefono_emergencia_cifrado, direccion_cifrada
       )
       VALUES ($1, 'Acudiente', 'Fixture', $2, $3, $2, $2, $2)
       RETURNING id_acudiente`,
      [usuario, AES_DUMMY, sha256(`acu-${this.next()}`)],
    );
    return { id_acudiente: res.rows[0].id_acudiente, id_usuario: usuario };
  }

  async estudiante(idColegio: string): Promise<string> {
    const id = this.next();
    const res = await this.pool.query<{ id_estudiante: string }>(
      `INSERT INTO public.estudiante (
         id_colegio, codigo_institucional, documento_cifrado, documento_blind_index,
         nombres_cifrado, apellidos_cifrado, fecha_nacimiento_cifrada, grado,
         qr_token_hash, domicilio_punto
       )
       VALUES ($1, $2, $3, $4, $3, $3, $3, '5A', $5,
               ST_SetSRID(ST_MakePoint(-75.6961, 4.8133), 4326)::geography)
       RETURNING id_estudiante`,
      [idColegio, `EST-${id}`, AES_DUMMY, sha256(`doc-${id}`), sha256(`qr-${id}`)],
    );
    return res.rows[0].id_estudiante;
  }

  async vincular(idEstudiante: string, idAcudiente: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.estudiante_acudiente (
         id_estudiante, id_acudiente, parentesco, es_tutor_principal, orden_notificacion
       )
       VALUES ($1, $2, 'MADRE', TRUE, 1)`,
      [idEstudiante, idAcudiente],
    );
  }

  /** Viaje con su cadena de dependencias (empresa, vehículo, conductor, monitora, ruta). */
  async viaje(
    idColegio: string,
    estado: "PROGRAMADO" | "EN_CURSO" | "FINALIZADO" = "EN_CURSO",
  ): Promise<{ id_viaje: string; id_vehiculo: string }> {
    const id = this.next();
    const q = async <T extends Record<string, unknown>>(sql: string, params: unknown[]) =>
      (await this.pool.query<T>(sql, params)).rows[0];

    const { id_empresa } = await q<{ id_empresa: string }>(
      `INSERT INTO public.empresa_transportadora (razon_social, nit, telefono, email_contacto)
       VALUES ($1, $2, '3000000001', $3) RETURNING id_empresa`,
      [`Trans ${id}`, `901-${id}`, `emp-${id}@fixture.test`],
    );
    const { id_vehiculo } = await q<{ id_vehiculo: string }>(
      `INSERT INTO public.vehiculo (
         id_empresa, placa, capacidad_nominal, numero_movil, modelo,
         tarjeta_operacion, imei_gps_fijo, activo
       )
       VALUES ($1, $2, 24, $3, '2025', $4, $5, TRUE) RETURNING id_vehiculo`,
      [id_empresa, `P${crypto.randomBytes(3).toString("hex").toUpperCase()}`, `M-${id}`, `TO-${id}`, `IMEI-${id}`],
    );
    const { id_conductor } = await q<{ id_conductor: string }>(
      `INSERT INTO public.conductor (
         id_usuario, id_empresa, nombres, apellidos, numero_licencia, vigencia_licencia, telefono
       )
       VALUES ($1, $2, 'Carlos', 'Driver', $3, CURRENT_DATE + INTERVAL '1 year', '3001111111')
       RETURNING id_conductor`,
      [await this.usuario("cond"), id_empresa, `LIC-${id}`],
    );
    const { id_monitora } = await q<{ id_monitora: string }>(
      `INSERT INTO public.monitora (
         id_usuario, id_empresa, nombres, apellidos, documento_cifrado, documento_blind_index, telefono
       )
       VALUES ($1, $2, 'Laura', 'Monitora', $3, $4, '3002222222') RETURNING id_monitora`,
      [await this.usuario("mon"), id_empresa, AES_DUMMY, sha256(`mon-${id}`)],
    );
    const { id_ruta } = await q<{ id_ruta: string }>(
      `INSERT INTO public.ruta (
         id_colegio, id_empresa, codigo, nombre, jornada, polilinea_oficial, origen_nombre, destino_nombre
       )
       VALUES ($1, $2, $3, 'Ruta fixture', 'MANANA',
               ST_GeogFromText('SRID=4326;LINESTRING(-75.7000 4.8100, -75.6961 4.8133)'),
               'Centro', 'San Benito')
       RETURNING id_ruta`,
      [idColegio, id_empresa, `RT-${id}`],
    );
    const now = Date.now();
    const { id_viaje } = await q<{ id_viaje: string }>(
      `INSERT INTO public.viaje (
         id_ruta, id_vehiculo, id_conductor, id_monitora, fecha,
         hora_inicio_programada, hora_fin_programada, estado
       )
       VALUES ($1, $2, $3, $4, CURRENT_DATE, $5::timestamptz, $6::timestamptz, $7)
       RETURNING id_viaje`,
      [
        id_ruta,
        id_vehiculo,
        id_conductor,
        id_monitora,
        new Date(now - 10 * 60_000).toISOString(),
        new Date(now + 50 * 60_000).toISOString(),
        estado,
      ],
    );
    return { id_viaje, id_vehiculo };
  }

  async abordar(idViaje: string, idEstudiante: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.viaje_estudiante (id_viaje, id_estudiante, estado_custodia, es_pasajero_ocasional)
       VALUES ($1, $2, 'NO_INICIADO', FALSE)`,
      [idViaje, idEstudiante],
    );
  }

  async gps(idViaje: string, idVehiculo: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.registro_gps (
         id_viaje, id_vehiculo, coordenada, velocidad_kmh, rumbo_grados,
         precision_hdop, precision_metros, odometro_km, fecha_hora
       )
       VALUES ($1, $2, ST_SetSRID(ST_MakePoint(-75.6961, 4.8133), 4326)::geography,
               30, 90, 1.0, 5.0, 100, clock_timestamp())`,
      [idViaje, idVehiculo],
    );
  }
}
