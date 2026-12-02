# Bitácora Forense Encadenada SHA-256 e Inmutabilidad WORM (`AuditModule`)

- **Issue de referencia:** `#17` — *feat(audit): bitácora forense de auditoría encadenada con SHA-256 e inmutabilidad estricta* (Sprint 4).
- **Fuentes en el código:**
  - `src/modules/audit/` (`audit.module.ts`, `audit.controller.ts`, `audit.service.ts`, `forensic-evidence.service.ts`)
  - SRP: `audit-chain-verifier.service.ts` (`AuditChainVerifier`) y `audit-report-generator.service.ts` (`AuditReportGenerator`)
  - Job diario: `audit-integrity-verification.job.ts`
  - Dominio: `domain/audit-chain.ts` (payload canónico), `domain/audit-ledger.port.ts`, `domain/audit-ledger.types.ts`
  - Adaptadores: `infrastructure/in-memory-audit-ledger.repository.ts`, `infrastructure/postgres-audit-ledger.repository.ts`, `infrastructure/evidence-signer.ts` (Ed25519), `infrastructure/simple-pdf.writer.ts`
  - Contexto de sesión de BD: `src/common/database/` (`DbSessionContextInterceptor`, `withSessionContext` / `createContextAwarePool`, `request-context.ts`)
  - DDL: `V008` (tabla, WORM, encadenamiento, verificador) y `V020__forensic_audit_engine.sql` (+ `undo/U020`)
  - Pruebas: `audit.service.spec.ts`, `audit-chain-verifier.spec.ts`, `audit-report-generator.spec.ts`, `audit-integrity-verification.job.spec.ts`, `audit.http.spec.ts`, `infrastructure/postgres-audit-ledger.repository.integration.spec.ts`, `src/common/database/*.spec.ts`, `db/scripts/test-forensic-audit.sql`
  - **Retirado:** `POST /audit/event`. Permitía que cualquier usuario autenticado agregara eslabones arbitrarios, es decir, fabricar evidencia.

---

## 1. Propósito

Ante controversias de custodia o incidentes legales, el sistema entrega evidencia informática que resiste el escrutinio pericial (`RF-16`, `RF-17`, `RNF-01`, `RNF-03`, ASVS `V1.14` / `V7.1`):

- cada cambio relevante queda como **eslabón** SHA-256 enlazado al anterior;
- la tabla es **WORM**: `UPDATE`, `DELETE` y `TRUNCATE` se rechazan incluso con acceso SQL directo;
- un verificador recalcula la cadena y detecta cualquier alteración, salto o borrado;
- las constancias y reportes salen **firmados digitalmente**.

> **Fuera de alcance:** blockchain pública. El encadenamiento es relacional (PostgreSQL).

---

## 2. Eslabón y payload canónico

Lo calcula el trigger `fn_trg_encadenar_bitacora` (`BEFORE INSERT`), protegido por `pg_advisory_xact_lock(9876543210)`. El candado serializa altas concurrentes y se libera solo en `COMMIT`/`ROLLBACK`:

```text
secuencia|tabla|operacion|registro_id|usuario_id|fecha_iso_utc_microsegundos|datos_anteriores|datos_nuevos|hash_anterior
```

- `fecha` = `to_char(fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.
- `datos_*` = `jsonb::text` (`'{}'` si es nulo). El génesis enlaza con 64 ceros.
- `V020` **no cambia el formato**: las filas que ya existían siguen verificándose.

### Cambios de `V020`

| Cambio | Motivo |
| --- | --- |
| `fecha_hora := clock_timestamp()` siempre | V008 aceptaba la fecha enviada por el cliente, lo que permitía retro-fechar evidencia. |
| `usuario_id`, `ip_origen`, `user_agent` desde `app.current_user_id`, `app.client_ip`, `app.user_agent` si la fila no los trae | El actor queda registrado aunque el cambio lo haga un trigger. |
| `fn_trg_auditar_cambio_forense` en `incidente` (INSERT/UPDATE/DELETE) e `historial_estado_custodia` (INSERT) | Las tablas probatorias de la issue se auditan sin depender del código. |
| `fn_verificar_integridad_bitacora` detecta saltos de secuencia y pasa a `SECURITY INVOKER STABLE` | Borrar un eslabón (deshabilitando el trigger) ya no pasa inadvertido, y el verificador no necesita privilegios elevados. |
| Privilegios: `app_user` solo `SELECT, INSERT`; `app_user_operations` y `app_user_billing` sin acceso directo | Estos roles escriben únicamente a través de los triggers `SECURITY DEFINER`. |

---

## 3. Contexto de usuario e IP en la sesión de BD

1. `DbSessionContextInterceptor` (global en `AppModule`) corre después de los guards. Guarda `id_usuario`, roles, IP y User-Agent de la petición en un `AsyncLocalStorage`.
2. Los pools creados con `createContextAwarePool` / `withSessionContext` envuelven cada consulta en `BEGIN; SELECT set_config(..., true); <consulta>; COMMIT`, lo que equivale a `SET LOCAL`. Las variables se descartan al terminar la transacción y nunca pasan a otra petición que reutilice la conexión.
3. En los clientes dedicados (`pool.connect()`), el contexto se aplica justo después de cada `BEGIN`.
4. Los procesos internos (jobs) usan `runAsSystem(...)`.

---

## 4. Verificación doble y job diario

`AuditChainVerifier.verify(limite)` ejecuta dos verificaciones:

- **Aplicación:** recorre la cadena en páginas de 1000 y recalcula con Node `crypto`. Lee de PostgreSQL los textos canónicos exactos (`jsonb::text`, `to_char`).
- **Motor SQL:** `fn_verificar_integridad_bitacora(limite)` (`null` con el adaptador en memoria).

La cadena se declara íntegra **solo si ambas verificaciones coinciden**. Detecta: hash alterado, enlace previo roto (aunque el atacante recalcule el hash, se rompe el eslabón siguiente) y saltos de secuencia.

`AuditIntegrityVerificationJob` corre una vez al día a la hora local configurada. Si la cadena está comprometida, escribe un `ERROR` en el log y agrega el evento forense `AUDIT_CHAIN_COMPROMISED` con la secuencia y el motivo.

---

## 5. Endpoints (`COORDINADORA_CONVIVENCIA`, `RECTORIA` + MFA obligatorio)

| Método y ruta | Parámetros | Respuesta |
| --- | --- | --- |
| `GET /api/v1/admin/auditoria/verificar-integridad` | `limite` (1–10 000 000, defecto 5000), `formato` (`json` \| `pdf`, defecto `json`) | Constancia `CONSTANCIA_INTEGRIDAD_BITACORA` firmada |
| `GET /api/v1/admin/auditoria/reporte-probatorio` | `desde`, `hasta` (ISO-8601), `tabla` (`[a-z_]`), `registro_id` (UUID), `limite` (1–2000, defecto 500), `formato` (defecto `pdf`) | `REPORTE_PROBATORIO_BITACORA` con los eslabones, más la verificación de la cadena hasta el último eslabón incluido |

Códigos: `401` sin token o sin MFA, `403` para otros roles, `400` con parámetros inválidos o con `desde > hasta`.

Cada emisión queda en la bitácora como `EVIDENCIA_FORENSE_EMITIDA`, con el actor, la IP y el resumen firmado: es la cadena de custodia de la propia evidencia.

### Firma digital

- `resumen_criptografico` = SHA-256 del documento **sin** `resumen_criptografico` ni `firma`, serializado en JSON con llaves ordenadas (`stableStringify`).
- `firma` = Ed25519 sobre el texto hexadecimal del resumen. El documento incluye la llave pública PEM y la huella SHA-256 de la llave DER.
- Llave privada: `AUDIT_SIGNING_PRIVATE_KEY` (PEM PKCS#8 o Base64 del PEM). Se genera con `openssl genpkey -algorithm ed25519`. **Obligatoria en producción** (el arranque falla sin ella); en desarrollo se usa una llave efímera y se registra una advertencia.
- El PDF (PDF 1.4 propio, sin dependencias) repite el resultado, los hashes y la firma para impresión y radicación.

---

## 6. Privacidad (Ley 1581)

Un eslabón no puede corregirse después de sellado. Por eso `AuditService` aplica `sanitize()` (`pii-sanitizer`) al `payload` de los eventos de aplicación **antes** de agregarlos: correos, documentos, teléfonos y similares quedan como `[REDACTADO]`. Los identificadores son UUID.

Los triggers de `incidente` e `historial_estado_custodia` copian la fila completa (`to_jsonb`); esas tablas no guardan PII en claro.

---

## 7. Configuración

| Variable | Defecto | Uso |
| --- | --- | --- |
| `AUDIT_USE_POSTGRES` | `false` | `PostgresAuditLedgerRepository` sobre `bitacora_auditoria` |
| `AUDIT_VERIFY_JOB_ENABLED` | `false` | Activa el verificador diario |
| `AUDIT_VERIFY_JOB_HOUR` / `AUDIT_VERIFY_JOB_MINUTE` | `2` / `0` | Hora local de ejecución |
| `AUDIT_VERIFY_JOB_INTERVAL_MS` | `60000` | Intervalo de sondeo del job |
| `AUDIT_SIGNING_PRIVATE_KEY` | *(vacío)* | Llave Ed25519 de firma de constancias |

---

## 8. Pruebas

```bash
npx jest src/modules/audit src/common/database
# Integración real (V001–V020 aplicadas):
RUN_POSTGRES_TESTS=true DB_USER=app_user DB_PASSWORD=<clave> npx jest src/modules/audit/infrastructure --runInBand
# Pruebas SQL (superusuario; todo en una transacción con ROLLBACK):
psql -U postgres -d camino_seguro_db -v ON_ERROR_STOP=1 -f db/scripts/test-forensic-audit.sql
```

| Criterio de aceptación | Prueba |
| --- | --- |
| `UPDATE`/`TRUNCATE` (y `DELETE`) por SQL directo → excepción ASVS L2 | `test-forensic-audit.sql` como superusuario (SQLSTATE `55000`); integración como `app_user` (`42501`/`55000`) |
| 500 operaciones → `fn_verificar_integridad_bitacora(500)` con `cadena_integra = true` | `test-forensic-audit.sql`; integración: 500 altas concurrentes desde dos pools, con motor SQL y Node en acuerdo y secuencia contigua; unitaria con 500 |
| Detección de corrupción de hash | `test-forensic-audit.sql` (se deshabilita el trigger y se altera la secuencia 250); unitarias (dato alterado, hash recalculado, borrado); HTTP (`cadena_integra: false`) |

## 9. Limitaciones conocidas

- Un superusuario de PostgreSQL puede deshabilitar triggers. El WORM no lo impide, pero el verificador **detecta** el resultado. Se recomienda que el job diario y las constancias firmadas se archiven fuera de la base.
- El candado consultivo serializa todas las altas de la bitácora. Las transacciones son cortas y el candado se libera en `COMMIT`.
