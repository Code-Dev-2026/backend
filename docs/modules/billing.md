# Facturación, Cartera y Pagos con Inmunidad Operativa (`BillingModule`)

- **Issue de referencia:** `#18` — *feat(billing): esquema desacoplado de facturación, cartera y pagos con inmunidad operativa* (Sprint 4).
- **Fuentes en el código:**
  - `src/modules/billing/` (`billing.module.ts`, `billing.controller.ts`, `billing.service.ts`)
  - Dominio: `domain/billing.types.ts`, `domain/billing.policies.ts` (estados de cartera y de factura), `domain/billing-repository.port.ts`
  - DTO: `dto/billing.dto.ts`
  - Adaptadores: `infrastructure/in-memory-billing.repository.ts`, `infrastructure/postgres-billing.repository.ts`
  - Pruebas: `billing.policies.spec.ts`, `billing.service.spec.ts`, `billing.http.spec.ts`, `billing-immunity.architecture.spec.ts`, `infrastructure/postgres-billing.repository.integration.spec.ts`
  - DDL: `V009` (esquema `billing`), `V010` (privilegios) y `V021__billing_module_and_operational_immunity.sql` (+ `undo/U021`)
  - **Retirado:** el stub `GET /billing-isolation/student/:id/status` y el puerto `IBillingIsolationPort`. El stub no exigía rol: una monitora o un conductor podía consultar la cartera de una familia (violaba `RNF-02`). El puerto ofrecía `canBoardBus` a los módulos logísticos, justo el acoplamiento que la issue prohíbe.

---

## 1. Regla de negocio RN-01: inmunidad de custodia

> El estado de mora **jamás** bloquea el abordaje ni el descenso del menor, ni muestra mensajes de cobro a la monitora o al conductor.

La regla no depende de un `if` que alguien pueda olvidar. Se cumple **por construcción**:

| Capa | Garantía | Verificación |
| --- | --- | --- |
| Módulos | `CustodyModule`, `AttendanceModule` (abordaje/descenso), `OfflineModule`, `PassengersModule`, `TripsModule`, `RealtimeModule`, `TelemetryModule`, `GeoMonitoringModule` y `NotificationsModule` no alcanzan `BillingModule` en su grafo de imports. `BillingModule` solo importa `AuditModule`. | `billing-immunity.architecture.spec.ts` recorre el grafo de NestJS (`imports`, `forwardRef`, módulos dinámicos), con un control positivo |
| Código fuente | Ningún archivo de los directorios logísticos importa rutas `/billing` ni menciona `billing.cartera/factura/pago`. | Mismo spec (escaneo de fuentes) |
| Base de datos | `app_user` y `app_user_operations` no tienen privilegios sobre `billing.*`, tampoco en tablas futuras (`ALTER DEFAULT PRIVILEGES`). | Integración: ambos roles reciben `42501` |
| Comportamiento | Con 60 días de mora, `POST /asistencia/abordaje` responde `200` y la respuesta no contiene `mora`, `cartera`, `saldo`, `factura`, `deuda`, `pago` ni `cobro`. | `billing.http.spec.ts` (criterio de aceptación) |

`SUSPENDIDO` significa **suspensión administrativa de la cuenta** (por ejemplo, condiciones comerciales), nunca del servicio de ruta. Así queda en el `COMMENT` de la columna (`V021`).

---

## 2. Estados de cartera (`computeCarteraStatus`)

| Estado | Regla |
| --- | --- |
| `AL_DIA` | Ninguna factura abierta vencida |
| `EN_MORA` | La factura abierta más antigua venció hace 1 a `BILLING_SUSPENSION_DAYS - 1` días |
| `SUSPENDIDO` | Mora mayor o igual a `BILLING_SUSPENSION_DAYS` (90 por defecto) |
| `EXONERADO`, `INACTIVO` | Estados manuales que el recálculo respeta |

Una factura está abierta si no está `ANULADA` y tiene saldo. `saldo_pendiente` es la suma de los saldos abiertos. El estado de cada factura (`EMITIDA`, `VENCIDA`, `PAGO_PARCIAL`, `PAGADA`) sale de lo pagado y de la fecha de corte.

---

## 3. Endpoints (`ADMINISTRADOR_CARTERA`; los demás roles reciben `403`)

| Método y ruta | Descripción | Códigos |
| --- | --- | --- |
| `POST /api/v1/billing/carteras` | Abrir la cartera de un estudiante (`id_estudiante`, `id_acudiente_titular`) | `201`, `409 CARTERA_DUPLICADA`, `422 REFERENCIA_INEXISTENTE` |
| `GET /api/v1/billing/carteras?estado=` | Listar carteras | `200` |
| `POST /api/v1/billing/carteras/recalcular` | Corte masivo de estados | `200` con el total por estado |
| `GET /api/v1/billing/estudiantes/:id/estado-cuenta` | Cartera recalculada y facturas | `200`, `404` |
| `POST /api/v1/billing/facturas` | Factura mensual (`periodo_mes`, `periodo_anio`, `subtotal`, `descuento`, `fecha_vencimiento`), **idempotente por periodo** (`creada: false` si ya existía) | `201`, `400`, `404` |
| `POST /api/v1/billing/pagos` | Pago aprobado (`id_factura`, `monto`, `metodo_pago`, `referencia_transaccion`), **idempotente por referencia** | `201`, `409 REFERENCIA_DUPLICADA`, `422 PAGO_EXCEDE_SALDO` / `FACTURA_NO_PAGABLE` |

**Concurrencia:**

- Pagos: `SELECT … FOR UPDATE` sobre la factura. Dos pagos simultáneos que juntos exceden el saldo no pasan los dos.
- Facturas: dos emisiones simultáneas del mismo periodo crean una sola fila. Las protegen el índice parcial `uq_factura_cartera_periodo_vigente` y `ON CONFLICT DO NOTHING`.

**Trazabilidad:** abrir cartera, emitir factura y registrar pago quedan en la bitácora forense (`AuditService`) con identificadores y estados, **sin montos**. La bitácora la lee el rol de la API general, y los valores financieros no deben salir del esquema `billing`.

---

## 4. Configuración

| Variable | Defecto | Uso |
| --- | --- | --- |
| `BILLING_USE_POSTGRES` | `false` | Activa `PostgresBillingRepository` |
| `BILLING_DB_USER` | `app_user_billing` | Rol dedicado del esquema `billing` (pool propio, separado del de la API) |
| `BILLING_DB_PASSWORD` | *(vacío)* | Contraseña de ese rol |
| `BILLING_SUSPENSION_DAYS` | `90` | Días de mora para pasar a `SUSPENDIDO` |

---

## 5. Pruebas

```bash
npx jest src/modules/billing
RUN_POSTGRES_TESTS=true DB_PASSWORD=<app_user> BILLING_DB_PASSWORD=<app_user_billing> \
  DB_OPERATIONS_PASSWORD=<app_user_operations> npx jest src/modules/billing/infrastructure --runInBand
```

Fuera de alcance según la issue: pasarela de recaudo en línea con débito automático.
