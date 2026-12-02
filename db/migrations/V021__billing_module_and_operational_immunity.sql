-- ============================================================================
-- CAMINO SEGURO - BACKEND CORE DDL (POSTGRESQL 16 + POSTGIS 3.4)
-- Archivo: V021__billing_module_and_operational_immunity.sql
-- Subdominio: Facturación, Cartera y Pagos desacoplados (Issue #18)
-- Requisitos SRS: RF-18, RN-01 (inmunidad de custodia frente a mora), RNF-02
--
-- Complementa V009 (esquema billing) y V010 (privilegios):
--   1. Emisión mensual idempotente: una factura vigente por cartera y periodo.
--   2. Marcas de actualización automáticas.
--   3. Segregación reforzada: los roles operativo y API general no pueden leer
--      billing.* ni hoy ni en tablas futuras (privilegios por defecto).
-- ============================================================================

BEGIN;

-- 1. UNA FACTURA VIGENTE POR CARTERA Y PERIODO ---------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_factura_cartera_periodo_vigente
    ON billing.factura (id_cartera, periodo_anio, periodo_mes)
    WHERE estado_factura <> 'ANULADA';

-- Pagos aprobados por factura (cálculo de saldo).
CREATE INDEX IF NOT EXISTS idx_pago_factura_estado
    ON billing.pago (id_factura, estado_pago);

-- 2. MARCAS DE ACTUALIZACIÓN ---------------------------------------------------
CREATE OR REPLACE FUNCTION billing.fn_marcar_actualizado()
RETURNS TRIGGER AS $$
BEGIN
    NEW.actualizado_en := clock_timestamp();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_cartera_actualizado ON billing.cartera;
CREATE TRIGGER trg_cartera_actualizado
BEFORE UPDATE ON billing.cartera
FOR EACH ROW EXECUTE FUNCTION billing.fn_marcar_actualizado();

DROP TRIGGER IF EXISTS trg_factura_actualizado ON billing.factura;
CREATE TRIGGER trg_factura_actualizado
BEFORE UPDATE ON billing.factura
FOR EACH ROW EXECUTE FUNCTION billing.fn_marcar_actualizado();

-- 3. INMUNIDAD OPERATIVA (RN-01) DOCUMENTADA EN EL CATÁLOGO ----------------------
COMMENT ON SCHEMA billing IS
    'Facturación y cartera (Issue #18). RN-01: ningún estado de cartera condiciona '
    'el abordaje, el descenso ni la custodia del menor. Sin privilegios para '
    'app_user ni app_user_operations.';
COMMENT ON COLUMN billing.cartera.estado_cartera IS
    'AL_DIA | EN_MORA | SUSPENDIDO (suspensión administrativa de la cuenta, nunca del '
    'servicio de ruta) | EXONERADO | INACTIVO';

-- 4. SEGREGACIÓN DE PRIVILEGIOS (ASVS V4.1, RNF-02) ----------------------------
DO $$
DECLARE
    v_rol TEXT;
BEGIN
    FOREACH v_rol IN ARRAY ARRAY['app_user', 'app_user_operations'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_rol) THEN
            EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA billing FROM %I', v_rol);
            EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA billing FROM %I', v_rol);
            EXECUTE format('REVOKE ALL ON SCHEMA billing FROM %I', v_rol);
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_owner') THEN
                EXECUTE format(
                    'ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA billing REVOKE ALL ON TABLES FROM %I',
                    v_rol);
            END IF;
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user_billing') THEN
        GRANT USAGE ON SCHEMA billing TO app_user_billing;
        GRANT SELECT, INSERT, UPDATE ON billing.cartera, billing.factura, billing.pago TO app_user_billing;
        -- Sin DELETE: las facturas se anulan y los pagos se reversan, nunca se borran.
        REVOKE DELETE, TRUNCATE ON billing.cartera, billing.factura, billing.pago FROM app_user_billing;
        GRANT USAGE ON SCHEMA public TO app_user_billing;
        GRANT SELECT ON public.estudiante, public.acudiente, public.estudiante_acudiente TO app_user_billing;
        GRANT EXECUTE ON FUNCTION billing.fn_marcar_actualizado() TO app_user_billing;
    END IF;
END $$;

COMMIT;
