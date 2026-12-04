-- ============================================================================
-- MIGRATION: 20261123000000_create_auto_allocate_customer_payments_rpc.sql
-- Module: 7TIME Customer Credits & Payments — Auto-Allocation RPC (DEF-007, DEF-011, DEF-012, DEF-013, DEF-014)
-- Status: PREPARED OFFLINE FOR CONTROLLED REVIEW ONLY (DO NOT APPLY TO PRODUCTION)
-- Preconditions: Requires 20261015000000_customer_credits_and_loans.sql and 
--                20261101030000_workspace_integrity_and_rpc.sql
-- Scope:
--   1. Schema adjustment: Allow credit_id to be NULL in customer_payment_allocations
--      to provide persistent, auditable, transaction-safe opening balance allocations (DEF-014).
--   2. Update sync_customer_credit_balance trigger to gracefully skip NULL credit_id allocations.
--   3. Provide public.auto_allocate_customer_payments_rpc(p_customer_id UUID)
--   4. Enforces multi-tenant workspace isolation and authorization via has_workspace_access
--   5. Executes chronological FIFO payment-to-debt allocation within a single database transaction
--   6. Persists opening debt allocations on disk prior to matching credit invoices
--   7. Acquires pessimistic row-level locks (FOR UPDATE) to prevent concurrent double-allocation
--   8. Upserts into customer_payment_allocations adhering to unique constraints
--   9. Provide public.record_customer_payment_with_allocations companion RPC with Tier-1 parent lock
--  10. Provide public.update_reseller_payment_with_allocations & delete_reseller_payment_safe RPCs
--  11. Harden set_customer_credit_defaults to block shrinking total_amount below amount_paid
-- ============================================================================

-- 1. Schema compatibility: Allow credit_id to be NULL for opening balance allocations
ALTER TABLE public.customer_payment_allocations 
ALTER COLUMN credit_id DROP NOT NULL;

-- 2. Detect existing duplicate opening balance rows and report their payment_id identifiers
DO $$
DECLARE
    v_duplicate_ob_count INTEGER := 0;
    v_duplicate_payment_ids TEXT;
BEGIN
    SELECT COUNT(*), string_agg(payment_id::text, ', ' ORDER BY payment_id)
    INTO v_duplicate_ob_count, v_duplicate_payment_ids
    FROM (
        SELECT payment_id
        FROM public.customer_payment_allocations
        WHERE credit_id IS NULL
        GROUP BY payment_id
        HAVING COUNT(*) > 1
    ) dup;

    IF v_duplicate_ob_count > 0 THEN
        RAISE EXCEPTION 'Cannot create uq_payment_opening_balance_allocation: detected % payment(s) with duplicate opening-balance allocations (credit_id IS NULL) for payment_id(s): [%]. Reconcile duplicate financial records explicitly before applying this migration.',
            v_duplicate_ob_count, v_duplicate_payment_ids;
    END IF;
END $$;

-- Ensure a payment cannot have duplicate opening balance allocations
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_opening_balance_allocation
ON public.customer_payment_allocations (payment_id)
WHERE credit_id IS NULL;

-- 2b. Guard against editing customer_credits.total_amount below already allocated amount_paid
CREATE OR REPLACE FUNCTION public.set_customer_credit_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.total_amount IS DISTINCT FROM OLD.total_amount THEN
        IF NEW.total_amount < OLD.amount_paid THEN
            RAISE EXCEPTION 'Cannot reduce total_amount (%) below already allocated amount (%). Reallocate or adjust payments first.',
                NEW.total_amount, OLD.amount_paid;
        END IF;
    END IF;

    NEW.balance := GREATEST(0, NEW.total_amount - NEW.amount_paid);
    NEW.status := CASE
        WHEN NEW.amount_paid >= NEW.total_amount THEN 'PAID'
        WHEN NEW.amount_paid > 0 THEN 'PARTIAL'
        ELSE 'PENDING'
    END;
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

-- 3. Trigger Function Update: sync_customer_credit_balance
-- Recomputes credit balances across INSERT/UPDATE/DELETE while skipping NULL credit_id opening balance rows
CREATE OR REPLACE FUNCTION public.sync_customer_credit_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    v_target_credit_id UUID;
    v_total_allocated NUMERIC(12, 2);
    v_total_amount NUMERIC(12, 2);
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.credit_id IS NOT NULL
       AND (TG_OP = 'DELETE' OR OLD.credit_id IS DISTINCT FROM NEW.credit_id) THEN
        v_target_credit_id := OLD.credit_id;

        SELECT COALESCE(SUM(amount), 0) INTO v_total_allocated
        FROM public.customer_payment_allocations
        WHERE credit_id = v_target_credit_id;

        SELECT total_amount INTO v_total_amount
        FROM public.customer_credits
        WHERE id = v_target_credit_id;

        IF v_total_amount IS NOT NULL THEN
            UPDATE public.customer_credits
            SET
                amount_paid = v_total_allocated,
                balance = GREATEST(0, v_total_amount - v_total_allocated),
                status = CASE
                    WHEN v_total_allocated >= v_total_amount THEN 'PAID'
                    WHEN v_total_allocated > 0 THEN 'PARTIAL'
                    ELSE 'PENDING'
                END,
                updated_at = NOW()
            WHERE id = v_target_credit_id;
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.credit_id IS NOT NULL THEN
        v_target_credit_id := NEW.credit_id;

        SELECT COALESCE(SUM(amount), 0) INTO v_total_allocated
        FROM public.customer_payment_allocations
        WHERE credit_id = v_target_credit_id;

        SELECT total_amount INTO v_total_amount
        FROM public.customer_credits
        WHERE id = v_target_credit_id;

        IF v_total_amount IS NOT NULL THEN
            UPDATE public.customer_credits
            SET
                amount_paid = v_total_allocated,
                balance = GREATEST(0, v_total_amount - v_total_allocated),
                status = CASE
                    WHEN v_total_allocated >= v_total_amount THEN 'PAID'
                    WHEN v_total_allocated > 0 THEN 'PARTIAL'
                    ELSE 'PENDING'
                END,
                updated_at = NOW()
            WHERE id = v_target_credit_id;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

-- 3b. Trigger Compatibility Updates for Nullable credit_id (Opening Balance Allocations)
-- Updates triggers from 20261101030000 and 20261101050000 so credit_id IS NULL resolves
-- and validates workspace_id from payment_id (reseller_payments) without raising a missing-credit error.
CREATE OR REPLACE FUNCTION public.inherit_credit_workspace()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_payment_ws UUID;
    v_credit_ws UUID;
BEGIN
    SELECT workspace_id INTO v_payment_ws
    FROM public.reseller_payments
    WHERE id = NEW.payment_id;

    IF v_payment_ws IS NULL THEN
        RAISE EXCEPTION 'Payment % not found or has no workspace', NEW.payment_id;
    END IF;

    IF NEW.credit_id IS NOT NULL THEN
        SELECT workspace_id INTO v_credit_ws
        FROM public.customer_credits
        WHERE id = NEW.credit_id;

        IF v_credit_ws IS NULL THEN
            RAISE EXCEPTION 'Credit % not found or has no workspace', NEW.credit_id;
        END IF;

        IF v_credit_ws <> v_payment_ws THEN
            RAISE EXCEPTION 'Tenant violation: payment (%) and credit (%) belong to different workspaces',
                v_payment_ws, v_credit_ws;
        END IF;
    END IF;

    IF NEW.workspace_id IS NULL THEN
        NEW.workspace_id := v_payment_ws;
    ELSIF NEW.workspace_id <> v_payment_ws THEN
        RAISE EXCEPTION 'Parent-child workspace mismatch: payment % belongs to workspace %, but allocation specifies workspace %',
            NEW.payment_id, v_payment_ws, NEW.workspace_id;
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.inherit_credit_workspace() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.inherit_credit_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inherit_credit_workspace() TO authenticated, service_role;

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

    IF v_user_id IS NULL AND NEW.workspace_id IS NOT NULL THEN
        RETURN NEW;
    END IF;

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

CREATE OR REPLACE FUNCTION public.enforce_workspace_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_parent_ws UUID;
BEGIN
    IF OLD.workspace_id IS NOT NULL AND NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
        IF current_user != 'postgres' AND NOT public.is_super_admin() THEN
            RAISE EXCEPTION 'Unauthorized: workspace_id is immutable (table: %, row: %)', TG_TABLE_NAME, OLD.id;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM public.workspaces WHERE id = NEW.workspace_id AND is_active = true) THEN
            RAISE EXCEPTION 'Target workspace % does not exist or is inactive', NEW.workspace_id;
        END IF;
    END IF;

    IF TG_TABLE_NAME IN ('customer_credits', 'reseller_payments') THEN
        IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
            SELECT workspace_id INTO v_parent_ws FROM public.reseller_customers WHERE id = NEW.customer_id;
            IF v_parent_ws IS NULL OR v_parent_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Parent-child workspace mismatch: customer % belongs to workspace %, but record is in %',
                    NEW.customer_id, v_parent_ws, NEW.workspace_id;
            END IF;
        END IF;
    ELSIF TG_TABLE_NAME = 'customer_payment_allocations' THEN
        IF NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
            SELECT workspace_id INTO v_parent_ws FROM public.reseller_payments WHERE id = NEW.payment_id;
            IF v_parent_ws IS NULL OR v_parent_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Parent-child workspace mismatch: payment % belongs to workspace %, but allocation is in %',
                    NEW.payment_id, v_parent_ws, NEW.workspace_id;
            END IF;
        END IF;

        IF NEW.credit_id IS DISTINCT FROM OLD.credit_id AND NEW.credit_id IS NOT NULL THEN
            SELECT workspace_id INTO v_parent_ws FROM public.customer_credits WHERE id = NEW.credit_id;
            IF v_parent_ws IS NULL OR v_parent_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Parent-child workspace mismatch: credit % belongs to workspace %, but allocation is in %',
                    NEW.credit_id, v_parent_ws, NEW.workspace_id;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_workspace_immutability() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_workspace_immutability() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_workspace_immutability() TO authenticated, service_role;

-- 4. Canonical RPC: auto_allocate_customer_payments_rpc
CREATE OR REPLACE FUNCTION public.auto_allocate_customer_payments_rpc(
    p_customer_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_workspace_id UUID;
    v_allocated_count INTEGER := 0;
    v_total_allocated NUMERIC := 0;
    v_opening_balance NUMERIC := 0;
    v_already_paid_opening NUMERIC := 0;
    v_remaining_opening NUMERIC := 0;
    v_pay RECORD;
    v_cred RECORD;
    v_unallocated NUMERIC;
    v_alloc_amt NUMERIC;
    v_used_for_opening NUMERIC;
    v_caller_id UUID;
BEGIN
    -- 1. Authentication & caller verification (fail-closed against NULL/anon/unauthorized claims — DEF-011)
    v_caller_id := auth.uid();
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF v_caller_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
            RAISE EXCEPTION 'Authentication required to execute customer auto-allocation';
        END IF;
    END IF;

    -- 2. Input validation
    IF p_customer_id IS NULL THEN
        RAISE EXCEPTION 'Customer ID is required for auto-allocation';
    END IF;

    -- 3. Resolve customer existence, workspace_id, and opening_balance
    SELECT workspace_id, COALESCE(opening_balance, 0)
    INTO v_workspace_id, v_opening_balance
    FROM public.reseller_customers
    WHERE id = p_customer_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer % does not exist', p_customer_id;
    END IF;

    IF v_workspace_id IS NULL THEN
        RAISE EXCEPTION 'Customer % has no assigned workspace', p_customer_id;
    END IF;

    -- 4. Authorization check: caller must have access to customer workspace (DEF-011 NULL-safe)
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF public.has_workspace_access(v_workspace_id) IS NOT TRUE THEN
            RAISE EXCEPTION 'Access denied: You do not have permission for workspace %', v_workspace_id;
        END IF;
    END IF;

    -- Clamp opening debt to positive
    v_opening_balance := GREATEST(0, v_opening_balance);

    -- 5. Lock parent customer, existing payments, and open credits in deterministic order (DEF-012)
    -- 5a. Parent customer lock serializes competing customer-level transactions
    PERFORM id 
    FROM public.reseller_customers 
    WHERE id = p_customer_id 
    FOR UPDATE;

    -- 5b. Lock existing payments to prevent concurrent payment updates or deletions during allocation
    PERFORM id 
    FROM public.reseller_payments 
    WHERE customer_id = p_customer_id 
    ORDER BY id
    FOR UPDATE;

    -- 5c. Lock open credits in deterministic primary key order to eliminate circular deadlocks
    PERFORM id 
    FROM public.customer_credits 
    WHERE customer_id = p_customer_id AND balance > 0
    ORDER BY id
    FOR UPDATE;

    -- 5d. Calculate opening balance already satisfied by existing persistent allocations (DEF-014)
    SELECT COALESCE(SUM(a.amount), 0)
    INTO v_already_paid_opening
    FROM public.customer_payment_allocations a
    JOIN public.reseller_payments p ON a.payment_id = p.id
    WHERE p.customer_id = p_customer_id AND a.credit_id IS NULL;

    v_remaining_opening := GREATEST(0, v_opening_balance - v_already_paid_opening);

    -- 6. Process payments chronologically (oldest money allocated first)
    FOR v_pay IN 
        SELECT 
            p.id, 
            p.amount,
            p.amount - COALESCE(SUM(a.amount), 0) AS unallocated
        FROM public.reseller_payments p
        LEFT JOIN public.customer_payment_allocations a ON a.payment_id = p.id
        WHERE p.customer_id = p_customer_id
        GROUP BY p.id, p.amount, p.payment_date, p.created_at
        HAVING (p.amount - COALESCE(SUM(a.amount), 0)) > 0.001
        ORDER BY p.payment_date ASC, p.created_at ASC
    LOOP
        v_unallocated := v_pay.unallocated;

        -- 6a. Satisfy historical opening debt first — PERSISTED TO DISK (DEF-014)
        IF v_remaining_opening > 0.005 THEN
            v_used_for_opening := LEAST(v_remaining_opening, v_unallocated);
            IF v_used_for_opening > 0.001 THEN
                INSERT INTO public.customer_payment_allocations (
                    workspace_id,
                    payment_id,
                    credit_id,
                    amount,
                    notes
                )
                VALUES (
                    v_workspace_id,
                    v_pay.id,
                    NULL,
                    v_used_for_opening,
                    'Auto-allocated to opening balance'
                )
                ON CONFLICT (payment_id) WHERE credit_id IS NULL DO UPDATE
                SET amount = customer_payment_allocations.amount + EXCLUDED.amount;

                v_unallocated := v_unallocated - v_used_for_opening;
                v_remaining_opening := v_remaining_opening - v_used_for_opening;
                v_total_allocated := v_total_allocated + v_used_for_opening;
                v_allocated_count := v_allocated_count + 1;
            END IF;
        END IF;

        -- 6b. Allocate remaining payment funds to unpaid credits in chronological FIFO order
        IF v_unallocated > 0.001 THEN
            FOR v_cred IN 
                SELECT id, balance
                FROM public.customer_credits
                WHERE customer_id = p_customer_id AND balance > 0.001
                ORDER BY entry_date ASC, created_at ASC
                FOR UPDATE
            LOOP
                IF v_unallocated <= 0.001 THEN
                    EXIT;
                END IF;

                v_alloc_amt := LEAST(v_unallocated, v_cred.balance);
                IF v_alloc_amt > 0.001 THEN
                    -- Upsert allocation row respecting unique constraint (payment_id, credit_id)
                    INSERT INTO public.customer_payment_allocations (
                        workspace_id,
                        payment_id,
                        credit_id,
                        amount,
                        notes
                    )
                    VALUES (
                        v_workspace_id,
                        v_pay.id,
                        v_cred.id,
                        v_alloc_amt,
                        'Auto-allocated via RPC'
                    )
                    ON CONFLICT (payment_id, credit_id) DO UPDATE
                    SET amount = customer_payment_allocations.amount + EXCLUDED.amount;

                    v_unallocated := v_unallocated - v_alloc_amt;
                    v_total_allocated := v_total_allocated + v_alloc_amt;
                    v_allocated_count := v_allocated_count + 1;
                END IF;
            END LOOP;
        END IF;
    END LOOP;

    -- 7. Return summary object matching frontend TypeScript contract
    RETURN jsonb_build_object(
        'allocatedCount', v_allocated_count,
        'totalAllocated', ROUND(v_total_allocated, 2)
    );
END;
$$;

ALTER FUNCTION public.auto_allocate_customer_payments_rpc(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auto_allocate_customer_payments_rpc(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auto_allocate_customer_payments_rpc(UUID) TO authenticated, service_role;

COMMENT ON FUNCTION public.auto_allocate_customer_payments_rpc(UUID) IS 
'Performs transactional FIFO auto-allocation of customer unallocated payments to opening debt and open customer credits with workspace isolation and row locking.';

-- 5. Synonym function alias to resolve naming discrepancy between auto_allocate_customer_payments and auto_allocate_customer_payments_rpc
CREATE OR REPLACE FUNCTION public.auto_allocate_customer_payments(
    p_customer_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN public.auto_allocate_customer_payments_rpc(p_customer_id);
END;
$$;

ALTER FUNCTION public.auto_allocate_customer_payments(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auto_allocate_customer_payments(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auto_allocate_customer_payments(UUID) TO authenticated, service_role;

COMMENT ON FUNCTION public.auto_allocate_customer_payments(UUID) IS
'Compatibility alias for public.auto_allocate_customer_payments_rpc(p_customer_id UUID).';

-- ============================================================================
-- 6. COMPANION HARDENING: record_customer_payment_with_allocations
-- Purpose: Ensures payment creation write path participates in the exact same
--          Tier-1 parent customer lock protocol (FOR UPDATE on reseller_customers),
--          closing cross-path phantom insert race conditions with auto-allocation (DEF-013),
--          and supports persistent opening balance allocations (DEF-014).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.record_customer_payment_with_allocations(
    p_customer_id UUID,
    p_amount NUMERIC,
    p_payment_date DATE,
    p_payment_method TEXT DEFAULT 'Cash',
    p_reference TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_allocations JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_payment_id UUID;
    v_alloc JSONB;
    v_credit_id UUID;
    v_alloc_amount NUMERIC;
    v_alloc_notes TEXT;
    v_total_allocated NUMERIC := 0;
    v_credit_balance NUMERIC;
    v_workspace_id UUID;
    v_credit_workspace_id UUID;
    v_caller_id UUID;
    v_opening_balance NUMERIC := 0;
    v_already_paid_opening NUMERIC := 0;
    v_remaining_opening NUMERIC := 0;
BEGIN
    -- 1. Authentication & caller verification (fail-closed against NULL/anon claims — DEF-011)
    v_caller_id := auth.uid();
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF v_caller_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
            RAISE EXCEPTION 'Authentication required to record customer payment';
        END IF;
    END IF;

    -- 2. Input validation
    IF p_customer_id IS NULL THEN
        RAISE EXCEPTION 'Customer ID is required';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Payment amount must be greater than zero';
    END IF;

    -- 3. Resolve customer workspace & ACQUIRE TIER-1 PARENT CUSTOMER LOCK (DEF-012 / DEF-013)
    -- Serializes competing payment recording and auto-allocation transactions for this customer
    SELECT workspace_id, COALESCE(opening_balance, 0) 
    INTO v_workspace_id, v_opening_balance
    FROM public.reseller_customers
    WHERE id = p_customer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer % does not exist', p_customer_id;
    END IF;

    IF v_workspace_id IS NULL THEN
        RAISE EXCEPTION 'Customer % has no assigned workspace', p_customer_id;
    END IF;

    -- 4. Authorization check: caller must have workspace access (NULL-safe)
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF public.has_workspace_access(v_workspace_id) IS NOT TRUE THEN
            RAISE EXCEPTION 'Access denied: You do not have permission to record payments for workspace %', v_workspace_id;
        END IF;
    END IF;

    -- 5. Idempotency & duplicate submission guard
    -- A. Unique transaction reference check:
    -- If a specific, non-generic transaction identifier (e.g. Cheque number, bank UTR) is provided,
    -- enforce unique reference per customer.
    IF p_reference IS NOT NULL AND TRIM(p_reference) <> '' THEN
        IF LOWER(TRIM(p_reference)) NOT IN ('cash', 'bank', 'online', 'cheque', 'check', 'upi', 'hand cash', 'advance', 'payment', 'transfer', 'deposit', 'paid') THEN
            IF EXISTS (
                SELECT 1 FROM public.reseller_payments 
                WHERE customer_id = p_customer_id 
                  AND reference = TRIM(p_reference)
            ) THEN
                RAISE EXCEPTION 'Payment with reference % already exists for customer %', TRIM(p_reference), p_customer_id;
            END IF;
        END IF;
    END IF;

    -- B. Accidental rapid double-submit guard:
    -- Only reject identical requests (matching customer, amount, payment_date, payment_method, and reference)
    -- submitted within a 3-second window to prevent accidental UI multi-clicks.
    -- Legitimate identical payments submitted after 3 seconds are permitted.
    IF EXISTS (
        SELECT 1 FROM public.reseller_payments 
        WHERE customer_id = p_customer_id 
          AND amount = p_amount 
          AND payment_date = COALESCE(p_payment_date, CURRENT_DATE)
          AND COALESCE(payment_method, '') = COALESCE(p_payment_method, 'Cash')
          AND COALESCE(reference, '') = COALESCE(NULLIF(TRIM(p_reference), ''), '')
          AND created_at >= (NOW() - INTERVAL '3 seconds')
    ) THEN
        RAISE EXCEPTION 'Duplicate payment request detected within last 3 seconds. Please refresh before retrying.';
    END IF;

    -- 6. Validate allocations sum before performing any inserts
    IF p_allocations IS NOT NULL AND jsonb_array_length(p_allocations) > 0 THEN
        FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_allocations)
        LOOP
            v_alloc_amount := (v_alloc->>'amount')::NUMERIC;
            IF v_alloc_amount IS NOT NULL AND v_alloc_amount < 0 THEN
                RAISE EXCEPTION 'Allocation amount cannot be negative (%).', v_alloc_amount;
            END IF;
            IF v_alloc_amount > 0 THEN
                v_total_allocated := v_total_allocated + v_alloc_amount;
            END IF;
        END LOOP;

        IF v_total_allocated > (p_amount + 0.001) THEN
            RAISE EXCEPTION 'Total allocated amount (%) cannot exceed payment amount (%)', v_total_allocated, p_amount;
        END IF;
    END IF;

    -- 7. Insert into reseller_payments with explicit workspace_id
    INSERT INTO public.reseller_payments (
        workspace_id,
        customer_id,
        payment_date,
        amount,
        payment_method,
        reference,
        notes
    )
    VALUES (
        v_workspace_id,
        p_customer_id,
        COALESCE(p_payment_date, CURRENT_DATE),
        p_amount,
        COALESCE(p_payment_method, 'Cash'),
        NULLIF(TRIM(p_reference), ''),
        NULLIF(TRIM(p_notes), '')
    )
    RETURNING id INTO v_payment_id;

    -- 8. Process and insert individual allocations with workspace verification and deterministic ordering
    IF p_allocations IS NOT NULL AND jsonb_array_length(p_allocations) > 0 THEN
        -- Acquire row-level locks on all targeted customer credits in deterministic ascending UUID order
        PERFORM id 
        FROM public.customer_credits 
        WHERE customer_id = p_customer_id 
          AND id IN (
              SELECT NULLIF(NULLIF(LOWER(TRIM(x->>'credit_id')), ''), 'null')::UUID
              FROM jsonb_array_elements(p_allocations) x 
              WHERE (x->>'amount')::NUMERIC > 0
                AND NULLIF(NULLIF(LOWER(TRIM(x->>'credit_id')), ''), 'null') IS NOT NULL
          )
        ORDER BY id
        FOR UPDATE;

        FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_allocations)
        LOOP
            v_credit_id := NULLIF(NULLIF(LOWER(TRIM(v_alloc->>'credit_id')), ''), 'null')::UUID;
            v_alloc_amount := (v_alloc->>'amount')::NUMERIC;
            v_alloc_notes := NULLIF(TRIM(v_alloc->>'notes'), '');

            IF v_alloc_amount > 0 THEN
                IF v_credit_id IS NOT NULL THEN
                    -- Validate credit ownership, remaining balance, and WORKSPACE IDENTIFIER
                    SELECT balance, workspace_id INTO v_credit_balance, v_credit_workspace_id 
                    FROM public.customer_credits 
                    WHERE id = v_credit_id AND customer_id = p_customer_id
                    FOR UPDATE;

                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'Target credit entry % does not exist or does not belong to customer %', v_credit_id, p_customer_id;
                    END IF;

                    -- REJECT CROSS-WORKSPACE ALLOCATION
                    IF v_credit_workspace_id IS DISTINCT FROM v_workspace_id THEN
                        RAISE EXCEPTION 'Cross-workspace allocation rejected: credit % belongs to workspace %, but payment is for workspace %',
                            v_credit_id, v_credit_workspace_id, v_workspace_id;
                    END IF;

                    IF v_alloc_amount > (v_credit_balance + 0.001) THEN
                        RAISE EXCEPTION 'Allocation amount (%) exceeds remaining balance (%) for credit %', v_alloc_amount, v_credit_balance, v_credit_id;
                    END IF;

                    -- Insert credit allocation with explicit workspace_id
                    INSERT INTO public.customer_payment_allocations (
                        workspace_id,
                        payment_id,
                        credit_id,
                        amount,
                        notes
                    )
                    VALUES (
                        v_workspace_id,
                        v_payment_id,
                        v_credit_id,
                        v_alloc_amount,
                        v_alloc_notes
                    )
                    ON CONFLICT (payment_id, credit_id) DO UPDATE SET
                        amount = public.customer_payment_allocations.amount + EXCLUDED.amount,
                        notes = COALESCE(EXCLUDED.notes, public.customer_payment_allocations.notes);
                ELSE
                    -- Opening balance allocation validation (DEF-014)
                    SELECT COALESCE(SUM(a.amount), 0) INTO v_already_paid_opening
                    FROM public.customer_payment_allocations a
                    JOIN public.reseller_payments p ON a.payment_id = p.id
                    WHERE p.customer_id = p_customer_id AND a.credit_id IS NULL;

                    v_remaining_opening := GREATEST(0, v_opening_balance - v_already_paid_opening);

                    IF v_alloc_amount > (v_remaining_opening + 0.001) THEN
                        RAISE EXCEPTION 'Allocation amount (%) exceeds remaining opening balance (%) for customer %',
                            v_alloc_amount, v_remaining_opening, p_customer_id;
                    END IF;

                    -- Insert opening balance allocation with credit_id = NULL
                    INSERT INTO public.customer_payment_allocations (
                        workspace_id,
                        payment_id,
                        credit_id,
                        amount,
                        notes
                    )
                    VALUES (
                        v_workspace_id,
                        v_payment_id,
                        NULL,
                        v_alloc_amount,
                        COALESCE(v_alloc_notes, 'Opening balance allocation')
                    )
                    ON CONFLICT (payment_id) WHERE credit_id IS NULL DO UPDATE SET
                        amount = public.customer_payment_allocations.amount + EXCLUDED.amount,
                        notes = COALESCE(EXCLUDED.notes, public.customer_payment_allocations.notes);
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- Return JSON payload matching client expectation
    RETURN jsonb_build_object(
        'payment_id', v_payment_id,
        'workspace_id', v_workspace_id,
        'total_amount', p_amount,
        'allocated_amount', v_total_allocated,
        'advance_amount', GREATEST(0, p_amount - v_total_allocated)
    );
END;
$$;

ALTER FUNCTION public.record_customer_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_customer_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_customer_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;

COMMENT ON FUNCTION public.record_customer_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, JSONB) IS
'Records a customer payment with optional line allocations, acquiring a parent customer lock (FOR UPDATE) to prevent race conditions with auto-allocation.';

-- ============================================================================
-- 7. ATOMIC PAYMENT EDITING, REALLOCATION & DELETION RPCs
-- Purpose: Eliminates sequential REST update/delete/insert mutations and
--          unserialized payment deletions so every writer shares the same
--          canonical lock hierarchy: reseller_customers -> reseller_payments -> customer_credits.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_reseller_payment_with_allocations(
    p_payment_id UUID,
    p_amount NUMERIC DEFAULT NULL,
    p_payment_date DATE DEFAULT NULL,
    p_payment_method TEXT DEFAULT NULL,
    p_reference TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_replace_allocations BOOLEAN DEFAULT FALSE,
    p_allocations JSONB DEFAULT '[]'::jsonb,
    p_clear_reference BOOLEAN DEFAULT FALSE,
    p_clear_notes BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID;
    v_customer_id UUID;
    v_workspace_id UUID;
    v_opening_balance NUMERIC := 0;
    v_payment_row public.reseller_payments%ROWTYPE;
    v_updated_payment public.reseller_payments%ROWTYPE;
    v_effective_amount NUMERIC;
    v_alloc_array JSONB;
    v_alloc JSONB;
    v_credit_id UUID;
    v_alloc_amount NUMERIC;
    v_alloc_notes TEXT;
    v_total_allocated NUMERIC := 0;
    v_existing_total_allocated NUMERIC := 0;
    v_target_credit_ids UUID[] := ARRAY[]::UUID[];
    v_has_opening_allocation BOOLEAN := FALSE;
    v_credit_balance NUMERIC;
    v_credit_customer_id UUID;
    v_credit_workspace_id UUID;
    v_existing_from_this NUMERIC := 0;
    v_other_opening_paid NUMERIC := 0;
    v_remaining_opening NUMERIC := 0;
BEGIN
    -- 1. Authentication & caller verification (fail-closed)
    v_caller_id := auth.uid();
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF v_caller_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
            RAISE EXCEPTION 'Authentication required to update customer payment';
        END IF;
    END IF;

    -- 2. Basic input validation
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'Payment ID is required';
    END IF;

    IF p_amount IS NOT NULL AND (p_amount = 'NaN'::numeric OR p_amount <= 0) THEN
        RAISE EXCEPTION 'Payment amount must be greater than zero';
    END IF;

    -- 3. Resolve payment ownership and workspace prior to locking
    SELECT customer_id, workspace_id
    INTO v_customer_id, v_workspace_id
    FROM public.reseller_payments
    WHERE id = p_payment_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment % does not exist', p_payment_id;
    END IF;

    IF v_workspace_id IS NULL THEN
        RAISE EXCEPTION 'Payment % has no assigned workspace', p_payment_id;
    END IF;

    -- 4. Workspace authorization check
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF public.has_workspace_access(v_workspace_id) IS NOT TRUE THEN
            RAISE EXCEPTION 'Access denied: You do not have permission to update payments for workspace %', v_workspace_id;
        END IF;
    END IF;

    -- 5. Acquire canonical lock order: reseller_customers -> reseller_payments -> customer_credits (ORDER BY id)
    SELECT COALESCE(opening_balance, 0)
    INTO v_opening_balance
    FROM public.reseller_customers
    WHERE id = v_customer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer % does not exist', v_customer_id;
    END IF;

    v_opening_balance := GREATEST(0, v_opening_balance);

    SELECT *
    INTO v_payment_row
    FROM public.reseller_payments
    WHERE id = p_payment_id
    FOR UPDATE;

    IF v_payment_row.workspace_id IS DISTINCT FROM v_workspace_id OR v_payment_row.customer_id IS DISTINCT FROM v_customer_id THEN
        RAISE EXCEPTION 'Payment % ownership changed concurrently; aborting update', p_payment_id;
    END IF;

    v_effective_amount := COALESCE(p_amount, v_payment_row.amount);
    IF v_effective_amount IS NULL OR v_effective_amount <= 0 THEN
        RAISE EXCEPTION 'Effective payment amount must be greater than zero';
    END IF;

    -- 6. Validate allocation consistency before mutating any rows
    IF NOT COALESCE(p_replace_allocations, FALSE) THEN
        IF p_amount IS NOT NULL THEN
            SELECT COALESCE(SUM(amount), 0)
            INTO v_existing_total_allocated
            FROM public.customer_payment_allocations
            WHERE payment_id = p_payment_id;

            IF v_existing_total_allocated > (v_effective_amount + 0.001) THEN
                RAISE EXCEPTION 'Existing allocated amount (%) cannot exceed updated payment amount (%)',
                    v_existing_total_allocated, v_effective_amount;
            END IF;
        END IF;
    ELSE
        v_alloc_array := COALESCE(p_allocations, '[]'::jsonb);
        IF jsonb_typeof(v_alloc_array) IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Allocations payload must be a JSON array';
        END IF;

        -- First pass: validate numeric amounts, reject duplicate targets, collect credit IDs
        FOR v_alloc IN SELECT * FROM jsonb_array_elements(v_alloc_array)
        LOOP
            v_alloc_amount := NULLIF(TRIM(v_alloc->>'amount'), '')::NUMERIC;
            IF v_alloc_amount IS NULL OR v_alloc_amount = 'NaN'::numeric OR v_alloc_amount <= 0 THEN
                RAISE EXCEPTION 'Each allocation amount must be greater than zero';
            END IF;

            v_credit_id := NULLIF(NULLIF(LOWER(TRIM(v_alloc->>'credit_id')), ''), 'null')::UUID;
            IF v_credit_id IS NULL THEN
                IF v_has_opening_allocation THEN
                    RAISE EXCEPTION 'Duplicate opening-balance allocation target for payment %', p_payment_id;
                END IF;
                v_has_opening_allocation := TRUE;
            ELSE
                IF v_credit_id = ANY(v_target_credit_ids) THEN
                    RAISE EXCEPTION 'Duplicate allocation target for credit % on payment %', v_credit_id, p_payment_id;
                END IF;
                v_target_credit_ids := array_append(v_target_credit_ids, v_credit_id);
            END IF;

            v_total_allocated := v_total_allocated + v_alloc_amount;
        END LOOP;

        IF v_total_allocated > (v_effective_amount + 0.001) THEN
            RAISE EXCEPTION 'Total allocated amount (%) cannot exceed payment amount (%)', v_total_allocated, v_effective_amount;
        END IF;

        -- Lock both existing allocated credits and new target credits in ascending UUID order
        PERFORM id
        FROM public.customer_credits
        WHERE customer_id = v_customer_id
          AND (
              id IN (
                  SELECT credit_id
                  FROM public.customer_payment_allocations
                  WHERE payment_id = p_payment_id AND credit_id IS NOT NULL
              )
              OR id = ANY(v_target_credit_ids)
          )
        ORDER BY id
        FOR UPDATE;

        -- Second pass: validate ownership, workspace isolation, and available balances before writing
        FOR v_alloc IN SELECT * FROM jsonb_array_elements(v_alloc_array)
        LOOP
            v_alloc_amount := NULLIF(TRIM(v_alloc->>'amount'), '')::NUMERIC;
            v_credit_id := NULLIF(NULLIF(LOWER(TRIM(v_alloc->>'credit_id')), ''), 'null')::UUID;

            IF v_credit_id IS NOT NULL THEN
                SELECT balance, customer_id, workspace_id
                INTO v_credit_balance, v_credit_customer_id, v_credit_workspace_id
                FROM public.customer_credits
                WHERE id = v_credit_id
                FOR UPDATE;

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Target credit entry % does not exist', v_credit_id;
                END IF;

                IF v_credit_workspace_id IS DISTINCT FROM v_workspace_id THEN
                    RAISE EXCEPTION 'Cross-workspace allocation rejected: credit % belongs to workspace %, but payment is for workspace %',
                        v_credit_id, v_credit_workspace_id, v_workspace_id;
                END IF;

                IF v_credit_customer_id IS DISTINCT FROM v_customer_id THEN
                    RAISE EXCEPTION 'Target credit entry % does not belong to customer %', v_credit_id, v_customer_id;
                END IF;

                SELECT COALESCE(amount, 0)
                INTO v_existing_from_this
                FROM public.customer_payment_allocations
                WHERE payment_id = p_payment_id AND credit_id = v_credit_id;

                IF v_alloc_amount > (v_credit_balance + COALESCE(v_existing_from_this, 0) + 0.001) THEN
                    RAISE EXCEPTION 'Allocation amount (%) exceeds remaining balance (%) for credit %',
                        v_alloc_amount, (v_credit_balance + COALESCE(v_existing_from_this, 0)), v_credit_id;
                END IF;
            ELSE
                SELECT COALESCE(SUM(a.amount), 0)
                INTO v_other_opening_paid
                FROM public.customer_payment_allocations a
                JOIN public.reseller_payments p ON a.payment_id = p.id
                WHERE p.customer_id = v_customer_id
                  AND a.credit_id IS NULL
                  AND a.payment_id <> p_payment_id;

                v_remaining_opening := GREATEST(0, v_opening_balance - v_other_opening_paid);

                IF v_alloc_amount > (v_remaining_opening + 0.001) THEN
                    RAISE EXCEPTION 'Allocation amount (%) exceeds remaining opening balance (%) for customer %',
                        v_alloc_amount, v_remaining_opening, v_customer_id;
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- 7. Update payment record atomically (workspace_id and customer_id remain preserved)
    UPDATE public.reseller_payments
    SET
        amount = COALESCE(p_amount, amount),
        payment_date = COALESCE(p_payment_date, payment_date),
        payment_method = COALESCE(NULLIF(TRIM(p_payment_method), ''), payment_method),
        reference = CASE
            WHEN COALESCE(p_clear_reference, FALSE) THEN NULL
            WHEN p_reference IS NOT NULL THEN NULLIF(TRIM(p_reference), '')
            ELSE reference
        END,
        notes = CASE
            WHEN COALESCE(p_clear_notes, FALSE) THEN NULL
            WHEN p_notes IS NOT NULL THEN NULLIF(TRIM(p_notes), '')
            ELSE notes
        END
    WHERE id = p_payment_id
    RETURNING * INTO v_updated_payment;

    -- 8. Replace allocations in-place cleanly (delete obsolete, upsert retained/new)
    IF COALESCE(p_replace_allocations, FALSE) THEN
        DELETE FROM public.customer_payment_allocations
        WHERE payment_id = p_payment_id
          AND credit_id IS NOT NULL
          AND NOT (credit_id = ANY(v_target_credit_ids));

        IF NOT v_has_opening_allocation THEN
            DELETE FROM public.customer_payment_allocations
            WHERE payment_id = p_payment_id
              AND credit_id IS NULL;
        END IF;

        FOR v_alloc IN SELECT * FROM jsonb_array_elements(v_alloc_array)
        LOOP
            v_credit_id := NULLIF(NULLIF(LOWER(TRIM(v_alloc->>'credit_id')), ''), 'null')::UUID;
            v_alloc_amount := NULLIF(TRIM(v_alloc->>'amount'), '')::NUMERIC;
            v_alloc_notes := NULLIF(TRIM(v_alloc->>'notes'), '');

            IF v_credit_id IS NOT NULL THEN
                INSERT INTO public.customer_payment_allocations (
                    workspace_id,
                    payment_id,
                    credit_id,
                    amount,
                    notes
                )
                VALUES (
                    v_workspace_id,
                    p_payment_id,
                    v_credit_id,
                    v_alloc_amount,
                    v_alloc_notes
                )
                ON CONFLICT (payment_id, credit_id) DO UPDATE SET
                    amount = EXCLUDED.amount,
                    notes = EXCLUDED.notes;
            ELSE
                INSERT INTO public.customer_payment_allocations (
                    workspace_id,
                    payment_id,
                    credit_id,
                    amount,
                    notes
                )
                VALUES (
                    v_workspace_id,
                    p_payment_id,
                    NULL,
                    v_alloc_amount,
                    COALESCE(v_alloc_notes, 'Opening balance allocation')
                )
                ON CONFLICT (payment_id) WHERE credit_id IS NULL DO UPDATE SET
                    amount = EXCLUDED.amount,
                    notes = EXCLUDED.notes;
            END IF;
        END LOOP;
    END IF;

    RETURN to_jsonb(v_updated_payment);
END;
$$;

ALTER FUNCTION public.update_reseller_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, BOOLEAN, JSONB, BOOLEAN, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_reseller_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, BOOLEAN, JSONB, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_reseller_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, BOOLEAN, JSONB, BOOLEAN, BOOLEAN) TO authenticated, service_role;

COMMENT ON FUNCTION public.update_reseller_payment_with_allocations(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT, BOOLEAN, JSONB, BOOLEAN, BOOLEAN) IS
'Atomically updates a customer settlement record and replaces its credit/opening-balance allocations in one serialized transaction.';

CREATE OR REPLACE FUNCTION public.delete_reseller_payment_safe(
    p_payment_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID;
    v_customer_id UUID;
    v_workspace_id UUID;
BEGIN
    v_caller_id := auth.uid();
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF v_caller_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
            RAISE EXCEPTION 'Authentication required to delete customer payment';
        END IF;
    END IF;

    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'Payment ID is required';
    END IF;

    SELECT customer_id, workspace_id
    INTO v_customer_id, v_workspace_id
    FROM public.reseller_payments
    WHERE id = p_payment_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment % does not exist', p_payment_id;
    END IF;

    IF v_workspace_id IS NULL THEN
        RAISE EXCEPTION 'Payment % has no assigned workspace', p_payment_id;
    END IF;

    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        IF public.has_workspace_access(v_workspace_id) IS NOT TRUE THEN
            RAISE EXCEPTION 'Access denied: You do not have permission to delete payments for workspace %', v_workspace_id;
        END IF;
    END IF;

    -- Acquire canonical locks: reseller_customers -> reseller_payments -> affected customer_credits
    PERFORM id
    FROM public.reseller_customers
    WHERE id = v_customer_id
    FOR UPDATE;

    PERFORM id
    FROM public.reseller_payments
    WHERE id = p_payment_id
    FOR UPDATE;

    PERFORM id
    FROM public.customer_credits
    WHERE id IN (
        SELECT credit_id
        FROM public.customer_payment_allocations
        WHERE payment_id = p_payment_id AND credit_id IS NOT NULL
    )
    ORDER BY id
    FOR UPDATE;

    DELETE FROM public.reseller_payments
    WHERE id = p_payment_id;
END;
$$;

ALTER FUNCTION public.delete_reseller_payment_safe(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_reseller_payment_safe(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_reseller_payment_safe(UUID) TO authenticated, service_role;

COMMENT ON FUNCTION public.delete_reseller_payment_safe(UUID) IS
'Deletes a customer payment under canonical customer -> payment -> credit row locks to prevent concurrent allocation race conditions.';

NOTIFY pgrst, 'reload schema';
