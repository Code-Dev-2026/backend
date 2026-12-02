# Suite Integral de Invariantes de Negocio y Pruebas E2E

- **Issue de referencia:** `#20` — *test(e2e): suite integral de verificación de invariantes de negocio y pruebas E2E* (Sprint 4: Hardening, informes y documentación).
- **Fuentes en el código:**
  - Suite SQL de invariantes (PostgreSQL 16 + PostGIS 3.4): `db/tests/test_suite_camino_seguro.sql`
  - Pruebas E2E NestJS / Supertest / Socket.IO:
    - `test/app.e2e-spec.ts`
    - `test/auth.e2e-spec.ts`
    - `test/boarding-disembark-custody.e2e-spec.ts`
    - `test/audit-telemetry-ws.e2e-spec.ts`
  - Configuración Jest E2E: `test/jest-e2e.json`

---

## 1. Propósito y Alcance

Certificar de forma reproducible e idempotente las invariantes críticas del SRS v2.0 antes de la puesta en marcha operativa:

- **Suite SQL (`db/tests/test_suite_camino_seguro.sql`):** valida en PostgreSQL 16 + PostGIS 3.4 los **Escenarios 1 al 6** sobre las tablas de los esquemas `public` (40 tablas base) y `billing` (3 tablas base), usando aserciones nativas `ASSERT` (`SET LOCAL plpgsql.check_asserts = on`) dentro de un bloque `BEGIN ... ROLLBACK` obligatorio.
- **Suite E2E (`npm run test:e2e`):** valida el servidor NestJS en modo de test mediante Jest, Supertest y `socket.io-client` sobre endpoints REST y pasarelas WebSocket (`/asistencia` y `/telemetria`).
- **Fuera de alcance del issue:** pruebas de usabilidad en dispositivos físicos de usuario final y automatización en GitHub Actions (Issue `#23`).

---

## 2. Suite SQL de Invariantes (`db/tests/test_suite_camino_seguro.sql`)

Cada escenario crea o reutiliza únicamente fixtures aislados dentro de la misma transacción y concluye con `ROLLBACK` obligatorio para garantizar idempotencia entre ejecuciones consecutivas.

| Bloque | Qué valida realmente el script | Aserciones / códigos verificados |
| --- | --- | --- |
| **Fase 0** | Extensiones (`postgis`, `pgcrypto`, `btree_gist`), 40 tablas base en `public`, 3 tablas en `billing` (`cartera`, `factura`, `pago`), `FORCE ROW LEVEL SECURITY` en 6 tablas (`V022`) y siembra aislada (vehículo con `capacidad_nominal = 2`, 3 estudiantes, cartera `SUSPENDIDO` con 120 días de mora en `billing`). | `ASSERT` de conteos de catálogo (`pg_extension`, `information_schema.tables`, `pg_class`). |
| **Escenario 1 — Abordaje normal** | Abordaje QR atómico (`fn_registrar_abordaje_atomico`) de 2 estudiantes hasta llenar `2/2`, incluyendo estudiante con `billing.cartera.estado_cartera = 'SUSPENDIDO'` (inmunidad operativa `RN-01`), encolamiento de notificación `ABORDAJE_EXITOSO`, inserción en `registro_gps` y cálculo de distancia a polilínea PostGIS (`ST_Distance`). | `aprobado = TRUE`, `codigo = 'ABORDAJE_EXITOSO'`, `estado_custodia = 'A_BORDO_VEHICULO'`, `total_a_bordo = 2`, distancia en ruta `<= 10 m` y punto desviado `> 300 m`. |
| **Escenario 2 — Sobrecupo (`RN-02`)** | Intento de abordar al 3er estudiante con vehículo lleno (`2/2`). | `aprobado = FALSE`, `codigo = 'DENEGADO_SOBRECUPO'`, `total_a_bordo = 2`, `id_asistencia IS NULL`, custodia en `NO_INICIADO`, incidente `INTENTO_SOBRECUPO` (`CRITICO`). |
| **Escenario 3 — Doble escaneo (`RN-05`)** | Re-escaneo del mismo estudiante con nueva `idempotency_key`, reintento con la misma `idempotency_key` e intento de `INSERT` directo duplicado en `registro_de_asistencia`. | `codigo = 'ABORDAJE_PREVIO_EXISTE'`, distinción de `duplicado_por_idempotencia` (`FALSE` vs `TRUE`), incidente `DOBLE_ABORDAJE_DETECTADO`, `SQLSTATE 23505` en `uq_asistencia_viaje_evento`. |
| **Escenario 4 — Integridad de custodia** | Verificación SHA-256 (`fn_verificar_integridad_custodia`), transición FSM ilegal (`A_BORDO_VEHICULO -> NO_INICIADO`), bloqueo de cierre de viaje (`FINALIZADO`) con menores a bordo, WORM sobre `historial_estado_custodia`, límite `RN-04` de 3 adultos autorizados activos y bloqueo preventivo por alerta judicial activa (`V017`). | `0` eslabones inválidos; `SQLSTATE 23514` en FSM ilegal, cierre bloqueado y 4to autorizado; `SQLSTATE 55000` en `UPDATE`/`DELETE` WORM; `SQLSTATE 42501` en entrega con alerta judicial activa. |
| **Escenario 5 — Descenso y retorno seguro (`RF-09`, `RF-11`)** | Entrega exitosa a acudiente acreditado (`fn_registrar_descenso_atomico`, aforo `2 -> 1`), reintento idempotente sin doble decremento, rechazo a receptor ajeno (`42501`), protocolo `DESEMBARQUE_FALLIDO_RETORNO` (mantiene aforo `1` y bloqueo de cierre), cierre formal en sede (`fn_finalizar_custodia_sede_atomico` con `acta_custodia` firmada SHA-256, aforo `0`) y cierre exitoso del viaje a `FINALIZADO`. | `DESCENSO_EXITOSO`, `duplicado_por_idempotencia = TRUE`, `DESEMBARQUE_FALLIDO_RETORNO`, `EN_COLEGIO`, `total_a_bordo = 0`, `viaje.estado = 'FINALIZADO'`. |
| **Escenario 6 — Bitácora forense y RLS (`ASVS V1.1`)** | Auditoría automática por triggers (`V020`) con contexto de sesión (`app.current_user_id`, `app.client_ip`, `app.user_agent`), verificación de cadena SHA-256 (`fn_verificar_integridad_bitacora`), bloqueo WORM (`UPDATE`/`DELETE`/`TRUNCATE` → `55000`), detección de alteración simulada en `SAVEPOINT`, RLS deny-by-default y aislamiento familiar como `app_user` (`V022`), bloqueo de `app_user` sobre `billing.*` (`42501`), y RLS + revocación de `DELETE` en `billing.pago` como `app_user_billing` (`V021`). | `cadena_integra = TRUE`, `SQLSTATE 55000` WORM, detección de `secuencia_fallo`, `0` filas sin contexto, `1` fila propia para acudiente, `SQLSTATE 42501` en accesos indebidos. |

---

## 3. Suite E2E NestJS / Supertest (`test/*.e2e-spec.ts`)

Cada archivo evalúa un contrato cohesivo (SRP/LSP) con pre-condiciones aisladas y cierre limpio de sockets/aplicación:

| Archivo | Flujos y controles verificados |
| --- | --- |
| `test/app.e2e-spec.ts` | Arranque completo de `AppModule` en modo de prueba. |
| `test/auth.e2e-spec.ts` | `POST /auth/login` (desafío `EMAIL_OTP` de 6 dígitos con correo enmascarado para todos los roles), `POST /auth/verify-otp` (emisión de Access/Refresh Token, uso único del código y rechazo de OTP/token inválido), guards globales ASVS V1.1 (`401` sin token/expirado/manipulado/provisional/sin MFA directivo; `403` por RBAC), y `POST /auth/refresh` (rotación y revocación de familia ante reutilización). |
| `test/boarding-disembark-custody.e2e-spec.ts` | Ciclo integral sobre `POST /asistencia/abordaje`, `POST /custody/transitions`, `GET /custody/integrity/verify`, `POST /asistencia/descenso` y `POST /asistencia/custodia/finalizar-sede` con eventos Socket.IO reales en `/asistencia` (`student:boarded`, `coordination:overcapacity_alert`, `coordination:judicial_alert`, `student:disembarked`, `coordination:failed_delivery_alert`, `custody:school_return_completed`), prueba de concurrencia bajo estrés (4 abordajes simultáneos con 1 cupo → 1 aprobado, 3 `DENEGADO_SOBRECUPO`), separación de funciones (`403` a `MONITORA` en cierre en sede) y validación de coordenadas WGS84 (`400`). |
| `test/audit-telemetry-ws.e2e-spec.ts` | `POST /telemetria/gps` (RBAC `403` a `ACUDIENTE`, descarte por precisión `> 30 m`, detección de desvío `> 300 m` tras 3 lecturas consecutivas con alerta WebSocket `coordination:route_security_alert` a `coordinacion`), WebSocket `/telemetria` (rechazo de handshake sin/con JWT inválido, bloqueo `SIN_VINCULO_CON_VIAJE` a acudiente ajeno, difusión `trip:gps` al acudiente de menor `A_BORDO_VEHICULO`), y `/admin/auditoria/verificar-integridad` + `/admin/auditoria/reporte-probatorio` (RBAC/MFA, firma `Ed25519`, exportación JSON/PDF y detección de manipulación en la cadena SHA-256). |

---

## 4. Comandos de Verificación Ejecutados

### Suite SQL contra el contenedor oficial PostGIS 3.4

En el entorno Windows donde se verificó el issue no existe cliente `psql` nativo en el host, por lo que la ejecución se realizó con el `psql` del contenedor oficial `camino-seguro-postgres` (`postgis/postgis:16-3.4`). En hosts con `psql` instalado, el mismo archivo es ejecutable directamente con `psql -f db/tests/test_suite_camino_seguro.sql`.

```powershell
docker cp db/tests/test_suite_camino_seguro.sql camino-seguro-postgres:/tmp/test_suite_camino_seguro.sql
docker exec camino-seguro-postgres psql -U postgres -d camino_seguro_db -v ON_ERROR_STOP=1 -f /tmp/test_suite_camino_seguro.sql
```

- **Resultado comprobado:** dos ejecuciones consecutivas finalizadas con código de salida `0`, todas las aserciones de Fase 0 y Escenarios 1–6 en `[OK]`, mensaje final de confirmación y `ROLLBACK` obligatorio (idempotencia verificada).

### Suite E2E, pruebas unitarias, compilación y lint

```powershell
npm run test:e2e
npm test
npm run build
npm run lint
```

- **`npm run test:e2e`:** código de salida `0` — `4/4` suites aprobadas (`27/27` pruebas en verde en dos ejecuciones consecutivas).
- **`npm test`:** código de salida `0` — `85` suites aprobadas, `14` suites de integración PostgreSQL omitidas automáticamente al no recibir credenciales de BD, `690` pruebas aprobadas (`0` fallos).
- **`npm run build`:** código de salida `0` (`nest build`).
- **`npm run lint`:** falla con `ESLint couldn't find a configuration file` porque el repositorio no incluye un archivo de configuración ESLint (`.eslintrc.*`), condición preexistente documentada en `README.md` y fuera del alcance del issue `#20`.
