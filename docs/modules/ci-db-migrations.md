# Verificación Automatizada de Migraciones DDL y PostGIS en GitHub Actions

- **Issue de referencia:** `#22` — *ci(db): workflow de verificación automatizada de migraciones DDL y extensiones PostGIS en GitHub Actions* (etiqueta `automation`; relacionada con `#2`).
- **Fuentes en el código:**
  - Workflow CI: `.github/workflows/ci-db.yml`
  - Migraciones verificadas: `db/migrations/V001__init_extensions_and_roles.sql` a `db/migrations/V010__security_rls_and_permissions.sql`

---

## 1. Propósito y Alcance

Automatizar en GitHub Actions la verificación de las migraciones DDL fundacionales (`V001` a `V010`) sobre un contenedor limpio de **PostgreSQL 16** con **PostGIS 3.4**, validando que los scripts se apliquen secuencialmente sin errores y que las extensiones, esquemas y tablas esperadas se creen con código de salida `0`.

- **Incluye:** Workflow independiente en `.github/workflows/ci-db.yml` con servicio `postgis/postgis:16-3.4`, ejecución secuencial de `V001` a `V010` y consulta SQL de validación de versiones, extensiones PostGIS, esquemas y tablas.
- **No incluye:** Modelo de datos de negocio, controladores NestJS, ejecución de migraciones posteriores (`V011`–`V022`), pruebas WORM de `db/scripts/test-validation-queries.sql` ni la suite de invariantes de negocio y pruebas E2E (`db/tests/test_suite_camino_seguro.sql` / `npm run test:e2e`, gestionadas en el issue `#23`).

---

## 2. Disparadores, Concurrencia y Ruta del Workflow

Definidos en `.github/workflows/ci-db.yml` (`name: CI DB Migrations`, ID `438658984`):

- **Ruta del archivo:** Se utiliza `.github/workflows/ci-db.yml` en lugar de `.github/workflows/ci.yml` porque el archivo histórico `ci.yml` (eliminado en el commit `e9497bf`) permanece registrado en `state: deleted` en GitHub Actions (ID `406376386`).
- **Disparadores (`on`):**
  - `push` sobre las ramas `develop` y `main`.
  - `pull_request` dirigidos hacia `develop` y `main`.
  - Sin filtro `paths` para garantizar que el check reporte estado en todo Pull Request y pueda configurarse como *Required status check*.
- **Concurrencia (`concurrency`):**
  - Grupo `${{ github.workflow }}-${{ github.ref }}`.
  - `cancel-in-progress: ${{ github.event_name == 'pull_request' }}` (cancela ejecuciones obsoletas únicamente en Pull Requests; preserva corridas de `push` en `develop` y `main`).

---

## 3. Controles de Seguridad y Servicio PostgreSQL 16 + PostGIS 3.4

- **Permisos mínimos:** `permissions: {}` a nivel global del workflow y `contents: read` a nivel del job `verify-ddl-migrations` (`timeout-minutes: 10`).
- **Action fijada por SHA de commit:**
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` (`v7.0.1`) con `persist-credentials: false`.
- **Imagen Docker fijada por versión y digest:**
  - `postgis/postgis:16-3.4@sha256:44126d872ac91993766c341e369c539e8196614321765d36a6f1bab0419a5fa5` expuesta en `5432:5432`.
  - **Healthcheck TCP:** `pg_isready -h 127.0.0.1 -p 5432 -U postgres -d camino_seguro_db` (`interval: 5s`, `timeout: 5s`, `retries: 10`, `start-period: 5s`), evitando que los pasos inicien mientras `docker-entrypoint-initdb.d` ejecuta `10_postgis.sh` sobre el socket Unix temporal.
- **Credenciales efímeras de CI:**
  - `POSTGRES_DB: camino_seguro_db`, `POSTGRES_USER: postgres`.
  - `POSTGRES_PASSWORD` y `PGPASSWORD` generadas por ejecución (`ci-${{ github.run_id }}-${{ github.run_attempt }}`), acotadas únicamente al contenedor efímero del runner sin secretos ni contraseñas fijas en el repositorio.

---

## 4. Pasos y Validaciones del Job

| Job ID | Nombre del Check | Runner | Timeout | Permisos | Qué verifica |
| --- | --- | --- | --- | --- | --- |
| `verify-ddl-migrations` | `DB Migrations (PostgreSQL 16 + PostGIS 3.4)` | `ubuntu-latest` | `10 min` | `contents: read` | Checkout → disponibilidad de `psql` → migraciones `V001`–`V010` → validación SQL de motor, extensiones, esquemas y tablas |

### Detalle de lo verificado

1. **Cliente `psql`:** Comprueba que `psql` esté disponible en el runner (y solo instala `postgresql-client` si faltara) e imprime su versión.
2. **Ejecución secuencial de `V001` a `V010`:** Recorre en orden fijo los 10 scripts `V001__init_extensions_and_roles.sql` hasta `V010__security_rls_and_permissions.sql`, falla si falta algún archivo y aplica cada migración con `set -euo pipefail` y `psql -v ON_ERROR_STOP=1`.
3. **Validación SQL dedicada (`exit 0`):**
   - **PostgreSQL 16.x:** Verifica `server_version_num` en el rango `160000`–`169999`.
   - **PostGIS 3.4.x y extensiones de `V001`:** Verifica que `postgis`, `pgcrypto` y `btree_gist` existan en `pg_extension` y que `PostGIS_Lib_Version()` comience por `3.4.`.
   - **Esquemas:** Verifica la existencia de `public` y `billing` en `information_schema.schemata`.
   - **Tablas y particiones:** Verifica en `pg_class` (`relkind IN ('r', 'p')`) la creación de las **43 tablas** (`40` en `public` y `3` en `billing`: `cartera`, `factura`, `pago`) y al menos 1 partición hija vinculada a `public.registro_gps` en `pg_inherits`.

---

## 5. Check para Protección de Ramas

Nombre exacto reportado en GitHub para configurar como *Required status check* en `develop` y `main`:

- `DB Migrations (PostgreSQL 16 + PostGIS 3.4)` *(GitHub Actions — workflow `CI DB Migrations`)*

---

## 6. Verificación Comprobada

### Local (Docker `29.9.2`, contenedor efímero)

Ejecución de los bloques exactos del workflow contra `postgis/postgis:16-3.4@sha256:44126d872ac91993766c341e369c539e8196614321765d36a6f1bab0419a5fa5` con healthcheck TCP:

- `V001`–`V010` secuenciales: código de salida `0`.
- Validación SQL: código de salida `0` (`PostgreSQL 16.4`, `PostGIS 3.4.3`, esquemas `public` y `billing`, `43` tablas y `4` particiones en `public.registro_gps`).

### GitHub Actions (PR `#52` fusionado en `develop`, commit `25642db`)

- **Run ID:** `46935726481` (`https://github.com/Code-Dev-2026/backend/actions/runs/46935726481`, evento `push` en `develop`).
- **Job `DB Migrations (PostgreSQL 16 + PostGIS 3.4)`** (ID `143656767723`): `completed` → `success` (`20 s`, código de salida `0`).
- **Evidencia del log real:**
  - `V001__init_extensions_and_roles.sql` a `V010__security_rls_and_permissions.sql` aplicadas secuencialmente sin errores.
  - `[OK] PostgreSQL: 16.4 (Debian 16.4-1.pgdg110+2)`
  - `[OK] PostGIS: 3.4.3 (extensiones postgis, pgcrypto y btree_gist activas)`
  - `[OK] Esquemas verificados: public, billing`
  - `[OK] 43 tablas verificadas (40 en public + 3 en billing) y 4 particiones en public.registro_gps.`
