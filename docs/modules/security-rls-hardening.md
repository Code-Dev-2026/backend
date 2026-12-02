# Row-Level Security y Hardening ASVS L2

- **Issue de referencia:** `#19` — *feat(security): políticas de Row-Level Security (RLS) y hardening de privilegios mínimos ASVS L2* (Sprint 4).
- **Fuentes en el código:**
  - DDL: `db/migrations/V022__row_level_security_policies.sql` (+ `undo/U022`)
  - Contexto de seguridad hacia PostgreSQL: `src/common/database/` (`request-context.ts`, `db-session-context.interceptor.ts`, `context-aware-pool.ts`) y su registro global en `src/app.module.ts`
  - Hardening HTTP: `src/common/security/http-hardening.ts`, `security-hardening.module.ts`, `user-aware-throttler.guard.ts`; aplicado en `src/main.ts`
  - Procesos internos como `SISTEMA`: `mqtt-telemetry.subscriber.ts`, `telemetry.service.ts` (lotes), `telemetry-partition-maintenance.job.ts`, `morning-custody-init.job.ts`
  - Pruebas: `src/common/database/row-level-security.integration.spec.ts`, `src/common/security/http-hardening.http.spec.ts`, `src/common/database/context-aware-pool.spec.ts`, `src/common/filters/all-exceptions.filter.spec.ts`
  - Fixtures de integración: `src/common/database/testing/pg-school-fixtures.ts`

---

## 1. Propósito

Un fallo de aislamiento (IDOR o fuga entre familias) expondría la identidad y la ubicación de menores. La base de datos aplica el aislamiento **aunque el código de la API tenga un error**: el filtro no depende de que cada consulta lleve el `WHERE` correcto (`RNF-01`, `RNF-02`, ASVS `V1.1`, `V4.1`, `V14.4`).

> **Fuera de alcance:** RLS por colegio. Hay una sola institución: Colegio San Benito del Otún.

---

## 2. Contexto de seguridad (`SecurityContext`)

| Variable de sesión | Origen | Uso |
| --- | --- | --- |
| `app.current_user_id` | `request.user.id_usuario` (JWT verificado) | Identidad para RLS |
| `app.current_user_role` | Roles del JWT traducidos a roles de BD con `canonicalDbRoles` (`parent` → `ACUDIENTE`, `ADMIN` → `COORDINADORA_CONVIVENCIA`, …). `SISTEMA` solo con `runAsSystem` | Políticas por rol |
| `app.client_ip`, `app.user_agent` | Petición | Trazabilidad (disponible para triggers de auditoría) |

Flujo:

1. Los guards autentican.
2. `DbSessionContextInterceptor` guarda la identidad en un `AsyncLocalStorage`.
3. **Todos** los repositorios PostgreSQL se crean con `createContextAwarePool`. Cada consulta corre en `BEGIN; set_config(..., true) ×4; consulta; COMMIT`, que equivale a `SET LOCAL`: las variables mueren con la transacción y nunca pasan a otra petición.
4. En transacciones explícitas (`pool.connect()` + `BEGIN`), el contexto se aplica tras el `BEGIN`.

Los puntos de entrada sin usuario humano corren con `runAsSystem(...)`: suscriptor MQTT, vaciado del lote de telemetría (mezcla lecturas de varios orígenes) y jobs programados.

**Denegación por defecto** (riesgo de la issue: olvidar fijar la variable):

- Sin `app.current_user_role` ninguna política concede filas.
- Un rol humano sin `app.current_user_id` tampoco (`fn_rls_tiene_rol`).

> **Frontera de confianza:** las variables las fija el backend. Un cliente SQL con las credenciales de `app_user` podría fijarlas también. RLS protege contra errores de la aplicación (IDOR), no contra el robo de credenciales de BD, que siguen protegidas por red y secretos.

---

## 3. Políticas (`V022`, `ENABLE` + `FORCE ROW LEVEL SECURITY`)

| Tabla | Lectura | Escritura |
| --- | --- | --- |
| `estudiante` | Personal operativo y administrativo (`COORDINADORA_CONVIVENCIA`, `RECTORIA`, `GERENCIA_TRANSPORTE`, `JEFE_OPERACIONES`, `MONITORA`, `CONDUCTOR`, `ADMINISTRADOR_CARTERA`, `SISTEMA`); `ACUDIENTE` solo sus hijos (`fn_rls_es_acudiente_de`) | `COORDINADORA_CONVIVENCIA`, `RECTORIA`, `SISTEMA` |
| `registro_gps` | Personal operativo y `SISTEMA`; `ACUDIENTE` solo los viajes **`EN_CURSO`** que transportan a su hijo (`fn_rls_acudiente_sigue_viaje`) | `INSERT`: `SISTEMA` y roles de ingesta. Sin `UPDATE`/`DELETE` (append-only; la purga la hace la función `SECURITY DEFINER`) |
| `notificacion` | Personal operativo y `SISTEMA`; `ACUDIENTE` solo las suyas | Personal operativo y `SISTEMA`; el `ACUDIENTE` puede actualizar (acuse) solo las suyas |
| `billing.cartera`, `billing.factura`, `billing.pago` | `ADMINISTRADOR_CARTERA` y `SISTEMA`; `ACUDIENTE` solo la cartera de la que es titular o de su hijo, con sus facturas y pagos | `ADMINISTRADOR_CARTERA`, `SISTEMA`. **Monitoras y conductores: 0 filas** aunque llegaran a tener privilegios |

Detalles:

- Las funciones de parentesco son `SECURITY DEFINER STABLE`, con `search_path` fijo. Leen los vínculos sin recursión de RLS y sin exponer esas tablas al invocador.
- **Particiones de `registro_gps`:** las políticas solo aplican cuando se consulta la tabla padre. `V022` revoca el acceso directo a las particiones existentes. Las nuevas (`fn_crear_particion_gps_mensual`) nacen sin privilegios para los roles de la API.
- El superusuario y los roles `BYPASSRLS` no están sujetos a RLS (comportamiento de PostgreSQL). La API nunca se conecta así.

---

## 4. Hardening HTTP (`applyHttpHardening`)

| Control | Valor |
| --- | --- |
| `x-powered-by` | Deshabilitado (Express) y oculto (Helmet) |
| CSP de la API | `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` |
| CSP de Swagger (`/api/v1/docs`) | `'self'` + estilos y scripts en línea, solo bajo esa ruta |
| Otras cabeceras | HSTS 1 año con subdominios, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, `CORP: same-site`, `Permissions-Policy` sin geolocalización/cámara/micrófono, `Cache-Control: no-store` |
| CORS | Solo orígenes de `CORS_ALLOWED_ORIGINS` (se descarta `*`). Ya **no** se abre a todos en desarrollo. Las peticiones sin `Origin` (apps nativas, IoT) no aplican CORS |
| Cuerpo | `HTTP_BODY_LIMIT` (100 kb). El exceso responde **413**: antes el filtro global lo convertía en 500 |
| Proxy | `TRUST_PROXY` saltos (0 por defecto), para que la IP real llegue al contexto de sesión y al rate limiting |
| Swagger | Desactivado por defecto en producción (`SWAGGER_ENABLED`) |

### Rate limiting (`@nestjs/throttler` 6.4.0)

- **Global:** `RATE_LIMIT_MAX` peticiones por `RATE_LIMIT_TTL_MS`, **por usuario autenticado** y, sin token, por IP. `SecurityHardeningModule` se importa después de `AuthModule`, así el guard ya conoce al usuario. Varias monitoras detrás del NAT del colegio no comparten cuota.
- **`/auth/*`** (login, OTP, refresh): `AUTH_RATE_LIMIT_MAX` por ventana, contra fuerza bruta.
- Al exceder el límite: `429` con `Retry-After`.

### Inyección SQL / NoSQL

- **Auditoría de los repositorios PostgreSQL:** todos los valores van como parámetros enlazados (`$n`). Los únicos fragmentos interpolados son constantes literales: listas de columnas, `AND id_estudiante = $2::uuid`, `AND activa = TRUE …`.
- **Entrada:** el `ValidationPipe` global (`whitelist`, `forbidNonWhitelisted`) rechaza objetos de operador como `{"$gt": ""}` con `400`.

---

## 5. Configuración

| Variable | Defecto | Uso |
| --- | --- | --- |
| `TRUST_PROXY` | `0` | Saltos de proxy de confianza |
| `HTTP_BODY_LIMIT` | `100kb` | Tamaño máximo de cuerpo JSON / urlencoded |
| `RATE_LIMIT_TTL_MS` / `RATE_LIMIT_MAX` | `60000` / `120` | Límite global |
| `AUTH_RATE_LIMIT_MAX` | `10` | Límite de `/auth/*` |
| `SWAGGER_ENABLED` | *(vacío: activo salvo en producción)* | Exponer `/api/v1/docs` |

---

## 6. Pruebas

```bash
npx jest src/common
RUN_POSTGRES_TESTS=true DB_PASSWORD=<app_user> BILLING_DB_PASSWORD=<app_user_billing> \
  npx jest src/common/database/row-level-security --runInBand
```

| Criterio | Prueba |
| --- | --- |
| Acudiente `U-01`: `SELECT * FROM estudiante` → solo sus hijos, sin importar los parámetros | Integración: tabla completa → `[hijo1]`; `WHERE id = ANY([hijo2, ajeno])` → `[]`; alias `parent`; `UPDATE` → 0 filas |
| Denegación por defecto sin contexto | Integración: sin contexto, 0 filas en las tres tablas e `INSERT` → `42501`; rol sin usuario → 0 filas |
| Telemetría en vivo condicionada | Integración: ve solo el viaje `EN_CURSO` de su hijo, deja de verlo al finalizar y no puede insertar GPS; las particiones directas dan `42501` |
| Anti-IDOR en facturas | Integración: el acudiente ve solo su cartera y sus facturas; `MONITORA`/`CONDUCTOR` → 0 filas. Los endpoints `/billing/*` con control de rol llegan con el issue `#18` |
| Anti-IDOR en estudiantes | HTTP: `ACUDIENTE` → `403` en `/students/:id` |
| Cabeceras, CORS, límites, rate limiting | `http-hardening.http.spec.ts` (10 casos) |

Las suites de integración previas ahora declaran el contexto `SISTEMA` en su conexión (`options: "-c app.current_user_role=SISTEMA"`), igual que un proceso interno. Sin ese contexto RLS les negaría el acceso, lo que confirma que las políticas están activas.

## 7. Escaneo de dependencias (`npm audit --omit=dev`)

- Se aplicó `npm audit fix` sin cambios de versión mayor. Esto elimina el único hallazgo **crítico** (`cross-spawn`).
- Quedan **10 altos y 7 moderados, todos preexistentes**, en `@nestjs/*` 10.x y sus transitivos (`body-parser`, `multer`, `lodash`, `js-yaml`, `qs`, `uuid` de `exceljs`). Su corrección exige migrar NestJS 10 → 12 (cambio mayor). **Queda pendiente como deuda técnica**: la DoD de la issue ("sin hallazgos altos/críticos") no se cumple del todo hasta esa migración.
