import { Injectable } from "@nestjs/common";
import { createHash } from "crypto";
import { DualVerificationResult } from "./audit-chain-verifier.service";
import { AuditLedgerEntry } from "./domain/audit-ledger.types";
import {
  EvidenceSignature,
  EvidenceSigner,
} from "./infrastructure/evidence-signer";
import { renderTextPdf } from "./infrastructure/simple-pdf.writer";

export interface EvidenceMetadata {
  emitido_en: Date;
  emitido_por: string | null;
}

interface SignedDocument {
  /** SHA-256 (hex) del documento sin `resumen_criptografico` ni `firma`, con llaves ordenadas. */
  resumen_criptografico: string;
  firma: EvidenceSignature;
}

export interface IntegrityCertificate extends SignedDocument {
  tipo: "CONSTANCIA_INTEGRIDAD_BITACORA";
  emitido_en: string;
  emitido_por: string | null;
  limite_solicitado: number;
  verificacion: DualVerificationResult;
}

export interface EvidenceFilters {
  desde?: string;
  hasta?: string;
  tabla?: string;
  registro_id?: string;
  limite: number;
}

export interface EvidenceReport extends SignedDocument {
  tipo: "REPORTE_PROBATORIO_BITACORA";
  emitido_en: string;
  emitido_por: string | null;
  filtros: EvidenceFilters;
  total_entradas: number;
  entradas: AuditLedgerEntry[];
  verificacion: DualVerificationResult;
}

/**
 * SRP (Issue #17): consolida la evidencia en documentos firmados y los formatea
 * (JSON y PDF). No consulta la base de datos ni recalcula la cadena.
 */
@Injectable()
export class AuditReportGenerator {
  constructor(private readonly signer: EvidenceSigner) {}

  buildCertificate(
    verificacion: DualVerificationResult,
    limite: number,
    meta: EvidenceMetadata,
  ): IntegrityCertificate {
    return this.seal({
      tipo: "CONSTANCIA_INTEGRIDAD_BITACORA" as const,
      emitido_en: meta.emitido_en.toISOString(),
      emitido_por: meta.emitido_por,
      limite_solicitado: limite,
      verificacion,
    });
  }

  buildEvidenceReport(
    entradas: AuditLedgerEntry[],
    verificacion: DualVerificationResult,
    filtros: EvidenceFilters,
    meta: EvidenceMetadata,
  ): EvidenceReport {
    return this.seal({
      tipo: "REPORTE_PROBATORIO_BITACORA" as const,
      emitido_en: meta.emitido_en.toISOString(),
      emitido_por: meta.emitido_por,
      filtros,
      total_entradas: entradas.length,
      entradas,
      verificacion,
    });
  }

  certificateToPdf(doc: IntegrityCertificate): Buffer {
    return renderTextPdf("CONSTANCIA PERICIAL DE INTEGRIDAD - BITACORA FORENSE", [
      ...this.header(doc),
      ...this.verificationLines(doc.verificacion),
      ...this.signatureLines(doc),
    ]);
  }

  reportToPdf(doc: EvidenceReport): Buffer {
    const filtros = Object.entries(doc.filtros)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `  ${k}: ${String(v)}`);
    const entries = doc.entradas.flatMap((e) => [
      `#${e.secuencia}  ${e.fecha_hora_utc}  ${e.operacion} ${e.tabla}`,
      `   registro: ${e.registro_id ?? "-"}  usuario: ${e.usuario_id ?? "-"}  ip: ${e.ip_origen ?? "-"}`,
      `   hash anterior: ${e.hash_sha256_anterior}`,
      `   hash actual:   ${e.hash_sha256_actual}`,
    ]);
    return renderTextPdf("REPORTE PROBATORIO - BITACORA DE AUDITORIA FORENSE", [
      ...this.header(doc),
      "Filtros aplicados:",
      ...filtros,
      `Entradas incluidas: ${doc.total_entradas}`,
      "",
      ...this.verificationLines(doc.verificacion),
      "Eslabones:",
      ...entries,
      "",
      ...this.signatureLines(doc),
    ]);
  }

  /** Recalcula el resumen de un documento recibido (verificación por terceros). */
  static digestOf(doc: object): string {
    const { resumen_criptografico: _r, firma: _f, ...body } = doc as Record<
      string,
      unknown
    >;
    return createHash("sha256").update(stableStringify(body), "utf8").digest("hex");
  }

  private seal<T extends object>(body: T): T & SignedDocument {
    const resumen_criptografico = AuditReportGenerator.digestOf(body);
    return {
      ...body,
      resumen_criptografico,
      firma: this.signer.signDigest(resumen_criptografico),
    };
  }

  private header(doc: {
    tipo: string;
    emitido_en: string;
    emitido_por: string | null;
  }): string[] {
    return [
      "Sistema: Camino Seguro - Colegio San Benito del Otun",
      `Documento: ${doc.tipo}`,
      `Emitido (UTC): ${doc.emitido_en}`,
      `Emitido por (id_usuario): ${doc.emitido_por ?? "-"}`,
      "",
    ];
  }

  private verificationLines(v: DualVerificationResult): string[] {
    const lines = [
      `RESULTADO: ${v.cadena_integra ? "CADENA INTEGRA" : "CADENA COMPROMETIDA"}`,
      `Recalculo en aplicacion: ${v.aplicacion.total_verificados} eslabones, ` +
        `integra=${v.aplicacion.cadena_integra}`,
      `  ${v.aplicacion.motivo_fallo}`,
    ];
    if (v.aplicacion.ultimo_hash) {
      lines.push(`  ultimo hash verificado: ${v.aplicacion.ultimo_hash}`);
    }
    if (v.motor_sql) {
      lines.push(
        `fn_verificar_integridad_bitacora: ${v.motor_sql.total_verificados} eslabones, ` +
          `integra=${v.motor_sql.cadena_integra}`,
        `  ${v.motor_sql.motivo_fallo}`,
      );
    } else {
      lines.push("fn_verificar_integridad_bitacora: no disponible (adaptador en memoria)");
    }
    lines.push("");
    return lines;
  }

  private signatureLines(doc: SignedDocument): string[] {
    return [
      "FIRMA DIGITAL",
      `Resumen SHA-256 del documento: ${doc.resumen_criptografico}`,
      `Algoritmo: ${doc.firma.algoritmo}`,
      `Huella de la llave publica (SHA-256 DER): ${doc.firma.huella_llave}`,
      `Firma (Base64): ${doc.firma.firma}`,
      "Llave publica:",
      ...doc.firma.llave_publica_pem.trim().split("\n"),
      "",
      "Verificacion: el resumen es SHA-256 del JSON del documento sin los campos",
      "resumen_criptografico y firma, serializado con llaves ordenadas. La firma",
      "Ed25519 se calcula sobre el texto hexadecimal del resumen.",
    ];
  }
}

/** JSON con llaves ordenadas: serialización reproducible por cualquier perito. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}
