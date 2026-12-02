-- ============================================================================
-- CAMINO SEGURO - REVERSIÓN DDL (UNDO MIGRATION)
-- Archivo: db/migrations/undo/U022__row_level_security_policies.sql
-- Revierte V022 (Issue #19): desactiva RLS y elimina políticas y funciones.
-- No restituye privilegios directos sobre las particiones de registro_gps.
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS pol_pago_acudiente ON billing.pago;
DROP POLICY IF EXISTS pol_pago_admin ON billing.pago;
DROP POLICY IF EXISTS pol_factura_acudiente ON billing.factura;
DROP POLICY IF EXISTS pol_factura_admin ON billing.factura;
DROP POLICY IF EXISTS pol_cartera_acudiente ON billing.cartera;
DROP POLICY IF EXISTS pol_cartera_admin ON billing.cartera;
DROP FUNCTION IF EXISTS billing.fn_rls_cartera_visible_acudiente(UUID);
ALTER TABLE billing.pago NO FORCE ROW LEVEL SECURITY;
ALTER TABLE billing.pago DISABLE ROW LEVEL SECURITY;
ALTER TABLE billing.factura NO FORCE ROW LEVEL SECURITY;
ALTER TABLE billing.factura DISABLE ROW LEVEL SECURITY;
ALTER TABLE billing.cartera NO FORCE ROW LEVEL SECURITY;
ALTER TABLE billing.cartera DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_notificacion_acudiente_acuse ON public.notificacion;
DROP POLICY IF EXISTS pol_notificacion_acudiente_lectura ON public.notificacion;
DROP POLICY IF EXISTS pol_notificacion_operativa ON public.notificacion;
ALTER TABLE public.notificacion NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.notificacion DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_gps_ingesta ON public.registro_gps;
DROP POLICY IF EXISTS pol_gps_lectura_acudiente ON public.registro_gps;
DROP POLICY IF EXISTS pol_gps_lectura_operativa ON public.registro_gps;
ALTER TABLE public.registro_gps NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.registro_gps DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_estudiante_escritura_admin ON public.estudiante;
DROP POLICY IF EXISTS pol_estudiante_lectura_acudiente ON public.estudiante;
DROP POLICY IF EXISTS pol_estudiante_lectura_personal ON public.estudiante;
ALTER TABLE public.estudiante NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.estudiante DISABLE ROW LEVEL SECURITY;

DROP FUNCTION IF EXISTS fn_rls_es_acudiente_registro(UUID);
DROP FUNCTION IF EXISTS fn_rls_acudiente_sigue_viaje(UUID);
DROP FUNCTION IF EXISTS fn_rls_es_acudiente_de(UUID);
DROP FUNCTION IF EXISTS fn_rls_tiene_rol(TEXT[]);
DROP FUNCTION IF EXISTS fn_rls_roles_actuales();
DROP FUNCTION IF EXISTS fn_rls_usuario_actual();

COMMIT;
