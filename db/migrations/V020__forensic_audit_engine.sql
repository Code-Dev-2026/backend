-- ============================================================================
-- CAMINO SEGURO - BACKEND CORE DDL (POSTGRESQL 16 + POSTGIS 3.4)
-- Archivo: V020__forensic_audit_engine.sql
-- Subdominio: Motor de Auditoría Forense Encadenada (Issue #17)
-- Requisitos SRS: RF-16, RF-17, RNF-01, RNF-03 · OWASP ASVS V1.14 / V7.1
--
-- Complementa V008 (tabla, WORM, encadenamiento y verificador) sin alterar el
-- formato canónico del eslabón: las filas ya encadenadas siguen verificándose.
--   1. Sello de tiempo del servidor obligatorio (no se acepta fecha del cliente).
--   2. Actor, IP y User-Agent tomados de la sesión (app.current_user_id,
--      app.client_ip, app.user_agent) cuando la fila no los trae.
--   3. Auditoría automática de `incidente` e `historial_estado_custodia`.
--   4. Verificador de solo lectura sin SECURITY DEFINER innecesario.
-- ============================================================================

BEGIN;

-- 1. LECTURA SEGURA DEL CONTEXTO DE SESIÓN ------------------------------------
-- Valores fijados por el backend con set_config(..., true) en cada transacción.
CREATE OR REPLACE FUNCTION fn_contexto_sesion_uuid(p_clave TEXT)
RETURNS UUID AS $$
DECLARE
    v_valor TEXT := NULLIF(current_setting(p_clave, true), '');
BEGIN
    IF v_valor IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN v_valor::uuid;
EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION fn_contexto_sesion_inet(p_clave TEXT)
RETURNS INET AS $$
DECLARE
    v_valor TEXT := NULLIF(current_setting(p_clave, true), '');
BEGIN
    IF v_valor IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN v_valor::inet;
EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

-- 2. ENCADENAMIENTO SHA-256 CON SELLO DE TIEMPO DEL SERVIDOR -------------------
-- Mismo payload canónico de V008:
--   secuencia|tabla|operacion|registro_id|usuario_id|fecha_iso_utc_us|datos_anteriores|datos_nuevos|hash_anterior
CREATE OR REPLACE FUNCTION fn_trg_encadenar_bitacora()
RETURNS TRIGGER AS $$
DECLARE
    v_prev_hash VARCHAR(64);
    v_ultima_secuencia BIGINT;
    v_fecha_utc_iso TEXT;
    v_payload_cadena TEXT;
    c_genesis_hash CONSTANT VARCHAR(64) := '0000000000000000000000000000000000000000000000000000000000000000';
    c_lock_id CONSTANT BIGINT := 9876543210;
BEGIN
    -- Candado consultivo de transacción: serializa altas concurrentes y se libera
    -- automáticamente en COMMIT/ROLLBACK.
    PERFORM pg_advisory_xact_lock(c_lock_id);

    SELECT secuencia, hash_sha256_actual
      INTO v_ultima_secuencia, v_prev_hash
      FROM bitacora_auditoria
     ORDER BY secuencia DESC
     LIMIT 1;

    IF v_ultima_secuencia IS NULL THEN
        NEW.secuencia := 1;
        NEW.hash_sha256_anterior := c_genesis_hash;
    ELSE
        NEW.secuencia := v_ultima_secuencia + 1;
        NEW.hash_sha256_anterior := v_prev_hash;
    END IF;

    -- Sello de tiempo del servidor: impide retro-fechar evidencia desde la aplicación.
    NEW.fecha_hora := clock_timestamp();

    -- Actor y origen desde el contexto de sesión si la fila no los aporta.
    NEW.usuario_id := COALESCE(NEW.usuario_id, fn_contexto_sesion_uuid('app.current_user_id'));
    NEW.ip_origen := COALESCE(NEW.ip_origen, fn_contexto_sesion_inet('app.client_ip'));
    NEW.user_agent := COALESCE(NEW.user_agent, NULLIF(left(current_setting('app.user_agent', true), 512), ''));

    v_fecha_utc_iso := to_char(NEW.fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');

    v_payload_cadena := NEW.secuencia::text || '|' ||
                        NEW.tabla || '|' ||
                        NEW.operacion || '|' ||
                        COALESCE(NEW.registro_id::text, '') || '|' ||
                        COALESCE(NEW.usuario_id::text, '') || '|' ||
                        v_fecha_utc_iso || '|' ||
                        COALESCE(NEW.datos_anteriores::text, '{}') || '|' ||
                        COALESCE(NEW.datos_nuevos::text, '{}') || '|' ||
                        NEW.hash_sha256_anterior;

    NEW.hash_sha256_actual := encode(digest(v_payload_cadena, 'sha256'), 'hex');

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 3. AUDITORÍA AUTOMÁTICA DE TABLAS PROBATORIAS --------------------------------
-- TG_ARGV[0] = columna de llave primaria del registro auditado.
CREATE OR REPLACE FUNCTION fn_trg_auditar_cambio_forense()
RETURNS TRIGGER AS $$
DECLARE
    v_pk TEXT := TG_ARGV[0];
    v_anterior JSONB;
    v_nuevo JSONB;
    v_registro_id UUID;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        v_anterior := to_jsonb(OLD);
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        v_nuevo := to_jsonb(NEW);
    END IF;

    v_registro_id := (COALESCE(v_nuevo, v_anterior) ->> v_pk)::uuid;

    INSERT INTO bitacora_auditoria (tabla, operacion, registro_id, datos_anteriores, datos_nuevos)
    VALUES (TG_TABLE_NAME, TG_OP, v_registro_id, v_anterior, v_nuevo);

    RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_incidente_auditoria_forense ON incidente;
CREATE TRIGGER trg_incidente_auditoria_forense
AFTER INSERT OR UPDATE OR DELETE ON incidente
FOR EACH ROW EXECUTE FUNCTION fn_trg_auditar_cambio_forense('id_incidente');

DROP TRIGGER IF EXISTS trg_historial_custodia_auditoria_forense ON historial_estado_custodia;
CREATE TRIGGER trg_historial_custodia_auditoria_forense
AFTER INSERT ON historial_estado_custodia
FOR EACH ROW EXECUTE FUNCTION fn_trg_auditar_cambio_forense('id_historial');

-- 4. VERIFICADOR DE INTEGRIDAD (SOLO LECTURA, SIN PRIVILEGIOS ELEVADOS) --------
-- Misma firma y semántica de V008. Se ejecuta con los privilegios del invocador
-- (app_user ya tiene SELECT) y se marca STABLE para poder usarse en réplicas.
CREATE OR REPLACE FUNCTION fn_verificar_integridad_bitacora(p_limite INT DEFAULT 5000)
RETURNS TABLE (
    total_verificados BIGINT,
    cadena_integra BOOLEAN,
    secuencia_fallo BIGINT,
    motivo_fallo TEXT
) AS $$
DECLARE
    r RECORD;
    v_recalculado VARCHAR(64);
    v_hash_esperado_anterior VARCHAR(64) := '0000000000000000000000000000000000000000000000000000000000000000';
    v_secuencia_esperada BIGINT := 1;
    v_fecha_utc_iso TEXT;
    v_payload_cadena TEXT;
    v_contador BIGINT := 0;
BEGIN
    FOR r IN (SELECT * FROM bitacora_auditoria ORDER BY secuencia ASC LIMIT p_limite)
    LOOP
        v_contador := v_contador + 1;

        -- Saltos de secuencia: una fila eliminada rompe la numeración contigua.
        IF r.secuencia <> v_secuencia_esperada THEN
            RETURN QUERY SELECT v_contador, FALSE, r.secuencia,
                format('Salto de secuencia. Esperada: %s, Hallada: %s', v_secuencia_esperada, r.secuencia);
            RETURN;
        END IF;

        IF r.hash_sha256_anterior <> v_hash_esperado_anterior THEN
            RETURN QUERY SELECT v_contador, FALSE, r.secuencia,
                format('Ruptura de enlace hash previo. Esperado: %s, Hallado: %s', v_hash_esperado_anterior, r.hash_sha256_anterior);
            RETURN;
        END IF;

        v_fecha_utc_iso := to_char(r.fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
        v_payload_cadena := r.secuencia::text || '|' ||
                            r.tabla || '|' ||
                            r.operacion || '|' ||
                            COALESCE(r.registro_id::text, '') || '|' ||
                            COALESCE(r.usuario_id::text, '') || '|' ||
                            v_fecha_utc_iso || '|' ||
                            COALESCE(r.datos_anteriores::text, '{}') || '|' ||
                            COALESCE(r.datos_nuevos::text, '{}') || '|' ||
                            r.hash_sha256_anterior;

        v_recalculado := encode(digest(v_payload_cadena, 'sha256'), 'hex');

        IF v_recalculado <> r.hash_sha256_actual THEN
            RETURN QUERY SELECT v_contador, FALSE, r.secuencia,
                format('Hash manipulado o corrupto en secuencia %s. Calculado: %s, Almacenado: %s', r.secuencia, v_recalculado, r.hash_sha256_actual);
            RETURN;
        END IF;

        v_hash_esperado_anterior := r.hash_sha256_actual;
        v_secuencia_esperada := v_secuencia_esperada + 1;
    END LOOP;

    RETURN QUERY SELECT v_contador, TRUE, NULL::BIGINT, 'Cadena criptografica integra sin alteraciones'::TEXT;
END;
$$ LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public, pg_temp;

-- 5. PRIVILEGIOS ---------------------------------------------------------------
-- La bitácora es append-only para la API. Los roles operativo y financiero escriben
-- únicamente a través de los triggers SECURITY DEFINER.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
        GRANT SELECT, INSERT ON public.bitacora_auditoria TO app_user;
        REVOKE UPDATE, DELETE, TRUNCATE ON public.bitacora_auditoria FROM app_user;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user_operations') THEN
        REVOKE ALL ON public.bitacora_auditoria FROM app_user_operations;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user_billing') THEN
        REVOKE ALL ON public.bitacora_auditoria FROM app_user_billing;
    END IF;
END $$;

COMMIT;
