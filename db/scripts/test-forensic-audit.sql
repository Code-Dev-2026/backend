-- ============================================================================
-- CAMINO SEGURO - PRUEBAS SQL DE LA BITÁCORA FORENSE (Issue #17)
-- Archivo: db/scripts/test-forensic-audit.sql
-- Ejecutar como superusuario tras aplicar V001..V020:
--   psql -U postgres -d camino_seguro_db -v ON_ERROR_STOP=1 -f db/scripts/test-forensic-audit.sql
-- Todo ocurre dentro de una transacción que termina en ROLLBACK: no deja rastro.
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    v_bloqueado BOOLEAN;
    v_res RECORD;
    v_total BIGINT;
    v_seq_corrupta BIGINT;
    v_fila RECORD;
BEGIN
    RAISE NOTICE '1. Inserción de 500 operaciones con contexto de sesión';
    PERFORM set_config('app.current_user_id', '018e38d9-3f00-7200-a000-000000000017', true);
    PERFORM set_config('app.client_ip', '10.20.30.40', true);
    PERFORM set_config('app.user_agent', 'perito-sql/1.0', true);

    FOR i IN 1..500 LOOP
        INSERT INTO bitacora_auditoria (tabla, operacion, datos_nuevos, fecha_hora)
        VALUES ('prueba_forense', 'INSERT', jsonb_build_object('n', i), '2000-01-01T00:00:00Z');
    END LOOP;

    SELECT COUNT(*) INTO v_total FROM bitacora_auditoria;
    SELECT * INTO v_res FROM fn_verificar_integridad_bitacora(v_total::int);
    IF NOT v_res.cadena_integra OR v_res.total_verificados <> v_total THEN
        RAISE EXCEPTION 'FALLO: cadena no íntegra tras 500 altas: %', v_res.motivo_fallo;
    END IF;
    RAISE NOTICE ' [OK] fn_verificar_integridad_bitacora(%) = íntegra', v_total;

    SELECT * INTO v_fila FROM bitacora_auditoria WHERE tabla = 'prueba_forense' ORDER BY secuencia DESC LIMIT 1;
    IF v_fila.usuario_id <> '018e38d9-3f00-7200-a000-000000000017'::uuid
       OR host(v_fila.ip_origen) <> '10.20.30.40'
       OR v_fila.user_agent <> 'perito-sql/1.0' THEN
        RAISE EXCEPTION 'FALLO: el contexto de sesión no se trasladó a la fila';
    END IF;
    IF v_fila.fecha_hora < now() - interval '1 hour' THEN
        RAISE EXCEPTION 'FALLO: se aceptó una fecha retro-fechada por el cliente';
    END IF;
    RAISE NOTICE ' [OK] actor, IP y User-Agent tomados de la sesión; sello de tiempo del servidor';

    RAISE NOTICE '2. Intentos de alteración (WORM)';
    v_bloqueado := FALSE;
    BEGIN
        UPDATE bitacora_auditoria SET datos_nuevos = '{"alterado":true}' WHERE secuencia = v_fila.secuencia;
    EXCEPTION WHEN SQLSTATE '55000' THEN v_bloqueado := TRUE;
    END;
    IF NOT v_bloqueado THEN RAISE EXCEPTION 'FALLO: UPDATE permitido'; END IF;

    v_bloqueado := FALSE;
    BEGIN
        DELETE FROM bitacora_auditoria WHERE secuencia = v_fila.secuencia;
    EXCEPTION WHEN SQLSTATE '55000' THEN v_bloqueado := TRUE;
    END;
    IF NOT v_bloqueado THEN RAISE EXCEPTION 'FALLO: DELETE permitido'; END IF;

    v_bloqueado := FALSE;
    BEGIN
        TRUNCATE bitacora_auditoria;
    EXCEPTION WHEN SQLSTATE '55000' THEN v_bloqueado := TRUE;
    END;
    IF NOT v_bloqueado THEN RAISE EXCEPTION 'FALLO: TRUNCATE permitido'; END IF;
    RAISE NOTICE ' [OK] UPDATE, DELETE y TRUNCATE bloqueados con excepción ASVS L2 (55000)';

    RAISE NOTICE '3. Detección de corrupción (superusuario que desactiva el trigger WORM)';
    ALTER TABLE bitacora_auditoria DISABLE TRIGGER trg_bitacora_inmutable_upd_del;
    v_seq_corrupta := v_fila.secuencia - 250;
    UPDATE bitacora_auditoria SET datos_nuevos = '{"n":-1}' WHERE secuencia = v_seq_corrupta;
    ALTER TABLE bitacora_auditoria ENABLE TRIGGER trg_bitacora_inmutable_upd_del;

    SELECT * INTO v_res FROM fn_verificar_integridad_bitacora(v_total::int);
    IF v_res.cadena_integra OR v_res.secuencia_fallo <> v_seq_corrupta THEN
        RAISE EXCEPTION 'FALLO: la alteración de la secuencia % no fue detectada (%).', v_seq_corrupta, v_res.motivo_fallo;
    END IF;
    RAISE NOTICE ' [OK] Alteración detectada en secuencia %: %', v_res.secuencia_fallo, v_res.motivo_fallo;
END $$;

ROLLBACK;

-- La reversión de la transacción descarta también el registro corrupto.
SELECT 'Pruebas forenses Issue #17: OK' AS resultado;
