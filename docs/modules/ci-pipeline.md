# Pipeline CI en GitHub Actions: ESLint, CodeQL SAST y Compilación

- **Issue de referencia:** `#21` — *ci(workflow): pipeline de integración continua con linter, análisis SAST CodeQL y verificación de compilación* (etiqueta `automation`).
- **Fuentes en el código:**
  - Workflow CI: `.github/workflows/ci-pipeline.yml`
  - Configuración ESLint para TypeScript: `.eslintrc.js`, `.eslintignore`
  - Scripts y dependencias de desarrollo: `package.json` (`lint:check`, `build`), `package-lock.json`

---

## 1. Propósito y Alcance

Automatizar en GitHub Actions la validación de estándares de código, el análisis estático de seguridad (SAST) con CodeQL y la verificación de compilación del backend NestJS ante cambios integrados en el repositorio.

- **Incluye:** Workflow de GitHub Actions con 3 jobs independientes (`Lint`, `Build` y `CodeQL SAST`) y la configuración mínima de ESLint para analizar TypeScript (`src/` y `test/`) sin alterar código de negocio.
- **No incluye:** Lógica de dominio, ejecución de pruebas unitarias/E2E en CI ni otros workflows fuera del alcance del issue `#21`.

---

## 2. Disparadores y Concurrencia

Definidos en `.github/workflows/ci-pipeline.yml` (`name: CI`):

- **Disparadores (`on`):**
  - `push` sobre las ramas `develop` y `main`.
  - `pull_request` dirigidos hacia `develop` y `main`.
- **Concurrencia (`concurrency`):**
  - Grupo `${{ github.workflow }}-${{ github.ref }}`.
  - `cancel-in-progress: ${{ github.event_name == 'pull_request' }}` (cancela únicamente ejecuciones obsoletas del mismo Pull Request; nunca cancela corridas de `push` en `develop` o `main`).

---

## 3. Controles de Seguridad del Workflow

- **Permisos mínimos:** `permissions: {}` a nivel global del workflow; cada job declara únicamente los permisos estrictamente necesarios.
- **Actions fijadas por SHA de commit:**
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` (`v7.0.1`) con `persist-credentials: false`.
  - `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (`v7.2.0`) con `node-version: '20'` y `cache: 'npm'`.
  - `github/codeql-action/init@915412ff23e8b7659517e607487dbeae018f2934` (`v4`).
  - `github/codeql-action/analyze@915412ff23e8b7659517e607487dbeae018f2934` (`v4`).
- **Sin secretos en el YAML:** El workflow no contiene credenciales, tokens ni variables secretas hardcodeadas.

---

## 4. Jobs del Pipeline

Todos los jobs se ejecutan en paralelo sobre `ubuntu-latest`:

| Job ID | Nombre del Check | Timeout | Permisos | Qué ejecuta |
| --- | --- | --- | --- | --- |
| `lint` | `Lint` | `10 min` | `contents: read` | Checkout → Node `20` (caché `npm`) → `npm ci` → `npm run lint:check` |
| `build` | `Build` | `10 min` | `contents: read` | Checkout → Node `20` (caché `npm`) → `npm ci` → `npm run build` |
| `codeql` | `CodeQL SAST` | `20 min` | `actions: read`, `contents: read`, `security-events: write` | Checkout → `codeql-action/init` (`languages: javascript-typescript`, `build-mode: none`) → `codeql-action/analyze` (`category: '/language:javascript-typescript'`) |

---

## 5. Configuración de ESLint para TypeScript

Para habilitar el linter sin modificar código de negocio ni mutar archivos durante la ejecución en CI:

- **Dependencias de desarrollo agregadas:** `@typescript-eslint/parser@^8.74.0` y `@typescript-eslint/eslint-plugin@^8.74.0` (compatibles con `eslint@^8.57.1`, `typescript@^5.6.2` y Node `20`).
- **Configuración (`.eslintrc.js` y `.eslintignore`):** Usa `plugin:@typescript-eslint/recommended` sobre `tsconfig.json`, ignora `.eslintrc.js`, `dist/`, `coverage/` y `node_modules/`, y mantiene en nivel `warn` las reglas con hallazgos preexistentes en el repositorio (`@typescript-eslint/no-explicit-any`, `@typescript-eslint/no-require-imports` y `@typescript-eslint/no-unused-vars` con exclusión de prefijo `_`) para visibilizarlos sin alterar código de negocio.
- **Script de solo lectura en `package.json`:** `"lint:check": "eslint \"{src,apps,libs,test}/**/*.ts\""` (sin `--fix`), invocado por el job `Lint`.

---

## 6. Checks para Protección de Ramas

Nombres exactos reportados en GitHub para configurar como *Required status checks* en `develop` y `main`:

- `Lint` *(GitHub Actions)*
- `Build` *(GitHub Actions)*
- `CodeQL SAST` *(GitHub Actions)*
- `CodeQL` *(GitHub Advanced Security — evaluación del SARIF cargado por CodeQL; opcional como check adicional si el equipo desea bloquear PRs con alertas de seguridad abiertas)*

---

## 7. Verificación Comprobada

### Local

```powershell
npm run lint:check
npm run build
```

- `npm run lint:check`: código de salida `0` (`0 errors, 11 warnings` preexistentes).
- `npm run build`: código de salida `0` (`nest build`).

### GitHub Actions (PR `#51`, commit `ae71c8b`)

- **Run ID:** `46932409882` (`https://github.com/Code-Dev-2026/backend/actions/runs/46932409882`, evento `pull_request` hacia `develop`).
- `Lint` (job `143644563712`): `completed` → `success` (`43 s`).
- `Build` (job `143644564023`): `completed` → `success` (`40 s`).
- `CodeQL SAST` (job `143644564344`): `completed` → `success` (`3 m 36 s`; el check externo `CodeQL` de `GitHub Advanced Security`, ID `143644940817`, quedó `queued` al momento de la verificación debido al incidente de retrasos de *code scanning* en GitHub del `2026-12-02`).
