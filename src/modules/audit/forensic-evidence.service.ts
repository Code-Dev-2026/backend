import { Inject, Injectable } from "@nestjs/common";
import { AuditChainVerifier } from "./audit-chain-verifier.service";
import { AuditService } from "./audit.service";
import {
  AuditReportGenerator,
  EvidenceFilters,
  EvidenceReport,
  IntegrityCertificate,
} from "./audit-report-generator.service";
import {
  AUDIT_LEDGER_REPOSITORY,
  IAuditLedgerRepository,
} from "./domain/audit-ledger.port";

/** Reloj inyectable para el sello de emisión de constancias. */
export const FORENSIC_CLOCK = "FORENSIC_CLOCK";

export interface EvidenceQuery {
  desde?: Date;
  hasta?: Date;
  tabla?: string;
  registro_id?: string;
  limite: number;
}

/**
 * Caso de uso de constancias y reportes probatorios (RF-17): coordina la lectura
 * de la bitácora, la verificación doble de la cadena y la emisión firmada.
 */
@Injectable()
export class ForensicEvidenceService {
  constructor(
    @Inject(AUDIT_LEDGER_REPOSITORY)
    private readonly ledger: IAuditLedgerRepository,
    private readonly verifier: AuditChainVerifier,
    private readonly generator: AuditReportGenerator,
    private readonly audit: AuditService,
    @Inject(FORENSIC_CLOCK)
    private readonly clock: () => Date,
  ) {}

  async issueIntegrityCertificate(
    limite: number,
    emitidoPor: string | null,
  ): Promise<IntegrityCertificate> {
    const verificacion = await this.verifier.verify(limite);
    const certificate = this.generator.buildCertificate(verificacion, limite, {
      emitido_en: this.clock(),
      emitido_por: emitidoPor,
    });
    await this.recordIssuance(certificate.tipo, certificate.resumen_criptografico, {
      cadena_integra: verificacion.cadena_integra,
      total_verificados: verificacion.aplicacion.total_verificados,
    });
    return certificate;
  }

  /**
   * Reporte de los eslabones que cumplen el filtro, con la verificación de la
   * cadena completa hasta el último eslabón incluido (prueba que ninguno de los
   * reportados, ni los anteriores, fue alterado).
   */
  async issueEvidenceReport(
    query: EvidenceQuery,
    emitidoPor: string | null,
  ): Promise<EvidenceReport> {
    const entradas = await this.ledger.findEntries(query);
    const hasta = entradas.reduce((max, e) => Math.max(max, e.secuencia), 0);
    const verificacion = await this.verifier.verify(Math.max(hasta, 1));

    const filtros: EvidenceFilters = {
      desde: query.desde?.toISOString(),
      hasta: query.hasta?.toISOString(),
      tabla: query.tabla,
      registro_id: query.registro_id,
      limite: query.limite,
    };
    const report = this.generator.buildEvidenceReport(
      entradas,
      verificacion,
      filtros,
      { emitido_en: this.clock(), emitido_por: emitidoPor },
    );
    await this.recordIssuance(report.tipo, report.resumen_criptografico, {
      cadena_integra: verificacion.cadena_integra,
      total_entradas: report.total_entradas,
      filtros,
    });
    return report;
  }

  /**
   * Cadena de custodia de la evidencia: cada emisión queda como eslabón nuevo
   * (quién la pidió, desde dónde y el resumen que firmó). Se registra después de
   * verificar, así la constancia describe la cadena tal como estaba al consultarla.
   */
  private async recordIssuance(
    tipo: string,
    resumen: string,
    detalle: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.logCriticalEvent({
      tipo_evento: "EVIDENCIA_FORENSE_EMITIDA",
      payload: { clase_evidencia: tipo, resumen_criptografico: resumen, ...detalle },
    });
  }
}
