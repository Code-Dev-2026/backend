import * as crypto from "crypto";
import type { Pool, PoolConfig } from "pg";

/**
 * Siembra mínima para pruebas de integración contra PostgreSQL: colegio, usuarios,
 * acudientes y estudiantes con los NOT NULL de V002/V003/V011 satisfechos.
 * Solo para `*.integration.spec.ts`; nunca se usa en código de producción.
 */
export function integrationPoolConfig(
  user = process.env.DB_USER ?? "app_user",
  password = process.env.DB_PASSWORD ?? "",
): PoolConfig {
  return {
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
}
