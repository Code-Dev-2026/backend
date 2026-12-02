import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { getRequestContext } from "@common/database/request-context";
import {
  AuditRecordPayload,
  IAuditLedgerPort,
} from "@common/ports/audit-ledger.port";
import { sanitize } from "@common/security/pii-sanitizer";
import {
  AUDIT_LEDGER_REPOSITORY,
  IAuditLedgerRepository,
} from "./domain/audit-ledger.port";
import { AuditLedgerEntry, AuditOperation } from "./domain/audit-ledger.types";
import { InMemoryAuditLedgerRepository } from "./infrastructure/in-memory-audit-ledger.repository";

export interface AuditEventPayload {
  tipo_evento: string;
  id_usuario?: string;
  id_estudiante?: string;
  id_viaje?: string;
  payload: Record<string, unknown>;
}

export interface AuditEventReceipt {
  id_evento: string;
  secuencia: number;
  timestamp: string;
  tipo_evento: string;
  hash_anterior: string;
  hash_evento: string;
  id_usuario?: string;
  id_estudiante?: string;
  id_viaje?: string;
  inmutable: true;
}

/** Tabla lógica bajo la que se encadenan los eventos de dominio de la API. */
export const APPLICATION_EVENTS_TABLE = "evento_aplicacion";

const DB_OPERATIONS = new Set(["INSERT", "UPDATE", "DELETE", "TRUNCATE"]);

/**
 * Fachada de escritura de la bitácora forense (RF-16, RNF-03, ADR-002).
 * Cada evento se agrega como eslabón SHA-256 en `bitacora_auditoria`; la secuencia,
 * el sello de tiempo y el hash los fija el motor. Los datos se sanitizan (Ley 1581)
 * antes de quedar sellados, porque un eslabón jamás puede corregirse después.
 */
@Injectable()
export class AuditService implements IAuditLedgerPort {
  private readonly logger = new Logger(AuditService.name);
  private readonly ledger: IAuditLedgerRepository;

  constructor(
    @Optional()
    @Inject(AUDIT_LEDGER_REPOSITORY)
    ledger?: IAuditLedgerRepository,
  ) {
    this.ledger = ledger ?? new InMemoryAuditLedgerRepository();
  }

  /** Evento crítico de dominio (QR, custodia, alertas judiciales, seguridad...). */
  async logCriticalEvent(event: AuditEventPayload): Promise<AuditEventReceipt> {
    const context = getRequestContext();
    const entry = await this.ledger.append({
      tabla: APPLICATION_EVENTS_TABLE,
      operacion: "INSERT",
      registro_id: event.id_estudiante ?? event.id_viaje,
      usuario_id: event.id_usuario ?? context?.id_usuario,
      ip_origen: context?.ip,
      user_agent: context?.user_agent,
      datos_nuevos: {
        tipo_evento: event.tipo_evento,
        id_estudiante: event.id_estudiante ?? null,
        id_viaje: event.id_viaje ?? null,
        payload: sanitize(event.payload) as Record<string, unknown>,
      },
    });

    this.logger.log(
      `[AUDITORIA FORENSE] Evento "${event.tipo_evento}" encadenado #${entry.secuencia}: ${entry.hash_sha256_actual.substring(0, 16)}...`,
    );

    return {
      id_evento: entry.id_auditoria,
      secuencia: entry.secuencia,
      timestamp: entry.fecha_hora_utc,
      tipo_evento: event.tipo_evento,
      hash_anterior: entry.hash_sha256_anterior,
      hash_evento: entry.hash_sha256_actual,
      id_usuario: event.id_usuario,
      id_estudiante: event.id_estudiante,
      id_viaje: event.id_viaje,
      inmutable: true,
    };
  }

  /** Cambio sobre una entidad (puerto `IAuditLedgerPort`). */
  async recordAudit(
    payload: AuditRecordPayload,
  ): Promise<{ id_auditoria: string; hash_actual: string }> {
    const context = getRequestContext();
    const accion = String(payload.accion);
    const operacion: AuditOperation = DB_OPERATIONS.has(accion)
      ? (accion as AuditOperation)
      : "INSERT";
    const entry: AuditLedgerEntry = await this.ledger.append({
      tabla: payload.tabla,
      operacion,
      registro_id: payload.id_registro,
      usuario_id: payload.id_usuario ?? context?.id_usuario,
      ip_origen: payload.ip_origen ?? context?.ip,
      user_agent: payload.user_agent ?? context?.user_agent,
      datos_anteriores: payload.datos_anteriores
        ? (sanitize(payload.datos_anteriores) as Record<string, unknown>)
        : null,
      datos_nuevos: {
        ...(payload.datos_nuevos
          ? (sanitize(payload.datos_nuevos) as Record<string, unknown>)
          : {}),
        ...(operacion === accion ? {} : { accion }),
      },
    });
    return {
      id_auditoria: entry.id_auditoria,
      hash_actual: entry.hash_sha256_actual,
    };
  }
}
