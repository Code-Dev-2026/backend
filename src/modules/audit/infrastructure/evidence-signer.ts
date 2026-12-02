import { Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  KeyObject,
  sign,
  verify,
} from "crypto";

export interface EvidenceSignature {
  algoritmo: "Ed25519";
  /** Firma Base64 sobre el resumen SHA-256 (hex) de la constancia. */
  firma: string;
  /** Llave pública SPKI en PEM para que el perito verifique la firma. */
  llave_publica_pem: string;
  /** SHA-256 (hex) de la llave pública DER: identifica la llave firmante. */
  huella_llave: string;
}

/**
 * Firma digital Ed25519 de constancias periciales (Issue #17, RF-17).
 * La llave privada llega por AUDIT_SIGNING_PRIVATE_KEY (PEM PKCS#8, admite `\n`
 * escapados o Base64 del PEM). Sin llave: en producción el arranque falla; en
 * desarrollo se usa una llave efímera y se advierte en el log.
 */
@Injectable()
export class EvidenceSigner {
  private readonly logger = new Logger(EvidenceSigner.name);
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;

  constructor(@Optional() config?: ConfigService) {
    const raw = config?.get<string>("AUDIT_SIGNING_PRIVATE_KEY");
    if (raw) {
      this.privateKey = createPrivateKey(decodePem(raw));
      if (this.privateKey.asymmetricKeyType !== "ed25519") {
        throw new Error("AUDIT_SIGNING_PRIVATE_KEY debe ser una llave Ed25519.");
      }
    } else {
      if (config?.get<string>("NODE_ENV") === "production") {
        throw new Error(
          "AUDIT_SIGNING_PRIVATE_KEY es obligatoria en producción para firmar constancias periciales.",
        );
      }
      this.privateKey = generateKeyPairSync("ed25519").privateKey;
      this.logger.warn(
        "AUDIT_SIGNING_PRIVATE_KEY no definida: se usa una llave Ed25519 efímera (solo desarrollo).",
      );
    }
    this.publicKey = createPublicKey(this.privateKey);
  }

  signDigest(digestHex: string): EvidenceSignature {
    const signature = sign(null, Buffer.from(digestHex, "utf8"), this.privateKey);
    const publicDer = this.publicKey.export({ type: "spki", format: "der" });
    return {
      algoritmo: "Ed25519",
      firma: signature.toString("base64"),
      llave_publica_pem: this.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
      huella_llave: createHash("sha256").update(publicDer).digest("hex"),
    };
  }

  /** Verificación pública (la misma que haría un perito con OpenSSL). */
  static verify(digestHex: string, signature: EvidenceSignature): boolean {
    return verify(
      null,
      Buffer.from(digestHex, "utf8"),
      createPublicKey(signature.llave_publica_pem),
      Buffer.from(signature.firma, "base64"),
    );
  }
}

function decodePem(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("-----BEGIN")) {
    return trimmed.replace(/\\n/g, "\n");
  }
  return Buffer.from(trimmed, "base64").toString("utf8");
}
