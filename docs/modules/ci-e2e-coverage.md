# Automatización de Suite E2E, Invariantes SQL y Cobertura en GitHub Actions

- **Issue de referencia:** `#23` — *ci(e2e): automatización de ejecución de suite E2E y publicación de reportes de cobertura en GitHub Actions* (etiqueta `automation`; relacionada con `#20`).
- **Fuentes en el código:**
  - Workflow CI: `.github/workflows/ci-e2e.yml`
  - Configuración mínima de cobertura E2E: `test/jest-e2e.json`
  - Suites reutilizadas del issue `#20`: `db/tests/test_suite_camino_seguro.sql`, `test/*.e2e-spec.ts`

---

## 1. Propósito y Alcance

Automatizar en GitHub Actions la ejecución de la suite SQL de invariantes de negocio (`db/tests/test_suite_camino_seguro.sql`), la suite E2E de NestJS (`npm run test:e2e`) y la generación/publicación de reportes de cobertura.

- **Incluye:** Workflow independiente `.github/workflows/ci-e2e.yml` con servicio `postgis/postgis:16-3.4`, aplicación de migraciones `V001`–`V022` como precondición, ejecución de `test_suite_camino_seguro.sql`, ejecución de `npm run test:e2e -- --coverage`, resumen de cobertura en el *Job Summary* y publicación del artefacto descargable `e2e-coverage-report`.
- **No incluye:** Lógica de negocio, aserciones de pruebas E2E o DDL, umbrales mínimos de cobertura ni servicios externos de cobertura.

---

## 2. Disparadores y Concurrencia

Definidos en `.github/workflows/ci-e2e.yml` (`name: CI E2E & Coverage`, ID `438691157`):

- **Disparadores (`on`):**
  - `push` sobre las ramas `develop` y `main`.
  - `pull_request` dirigidos hacia `develop` y `main`.
  - Sin filtro `paths` para reportar estado en todo Pull Request y permitir su uso como *Required status check*.
- **Concurrencia (`concurrency`):**
  - Grupo `${{ github.workflow }}-${{ github.ref }}`.
  - `cancel-in-progress: ${{ github.event_name == 'pull_request' }}` (cancela ejecuciones obsoletas únicamente en Pull Requests; preserva corridas de `push` en `develop` y `main`).

---

## 3. Controles de Seguridad y Entorno

- **Permisos mínimos:** `permissions: {}` a nivel global del workflow y `contents: read` a nivel del job `e2e-and-db-invariants` (`timeout-minutes: 15`).
- **Actions fijadas por SHA de commit:**
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` (`v7.0.1`) con `persist-credentials: false`.
  - `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (`v7.2.0`) con `node-version: '20'` y `cache: 'npm'`.
  - `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9` (`v7.0.2`).
- **Imagen Docker fijada por versión y digest:**
  - `postgis/postgis:16-3.4@sha256:44126d872ac91993766c341e369c539e8196614321765d36a6f1bab0419a5fa5` en `5432:5432` con healthcheck TCP (`pg_isready -h 127.0.0.1 -p 5432 -U postgres -d camino_seguro_db`).
- **Sin secretos en el YAML:** Credenciales efímeras generadas por ejecución (`ci-${{ github.run_id }}-${{ github.run_attempt }}`), válidas solo dentro del contenedor efímero del runner.

---

## 4. Qué Ejecuta el Job

| Job ID | Nombre del Check | Runner | Timeout | Permisos | Pasos principales |
| --- | --- | --- | --- | --- | --- |
| `e2e-and-db-invariants` | `E2E & DB Invariants` | `ubuntu-latest` | `15 min` | `contents: read` | Checkout → Node `20` (`npm ci`) → `psql` → migraciones `V001`–`V022` → `psql -f db/tests/test_suite_camino_seguro.sql` → `npm run test:e2e -- --coverage` → publicación de resumen en `$GITHUB_STEP_SUMMARY` → carga del artefacto `e2e-coverage-report` |

### Configuración mínima de cobertura (`test/jest-e2e.json`)

- `rootDir: ".."` con `roots: ["<rootDir>/test", "<rootDir>/src"]` y `testRegex: ".e2e-spec.ts$"`.
- `collectCoverageFrom` alineado a `package.json` (`src/**/*.(t|j)s` excluyendo `main.ts`, `*.module.ts`, `index.ts`, `dto/**` y `*.spec.ts`).
- `coverageDirectory: "<rootDir>/coverage/e2e"` (ignorado por `.gitignore` y `.eslintignore`).
- `coverageReporters: ["text", "text-summary", "lcov", "clover", "json-summary"]`.

---

## 5. Dónde Ver los Reportes de Cobertura

1. **Resumen inmediato en la UI de GitHub Actions (*Job Summary*):**
   - En la pestaña **Actions → CI E2E & Coverage → (run correspondiente) → Summary**, el paso `Publish coverage summary to GitHub Step Summary` escribe una tabla Markdown (`Statements`, `Branches`, `Functions`, `Lines`) leída desde `coverage/e2e/coverage-summary.json`.
2. **Reporte completo descargable (*Artifact*):**
   - En la sección **Artifacts** al final de la misma vista **Summary** del run, se publica el archivo **`e2e-coverage-report`** (retención de `30` días, falla si falta algún archivo con `if-no-files-found: error`).
   - Contenido del artefacto:
     - `lcov-report/index.html` — reporte HTML navegable archivo por archivo.
     - `lcov.info` — formato LCOV estándar.
     - `clover.xml` — reporte XML Clover.
     - `coverage-summary.json` — métricas totales y por archivo en JSON.

---

## 6. Check para Protección de Ramas

Nombre exacto reportado en GitHub para configurar como *Required status check* en `develop` y `main`:

- `E2E & DB Invariants` *(GitHub Actions — workflow `CI E2E & Coverage`)*

---

## 7. Verificación Comprobada

### Local

- `npm run test:e2e -- --coverage`: código de salida `0` — `4/4` suites, `27/27` tests (`Statements 49%`, `Branches 26.63%`, `Functions 35.86%`, `Lines 47.68%`), archivos generados en `coverage/e2e/`.
- Contenedor efímero `postgis/postgis:16-3.4@sha256:44126d872ac91993766c341e369c539e8196614321765d36a6f1bab0419a5fa5`: `22` migraciones (`V001`–`V022`) + `psql -v ON_ERROR_STOP=1 -f db/tests/test_suite_camino_seguro.sql` finalizado con código de salida `0` (`Fase 0` + `Escenarios 1–6`, `ROLLBACK` obligatorio).

### GitHub Actions (PR `#54` fusionado en `develop`, commit `9ea50e5` / merge `c8573cf`)

- **Run ID:** `46942555714` (`https://github.com/Code-Dev-2026/backend/actions/runs/46942555714`, evento `pull_request` hacia `develop`).
- **Job `E2E & DB Invariants`** (ID `143680997206`): `completed` → `success` (`1 m 14 s`).
- **Evidencia real del log y reporte publicado:**
  - `[OK] 22 migraciones aplicadas correctamente.`
  - `CONFIRMACION FINAL: SUITE INTEGRAL CAMINO SEGURO (ESCENARIOS 1 AL 6)` — `TODAS LAS ASERCIONES DE INVARIANTES PASARON SIN EXCEPCIONES.`
  - `Test Suites: 4 passed, 4 total` / `Tests: 27 passed, 27 total` (`Statements: 49% (3677/7504)`, `Branches: 26.63% (846/3176)`, `Functions: 35.86% (519/1447)`, `Lines: 47.68% (3380/7088)`).
  - **Artefacto verificado:** `e2e-coverage-report` (ID `15638307758`, `1,060,543` bytes, descargado y comprobado legible con `lcov-report/`, `lcov.info`, `clover.xml` y `coverage-summary.json`).
