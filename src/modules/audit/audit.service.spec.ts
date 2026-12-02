import { runWithRequestContext } from "@common/database/request-context";
import { AuditChainVerifier } from "./audit-chain-verifier.service";
import { APPLICATION_EVENTS_TABLE, AuditService } from "./audit.service";
import { InMemoryAuditLedgerRepository } from "./infrastructure/in-memory-audit-ledger.repository";

describe("AuditService (Issue #17 — bitácora forense WORM)", () => {
  let ledger: InMemoryAuditLedgerRepository;
  let service: AuditService;

  beforeEach(() => {
    ledger = new InMemoryAuditLedgerRepository();
    service = new AuditService(ledger);
  });

  it("debe registrar un evento crítico y encadenar el hash SHA-256", async () => {
    const event1 = await service.logCriticalEvent({
      tipo_evento: "QR_SCAN",
      id_usuario: "user-1",
      id_estudiante: "est-1",
      payload: { lat: 4.81, lng: -75.69 },
    });

    expect(event1.hash_evento).toMatch(/^[0-9a-f]{64}$/);
    expect(event1.inmutable).toBe(true);
    expect(event1.secuencia).toBe(1);

    const event2 = await service.logCriticalEvent({
      tipo_evento: "CUSTODY_TRANSITION",
      id_usuario: "user-1",
      id_estudiante: "est-1",
      payload: { to: "A_BORDO_VEHICULO" },
    });

    expect(event2.hash_anterior).toBe(event1.hash_evento);
    expect(event2.secuencia).toBe(2);
    await expect(new AuditChainVerifier(ledger).recompute(10)).resolves.toMatchObject({
      cadena_integra: true,
      total_verificados: 2,
    });
  });

  it("sanitiza PII antes de sellar el eslabón (Ley 1581): el dato jamás podría borrarse después", async () => {
    await service.logCriticalEvent({
      tipo_evento: "LOGIN_FAILED",
      payload: { email: "acudiente@correo.co", documento: "1088123456", motivo: "clave" },
    });

    const [entry] = await ledger.readChain(1, 1);
    const datos = JSON.parse(entry.datos_nuevos_canonico ?? "{}");
    expect(entry.tabla).toBe(APPLICATION_EVENTS_TABLE);
    expect(datos.payload).toEqual({
      email: "[REDACTADO]",
      documento: "[REDACTADO]",
      motivo: "clave",
    });
  });

  it("toma actor, IP y User-Agent del contexto de la petición cuando el evento no los trae", async () => {
    await runWithRequestContext(
      {
        id_usuario: "018e38d9-3f00-7200-a000-000000000005",
        roles: ["MONITORA"],
        ip: "10.9.8.7",
        user_agent: "app-monitora",
      },
      () => service.logCriticalEvent({ tipo_evento: "QR_SCAN", payload: {} }),
    );

    const [entry] = await ledger.readChain(1, 1);
    expect(entry).toMatchObject({
      usuario_id: "018e38d9-3f00-7200-a000-000000000005",
      ip_origen: "10.9.8.7",
      user_agent: "app-monitora",
    });
  });

  it("recordAudit (IAuditLedgerPort) mapea operaciones de BD y conserva acciones de dominio", async () => {
    const r1 = await service.recordAudit({
      tabla: "estudiante",
      id_registro: "018e38d9-3f00-7200-a000-000000000001",
      accion: "UPDATE",
      datos_anteriores: { grado: "5A" },
      datos_nuevos: { grado: "6A" },
    });
    await service.recordAudit({
      tabla: "viaje",
      id_registro: "018e38d9-3f00-7200-a000-000000000002",
      accion: "QR_SCAN",
    });

    const [first, second] = await ledger.readChain(1, 2);
    expect(r1.hash_actual).toBe(first.hash_sha256_actual);
    expect(first.operacion).toBe("UPDATE");
    expect(second.operacion).toBe("INSERT");
    expect(JSON.parse(second.datos_nuevos_canonico ?? "{}")).toEqual({ accion: "QR_SCAN" });
  });

  it("sin repositorio inyectado funciona en memoria (compatibilidad con pruebas existentes)", async () => {
    const standalone = new AuditService();
    await expect(
      standalone.logCriticalEvent({ tipo_evento: "X", payload: {} }),
    ).resolves.toMatchObject({ secuencia: 1, inmutable: true });
  });
});
