# Matriz de Trazabilidad — Issues #1 a #23

Trazabilidad entre los issues implementados (Sprints 0 a 4 e issues `#21`, `#22` y `#23` de automatización CI), los módulos del backend y su documentación técnica.

> **Fuera de alcance:** los issues posteriores a `#23` se documentan en sus propios PR.

## Tabla Issue → Módulo → Documento

| Issue | Sprint | Título resumido | Módulo(s) en código | Documento(s) | Estado |
| --- | --- | --- | --- | --- | --- |
| `#1` | Sprint 0 | Orquestación general y arquitectura del backend | `src/main.ts`, `src/app.module.ts`, `src/config/`, `src/common/` | [README.md](../README.md), [backend-blueprint.md](architecture/backend-blueprint.md), [ADR-001](adr/ADR-001-arquitectura-hexagonal.md), [ADR-002](adr/ADR-002-inmutabilidad-criptografica-worm.md) | Documentado |
| `#2` | Sprint 0 | Base de datos PostgreSQL 16 + PostGIS y migraciones V001–V010 | `db/migrations/V001`–`V010`, `db/docker-compose.yml`, `docker/postgres/`, `db/scripts/` | [database-migrations.md](modules/database-migrations.md), [README.md](../README.md) | Documentado |
| `#3` | Sprint 1 | Autenticación JWT con rotación, RBAC y MFA | `src/modules/auth/`, `src/modules/mailer/`, `src/common/guards/` | [auth.md](modules/auth.md) | Documentado |
| `#4` | Sprint 1 | Criptovault AES-256-GCM y Blind Indexing | `src/common/crypto/`, `src/common/security/`, `src/modules/students/`, `db/migrations/V011` | [crypto-vault.md](modules/crypto-vault.md) | Documentado |
| `#5` | Sprint 1 | Importación masiva de matrículas | `src/modules/students/import/`, `db/migrations/V012` | [enrollment-import.md](modules/enrollment-import.md) | Documentado |
| `#6` | Sprint 2 | Modelado geoespacial, rutas, paradas y geocercas | `src/modules/routes/`, `db/migrations/V013` | [geo.md](modules/geo.md) | Documentado |
| `#7` | Sprint 2 | Custodia física: máquina de estados FSM y WORM | `src/modules/custody/`, `src/modules/trips/`, `db/migrations/V014` | [custody.md](modules/custody.md) | Documentado |
| `#8` | Sprint 2 | Abordaje QR atómico y prevención de sobrecupo | `src/modules/attendance/`, `db/migrations/V015` | [qr-boarding.md](modules/qr-boarding.md) | Documentado |
| `#9` | Sprint 2 | Receptores de entrega, desembarque y retorno seguro | `src/modules/attendance/`, `db/migrations/V016` | [delivery-recipients.md](modules/delivery-recipients.md) | Documentado |
| `#10` | Sprint 2 | Motor de protección preventiva contra alertas judiciales activas | `src/modules/custody/judicial-alerts/`, `src/modules/attendance/`, `src/modules/notifications/`, `db/migrations/V017` | [judicial-alerts.md](modules/judicial-alerts.md) | Documentado |
| `#11` | Sprint 2 | Gestión transaccional de pasajeros ocasionales y reasignación de cupos | `src/modules/passengers/`, `src/config/env.validation.ts`, `db/migrations/V018` | [occasional-passengers.md](modules/occasional-passengers.md) | Documentado |
| `#12` | Sprint 3 | Ingesta de telemetría IoT vehicular vía broker MQTT y almacenamiento particionado | `src/modules/telemetry/`, `src/config/env.validation.ts`, `docker/mosquitto/`, `db/docker-compose.yml`, `db/migrations/V019` | [telemetry.md](modules/telemetry.md), [README.md](../README.md) | Documentado |
| `#13` | Sprint 3 | Motor de detección de desvíos de ruta (> 300 m) y paradas prolongadas en streaming | `src/modules/geo-monitoring/`, `src/app.module.ts` | [geo-monitoring.md](modules/geo-monitoring.md), [README.md](../README.md) | Documentado |
| `#14` | Sprint 3 | Pasarela WebSocket Socket.IO con salas segmentadas y aislamiento familiar | `src/modules/realtime/`, `src/config/env.validation.ts`, `.env.example`, `src/app.module.ts` | [realtime-tracking.md](modules/realtime-tracking.md), [README.md](../README.md) | Documentado |
| `#15` | Sprint 3 | Despachador de notificaciones y eventos en tiempo real con WebSocket / Socket.IO | `src/modules/notifications/`, `src/modules/realtime/` (sala familiar), `src/modules/attendance/boarding-notification-queue.service.ts`, `src/modules/custody/custody.controller.ts`, `src/config/env.validation.ts`, `.env.example` | [notifications-realtime.md](modules/notifications-realtime.md), [README.md](../README.md) | Documentado |
| `#16` | Sprint 3 | Sincronización offline idempotente para dispositivos móviles de monitores | `src/modules/offline/`, `src/config/env.validation.ts`, `.env.example` | [offline-sync.md](modules/offline-sync.md), [README.md](../README.md) | Documentado |
| `#17` | Sprint 4 | Bitácora forense encadenada SHA-256 e inmutabilidad WORM | `src/modules/audit/`, `src/common/database/`, `src/common/interceptors/transform.interceptor.ts`, `src/config/env.validation.ts`, `.env.example`, `db/migrations/V020`, `db/scripts/test-forensic-audit.sql` | [forensic-audit.md](modules/forensic-audit.md), [ADR-002](adr/ADR-002-inmutabilidad-criptografica-worm.md), [README.md](../README.md) | Documentado |
| `#18` | Sprint 4 | Facturación, cartera y pagos desacoplados con inmunidad operativa | `src/modules/billing/`, `src/config/env.validation.ts`, `.env.example`, `db/migrations/V021` | [billing.md](modules/billing.md), [README.md](../README.md) | Documentado |
| `#19` | Sprint 4 | Row-Level Security y hardening de privilegios mínimos ASVS L2 | `db/migrations/V022`, `src/common/database/`, `src/common/security/`, `src/common/filters/all-exceptions.filter.ts`, `src/main.ts`, `src/app.module.ts`, repositorios `infrastructure/postgres-*` (pool contextualizado), `src/config/env.validation.ts`, `.env.example` | [security-rls-hardening.md](modules/security-rls-hardening.md), [README.md](../README.md) | Documentado |
| `#20` | Sprint 4 | Suite integral de verificación de invariantes de negocio y pruebas E2E | `db/tests/test_suite_camino_seguro.sql`, `test/auth.e2e-spec.ts`, `test/boarding-disembark-custody.e2e-spec.ts`, `test/audit-telemetry-ws.e2e-spec.ts` | [e2e-invariants-testing.md](modules/e2e-invariants-testing.md), [README.md](../README.md) | Documentado |
| `#21` | Automatización | Pipeline de integración continua con linter, análisis SAST CodeQL y verificación de compilación | `.github/workflows/ci-pipeline.yml`, `.eslintrc.js`, `.eslintignore`, `package.json`, `package-lock.json` | [ci-pipeline.md](modules/ci-pipeline.md), [README.md](../README.md) | Documentado |
| `#22` | Automatización | Verificación automatizada de migraciones DDL (`V001`–`V010`) y extensiones PostGIS en GitHub Actions | `.github/workflows/ci-db.yml` | [ci-db-migrations.md](modules/ci-db-migrations.md), [README.md](../README.md) | Documentado |
| `#23` | Automatización | Automatización de suite E2E, invariantes SQL y reportes de cobertura en GitHub Actions | `.github/workflows/ci-e2e.yml`, `test/jest-e2e.json` | [ci-e2e-coverage.md](modules/ci-e2e-coverage.md), [README.md](../README.md) | Documentado |

---

## Puertos Hexagonales Reales (`src/common/ports/`)

Complementando [backend-blueprint.md](architecture/backend-blueprint.md) (que lista 6 puertos), el núcleo transversal implementa actualmente **7 interfaces de dominio** en `src/common/ports/`:

1. `IRepository` (`repository.port.ts`)
2. `ICryptoVaultPort` (`crypto-vault.port.ts`)
3. `IAuditLedgerPort` (`audit-ledger.port.ts`)
4. `IEventDispatcherPort` (`event-dispatcher.port.ts`)
5. `ITelemetryIngestionPort` (`telemetry-ingestion.port.ts`)
6. `ICustodyFsmPort` (`custody-fsm.port.ts`)
7. `INotificationSenderPort` (`notification-sender.port.ts`)
> `IBillingIsolationPort` se retiró en el issue `#18`: exponía `canBoardBus` a los módulos logísticos, justo el acoplamiento que RN-01 prohíbe. El subdominio financiero tiene su propio puerto `IBillingRepository` en `src/modules/billing/domain/`.
