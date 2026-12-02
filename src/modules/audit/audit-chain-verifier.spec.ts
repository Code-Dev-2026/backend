import { AuditChainVerifier } from "./audit-chain-verifier.service";
import { canonicalLinkPayload, GENESIS_HASH, toMicrosecondIso } from "./domain/audit-chain";
import { ChainVerificationResult } from "./domain/audit-ledger.types";
import { InMemoryAuditLedgerRepository } from "./infrastructure/in-memory-audit-ledger.repository";

async function seed(ledger: InMemoryAuditLedgerRepository, n: number) {
  for (let i = 1; i <= n; i += 1) {
    await ledger.append({
      tabla: "incidente",
      operacion: "INSERT",
      registro_id: `018e38d9-3f00-7200-a000-${String(i).padStart(12, "0")}`,
      datos_nuevos: { n: i, tipo_incidente: "PRUEBA" },
    });
  }
}

describe("AuditChainVerifier (Issue #17 — SRP: recalcular y contrastar eslabones)", () => {
  let ledger: InMemoryAuditLedgerRepository;
  let verifier: AuditChainVerifier;

  beforeEach(() => {
    ledger = new InMemoryAuditLedgerRepository();
    verifier = new AuditChainVerifier(ledger);
  });

  it("500 operaciones registradas → cadena_integra = true sin saltos ni alteraciones", async () => {
    await seed(ledger, 500);

    const result = await verifier.recompute(500);

    expect(result).toMatchObject({
      total_verificados: 500,
      cadena_integra: true,
      secuencia_fallo: null,
    });
    const last = (await ledger.readChain(500, 1))[0];
    expect(result.ultimo_hash).toBe(last.hash_sha256_actual);
  });

  it("recorre la cadena en páginas (más de 1000 eslabones)", async () => {
    await seed(ledger, 1205);
    await expect(verifier.recompute(5000)).resolves.toMatchObject({
      total_verificados: 1205,
      cadena_integra: true,
    });
  });

  it("detecta datos alterados en un eslabón intermedio (corrupción de hash)", async () => {
    await seed(ledger, 50);
    ledger.tamperForTesting(23, { datos_nuevos_canonico: '{"n":-1}' });

    const result = await verifier.recompute(50);

    expect(result.cadena_integra).toBe(false);
    expect(result.secuencia_fallo).toBe(23);
    expect(result.motivo_fallo).toContain("Hash manipulado");
  });

  it("detecta un hash recalculado por el atacante (rompe el enlace del siguiente)", async () => {
    await seed(ledger, 10);
    const [victim] = await ledger.readChain(4, 1);
    const forged = { ...victim, datos_nuevos_canonico: '{"n":999}' };
    const { createHash } = await import("crypto");
    ledger.tamperForTesting(4, {
      datos_nuevos_canonico: forged.datos_nuevos_canonico,
      hash_sha256_actual: createHash("sha256")
        .update(canonicalLinkPayload(forged))
        .digest("hex"),
    });

    const result = await verifier.recompute(10);

    expect(result).toMatchObject({ cadena_integra: false, secuencia_fallo: 5 });
    expect(result.motivo_fallo).toContain("Ruptura de enlace");
  });

  it("detecta la eliminación de un eslabón (salto de secuencia)", async () => {
    await seed(ledger, 10);
    ledger.removeForTesting(6);

    const result = await verifier.recompute(10);

    expect(result).toMatchObject({ cadena_integra: false, secuencia_fallo: 7 });
    expect(result.motivo_fallo).toContain("Salto de secuencia");
  });

  it("el primer eslabón enlaza con el génesis", async () => {
    await seed(ledger, 1);
    const [first] = await ledger.readChain(1, 1);
    expect(first.hash_sha256_anterior).toBe(GENESIS_HASH);
    expect(first.fecha_hora_utc).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
  });

  it("verificación doble: basta con que el motor SQL falle para declarar la cadena comprometida", async () => {
    await seed(ledger, 3);
    const engine: ChainVerificationResult = {
      total_verificados: 2,
      cadena_integra: false,
      secuencia_fallo: 2,
      motivo_fallo: "Hash manipulado o corrupto en secuencia 2",
      ultimo_hash: null,
    };
    jest.spyOn(ledger, "verifyInEngine").mockResolvedValue(engine);

    const result = await verifier.verify(3);

    expect(result.aplicacion.cadena_integra).toBe(true);
    expect(result.motor_sql).toEqual(engine);
    expect(result.cadena_integra).toBe(false);
  });

  it("formato de fecha canónico con microsegundos como to_char(... 'US')", () => {
    expect(toMicrosecondIso(new Date("2026-12-01T10:20:30.456Z"))).toBe(
      "2026-12-01T10:20:30.456000Z",
    );
  });
});
