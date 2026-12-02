-- ============================================================================
-- CAMINO SEGURO - SUITE INTEGRAL DE INVARIANTES DE NEGOCIO (POSTGRESQL 16 + POSTGIS 3.4)
-- Archivo: db/tests/test_suite_camino_seguro.sql
-- Issue #20: test(e2e): suite integral de verificacion de invariantes de negocio y pruebas E2E
--
-- Ejecucion directa (con psql en host):
--   psql -h localhost -p 5432 -U postgres -d camino_seguro_db -v ON_ERROR_STOP=1 -f db/tests/test_suite_camino_seguro.sql
--
-- Ejecucion contra el contenedor oficial PostGIS (sin psql nativo en host):
--   docker cp db/tests/test_suite_camino_seguro.sql camino-seguro-postgres:/tmp/test_suite_camino_seguro.sql
--   docker exec camino-seguro-postgres psql -U postgres -d camino_seguro_db -v ON_ERROR_STOP=1 -f /tmp/test_suite_camino_seguro.sql
--
-- Aislamiento e idempotencia:
--   Todo se ejecuta dentro de un bloque BEGIN ... ROLLBACK obligatorio.
--   Todas las validaciones usan ASSERT nativo de PL/pgSQL (plpgsql.check_asserts = on).
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL plpgsql.check_asserts = on;

-- Tabla temporal de fixtures compartidos entre escenarios (desaparece con ROLLBACK)
CREATE TEMP TABLE tmp_suite_ctx (
    clave TEXT PRIMARY KEY,
    valor_uuid UUID,
    valor_text TEXT
) ON COMMIT DROP;

-- ============================================================================
-- FASE 0: VALIDACION DE ENTORNO, TABLAS (PUBLIC + BILLING) Y FIXTURES AISLADOS
-- ============================================================================
DO $$
DECLARE
    v_ext_count INT;
    v_public_tables INT;
    v_billing_tables INT;
    v_rls_forced INT;

    c_aes CONSTANT TEXT := 'v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:AAAAAAAAAAAAAAAAAAAAAA==';
    v_run_tag TEXT := substr(replace(fn_uuid_generate_v7()::text, '-', ''), 1, 12);

    v_id_colegio UUID;
    v_id_empresa UUID;
    v_id_usr_coord UUID;
    v_id_usr_mon UUID;
    v_id_usr_cond UUID;
    v_id_usr_acu1 UUID;
    v_id_usr_acu2 UUID;
    v_id_usr_ajeno UUID;
    v_id_coordinador UUID;
    v_id_conductor UUID;
    v_id_monitora UUID;
    v_id_acudiente1 UUID;
    v_id_acudiente2 UUID;
    v_id_acudiente_ajeno UUID;
    v_id_aut1 UUID;
    v_id_aut2 UUID;
    v_id_aut3 UUID;
    v_id_aut4 UUID;
    v_id_vehiculo UUID;
    v_id_ruta UUID;
    v_id_parada1 UUID;
    v_id_parada2 UUID;
    v_id_est1 UUID;
    v_id_est2 UUID;
    v_id_est3 UUID;
    v_id_viaje UUID;
    v_id_cartera1 UUID;
    v_id_factura1 UUID;

    v_qr_est1 VARCHAR(64);
    v_qr_est2 VARCHAR(64);
    v_qr_est3 VARCHAR(64);
    v_bi_acu1 VARCHAR(64);
    v_bi_acu2 VARCHAR(64);
    v_bi_ajeno VARCHAR(64);
    v_bi_aut1 VARCHAR(64);
    v_bi_judicial VARCHAR(64);
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'FASE 0: VERIFICACION DE ESQUEMAS (public, billing), EXTENSIONES Y RLS';
    RAISE NOTICE '====================================================================';

    SELECT COUNT(*) INTO v_ext_count
    FROM pg_extension
    WHERE extname IN ('postgis', 'pgcrypto', 'btree_gist');
    ASSERT v_ext_count = 3, format('Se esperaban 3 extensiones (postgis, pgcrypto, btree_gist), halladas: %s', v_ext_count);

    SELECT COUNT(*) INTO v_public_tables
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name IN (
          'colegio', 'empresa_transportadora', 'usuario', 'rol', 'usuario_rol',
          'refresh_token', 'mfa_secret', 'dispositivo', 'coordinador', 'conductor',
          'monitora', 'acudiente', 'adulto_autorizado', 'estudiante',
          'estudiante_acudiente', 'estudiante_autorizado', 'expediente_cifrado',
          'alerta_judicial', 'vehiculo', 'ruta', 'parada', 'asignacion_ruta',
          'zona_geografica', 'viaje', 'viaje_estudiante', 'inasistencia',
          'pasajero_ocasional', 'registro_gps', 'aval_coordinacion', 'incidente',
          'registro_de_asistencia', 'entrega', 'acta_custodia',
          'historial_estado_custodia', 'tipo_notificacion', 'notificacion',
          'comunicado', 'sync_operation', 'importacion_matricula', 'bitacora_auditoria'
      );
    ASSERT v_public_tables = 40, format('Se esperaban 40 tablas base en public, halladas: %s', v_public_tables);

    SELECT COUNT(*) INTO v_billing_tables
    FROM information_schema.tables
    WHERE table_schema = 'billing'
      AND table_type = 'BASE TABLE'
      AND table_name IN ('cartera', 'factura', 'pago');
    ASSERT v_billing_tables = 3, format('Se esperaban 3 tablas base en billing, halladas: %s', v_billing_tables);

    SELECT COUNT(*) INTO v_rls_forced
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE (
        (n.nspname = 'public' AND c.relname IN ('estudiante', 'registro_gps', 'notificacion'))
        OR (n.nspname = 'billing' AND c.relname IN ('cartera', 'factura', 'pago'))
    )
      AND c.relrowsecurity = TRUE
      AND c.relforcerowsecurity = TRUE;
    ASSERT v_rls_forced = 6, format('Se esperaban 6 tablas con FORCE ROW LEVEL SECURITY, halladas: %s', v_rls_forced);

    -- Hash deterministas unicos por corrida (64 hex)
    v_qr_est1 := encode(digest('qr-est1-' || v_run_tag, 'sha256'), 'hex');
    v_qr_est2 := encode(digest('qr-est2-' || v_run_tag, 'sha256'), 'hex');
    v_qr_est3 := encode(digest('qr-est3-' || v_run_tag, 'sha256'), 'hex');
    v_bi_acu1 := encode(digest('doc-acu1-' || v_run_tag, 'sha256'), 'hex');
    v_bi_acu2 := encode(digest('doc-acu2-' || v_run_tag, 'sha256'), 'hex');
    v_bi_ajeno := encode(digest('doc-ajeno-' || v_run_tag, 'sha256'), 'hex');
    v_bi_aut1 := encode(digest('doc-aut1-' || v_run_tag, 'sha256'), 'hex');
    v_bi_judicial := encode(digest('doc-judicial-' || v_run_tag, 'sha256'), 'hex');

    -- Entidades maestras aisladas
    INSERT INTO public.colegio (nombre, nit, direccion, telefono)
    VALUES ('Colegio San Benito Suite ' || v_run_tag, '900' || substr(v_run_tag, 1, 9), 'Cra 7 No 24-50 Pereira', '3001112233')
    RETURNING id_colegio INTO v_id_colegio;

    INSERT INTO public.empresa_transportadora (razon_social, nit, telefono, email_contacto)
    VALUES ('Transportes Suite ' || v_run_tag, '800' || substr(v_run_tag, 1, 9), '3004445566', 'ops-' || v_run_tag || '@suite.local')
    RETURNING id_empresa INTO v_id_empresa;

    -- Usuarios de prueba (hash dummy no productivo)
    INSERT INTO public.usuario (email, password_hash, estado, mfa_habilitado)
    VALUES ('coord-' || v_run_tag || '@suite.local', '$argon2id$v=19$m=65536,t=3,p=1$suite$dummyhash', 'ACTIVO', TRUE)
    RETURNING id_usuario INTO v_id_usr_coord;

    INSERT INTO public.usuario (email, password_hash, estado, mfa_habilitado)
    VALUES ('mon-' || v_run_tag || '@suite.local', '$argon2id$v=19$m=65536,t=3,p=1$suite$dummyhash', 'ACTIVO', FALSE)
    RETURNING id_usuario INTO v_id_usr_mon;

    INSERT INTO public.usuario (email, password_hash, estado, mfa_habilitado)
    VALUES ('cond-' || v_run_tag || '@suite.local', '$argon2id$v=19$m=65536,t=3,p=1$suite$dummyhash', 'ACTIVO', FALSE)
    RETURNING id_usuario INTO v_id_usr_cond;

    INSERT INTO public.usuario (email, password_hash, estado, mfa_habilitado)
    VALUES ('acu1-' || v_run_tag || '@suite.local', '$argon2id$v=19$m=65536,t=3,p=1$suite$dummyhash', 'ACTIVO', FALSE)
    RETURNING id_usuario INTO v_id_usr_acu1;

    INSERT INTO public.usuario (email, password_hash, estado, mfa_habilitado)
    VALUES ('acu2-' || v_run_tag || '@suite.local', '$argon2id$v=19$m=65536,t=3,p=1$suite$dummyhash', 'ACTIVO', FALSE)
    RETURNING id_usuario INTO v_id_usr_acu2;

    INSERT INTO public.usuario (email, password_hash, estado, mfa_habilitado)
    VALUES ('ajeno-' || v_run_tag || '@suite.local', '$argon2id$v=19$m=65536,t=3,p=1$suite$dummyhash', 'ACTIVO', FALSE)
    RETURNING id_usuario INTO v_id_usr_ajeno;

    -- Contexto de sesion forense y RLS para toda la ejecucion
    PERFORM set_config('app.current_user_id', v_id_usr_mon::text, true);
    PERFORM set_config('app.current_user_role', 'SISTEMA', true);
    PERFORM set_config('app.client_ip', '10.20.30.40', true);
    PERFORM set_config('app.user_agent', 'test-suite-camino-seguro/1.0', true);

    INSERT INTO public.coordinador (id_usuario, id_colegio, nombres, apellidos, cargo, telefono)
    VALUES (v_id_usr_coord, v_id_colegio, 'Ana', 'Coordinadora', 'Coordinadora de Convivencia', '3001000001')
    RETURNING id_coordinador INTO v_id_coordinador;

    INSERT INTO public.conductor (id_usuario, id_empresa, nombres, apellidos, numero_licencia, vigencia_licencia, telefono)
    VALUES (v_id_usr_cond, v_id_empresa, 'Carlos', 'Conductor', 'LIC-' || substr(v_run_tag, 1, 8), CURRENT_DATE + 365, '3001000002')
    RETURNING id_conductor INTO v_id_conductor;

    INSERT INTO public.monitora (id_usuario, id_empresa, nombres, apellidos, documento_cifrado, documento_blind_index, telefono)
    VALUES (v_id_usr_mon, v_id_empresa, 'Laura', 'Monitora', c_aes, encode(digest('doc-mon-' || v_run_tag, 'sha256'), 'hex'), '3001000003')
    RETURNING id_monitora INTO v_id_monitora;

    INSERT INTO public.acudiente (id_usuario, nombres, apellidos, documento_cifrado, documento_blind_index, telefono_principal_cifrado, telefono_emergencia_cifrado, direccion_cifrada)
    VALUES (v_id_usr_acu1, 'Maria', 'TutorUno', c_aes, v_bi_acu1, c_aes, c_aes, c_aes)
    RETURNING id_acudiente INTO v_id_acudiente1;

    INSERT INTO public.acudiente (id_usuario, nombres, apellidos, documento_cifrado, documento_blind_index, telefono_principal_cifrado, telefono_emergencia_cifrado, direccion_cifrada)
    VALUES (v_id_usr_acu2, 'Pedro', 'TutorDos', c_aes, v_bi_acu2, c_aes, c_aes, c_aes)
    RETURNING id_acudiente INTO v_id_acudiente2;

    INSERT INTO public.acudiente (id_usuario, nombres, apellidos, documento_cifrado, documento_blind_index, telefono_principal_cifrado, telefono_emergencia_cifrado, direccion_cifrada)
    VALUES (v_id_usr_ajeno, 'Intruso', 'SinVinculo', c_aes, v_bi_ajeno, c_aes, c_aes, c_aes)
    RETURNING id_acudiente INTO v_id_acudiente_ajeno;

    -- 4 adultos autorizados (para probar limite RN-04 de max 3 activos)
    INSERT INTO public.adulto_autorizado (nombres, apellidos, documento_cifrado, documento_blind_index, telefono_cifrado)
    VALUES ('Tio', 'Uno', c_aes, v_bi_aut1, c_aes)
    RETURNING id_autorizado INTO v_id_aut1;

    INSERT INTO public.adulto_autorizado (nombres, apellidos, documento_cifrado, documento_blind_index, telefono_cifrado)
    VALUES ('Tia', 'Dos', c_aes, encode(digest('doc-aut2-' || v_run_tag, 'sha256'), 'hex'), c_aes)
    RETURNING id_autorizado INTO v_id_aut2;

    INSERT INTO public.adulto_autorizado (nombres, apellidos, documento_cifrado, documento_blind_index, telefono_cifrado)
    VALUES ('Abuelo', 'Tres', c_aes, encode(digest('doc-aut3-' || v_run_tag, 'sha256'), 'hex'), c_aes)
    RETURNING id_autorizado INTO v_id_aut3;

    INSERT INTO public.adulto_autorizado (nombres, apellidos, documento_cifrado, documento_blind_index, telefono_cifrado)
    VALUES ('Cuarto', 'Excedente', c_aes, encode(digest('doc-aut4-' || v_run_tag, 'sha256'), 'hex'), c_aes)
    RETURNING id_autorizado INTO v_id_aut4;

    -- Vehiculo homologado con capacidad_nominal = 2 (exacto para probar sobrecupo en el 3er estudiante)
    INSERT INTO public.vehiculo (id_empresa, placa, capacidad_nominal, numero_movil, modelo, tarjeta_operacion, imei_gps_fijo)
    VALUES (v_id_empresa, 'S' || upper(substr(v_run_tag, 1, 5)), 2, 'M-' || substr(v_run_tag, 1, 4), '2026', 'TO-' || v_run_tag, 'IMEI-' || v_run_tag)
    RETURNING id_vehiculo INTO v_id_vehiculo;

    -- Ruta TARDE oficial en Pereira (Colegio San Benito del Otun -> Parada Residencial)
    INSERT INTO public.ruta (id_colegio, id_empresa, codigo, nombre, jornada, polilinea_oficial, origen_nombre, destino_nombre)
    VALUES (
        v_id_colegio,
        v_id_empresa,
        'RT-' || substr(v_run_tag, 1, 8),
        'Ruta Suite Tarde',
        'TARDE',
        ST_GeogFromText('SRID=4326;LINESTRING(-75.6946 4.8143, -75.7046 4.8143)'),
        'Sede San Benito',
        'Sector Alamos'
    )
    RETURNING id_ruta INTO v_id_ruta;

    INSERT INTO public.parada (id_ruta, nombre, orden_secuencia, punto_geografico, horario_estimado, radio_geocerca)
    VALUES (
        v_id_ruta,
        'Parada 1 Sede',
        1,
        ST_GeogFromText('SRID=4326;POINT(-75.6946 4.8143)'),
        '14:00:00',
        ST_GeogFromText('SRID=4326;POLYGON((-75.6951 4.8138, -75.6941 4.8138, -75.6941 4.8148, -75.6951 4.8148, -75.6951 4.8138))')
    )
    RETURNING id_parada INTO v_id_parada1;

    INSERT INTO public.parada (id_ruta, nombre, orden_secuencia, punto_geografico, horario_estimado, radio_geocerca)
    VALUES (
        v_id_ruta,
        'Parada 2 Alamos',
        2,
        ST_GeogFromText('SRID=4326;POINT(-75.7046 4.8143)'),
        '14:30:00',
        ST_GeogFromText('SRID=4326;POLYGON((-75.7051 4.8138, -75.7041 4.8138, -75.7041 4.8148, -75.7051 4.8148, -75.7051 4.8138))')
    )
    RETURNING id_parada INTO v_id_parada2;

    -- 3 estudiantes activos asignados a la ruta
    INSERT INTO public.estudiante (
        id_colegio, codigo_institucional, documento_cifrado, documento_blind_index,
        nombre_completo_cifrado, fecha_nacimiento_cifrada, grado, qr_token_hash, domicilio_punto
    )
    VALUES (
        v_id_colegio, 'EST1-' || v_run_tag, c_aes, encode(digest('est1-doc-' || v_run_tag, 'sha256'), 'hex'),
        c_aes, c_aes, '5A', v_qr_est1, ST_GeogFromText('SRID=4326;POINT(-75.7046 4.8143)')
    )
    RETURNING id_estudiante INTO v_id_est1;

    INSERT INTO public.estudiante (
        id_colegio, codigo_institucional, documento_cifrado, documento_blind_index,
        nombre_completo_cifrado, fecha_nacimiento_cifrada, grado, qr_token_hash, domicilio_punto
    )
    VALUES (
        v_id_colegio, 'EST2-' || v_run_tag, c_aes, encode(digest('est2-doc-' || v_run_tag, 'sha256'), 'hex'),
        c_aes, c_aes, '5B', v_qr_est2, ST_GeogFromText('SRID=4326;POINT(-75.7046 4.8143)')
    )
    RETURNING id_estudiante INTO v_id_est2;

    INSERT INTO public.estudiante (
        id_colegio, codigo_institucional, documento_cifrado, documento_blind_index,
        nombre_completo_cifrado, fecha_nacimiento_cifrada, grado, qr_token_hash, domicilio_punto
    )
    VALUES (
        v_id_colegio, 'EST3-' || v_run_tag, c_aes, encode(digest('est3-doc-' || v_run_tag, 'sha256'), 'hex'),
        c_aes, c_aes, '5C', v_qr_est3, ST_GeogFromText('SRID=4326;POINT(-75.7046 4.8143)')
    )
    RETURNING id_estudiante INTO v_id_est3;

    -- Vinculos familiares y asignaciones a ruta
    INSERT INTO public.estudiante_acudiente (id_estudiante, id_acudiente, parentesco, es_tutor_principal, orden_notificacion)
    VALUES
        (v_id_est1, v_id_acudiente1, 'MADRE', TRUE, 1),
        (v_id_est2, v_id_acudiente2, 'PADRE', TRUE, 1),
        (v_id_est3, v_id_acudiente2, 'PADRE', TRUE, 1);

    INSERT INTO public.asignacion_ruta (id_estudiante, id_ruta, id_parada_subida, id_parada_bajada, ciclo_horario)
    VALUES
        (v_id_est1, v_id_ruta, v_id_parada1, v_id_parada2, 'AMBOS'),
        (v_id_est2, v_id_ruta, v_id_parada1, v_id_parada2, 'AMBOS'),
        (v_id_est3, v_id_ruta, v_id_parada1, v_id_parada2, 'AMBOS');

    -- Cartera en estado SUSPENDIDO (120 dias de mora) para est1 en esquema billing:
    -- Prueba inmunidad operativa RN-01 (la mora administrativa nunca bloquea el abordaje ni la custodia)
    INSERT INTO billing.cartera (id_estudiante, id_acudiente_titular, saldo_pendiente, estado_cartera, dias_mora, fecha_corte)
    VALUES (v_id_est1, v_id_acudiente1, 450000.00, 'SUSPENDIDO', 120, CURRENT_DATE)
    RETURNING id_cartera INTO v_id_cartera1;

    INSERT INTO billing.factura (id_cartera, numero_factura, periodo_mes, periodo_anio, subtotal, descuento, total, fecha_emision, fecha_vencimiento, estado_factura)
    VALUES (v_id_cartera1, 'FAC-' || v_run_tag, 12, 2026, 225000.00, 0.00, 225000.00, CURRENT_DATE, CURRENT_DATE + 15, 'VENCIDA')
    RETURNING id_factura INTO v_id_factura1;

    INSERT INTO billing.pago (id_factura, monto, metodo_pago, referencia_transaccion, estado_pago)
    VALUES (v_id_factura1, 50000.00, 'PSE', 'REF-' || v_run_tag, 'APROBADO');

    -- Viaje EN_CURSO con aforo inicial 0
    INSERT INTO public.viaje (
        id_ruta, id_vehiculo, id_conductor, id_monitora, fecha,
        hora_inicio_programada, hora_fin_programada, estado, hora_inicio_real, total_a_bordo
    )
    VALUES (
        v_id_ruta, v_id_vehiculo, v_id_conductor, v_id_monitora, CURRENT_DATE,
        NOW() - INTERVAL '10 minutes', NOW() + INTERVAL '50 minutes', 'EN_CURSO', NOW() - INTERVAL '5 minutes', 0
    )
    RETURNING id_viaje INTO v_id_viaje;

    -- Inicializacion matutina idempotente en viaje_estudiante
    PERFORM * FROM public.fn_inicializar_custodia_matutina(CURRENT_DATE);

    -- Guardar contexto en tabla temporal
    INSERT INTO tmp_suite_ctx (clave, valor_uuid, valor_text) VALUES
        ('run_tag', NULL, v_run_tag),
        ('id_colegio', v_id_colegio, NULL),
        ('id_usr_coord', v_id_usr_coord, NULL),
        ('id_usr_mon', v_id_usr_mon, NULL),
        ('id_usr_acu1', v_id_usr_acu1, NULL),
        ('id_usr_acu2', v_id_usr_acu2, NULL),
        ('id_usr_ajeno', v_id_usr_ajeno, NULL),
        ('id_coordinador', v_id_coordinador, NULL),
        ('id_acudiente1', v_id_acudiente1, v_bi_acu1),
        ('id_acudiente2', v_id_acudiente2, v_bi_acu2),
        ('id_acudiente_ajeno', v_id_acudiente_ajeno, v_bi_ajeno),
        ('id_aut1', v_id_aut1, v_bi_aut1),
        ('id_aut2', v_id_aut2, NULL),
        ('id_aut3', v_id_aut3, NULL),
        ('id_aut4', v_id_aut4, NULL),
        ('id_vehiculo', v_id_vehiculo, NULL),
        ('id_ruta', v_id_ruta, NULL),
        ('id_est1', v_id_est1, v_qr_est1),
        ('id_est2', v_id_est2, v_qr_est2),
        ('id_est3', v_id_est3, v_qr_est3),
        ('id_viaje', v_id_viaje, NULL),
        ('id_cartera1', v_id_cartera1, NULL),
        ('bi_judicial', NULL, v_bi_judicial);

    RAISE NOTICE ' [OK] Entorno validado: 3 extensiones, 40 tablas public, 3 tablas billing, 6 tablas RLS forzadas.';
END $$;

-- ============================================================================
-- ESCENARIO 1: ABORDAJE NORMAL, INMUNIDAD OPERATIVA (RN-01) Y DESVIO POSTGIS
-- ============================================================================
DO $$
DECLARE
    v_id_viaje UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_viaje');
    v_id_ruta UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_ruta');
    v_id_vehiculo UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_vehiculo');
    v_id_usr_mon UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_mon');
    v_id_est1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est1');
    v_qr_est1 VARCHAR(64) := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'id_est1');
    v_id_est2 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est2');
    v_qr_est2 VARCHAR(64) := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'id_est2');
    v_run_tag TEXT := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'run_tag');
    v_res RECORD;
    v_aforo INT;
    v_dist_en_ruta DOUBLE PRECISION;
    v_dist_desviado DOUBLE PRECISION;
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'ESCENARIO 1: ABORDAJE NORMAL (QR), INMUNIDAD BILLING Y DESVIO POSTGIS';
    RAISE NOTICE '====================================================================';

    -- Abordaje 1: est1 tiene billing.cartera = SUSPENDIDO (120 dias mora) -> debe abordar sin bloqueo (RN-01)
    SELECT * INTO v_res
    FROM public.fn_registrar_abordaje_atomico(
        p_id_viaje => v_id_viaje,
        p_qr_token_hash => v_qr_est1,
        p_metodo_validacion => 'QR_INSTITUCIONAL',
        p_latitud => 4.8143,
        p_longitud => -75.6946,
        p_registrado_por_usuario => v_id_usr_mon,
        p_idempotency_key => 'idem-board-est1-' || v_run_tag
    );

    ASSERT v_res.aprobado IS TRUE, 'Escenario 1: est1 debio aprobar abordaje (inmunidad RN-01 frente a mora)';
    ASSERT v_res.codigo = 'ABORDAJE_EXITOSO', format('Escenario 1: codigo esperado ABORDAJE_EXITOSO, hallado %s', v_res.codigo);
    ASSERT v_res.id_estudiante = v_id_est1, 'Escenario 1: id_estudiante homologado no coincide con est1';
    ASSERT v_res.total_a_bordo = 1, format('Escenario 1: total_a_bordo esperado 1, hallado %s', v_res.total_a_bordo);
    ASSERT v_res.capacidad_nominal = 2, format('Escenario 1: capacidad_nominal esperada 2, hallada %s', v_res.capacidad_nominal);
    ASSERT v_res.estado_custodia = 'A_BORDO_VEHICULO', format('Escenario 1: estado_custodia esperado A_BORDO_VEHICULO, hallado %s', v_res.estado_custodia);
    ASSERT v_res.id_asistencia IS NOT NULL, 'Escenario 1: debe crear registro_de_asistencia';
    ASSERT v_res.id_notificacion IS NOT NULL, 'Escenario 1: debe encolar notificacion ABORDAJE_EXITOSO al acudiente';

    -- Abordaje 2: est2 ocupa el segundo y ultimo cupo nominal (2/2)
    SELECT * INTO v_res
    FROM public.fn_registrar_abordaje_atomico(
        p_id_viaje => v_id_viaje,
        p_qr_token_hash => v_qr_est2,
        p_metodo_validacion => 'QR_INSTITUCIONAL',
        p_latitud => 4.8143,
        p_longitud => -75.6950,
        p_registrado_por_usuario => v_id_usr_mon,
        p_idempotency_key => 'idem-board-est2-' || v_run_tag
    );

    ASSERT v_res.aprobado IS TRUE, 'Escenario 1: est2 debio aprobar abordaje';
    ASSERT v_res.total_a_bordo = 2, format('Escenario 1: total_a_bordo esperado 2, hallado %s', v_res.total_a_bordo);

    SELECT total_a_bordo INTO v_aforo FROM public.viaje WHERE id_viaje = v_id_viaje;
    ASSERT v_aforo = 2, format('Escenario 1: viaje.total_a_bordo esperado 2, hallado %s', v_aforo);

    -- Telemetria GPS y calculo de desvios PostGIS (umbral oficial SRS > 300 m)
    INSERT INTO public.registro_gps (id_viaje, id_vehiculo, coordenada, velocidad_kmh, rumbo_grados, precision_hdop, precision_metros, fecha_hora)
    VALUES
        (v_id_viaje, v_id_vehiculo, ST_GeogFromText('SRID=4326;POINT(-75.6996 4.8143)'), 32.5, 270.0, 1.1, 6.5, NOW()),
        (v_id_viaje, v_id_vehiculo, ST_GeogFromText('SRID=4326;POINT(-75.6996 4.8190)'), 40.0, 0.0, 1.2, 8.0, NOW() + INTERVAL '5 seconds');

    SELECT ST_Distance(ST_GeogFromText('SRID=4326;POINT(-75.6996 4.8143)'), r.polilinea_oficial),
           ST_Distance(ST_GeogFromText('SRID=4326;POINT(-75.6996 4.8190)'), r.polilinea_oficial)
    INTO v_dist_en_ruta, v_dist_desviado
    FROM public.ruta r
    WHERE r.id_ruta = v_id_ruta;

    ASSERT v_dist_en_ruta <= 10.0, format('Escenario 1: punto sobre polilinea debio medir <= 10m, midio %s m', v_dist_en_ruta);
    ASSERT v_dist_desviado > 300.0, format('Escenario 1: punto desviado debio superar 300m, midio %s m', v_dist_desviado);

    RAISE NOTICE ' [OK] Escenario 1 aprobado: abordaje normal 2/2 (con cartera SUSPENDIDO) y calculo de desvios PostGIS (% m vs % m).',
        round(v_dist_en_ruta::numeric, 2), round(v_dist_desviado::numeric, 2);
END $$;

-- ============================================================================
-- ESCENARIO 2: CONTROL ATOMICO DE SOBRECUPO (RN-02 / OWASP ASVS V11.1)
-- ============================================================================
DO $$
DECLARE
    v_id_viaje UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_viaje');
    v_id_usr_mon UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_mon');
    v_id_est3 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est3');
    v_qr_est3 VARCHAR(64) := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'id_est3');
    v_run_tag TEXT := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'run_tag');
    v_res RECORD;
    v_aforo INT;
    v_estado_est3 VARCHAR(30);
    v_asistencia_est3 INT;
    v_incidente_tipo VARCHAR(50);
    v_incidente_sev VARCHAR(20);
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'ESCENARIO 2: PREVENCION DE SOBRECUPO (RN-02 / CAPACIDAD 2/2)';
    RAISE NOTICE '====================================================================';

    SELECT * INTO v_res
    FROM public.fn_registrar_abordaje_atomico(
        p_id_viaje => v_id_viaje,
        p_qr_token_hash => v_qr_est3,
        p_metodo_validacion => 'QR_INSTITUCIONAL',
        p_latitud => 4.8143,
        p_longitud => -75.6952,
        p_registrado_por_usuario => v_id_usr_mon,
        p_idempotency_key => 'idem-board-est3-' || v_run_tag
    );

    ASSERT v_res.aprobado IS FALSE, 'Escenario 2: est3 debio ser rechazado por sobrecupo';
    ASSERT v_res.codigo = 'DENEGADO_SOBRECUPO', format('Escenario 2: codigo esperado DENEGADO_SOBRECUPO, hallado %s', v_res.codigo);
    ASSERT v_res.id_asistencia IS NULL, 'Escenario 2: sobrecupo no debe crear registro_de_asistencia';
    ASSERT v_res.id_incidente IS NOT NULL, 'Escenario 2: sobrecupo debe registrar incidente CRITICO';
    ASSERT v_res.total_a_bordo = 2, format('Escenario 2: total_a_bordo no debe exceder 2, hallado %s', v_res.total_a_bordo);

    SELECT total_a_bordo INTO v_aforo FROM public.viaje WHERE id_viaje = v_id_viaje;
    ASSERT v_aforo = 2, 'Escenario 2: viaje.total_a_bordo muto indebidamente';

    SELECT COUNT(*) INTO v_asistencia_est3
    FROM public.registro_de_asistencia
    WHERE id_viaje = v_id_viaje AND id_estudiante = v_id_est3;
    ASSERT v_asistencia_est3 = 0, 'Escenario 2: no debe existir asistencia para est3';

    SELECT estado_custodia INTO v_estado_est3
    FROM public.viaje_estudiante
    WHERE id_viaje = v_id_viaje AND id_estudiante = v_id_est3;
    ASSERT v_estado_est3 = 'NO_INICIADO', format('Escenario 2: custodia de est3 debio permanecer NO_INICIADO, hallada %s', v_estado_est3);

    SELECT tipo_incidente, severidad INTO v_incidente_tipo, v_incidente_sev
    FROM public.incidente WHERE id_incidente = v_res.id_incidente;
    ASSERT v_incidente_tipo = 'INTENTO_SOBRECUPO' AND v_incidente_sev = 'CRITICO',
        format('Escenario 2: incidente esperado INTENTO_SOBRECUPO/CRITICO, hallado %s/%s', v_incidente_tipo, v_incidente_sev);

    RAISE NOTICE ' [OK] Escenario 2 aprobado: sobrecupo denegado (DENEGADO_SOBRECUPO), aforo inalterado (2/2) e incidente CRITICO registrado.';
END $$;

-- ============================================================================
-- ESCENARIO 3: DOBLE ESCANEO E IDEMPOTENCIA (RN-05)
-- ============================================================================
DO $$
DECLARE
    v_id_viaje UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_viaje');
    v_id_usr_mon UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_mon');
    v_id_est1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est1');
    v_qr_est1 VARCHAR(64) := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'id_est1');
    v_run_tag TEXT := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'run_tag');
    v_res_doble RECORD;
    v_res_idem RECORD;
    v_count_asist INT;
    v_count_inc INT;
    v_bloqueado_unique BOOLEAN := FALSE;
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'ESCENARIO 3: RECHAZO DE DOBLE ESCANEO E IDEMPOTENCIA (RN-05)';
    RAISE NOTICE '====================================================================';

    -- 3a. Segundo escaneo distinto del mismo estudiante (nueva idempotency_key)
    SELECT * INTO v_res_doble
    FROM public.fn_registrar_abordaje_atomico(
        p_id_viaje => v_id_viaje,
        p_qr_token_hash => v_qr_est1,
        p_metodo_validacion => 'QR_INSTITUCIONAL',
        p_latitud => 4.8143,
        p_longitud => -75.6946,
        p_registrado_por_usuario => v_id_usr_mon,
        p_idempotency_key => 'idem-board-est1-doble-' || v_run_tag
    );

    ASSERT v_res_doble.aprobado IS FALSE, 'Escenario 3a: doble escaneo debio ser rechazado';
    ASSERT v_res_doble.codigo = 'ABORDAJE_PREVIO_EXISTE', format('Escenario 3a: codigo esperado ABORDAJE_PREVIO_EXISTE, hallado %s', v_res_doble.codigo);
    ASSERT v_res_doble.duplicado_por_idempotencia IS FALSE, 'Escenario 3a: clave distinta no debe marcarse como duplicado_por_idempotencia';
    ASSERT v_res_doble.id_incidente IS NOT NULL, 'Escenario 3a: debe registrar incidente DOBLE_ABORDAJE_DETECTADO';
    ASSERT v_res_doble.total_a_bordo = 2, 'Escenario 3a: total_a_bordo debe permanecer en 2';

    -- 3b. Reintento de red con la misma idempotency_key del Escenario 1
    SELECT * INTO v_res_idem
    FROM public.fn_registrar_abordaje_atomico(
        p_id_viaje => v_id_viaje,
        p_qr_token_hash => v_qr_est1,
        p_metodo_validacion => 'QR_INSTITUCIONAL',
        p_latitud => 4.8143,
        p_longitud => -75.6946,
        p_registrado_por_usuario => v_id_usr_mon,
        p_idempotency_key => 'idem-board-est1-' || v_run_tag
    );

    ASSERT v_res_idem.aprobado IS FALSE, 'Escenario 3b: reintento idempotente no debe duplicar abordaje';
    ASSERT v_res_idem.codigo = 'ABORDAJE_PREVIO_EXISTE', 'Escenario 3b: codigo esperado ABORDAJE_PREVIO_EXISTE';
    ASSERT v_res_idem.duplicado_por_idempotencia IS TRUE, 'Escenario 3b: reintento con misma clave debe marcar duplicado_por_idempotencia = TRUE';
    ASSERT v_res_idem.total_a_bordo = 2, 'Escenario 3b: total_a_bordo debe permanecer en 2';

    -- 3c. Defensa en profundidad: INSERT directo duplicado bloqueado por UNIQUE(id_viaje, id_estudiante, tipo_evento)
    BEGIN
        INSERT INTO public.registro_de_asistencia (id_viaje, id_estudiante, tipo_evento, metodo_validacion, coordenada)
        VALUES (v_id_viaje, v_id_est1, 'ABORDAJE', 'QR_INSTITUCIONAL', ST_GeogFromText('SRID=4326;POINT(-75.6946 4.8143)'));
    EXCEPTION WHEN SQLSTATE '23505' THEN
        v_bloqueado_unique := TRUE;
    END;
    ASSERT v_bloqueado_unique IS TRUE, 'Escenario 3c: restriccion uq_asistencia_viaje_evento no bloqueo INSERT duplicado';

    SELECT COUNT(*) INTO v_count_asist
    FROM public.registro_de_asistencia
    WHERE id_viaje = v_id_viaje AND id_estudiante = v_id_est1 AND tipo_evento = 'ABORDAJE';
    ASSERT v_count_asist = 1, format('Escenario 3: debe existir exactamente 1 ABORDAJE para est1, hallados %s', v_count_asist);

    SELECT COUNT(*) INTO v_count_inc
    FROM public.incidente
    WHERE id_viaje = v_id_viaje AND id_estudiante = v_id_est1 AND tipo_incidente = 'DOBLE_ABORDAJE_DETECTADO';
    ASSERT v_count_inc = 2, format('Escenario 3: se esperaban 2 incidentes DOBLE_ABORDAJE_DETECTADO, hallados %s', v_count_inc);

    RAISE NOTICE ' [OK] Escenario 3 aprobado: doble escaneo bloqueado, idempotencia verificada y UNIQUE en tabla confirmado.';
END $$;

-- ============================================================================
-- ESCENARIO 4: INTEGRIDAD DE CUSTODIA (FSM, WORM, CIERRE, RN-04 Y ALERTA JUDICIAL)
-- ============================================================================
DO $$
DECLARE
    v_id_viaje UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_viaje');
    v_id_usr_mon UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_mon');
    v_id_usr_coord UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_coord');
    v_id_est1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est1');
    v_id_acudiente1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_acudiente1');
    v_id_aut1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_aut1');
    v_id_aut2 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_aut2');
    v_id_aut3 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_aut3');
    v_id_aut4 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_aut4');
    v_bi_judicial VARCHAR(64) := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'bi_judicial');
    v_run_tag TEXT := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'run_tag');
    c_aes CONSTANT TEXT := 'v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:AAAAAAAAAAAAAAAAAAAAAA==';

    v_invalid_custodia INT;
    v_total_custodia INT;
    v_bloqueado BOOLEAN;
    v_id_hist UUID;
    v_check_jud RECORD;
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'ESCENARIO 4: INTEGRIDAD DE CUSTODIA (FSM, WORM, RN-04, JUDICIAL)';
    RAISE NOTICE '====================================================================';

    -- 4a. Verificacion criptografica SHA-256 de historial_estado_custodia
    SELECT COUNT(*), COUNT(*) FILTER (WHERE NOT es_valido)
    INTO v_total_custodia, v_invalid_custodia
    FROM public.fn_verificar_integridad_custodia(10000);
    ASSERT v_total_custodia >= 4, format('Escenario 4a: se esperaban >= 4 transiciones de custodia, halladas %s', v_total_custodia);
    ASSERT v_invalid_custodia = 0, format('Escenario 4a: se detectaron %s eslabones corruptos en historial_estado_custodia', v_invalid_custodia);

    -- 4b. Transicion FSM ilegal (A_BORDO_VEHICULO -> NO_INICIADO) debe fallar con 23514
    v_bloqueado := FALSE;
    BEGIN
        PERFORM * FROM public.fn_registrar_transicion_custodia(
            v_id_viaje, v_id_est1, 'NO_INICIADO', 'TARDE', 'REGRESION_ILEGAL', v_id_usr_mon, 4.8143, -75.6946
        );
    EXCEPTION WHEN SQLSTATE '23514' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 4b: transicion FSM ilegal debio ser rechazada con SQLSTATE 23514';

    -- 4c. Cierre de viaje FINALIZADO bloqueado mientras haya menores A_BORDO_VEHICULO
    v_bloqueado := FALSE;
    BEGIN
        UPDATE public.viaje SET estado = 'FINALIZADO' WHERE id_viaje = v_id_viaje;
    EXCEPTION WHEN SQLSTATE '23514' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 4c: cierre de viaje con menores a bordo debio ser bloqueado (23514)';

    -- 4d. Inmutabilidad WORM en historial_estado_custodia (UPDATE y DELETE bloqueados con 55000)
    SELECT id_historial INTO v_id_hist
    FROM public.historial_estado_custodia
    WHERE id_viaje = v_id_viaje
    ORDER BY secuencia DESC LIMIT 1;

    v_bloqueado := FALSE;
    BEGIN
        UPDATE public.historial_estado_custodia SET estado_destino = 'EN_COLEGIO' WHERE id_historial = v_id_hist;
    EXCEPTION WHEN SQLSTATE '55000' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 4d: UPDATE en historial_estado_custodia debio fallar con 55000';

    v_bloqueado := FALSE;
    BEGIN
        DELETE FROM public.historial_estado_custodia WHERE id_historial = v_id_hist;
    EXCEPTION WHEN SQLSTATE '55000' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 4d: DELETE en historial_estado_custodia debio fallar con 55000';

    -- 4e. Limite RN-04: maximo 3 adultos autorizados activos por menor (el 4to debe fallar con 23514)
    INSERT INTO public.estudiante_autorizado (id_estudiante, id_autorizado, autorizado_por, parentesco, prioridad_retiro, activo)
    VALUES
        (v_id_est1, v_id_aut1, v_id_acudiente1, 'TIO', 1, TRUE),
        (v_id_est1, v_id_aut2, v_id_acudiente1, 'TIA', 2, TRUE),
        (v_id_est1, v_id_aut3, v_id_acudiente1, 'ABUELO', 3, TRUE);

    v_bloqueado := FALSE;
    BEGIN
        INSERT INTO public.estudiante_autorizado (id_estudiante, id_autorizado, autorizado_por, parentesco, prioridad_retiro, activo)
        VALUES (v_id_est1, v_id_aut4, v_id_acudiente1, 'PRIMO', 4, TRUE);
    EXCEPTION WHEN SQLSTATE '23514' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 4e: 4to adulto autorizado activo debio ser bloqueado por trg_limite_autorizados (23514)';

    -- 4f. Motor de alerta judicial preventiva (V017): bloquea entrega a individuo restringido con 42501
    INSERT INTO public.alerta_judicial (
        id_estudiante, juzgado_emisor, radicado_medida, foto_individuo_cifrada,
        individuo_restringido_nombre_cifrado, individuo_restringido_documento_cifrado,
        individuo_blind_index, orden_judicial_resumen_cifrado, activa,
        registrado_por_rectoria, hash_integridad_sha256
    )
    VALUES (
        v_id_est1, 'Juzgado 1 Familia Pereira', 'RAD-' || v_run_tag, c_aes,
        c_aes, c_aes, v_bi_judicial, c_aes, TRUE,
        v_id_usr_coord, encode(digest('alerta-' || v_run_tag, 'sha256'), 'hex')
    );

    SELECT * INTO v_check_jud
    FROM public.fn_verificar_alerta_judicial_activa(v_id_est1, v_bi_judicial);
    ASSERT v_check_jud.bloqueada IS TRUE, 'Escenario 4f: fn_verificar_alerta_judicial_activa debio retornar bloqueada = TRUE';

    v_bloqueado := FALSE;
    BEGIN
        PERFORM * FROM public.fn_registrar_descenso_atomico(
            p_id_viaje => v_id_viaje,
            p_id_estudiante => v_id_est1,
            p_resultado_entrega => 'ENTREGADO_EXITOSO',
            p_tipo_receptor => 'ACUDIENTE',
            p_receptor_documento_blind_index => v_bi_judicial,
            p_latitud => 4.8143,
            p_longitud => -75.7046,
            p_registrado_por_usuario => v_id_usr_mon
        );
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 4f: entrega a individuo con alerta judicial activa debio fallar con SQLSTATE 42501';

    RAISE NOTICE ' [OK] Escenario 4 aprobado: cadena SHA-256 integra, FSM unidireccional, WORM, cierre bloqueado, RN-04 y alerta judicial.';
END $$;

-- ============================================================================
-- ESCENARIO 5: DESCENSO VERIFICADO, RETORNO SEGURO A SEDE (RF-11) Y CIERRE DE VIAJE
-- ============================================================================
DO $$
DECLARE
    v_id_viaje UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_viaje');
    v_id_usr_mon UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_mon');
    v_id_usr_coord UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_coord');
    v_id_coordinador UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_coordinador');
    v_id_est1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est1');
    v_id_est2 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est2');
    v_bi_acu1 VARCHAR(64) := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'id_acudiente1');
    v_bi_ajeno VARCHAR(64) := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'id_acudiente_ajeno');
    v_run_tag TEXT := (SELECT valor_text FROM tmp_suite_ctx WHERE clave = 'run_tag');

    v_res RECORD;
    v_res_idem RECORD;
    v_res_fallo RECORD;
    v_res_sede RECORD;
    v_bloqueado BOOLEAN;
    v_estado_viaje VARCHAR(20);
    v_aforo INT;
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'ESCENARIO 5: DESCENSO VERIFICADO, PROTOCOLO RF-11 Y ACTA EN SEDE';
    RAISE NOTICE '====================================================================';

    -- 5a. Entrega exitosa de est1 a acudiente acreditado -> libera 1 cupo (2 -> 1)
    SELECT * INTO v_res
    FROM public.fn_registrar_descenso_atomico(
        p_id_viaje => v_id_viaje,
        p_id_estudiante => v_id_est1,
        p_resultado_entrega => 'ENTREGADO_EXITOSO',
        p_tipo_receptor => 'ACUDIENTE',
        p_receptor_documento_blind_index => v_bi_acu1,
        p_latitud => 4.8143,
        p_longitud => -75.7046,
        p_registrado_por_usuario => v_id_usr_mon,
        p_idempotency_key => 'idem-desc-est1-' || v_run_tag
    );

    ASSERT v_res.aprobado IS TRUE, 'Escenario 5a: entrega de est1 a acudiente titular debio aprobarse';
    ASSERT v_res.codigo = 'DESCENSO_EXITOSO', format('Escenario 5a: codigo esperado DESCENSO_EXITOSO, hallado %s', v_res.codigo);
    ASSERT v_res.estado_custodia = 'ENTREGADO_ACUDIENTE', format('Escenario 5a: estado esperado ENTREGADO_ACUDIENTE, hallado %s', v_res.estado_custodia);
    ASSERT v_res.total_a_bordo = 1, format('Escenario 5a: total_a_bordo esperado 1, hallado %s', v_res.total_a_bordo);
    ASSERT v_res.id_entrega IS NOT NULL AND v_res.id_asistencia IS NOT NULL, 'Escenario 5a: debe registrar entrega y asistencia DESCENSO';
    ASSERT v_res.id_notificacion_principal IS NOT NULL, 'Escenario 5a: debe encolar notificacion DESCENSO_EXITOSO';

    -- 5b. Reintento idempotente de descenso (no debe decrementar total_a_bordo dos veces)
    SELECT * INTO v_res_idem
    FROM public.fn_registrar_descenso_atomico(
        p_id_viaje => v_id_viaje,
        p_id_estudiante => v_id_est1,
        p_resultado_entrega => 'ENTREGADO_EXITOSO',
        p_tipo_receptor => 'ACUDIENTE',
        p_receptor_documento_blind_index => v_bi_acu1,
        p_latitud => 4.8143,
        p_longitud => -75.7046,
        p_registrado_por_usuario => v_id_usr_mon,
        p_idempotency_key => 'idem-desc-est1-' || v_run_tag
    );

    ASSERT v_res_idem.duplicado_por_idempotencia IS TRUE, 'Escenario 5b: reintento debe marcar duplicado_por_idempotencia = TRUE';
    ASSERT v_res_idem.total_a_bordo = 1, 'Escenario 5b: reintento no debe decrementar nuevamente total_a_bordo';

    -- 5c. Receptor no autorizado rechazado con 42501
    v_bloqueado := FALSE;
    BEGIN
        PERFORM * FROM public.fn_registrar_descenso_atomico(
            p_id_viaje => v_id_viaje,
            p_id_estudiante => v_id_est2,
            p_resultado_entrega => 'ENTREGADO_EXITOSO',
            p_tipo_receptor => 'ACUDIENTE',
            p_receptor_documento_blind_index => v_bi_ajeno,
            p_latitud => 4.8143,
            p_longitud => -75.7046,
            p_registrado_por_usuario => v_id_usr_mon
        );
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 5c: receptor sin vinculo familiar debio rechazarse con 42501';

    -- 5d. Protocolo de retorno seguro a sede (RF-11) para est2: aforo permanece en 1 y cierre sigue bloqueado
    SELECT * INTO v_res_fallo
    FROM public.fn_registrar_descenso_atomico(
        p_id_viaje => v_id_viaje,
        p_id_estudiante => v_id_est2,
        p_resultado_entrega => 'DESEMBARQUE_FALLIDO_RETORNO',
        p_latitud => 4.8143,
        p_longitud => -75.7046,
        p_registrado_por_usuario => v_id_usr_mon,
        p_observaciones_fallido => 'Acudiente ausente en parada; se activa retorno seguro.',
        p_idempotency_key => 'idem-fallo-est2-' || v_run_tag
    );

    ASSERT v_res_fallo.aprobado IS FALSE, 'Escenario 5d: fallo de entrega debe retornar aprobado = FALSE';
    ASSERT v_res_fallo.codigo = 'DESEMBARQUE_FALLIDO_RETORNO', 'Escenario 5d: codigo esperado DESEMBARQUE_FALLIDO_RETORNO';
    ASSERT v_res_fallo.estado_custodia = 'RETORNO_SEDE_POR_FALLA_ENTREGA', 'Escenario 5d: estado esperado RETORNO_SEDE_POR_FALLA_ENTREGA';
    ASSERT v_res_fallo.total_a_bordo = 1, 'Escenario 5d: est2 sigue a bordo hasta acta en sede (total_a_bordo = 1)';
    ASSERT v_res_fallo.id_incidente IS NOT NULL, 'Escenario 5d: debe registrar incidente CRITICO';

    v_bloqueado := FALSE;
    BEGIN
        UPDATE public.viaje SET estado = 'FINALIZADO' WHERE id_viaje = v_id_viaje;
    EXCEPTION WHEN SQLSTATE '23514' THEN
        v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 5d: cierre de viaje debe seguir bloqueado mientras haya menores en RETORNO_SEDE_POR_FALLA_ENTREGA';

    -- 5e. Recepcion formal en sede con acta_custodia y firma SHA-256 -> total_a_bordo = 0 -> cierre permitido
    SELECT * INTO v_res_sede
    FROM public.fn_finalizar_custodia_sede_atomico(
        p_id_viaje => v_id_viaje,
        p_id_estudiante => v_id_est2,
        p_recibido_por_coordinador => v_id_coordinador,
        p_latitud => 4.8143,
        p_longitud => -75.6946,
        p_registrado_por_usuario => v_id_usr_coord,
        p_observaciones => 'Recibido en coordinacion bajo acta formal.'
    );

    ASSERT v_res_sede.finalizado IS TRUE, 'Escenario 5e: recepcion en sede debio finalizarse';
    ASSERT v_res_sede.estado_custodia = 'EN_COLEGIO', 'Escenario 5e: estado_custodia esperado EN_COLEGIO';
    ASSERT v_res_sede.total_a_bordo = 0, format('Escenario 5e: total_a_bordo esperado 0, hallado %s', v_res_sede.total_a_bordo);
    ASSERT v_res_sede.id_acta IS NOT NULL AND length(v_res_sede.firma_digital_hash) = 64, 'Escenario 5e: acta_custodia debe incluir firma SHA-256';

    UPDATE public.viaje SET estado = 'FINALIZADO' WHERE id_viaje = v_id_viaje;
    SELECT estado, total_a_bordo INTO v_estado_viaje, v_aforo FROM public.viaje WHERE id_viaje = v_id_viaje;
    ASSERT v_estado_viaje = 'FINALIZADO' AND v_aforo = 0, 'Escenario 5e: viaje debio cerrar a FINALIZADO con total_a_bordo = 0';

    RAISE NOTICE ' [OK] Escenario 5 aprobado: descenso acreditado, idempotencia, rechazo no autorizado, retorno RF-11, acta en sede y cierre de viaje.';
END $$;

-- ============================================================================
-- ESCENARIO 6: BITACORA FORENSE SHA-256, WORM, DETECCION DE CORRUPCION Y RLS
-- ============================================================================
DO $$
DECLARE
    v_id_usr_mon UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_mon');
    v_total BIGINT;
    v_res RECORD;
    v_fila RECORD;
    v_bloqueado BOOLEAN;
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'ESCENARIO 6: BITACORA FORENSE SHA-256, WORM Y SEGREGACION RLS/ASVS';
    RAISE NOTICE '====================================================================';

    -- 6a. Verificar registros generados automaticamente por triggers forenses (V020)
    SELECT * INTO v_fila
    FROM public.bitacora_auditoria
    WHERE tabla IN ('incidente', 'historial_estado_custodia')
    ORDER BY secuencia DESC
    LIMIT 1;

    ASSERT v_fila.id_auditoria IS NOT NULL, 'Escenario 6a: triggers forenses no insertaron registros en bitacora_auditoria';
    ASSERT v_fila.usuario_id = v_id_usr_mon, 'Escenario 6a: usuario_id de sesion no se registro en bitacora_auditoria';
    ASSERT host(v_fila.ip_origen) = '10.20.30.40', 'Escenario 6a: ip_origen de sesion no se registro en bitacora_auditoria';
    ASSERT v_fila.user_agent = 'test-suite-camino-seguro/1.0', 'Escenario 6a: user_agent de sesion no se registro en bitacora_auditoria';

    -- 6b. Verificacion integral de la cadena criptografica SHA-256
    SELECT COUNT(*) INTO v_total FROM public.bitacora_auditoria;
    SELECT * INTO v_res FROM public.fn_verificar_integridad_bitacora(GREATEST(v_total::int, 5000));
    ASSERT v_res.cadena_integra IS TRUE, format('Escenario 6b: cadena forense no integra: %s', v_res.motivo_fallo);
    ASSERT v_res.total_verificados = v_total, format('Escenario 6b: verificados (%s) <> total (%s)', v_res.total_verificados, v_total);

    -- 6c. Inmutabilidad WORM: UPDATE, DELETE y TRUNCATE bloqueados con SQLSTATE 55000
    v_bloqueado := FALSE;
    BEGIN
        UPDATE public.bitacora_auditoria SET datos_nuevos = '{"tampered":true}'::jsonb WHERE secuencia = v_fila.secuencia;
    EXCEPTION WHEN SQLSTATE '55000' THEN v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 6c: UPDATE en bitacora_auditoria debio fallar con 55000';

    v_bloqueado := FALSE;
    BEGIN
        DELETE FROM public.bitacora_auditoria WHERE secuencia = v_fila.secuencia;
    EXCEPTION WHEN SQLSTATE '55000' THEN v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 6c: DELETE en bitacora_auditoria debio fallar con 55000';

    v_bloqueado := FALSE;
    BEGIN
        TRUNCATE public.bitacora_auditoria;
    EXCEPTION WHEN SQLSTATE '55000' THEN v_bloqueado := TRUE;
    END;
    ASSERT v_bloqueado IS TRUE, 'Escenario 6c: TRUNCATE en bitacora_auditoria debio fallar con 55000';

    RAISE NOTICE ' [OK] Escenario 6a-6c aprobados: cadena SHA-256 integra (% registros) y WORM activo (UPDATE/DELETE/TRUNCATE).', v_total;
END $$;

-- 6d. Deteccion forense de corrupcion (aislada en SAVEPOINT para restaurar la cadena)
SAVEPOINT sp_escenario6_corrupcion;
DO $$
DECLARE
    v_seq_objetivo BIGINT;
    v_total BIGINT;
    v_res RECORD;
BEGIN
    SELECT secuencia INTO v_seq_objetivo FROM public.bitacora_auditoria ORDER BY secuencia DESC LIMIT 1;
    SELECT COUNT(*) INTO v_total FROM public.bitacora_auditoria;

    ALTER TABLE public.bitacora_auditoria DISABLE TRIGGER trg_bitacora_inmutable_upd_del;
    UPDATE public.bitacora_auditoria SET datos_nuevos = '{"alteracion_simulada":true}'::jsonb WHERE secuencia = v_seq_objetivo;
    ALTER TABLE public.bitacora_auditoria ENABLE TRIGGER trg_bitacora_inmutable_upd_del;

    SELECT * INTO v_res FROM public.fn_verificar_integridad_bitacora(GREATEST(v_total::int, 5000));
    ASSERT v_res.cadena_integra IS FALSE, 'Escenario 6d: fn_verificar_integridad_bitacora debio detectar la corrupcion';
    ASSERT v_res.secuencia_fallo = v_seq_objetivo,
        format('Escenario 6d: secuencia_fallo esperada %s, hallada %s', v_seq_objetivo, v_res.secuencia_fallo);

    RAISE NOTICE ' [OK] Escenario 6d aprobado: manipulacion simulada detectada en secuencia %.', v_res.secuencia_fallo;
END $$;
ROLLBACK TO SAVEPOINT sp_escenario6_corrupcion;

-- 6e. Verificacion de Row-Level Security (V022) y aislamiento de privilegios billing (V021 / ASVS V1.1)
SAVEPOINT sp_escenario6_rls_app_user;
DO $$
DECLARE
    v_id_usr_acu1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_acu1');
    v_id_est1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est1');
    v_id_est2 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_est2');
    v_count_sin_ctx INT;
    v_count_acu1 INT;
    v_ve_est2 BOOLEAN;
    v_bloqueado_billing BOOLEAN := FALSE;
BEGIN
    SET LOCAL ROLE app_user;

    -- Sin contexto de sesion -> denegacion por defecto (0 filas)
    PERFORM set_config('app.current_user_id', '', true);
    PERFORM set_config('app.current_user_role', '', true);
    SELECT COUNT(*) INTO v_count_sin_ctx FROM public.estudiante WHERE id_estudiante IN (v_id_est1, v_id_est2);
    ASSERT v_count_sin_ctx = 0, format('Escenario 6e: RLS sin contexto debio devolver 0 filas, devolvio %s', v_count_sin_ctx);

    -- Como ACUDIENTE de est1 -> solo ve a est1, nunca a est2
    PERFORM set_config('app.current_user_id', v_id_usr_acu1::text, true);
    PERFORM set_config('app.current_user_role', 'ACUDIENTE', true);
    SELECT COUNT(*) INTO v_count_acu1 FROM public.estudiante WHERE id_estudiante IN (v_id_est1, v_id_est2);
    SELECT EXISTS (SELECT 1 FROM public.estudiante WHERE id_estudiante = v_id_est2) INTO v_ve_est2;
    ASSERT v_count_acu1 = 1 AND v_ve_est2 IS FALSE,
        format('Escenario 6e: acudiente 1 solo debio ver a su propio menor (count=%s, ve_est2=%s)', v_count_acu1, v_ve_est2);

    -- Aislamiento de esquema billing: app_user no puede leer billing.cartera (42501)
    BEGIN
        PERFORM 1 FROM billing.cartera LIMIT 1;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_bloqueado_billing := TRUE;
    END;
    ASSERT v_bloqueado_billing IS TRUE, 'Escenario 6e: app_user no debe tener acceso al esquema billing (42501)';

    RAISE NOTICE ' [OK] Escenario 6e aprobado: RLS deny-by-default, aislamiento familiar y bloqueo billing para app_user.';
END $$;
ROLLBACK TO SAVEPOINT sp_escenario6_rls_app_user;

SAVEPOINT sp_escenario6_rls_billing;
DO $$
DECLARE
    v_id_usr_acu1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_acu1');
    v_id_usr_ajeno UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_usr_ajeno');
    v_id_cartera1 UUID := (SELECT valor_uuid FROM tmp_suite_ctx WHERE clave = 'id_cartera1');
    v_count_propia INT;
    v_count_ajena INT;
    v_bloqueado_del BOOLEAN := FALSE;
BEGIN
    SET LOCAL ROLE app_user_billing;

    -- Acudiente titular ve su propia cartera
    PERFORM set_config('app.current_user_id', v_id_usr_acu1::text, true);
    PERFORM set_config('app.current_user_role', 'ACUDIENTE', true);
    SELECT COUNT(*) INTO v_count_propia FROM billing.cartera WHERE id_cartera = v_id_cartera1;
    ASSERT v_count_propia = 1, format('Escenario 6f: acudiente titular debio ver su cartera, count=%s', v_count_propia);

    -- Acudiente ajeno ve 0 filas
    PERFORM set_config('app.current_user_id', v_id_usr_ajeno::text, true);
    PERFORM set_config('app.current_user_role', 'ACUDIENTE', true);
    SELECT COUNT(*) INTO v_count_ajena FROM billing.cartera WHERE id_cartera = v_id_cartera1;
    ASSERT v_count_ajena = 0, format('Escenario 6f: acudiente ajeno debio ver 0 carteras, count=%s', v_count_ajena);

    -- app_user_billing no tiene permiso DELETE en billing.pago (ASVS V1.14 / V021)
    PERFORM set_config('app.current_user_role', 'SISTEMA', true);
    BEGIN
        DELETE FROM billing.pago;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_bloqueado_del := TRUE;
    END;
    ASSERT v_bloqueado_del IS TRUE, 'Escenario 6f: DELETE en billing.pago debio fallar con 42501 para app_user_billing';

    RAISE NOTICE ' [OK] Escenario 6f aprobado: RLS en billing y revocacion de DELETE para app_user_billing.';
END $$;
ROLLBACK TO SAVEPOINT sp_escenario6_rls_billing;

-- Mensaje final de confirmacion emitido dentro del bloque transaccional antes del ROLLBACK obligatorio
DO $$
BEGIN
    RAISE NOTICE '====================================================================';
    RAISE NOTICE 'CONFIRMACION FINAL: SUITE INTEGRAL CAMINO SEGURO (ESCENARIOS 1 AL 6)';
    RAISE NOTICE 'TODAS LAS ASERCIONES DE INVARIANTES PASARON SIN EXCEPCIONES.';
    RAISE NOTICE 'EJECUTANDO ROLLBACK OBLIGATORIO PARA GARANTIZAR IDEMPOTENCIA...';
    RAISE NOTICE '====================================================================';
END $$;

ROLLBACK;
