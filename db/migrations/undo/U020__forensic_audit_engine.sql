-- ============================================================================
-- CAMINO SEGURO - REVERSIÓN DDL (UNDO MIGRATION)
-- Archivo: db/migrations/undo/U020__forensic_audit_engine.sql
-- Revierte V020__forensic_audit_engine.sql (Issue #17) y restaura las funciones
-- de V008. Las filas ya escritas en bitacora_auditoria NO se tocan (WORM).
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_incidente_auditoria_forense ON incidente;
DROP TRIGGER IF EXISTS trg_historial_custodia_auditoria_forense ON historial_estado_custodia;
DROP FUNCTION IF EXISTS fn_trg_auditar_cambio_forense();

-- Encadenamiento original de V008 (acepta fecha_hora provista por el cliente).
CREATE OR REPLACE FUNCTION fn_trg_encadenar_bitacora()
RETURNS TRIGGER AS $$
DECLARE
    v_prev_hash VARCHAR(64);
    v_next_secuencia BIGINT;
    v_fecha_utc_iso TEXT;
    v_payload_cadena TEXT;
    c_genesis_hash CONSTANT VARCHAR(64) := '0000000000000000000000000000000000000000000000000000000000000000';
    c_lock_id CONSTANT BIGINT := 9876543210;
BEGIN
    PERFORM pg_advisory_xact_lock(c_lock_id);

    SELECT secuencia, hash_sha256_actual
    INTO v_next_secuencia, v_prev_hash
    FROM bitacora_auditoria
    ORDER BY secuencia DESC
    LIMIT 1;

    IF v_next_secuencia IS NULL THEN
        NEW.secuencia := 1;
        NEW.hash_sha256_anterior := c_genesis_hash;
    ELSE
        NEW.secuencia := v_next_secuencia + 1;
        NEW.hash_sha256_anterior := v_prev_hash;
    END IF;

    NEW.fecha_hora := COALESCE(NEW.fecha_hora, clock_timestamp());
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
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Verificador original de V008 (sin control de saltos de secuencia).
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
    v_fecha_utc_iso TEXT;
    v_payload_cadena TEXT;
    v_contador BIGINT := 0;
BEGIN
    FOR r IN (SELECT * FROM bitacora_auditoria ORDER BY secuencia ASC LIMIT p_limite)
    LOOP
        v_contador := v_contador + 1;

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
    END LOOP;

    RETURN QUERY SELECT v_contador, TRUE, NULL::BIGINT, 'Cadena criptografica integra sin alteraciones'::TEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP FUNCTION IF EXISTS fn_contexto_sesion_inet(TEXT);
DROP FUNCTION IF EXISTS fn_contexto_sesion_uuid(TEXT);

COMMIT;
