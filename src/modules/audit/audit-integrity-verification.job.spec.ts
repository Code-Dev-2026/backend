import { ConfigService } from "@nestjs/config";
import { AuditChainVerifier } from "./audit-chain-verifier.service";
import { AuditIntegrityVerificationJob } from "./audit-integrity-verification.job";
import { AuditService } from "./audit.service";
import { InMemoryAuditLedgerRepository } from "./infrastructure/in-memory-audit-ledger.repository";

const config = (values: Record<string, unknown>) =>
  ({ get: (k: string) => values[k] }) as unknown as ConfigService;

describe("AuditIntegrityVerificationJob (Issue #17 — verificador diario)", () => {
  let ledger: InMemoryAuditLedgerRepository;
  let audit: AuditService;
  let job: AuditIntegrityVerificationJob;

  beforeEach(async () => {
    ledger = new InMemoryAuditLedgerRepository();
    audit = new AuditService(ledger);
    job = new AuditIntegrityVerificationJob(
      new AuditChainVerifier(ledger),
      audit,
      config({ AUDIT_VERIFY_JOB_HOUR: 2, AUDIT_VERIFY_JOB_MINUTE: 30 }),
    );
    for (let i = 0; i < 5; i += 1) {
      await audit.logCriticalEvent({ tipo_evento: "QR_SCAN", payload: { i } });
    }
  });

  it("no corre antes de la hora programada y corre una sola vez por día", async () => {
    const day = (h: number, m: number) => new Date(2026, 11, 1, h, m);

    await expect(job.tick(day(2, 29))).resolves.toBeNull();
    await expect(job.tick(day(2, 30))).resolves.toMatchObject({ cadena_integra: true });
    await expect(job.tick(day(23, 0))).resolves.toBeNull();
    await expect(job.tick(new Date(2026, 11, 2, 3, 0))).resolves.toMatchObject({
      cadena_integra: true,
    });
  });

  it("ante una cadena comprometida deja constancia forense del hallazgo", async () => {
    ledger.tamperForTesting(3, { datos_nuevos_canonico: '{"x":1}' });

    const result = await job.run();

    expect(result.cadena_integra).toBe(false);
    expect(job.getLastResult()).toBe(result);
    const chain = await ledger.readChain(1, 100);
    const alert = JSON.parse(chain[chain.length - 1].datos_nuevos_canonico ?? "{}");
    expect(alert).toMatchObject({
      tipo_evento: "AUDIT_CHAIN_COMPROMISED",
      payload: { secuencia_fallo: 3, verificacion_aplicacion: false },
    });
  });

  it("solo programa el temporizador si AUDIT_VERIFY_JOB_ENABLED=true", () => {
    const spy = jest.spyOn(global, "setInterval");
    job.onModuleInit();
    expect(spy).not.toHaveBeenCalled();

    const enabled = new AuditIntegrityVerificationJob(
      new AuditChainVerifier(ledger),
      audit,
      config({ AUDIT_VERIFY_JOB_ENABLED: "true", AUDIT_VERIFY_JOB_INTERVAL_MS: 5000 }),
    );
    enabled.onModuleInit();
    expect(spy).toHaveBeenCalledWith(expect.any(Function), 5000);
    enabled.onModuleDestroy();
    spy.mockRestore();
  });
});
