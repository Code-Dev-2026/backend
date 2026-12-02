import { generateKeyPairSync } from "crypto";
import { ConfigService } from "@nestjs/config";
import { DualVerificationResult } from "./audit-chain-verifier.service";
import {
  AuditReportGenerator,
  stableStringify,
} from "./audit-report-generator.service";
import { EvidenceSigner } from "./infrastructure/evidence-signer";
import { InMemoryAuditLedgerRepository } from "./infrastructure/in-memory-audit-ledger.repository";
import { renderTextPdf } from "./infrastructure/simple-pdf.writer";

const verification: DualVerificationResult = {
  aplicacion: {
    total_verificados: 3,
    cadena_integra: true,
    secuencia_fallo: null,
    motivo_fallo: "Cadena criptografica integra sin alteraciones",
    ultimo_hash: "a".repeat(64),
  },
  motor_sql: null,
  cadena_integra: true,
};

const meta = {
  emitido_en: new Date("2026-12-01T12:00:00.000Z"),
  emitido_por: "018e38d9-3f00-7200-a000-000000000099",
};

describe("AuditReportGenerator (Issue #17 — SRP: formatear y consolidar evidencia)", () => {
  const generator = new AuditReportGenerator(new EvidenceSigner());

  it("emite una constancia cuyo resumen y firma Ed25519 verifica un tercero", () => {
    const cert = generator.buildCertificate(verification, 5000, meta);

    expect(cert.tipo).toBe("CONSTANCIA_INTEGRIDAD_BITACORA");
    expect(AuditReportGenerator.digestOf(cert)).toBe(cert.resumen_criptografico);
    expect(EvidenceSigner.verify(cert.resumen_criptografico, cert.firma)).toBe(true);
  });

  it("cualquier alteración del documento invalida resumen y firma", () => {
    const cert = generator.buildCertificate(verification, 5000, meta);
    const forged = {
      ...cert,
      verificacion: { ...cert.verificacion, cadena_integra: false },
    };

    const digest = AuditReportGenerator.digestOf(forged);
    expect(digest).not.toBe(cert.resumen_criptografico);
    expect(EvidenceSigner.verify(digest, cert.firma)).toBe(false);
  });

  it("reporte probatorio con eslabones, filtros y PDF válido", async () => {
    const ledger = new InMemoryAuditLedgerRepository();
    await ledger.append({ tabla: "incidente", operacion: "INSERT", datos_nuevos: { a: 1 } });
    await ledger.append({ tabla: "incidente", operacion: "UPDATE", datos_nuevos: { a: 2 } });
    const entries = await ledger.readChain(1, 10);

    const report = generator.buildEvidenceReport(
      entries,
      verification,
      { tabla: "incidente", limite: 10 },
      meta,
    );
    const pdf = generator.reportToPdf(report);
    const text = pdf.toString("latin1");

    expect(report.total_entradas).toBe(2);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain(report.resumen_criptografico);
    expect(text).toContain(entries[1].hash_sha256_actual);
    expect(text).toContain("CADENA INTEGRA");

    // El desplazamiento de startxref apunta a la tabla xref real.
    const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe("xref");
  });

  it("pagina documentos largos y mantiene una sola hoja para la constancia", () => {
    const cert = generator.buildCertificate(verification, 5000, meta);
    expect(generator.certificateToPdf(cert).toString("latin1")).toContain("/Count 1");

    const lines = Array.from({ length: 300 }, (_, i) => `linea ${i}`);
    expect(renderTextPdf("t", lines).toString("latin1")).toContain("/Count 5");
  });

  it("serialización estable: el orden de las llaves no cambia el resumen", () => {
    expect(stableStringify({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}',
    );
  });

  it("usa la llave configurada (AUDIT_SIGNING_PRIVATE_KEY) y exige llave en producción", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const config = (values: Record<string, string>) =>
      ({ get: (k: string) => values[k] }) as unknown as ConfigService;

    const signer = new EvidenceSigner(
      config({ AUDIT_SIGNING_PRIVATE_KEY: Buffer.from(pem).toString("base64") }),
    );
    const sig = signer.signDigest("abc");
    expect(sig.llave_publica_pem).toBe(
      publicKey.export({ type: "spki", format: "pem" }).toString(),
    );
    expect(() => new EvidenceSigner(config({ NODE_ENV: "production" }))).toThrow(
      "AUDIT_SIGNING_PRIVATE_KEY",
    );
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    expect(() => new EvidenceSigner(config({ AUDIT_SIGNING_PRIVATE_KEY: rsa }))).toThrow(
      "Ed25519",
    );
  });
});
