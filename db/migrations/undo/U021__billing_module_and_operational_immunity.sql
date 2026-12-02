-- ============================================================================
-- CAMINO SEGURO - REVERSIÓN DDL (UNDO MIGRATION)
-- Archivo: db/migrations/undo/U021__billing_module_and_operational_immunity.sql
-- Revierte V021 (Issue #18). La segregación de V010 (sin acceso operativo a
-- billing) se mantiene: no se restituyen privilegios.
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_factura_actualizado ON billing.factura;
DROP TRIGGER IF EXISTS trg_cartera_actualizado ON billing.cartera;
DROP FUNCTION IF EXISTS billing.fn_marcar_actualizado();

DROP INDEX IF EXISTS billing.idx_pago_factura_estado;
DROP INDEX IF EXISTS billing.uq_factura_cartera_periodo_vigente;

COMMENT ON SCHEMA billing IS NULL;
COMMENT ON COLUMN billing.cartera.estado_cartera IS NULL;

COMMIT;
