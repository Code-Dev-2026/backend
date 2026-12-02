-- ============================================================================
-- CAMINO SEGURO - BACKEND CORE DDL (POSTGRESQL 16 + POSTGIS 3.4)
-- Archivo: V022__row_level_security_policies.sql
-- Subdominio: Row-Level Security y privilegios mínimos (Issue #19)
-- Requisitos SRS: RNF-01 (ASVS L2), RNF-02 · OWASP ASVS V1.1, V4.1
--
-- Contexto de sesión (fijado por el backend con set_config(..., true) por transacción):
--   app.current_user_id   UUID del usuario autenticado
--   app.current_user_role roles canónicos separados por coma (p. ej. 'ACUDIENTE')
--                         o 'SISTEMA' para procesos internos (MQTT, jobs)
-- Denegación por defecto: sin contexto válido ninguna política concede filas.
-- FORCE ROW LEVEL SECURITY: aplica también al dueño (app_owner).
-- ============================================================================

BEGIN;

-- 1. FUNCIONES DE CONTEXTO -------------------------------------------------------
-- UUID del usuario en sesión; NULL si falta o no es un UUID válido (nunca falla).
CREATE OR REPLACE FUNCTION fn_rls_usuario_actual()
RETURNS UUID AS $$
DECLARE
    v_valor TEXT := NULLIF(current_setting('app.current_user_id', true), '');
BEGIN
    IF v_valor IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN v_valor::uuid;
EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION fn_rls_roles_actuales()
RETURNS TEXT[] AS $$
    SELECT COALESCE(
        string_to_array(NULLIF(current_setting('app.current_user_role', true), ''), ','),
        ARRAY[]::TEXT[]);
$$ LANGUAGE sql STABLE;

-- ¿La sesión tiene alguno de los roles? Los roles humanos exigen además un usuario.
CREATE OR REPLACE FUNCTION fn_rls_tiene_rol(VARIADIC p_roles TEXT[])
RETURNS BOOLEAN AS $$
    SELECT fn_rls_roles_actuales() && p_roles
       AND ('SISTEMA' = ANY (fn_rls_roles_actuales()) OR fn_rls_usuario_actual() IS NOT NULL);
$$ LANGUAGE sql STABLE;

-- Parentesco del usuario actual con un menor. SECURITY DEFINER: lee los vínculos
-- sin volver a evaluar RLS (evita recursión) y sin exponerlos al invocador.
CREATE OR REPLACE FUNCTION fn_rls_es_acudiente_de(p_id_estudiante UUID)
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.estudiante_acudiente ea
          JOIN public.acudiente a ON a.id_acudiente = ea.id_acudiente
         WHERE ea.id_estudiante = p_id_estudiante
           AND a.id_usuario = fn_rls_usuario_actual()
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- Telemetría en vivo: solo viajes EN_CURSO que transportan a un hijo del acudiente.
CREATE OR REPLACE FUNCTION fn_rls_acudiente_sigue_viaje(p_id_viaje UUID)
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.viaje v
          JOIN public.viaje_estudiante ve ON ve.id_viaje = v.id_viaje
          JOIN public.estudiante_acudiente ea ON ea.id_estudiante = ve.id_estudiante
          JOIN public.acudiente a ON a.id_acudiente = ea.id_acudiente
         WHERE v.id_viaje = p_id_viaje
           AND v.estado = 'EN_CURSO'
           AND a.id_usuario = fn_rls_usuario_actual()
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION fn_rls_es_acudiente_registro(p_id_acudiente UUID)
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.acudiente a
         WHERE a.id_acudiente = p_id_acudiente
           AND a.id_usuario = fn_rls_usuario_actual()
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- 2. ESTUDIANTE --------------------------------------------------------------------
ALTER TABLE public.estudiante ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estudiante FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_estudiante_lectura_personal ON public.estudiante;
CREATE POLICY pol_estudiante_lectura_personal ON public.estudiante
    FOR SELECT
    USING (fn_rls_tiene_rol('SISTEMA', 'COORDINADORA_CONVIVENCIA', 'RECTORIA',
                            'GERENCIA_TRANSPORTE', 'JEFE_OPERACIONES', 'MONITORA',
                            'CONDUCTOR', 'ADMINISTRADOR_CARTERA'));

DROP POLICY IF EXISTS pol_estudiante_lectura_acudiente ON public.estudiante;
CREATE POLICY pol_estudiante_lectura_acudiente ON public.estudiante
    FOR SELECT
    USING (fn_rls_tiene_rol('ACUDIENTE') AND fn_rls_es_acudiente_de(id_estudiante));

DROP POLICY IF EXISTS pol_estudiante_escritura_admin ON public.estudiante;
CREATE POLICY pol_estudiante_escritura_admin ON public.estudiante
    FOR ALL
    USING (fn_rls_tiene_rol('SISTEMA', 'COORDINADORA_CONVIVENCIA', 'RECTORIA'))
    WITH CHECK (fn_rls_tiene_rol('SISTEMA', 'COORDINADORA_CONVIVENCIA', 'RECTORIA'));

-- 3. REGISTRO_GPS (tabla particionada) --------------------------------------------
ALTER TABLE public.registro_gps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registro_gps FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_gps_lectura_operativa ON public.registro_gps;
CREATE POLICY pol_gps_lectura_operativa ON public.registro_gps
    FOR SELECT
    USING (fn_rls_tiene_rol('SISTEMA', 'COORDINADORA_CONVIVENCIA', 'RECTORIA',
                            'GERENCIA_TRANSPORTE', 'JEFE_OPERACIONES', 'MONITORA', 'CONDUCTOR'));

DROP POLICY IF EXISTS pol_gps_lectura_acudiente ON public.registro_gps;
CREATE POLICY pol_gps_lectura_acudiente ON public.registro_gps
    FOR SELECT
    USING (fn_rls_tiene_rol('ACUDIENTE') AND fn_rls_acudiente_sigue_viaje(id_viaje));

DROP POLICY IF EXISTS pol_gps_ingesta ON public.registro_gps;
CREATE POLICY pol_gps_ingesta ON public.registro_gps
    FOR INSERT
    WITH CHECK (fn_rls_tiene_rol('SISTEMA', 'CONDUCTOR', 'MONITORA',
                                 'JEFE_OPERACIONES', 'GERENCIA_TRANSPORTE', 'COORDINADORA_CONVIVENCIA'));
-- Sin políticas de UPDATE/DELETE: la telemetría es append-only; la purga por
-- retención corre en fn_purgar_particiones_gps_vencidas (SECURITY DEFINER).

-- Las políticas solo protegen el acceso a través de la tabla padre: se retira el
-- acceso directo a las particiones existentes (las nuevas nacen sin privilegios).
DO $$
DECLARE
    r RECORD;
    v_rol TEXT;
BEGIN
    FOR r IN
        SELECT c.relname
          FROM pg_inherits i
          JOIN pg_class c ON c.oid = i.inhrelid
          JOIN pg_class p ON p.oid = i.inhparent
         WHERE p.relname = 'registro_gps'
    LOOP
        FOREACH v_rol IN ARRAY ARRAY['app_user', 'app_user_operations', 'app_user_billing'] LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_rol) THEN
                EXECUTE format('REVOKE ALL ON public.%I FROM %I', r.relname, v_rol);
            END IF;
        END LOOP;
    END LOOP;
END $$;

-- 4. NOTIFICACION -------------------------------------------------------------------
ALTER TABLE public.notificacion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificacion FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_notificacion_operativa ON public.notificacion;
CREATE POLICY pol_notificacion_operativa ON public.notificacion
    FOR ALL
    USING (fn_rls_tiene_rol('SISTEMA', 'COORDINADORA_CONVIVENCIA', 'RECTORIA',
                            'GERENCIA_TRANSPORTE', 'JEFE_OPERACIONES', 'MONITORA', 'CONDUCTOR'))
    WITH CHECK (fn_rls_tiene_rol('SISTEMA', 'COORDINADORA_CONVIVENCIA', 'RECTORIA',
                                 'GERENCIA_TRANSPORTE', 'JEFE_OPERACIONES', 'MONITORA', 'CONDUCTOR'));

DROP POLICY IF EXISTS pol_notificacion_acudiente_lectura ON public.notificacion;
CREATE POLICY pol_notificacion_acudiente_lectura ON public.notificacion
    FOR SELECT
    USING (fn_rls_tiene_rol('ACUDIENTE') AND fn_rls_es_acudiente_registro(id_acudiente));

-- Confirmación de lectura/entrega por el propio acudiente.
DROP POLICY IF EXISTS pol_notificacion_acudiente_acuse ON public.notificacion;
CREATE POLICY pol_notificacion_acudiente_acuse ON public.notificacion
    FOR UPDATE
    USING (fn_rls_tiene_rol('ACUDIENTE') AND fn_rls_es_acudiente_registro(id_acudiente))
    WITH CHECK (fn_rls_tiene_rol('ACUDIENTE') AND fn_rls_es_acudiente_registro(id_acudiente));

-- 5. BILLING (CARTERA, FACTURA, PAGO) --------------------------------------------
ALTER TABLE billing.cartera ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.cartera FORCE ROW LEVEL SECURITY;
ALTER TABLE billing.factura ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.factura FORCE ROW LEVEL SECURITY;
ALTER TABLE billing.pago ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.pago FORCE ROW LEVEL SECURITY;

-- Visibilidad de una cartera para el acudiente (titular o vinculado al menor).
CREATE OR REPLACE FUNCTION billing.fn_rls_cartera_visible_acudiente(p_id_cartera UUID)
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM billing.cartera c
         WHERE c.id_cartera = p_id_cartera
           AND (public.fn_rls_es_acudiente_registro(c.id_acudiente_titular)
                OR public.fn_rls_es_acudiente_de(c.id_estudiante))
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = billing, public, pg_temp;

DROP POLICY IF EXISTS pol_cartera_admin ON billing.cartera;
CREATE POLICY pol_cartera_admin ON billing.cartera
    FOR ALL
    USING (public.fn_rls_tiene_rol('SISTEMA', 'ADMINISTRADOR_CARTERA'))
    WITH CHECK (public.fn_rls_tiene_rol('SISTEMA', 'ADMINISTRADOR_CARTERA'));

DROP POLICY IF EXISTS pol_cartera_acudiente ON billing.cartera;
CREATE POLICY pol_cartera_acudiente ON billing.cartera
    FOR SELECT
    USING (public.fn_rls_tiene_rol('ACUDIENTE')
           AND (public.fn_rls_es_acudiente_registro(id_acudiente_titular)
                OR public.fn_rls_es_acudiente_de(id_estudiante)));

DROP POLICY IF EXISTS pol_factura_admin ON billing.factura;
CREATE POLICY pol_factura_admin ON billing.factura
    FOR ALL
    USING (public.fn_rls_tiene_rol('SISTEMA', 'ADMINISTRADOR_CARTERA'))
    WITH CHECK (public.fn_rls_tiene_rol('SISTEMA', 'ADMINISTRADOR_CARTERA'));

DROP POLICY IF EXISTS pol_factura_acudiente ON billing.factura;
CREATE POLICY pol_factura_acudiente ON billing.factura
    FOR SELECT
    USING (public.fn_rls_tiene_rol('ACUDIENTE')
           AND billing.fn_rls_cartera_visible_acudiente(id_cartera));

DROP POLICY IF EXISTS pol_pago_admin ON billing.pago;
CREATE POLICY pol_pago_admin ON billing.pago
    FOR ALL
    USING (public.fn_rls_tiene_rol('SISTEMA', 'ADMINISTRADOR_CARTERA'))
    WITH CHECK (public.fn_rls_tiene_rol('SISTEMA', 'ADMINISTRADOR_CARTERA'));

DROP POLICY IF EXISTS pol_pago_acudiente ON billing.pago;
CREATE POLICY pol_pago_acudiente ON billing.pago
    FOR SELECT
    USING (public.fn_rls_tiene_rol('ACUDIENTE')
           AND EXISTS (SELECT 1 FROM billing.factura f
                        WHERE f.id_factura = pago.id_factura
                          AND billing.fn_rls_cartera_visible_acudiente(f.id_cartera)));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user_billing') THEN
        GRANT EXECUTE ON FUNCTION billing.fn_rls_cartera_visible_acudiente(UUID) TO app_user_billing;
    END IF;
END $$;

COMMIT;
