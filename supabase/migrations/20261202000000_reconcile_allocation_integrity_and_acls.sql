-- ============================================================================
-- MIGRATION: 20261202000000_reconcile_allocation_integrity_and_acls.sql
-- Purpose: Forward-only reconciliation after 20261123000000 on production.
-- Scope:
--   1. Hardens resolve_customer_allocation_workspace() BEFORE INSERT to remove the
--      auth.uid() IS NULL bypass when NEW.workspace_id IS NOT NULL, ensuring direct
--      service_role inserts still validate payment_id, non-null credit_id, and
--      workspace_id consistency while preserving NULL credit_id opening-balance inserts.
--   2. Extends 20261101050000's validate_commercial_child_update() to also validate
--      customer_payment_allocations BEFORE UPDATE (payment_id and nullable credit_id
--      cannot point to another workspace) and attaches trg_validate_customer_allocation_update.
--   3. Locks down set_customer_credit_defaults() and sync_customer_credit_balance()
--      ownership and EXECUTE privileges (revoking PUBLIC and anon).
--   4. Safely removes unattached legacy 20261101030000 functions (inherit_credit_workspace,
--      enforce_workspace_immutability) only if zero triggers reference them.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.resolve_customer_allocation_workspace()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id UUID;
    v_is_super_admin BOOLEAN := false;
    v_is_user_active BOOLEAN := false;
    v_credit_ws_id UUID;
    v_payment_ws_id UUID;
BEGIN
    v_user_id := auth.uid();

    IF NEW.payment_id IS NULL THEN
        RAISE EXCEPTION 'payment_id is required for payment allocations.'
            USING ERRCODE = '42501';
    END IF;

    SELECT workspace_id INTO v_payment_ws_id
    FROM public.reseller_payments
    WHERE id = NEW.payment_id;

    IF v_payment_ws_id IS NULL THEN
        RAISE EXCEPTION 'Parent payment entry not found: payment_id % does not exist.', NEW.payment_id
            USING ERRCODE = '42501';
    END IF;

    IF NEW.credit_id IS NOT NULL THEN
        SELECT workspace_id INTO v_credit_ws_id
        FROM public.customer_credits
        WHERE id = NEW.credit_id;

        IF v_credit_ws_id IS NULL THEN
            RAISE EXCEPTION 'Parent credit entry not found: credit_id % does not exist.', NEW.credit_id
                USING ERRCODE = '42501';
        END IF;

        IF v_credit_ws_id <> v_payment_ws_id THEN
            RAISE EXCEPTION 'Tenant violation: payment (%) and credit (%) belong to different workspaces.',
                v_payment_ws_id, v_credit_ws_id
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF NEW.workspace_id IS NOT NULL AND NEW.workspace_id <> v_payment_ws_id THEN
        RAISE EXCEPTION 'Workspace mismatch: allocation workspace must match parent workspace.'
            USING ERRCODE = '42501';
    END IF;

    NEW.workspace_id := v_payment_ws_id;

    IF v_user_id IS NOT NULL THEN
        SELECT is_active, (system_role = 'SUPER_ADMIN')
        INTO v_is_user_active, v_is_super_admin
        FROM public.profiles
        WHERE id = v_user_id;

        IF v_is_user_active IS NOT TRUE THEN
            RAISE EXCEPTION 'Account suspended: active account required for allocations.'
                USING ERRCODE = '42501';
        END IF;

        IF NOT v_is_super_admin THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.workspace_members wm
                WHERE wm.workspace_id = NEW.workspace_id
                  AND wm.user_id = v_user_id
                  AND wm.is_active = true
            ) THEN
                RAISE EXCEPTION 'Unauthorized workspace: caller is not an active member of allocation workspace %.', NEW.workspace_id
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.resolve_customer_allocation_workspace() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resolve_customer_allocation_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_customer_allocation_workspace() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.validate_commercial_child_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_new_parent_ws_id UUID;
BEGIN
    -- 1. Workspace immutability
    IF OLD.workspace_id IS NOT NULL AND NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
        RAISE EXCEPTION 'Workspace immutability violation: workspace_id cannot be modified.'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Dealer child parent reassignment check
    IF TG_TABLE_NAME IN ('purchases', 'dealer_payments') THEN
        IF NEW.dealer_id IS DISTINCT FROM OLD.dealer_id THEN
            SELECT workspace_id INTO v_new_parent_ws_id
            FROM public.dealers
            WHERE id = NEW.dealer_id;

            IF v_new_parent_ws_id IS NULL OR v_new_parent_ws_id <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Parent reassignment violation: new dealer belongs to a different workspace.'
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    -- 3. Customer child parent reassignment check
    IF TG_TABLE_NAME IN ('customer_credits', 'reseller_payments') THEN
        IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
            SELECT workspace_id INTO v_new_parent_ws_id
            FROM public.reseller_customers
            WHERE id = NEW.customer_id;

            IF v_new_parent_ws_id IS NULL OR v_new_parent_ws_id <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Parent reassignment violation: new customer belongs to a different workspace.'
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    -- 4. Allocation child parent reassignment check (payment_id and nullable credit_id)
    IF TG_TABLE_NAME = 'customer_payment_allocations' THEN
        IF NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
            SELECT workspace_id INTO v_new_parent_ws_id
            FROM public.reseller_payments
            WHERE id = NEW.payment_id;

            IF v_new_parent_ws_id IS NULL OR v_new_parent_ws_id <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Parent reassignment violation: new payment belongs to a different workspace.'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

        IF NEW.credit_id IS DISTINCT FROM OLD.credit_id AND NEW.credit_id IS NOT NULL THEN
            SELECT workspace_id INTO v_new_parent_ws_id
            FROM public.customer_credits
            WHERE id = NEW.credit_id;

            IF v_new_parent_ws_id IS NULL OR v_new_parent_ws_id <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Parent reassignment violation: new credit belongs to a different workspace.'
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.validate_commercial_child_update() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.validate_commercial_child_update() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_commercial_child_update() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prevent_customer_allocation_workspace_change ON public.customer_payment_allocations;
DROP TRIGGER IF EXISTS trg_validate_customer_allocation_update ON public.customer_payment_allocations;
CREATE TRIGGER trg_validate_customer_allocation_update
BEFORE UPDATE ON public.customer_payment_allocations
FOR EACH ROW
EXECUTE FUNCTION public.validate_commercial_child_update();

ALTER FUNCTION public.set_customer_credit_defaults() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_customer_credit_defaults() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_customer_credit_defaults() TO authenticated, service_role;

ALTER FUNCTION public.sync_customer_credit_balance() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_customer_credit_balance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_customer_credit_balance() TO authenticated, service_role;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_proc p ON p.oid = t.tgfoid
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'inherit_credit_workspace'
    ) THEN
        DROP FUNCTION IF EXISTS public.inherit_credit_workspace();
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_proc p ON p.oid = t.tgfoid
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'enforce_workspace_immutability'
    ) THEN
        DROP FUNCTION IF EXISTS public.enforce_workspace_immutability();
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
