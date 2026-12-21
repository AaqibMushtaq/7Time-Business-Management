-- ============================================================================
-- SHOP MANAGEMENT: SAFE PERMANENT DELETE ENTRY RPCS
-- ============================================================================
-- Forward-only migration adding atomic SECURITY DEFINER delete RPCs for:
--   1) shop_delete_sale(workspace_id, sale_id)
--   2) shop_delete_purchase(workspace_id, purchase_id)
--   3) shop_delete_expense(workspace_id, expense_id)
--   4) shop_delete_record(workspace_id, record_id)
--
-- Safety invariants preserved:
--   - Direct table DELETEs remain guarded against deleting active/received/
--     completed financial rows unless called inside an internal RPC tx
--     (`app.shop_internal_delete = 'on'`).
--   - Shop inventory stays strictly isolated from `public.products.stock_quantity`,
--     Wholesale tables, and Personal Ledger.
--   - Every RPC enforces `has_module_access('shop_management')` and
--     `can_write_shop_workspace(p_workspace_id)` (blocks VIEWER, inactive
--     users, PERSONAL workspaces, and cross-workspace callers).
-- ============================================================================

-- 1. Update delete guards to allow ONLY transaction-scoped RPC internal delete
CREATE OR REPLACE FUNCTION public.shop_guard_purchase_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_linked_paid NUMERIC := 0;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF COALESCE(pg_catalog.current_setting('app.shop_internal_delete', true), '') = 'on' THEN
            RETURN OLD;
        END IF;
        IF OLD.status = 'RECEIVED' THEN
            RAISE EXCEPTION 'Cannot delete a received purchase directly. Cancel it first so Shop stock is reversed safely.';
        END IF;
        IF EXISTS (
            SELECT 1 FROM public.shop_records
            WHERE purchase_id = OLD.id AND status = 'ACTIVE'
        ) THEN
            RAISE EXCEPTION 'Cannot delete purchase with active payment records. Cancel linked payment records first.';
        END IF;
        RETURN OLD;
    END IF;

    -- BEFORE UPDATE
    IF OLD.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'Cancelled purchase cannot be modified or reopened.';
    END IF;

    IF NEW.status = 'CANCELLED' THEN
        IF EXISTS (
            SELECT 1 FROM public.shop_records
            WHERE purchase_id = OLD.id AND status = 'ACTIVE'
        ) THEN
            RAISE EXCEPTION 'Cannot cancel purchase with active linked supplier payment records. Cancel linked payment records first.';
        END IF;
        NEW.cancelled_at := COALESCE(NEW.cancelled_at, NOW());
    END IF;

    IF NEW.dealer_id IS DISTINCT FROM OLD.dealer_id AND EXISTS (
        SELECT 1 FROM public.shop_records
        WHERE purchase_id = OLD.id AND status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'Cannot change supplier while active linked supplier payment records exist.';
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_linked_paid
    FROM public.shop_records
    WHERE purchase_id = OLD.id AND record_type = 'SUPPLIER_PAYMENT' AND status = 'ACTIVE';

    IF (NEW.amount_paid + v_linked_paid) > (NEW.total_amount + 0.01) THEN
        RAISE EXCEPTION 'Purchase total (%) cannot be less than already paid amount (%).',
            NEW.total_amount, (NEW.amount_paid + v_linked_paid);
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_guard_purchase_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_guard_purchase_change() TO service_role;

CREATE OR REPLACE FUNCTION public.shop_guard_sale_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_linked_paid NUMERIC := 0;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF COALESCE(pg_catalog.current_setting('app.shop_internal_delete', true), '') = 'on' THEN
            RETURN OLD;
        END IF;
        IF OLD.status = 'COMPLETED' THEN
            RAISE EXCEPTION 'Cannot delete a completed sale directly. Cancel it first so Shop stock is restored safely.';
        END IF;
        IF EXISTS (
            SELECT 1 FROM public.shop_records
            WHERE sale_id = OLD.id AND status = 'ACTIVE'
        ) THEN
            RAISE EXCEPTION 'Cannot delete sale with active customer payment records. Cancel linked payment records first.';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'Cancelled sale cannot be modified or reopened.';
    END IF;

    IF NEW.status = 'CANCELLED' THEN
        IF EXISTS (
            SELECT 1 FROM public.shop_records
            WHERE sale_id = OLD.id AND status = 'ACTIVE'
        ) THEN
            RAISE EXCEPTION 'Cannot cancel sale with active linked customer payment records. Cancel linked payment records first.';
        END IF;
        NEW.cancelled_at := COALESCE(NEW.cancelled_at, NOW());
    END IF;

    IF NEW.customer_id IS DISTINCT FROM OLD.customer_id AND EXISTS (
        SELECT 1 FROM public.shop_records
        WHERE sale_id = OLD.id AND status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'Cannot change customer while active linked customer payment records exist.';
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_linked_paid
    FROM public.shop_records
    WHERE sale_id = OLD.id AND record_type = 'CUSTOMER_PAYMENT' AND status = 'ACTIVE';

    IF (NEW.amount_paid + v_linked_paid) > (NEW.total_amount + 0.01) THEN
        RAISE EXCEPTION 'Sale total (%) cannot be less than already received payments (%).',
            NEW.total_amount, (NEW.amount_paid + v_linked_paid);
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_guard_sale_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_guard_sale_change() TO service_role;

CREATE OR REPLACE FUNCTION public.shop_guard_record_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF COALESCE(pg_catalog.current_setting('app.shop_internal_delete', true), '') = 'on' THEN
        RETURN OLD;
    END IF;
    IF OLD.status = 'ACTIVE' AND OLD.record_type <> 'NOTE' THEN
        RAISE EXCEPTION 'Active financial records cannot be deleted directly. Mark as CANCELLED to preserve audit history.';
    END IF;
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_guard_record_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_guard_record_delete() TO service_role;

CREATE OR REPLACE FUNCTION public.shop_guard_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_parent_status TEXT;
BEGIN
    IF COALESCE(pg_catalog.current_setting('app.shop_internal_delete', true), '') = 'on' THEN
        RETURN OLD;
    END IF;
    IF TG_TABLE_NAME = 'shop_purchase_items' THEN
        SELECT status INTO v_parent_status FROM public.shop_purchases WHERE id = OLD.purchase_id;
        IF v_parent_status = 'CANCELLED' THEN
            RAISE EXCEPTION 'Cannot delete line items from a cancelled purchase.' USING ERRCODE = '42501';
        END IF;
    ELSIF TG_TABLE_NAME = 'shop_sale_items' THEN
        SELECT status INTO v_parent_status FROM public.shop_sales WHERE id = OLD.sale_id;
        IF v_parent_status = 'CANCELLED' THEN
            RAISE EXCEPTION 'Cannot delete line items from a cancelled sale.' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_guard_item_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_guard_item_delete() TO service_role;

-- 2. Atomic RPC: Delete a Shop Sale (ACTIVE/COMPLETED or CANCELLED)
CREATE OR REPLACE FUNCTION public.shop_delete_sale(
    p_workspace_id UUID,
    p_sale_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_sale public.shop_sales%ROWTYPE;
    v_inv public.shop_inventory%ROWTYPE;
    v_line RECORD;
    v_prev_skip TEXT := COALESCE(pg_catalog.current_setting('app.shop_skip_stock_trigger', true), '0');
    v_prev_del TEXT := COALESCE(pg_catalog.current_setting('app.shop_internal_delete', true), '');
BEGIN
    IF p_workspace_id IS NULL
       OR NOT public.has_module_access('shop_management')
       OR NOT public.can_write_shop_workspace(p_workspace_id) THEN
        RAISE EXCEPTION 'Unauthorized: active Business workspace & shop_management write role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_sale_id IS NULL THEN
        RAISE EXCEPTION 'Sale ID is required.' USING ERRCODE = '22004';
    END IF;

    SELECT * INTO v_sale
    FROM public.shop_sales
    WHERE id = p_sale_id
      AND workspace_id = p_workspace_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sale not found in workspace.' USING ERRCODE = 'P0002';
    END IF;

    PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', '1', true);
    PERFORM pg_catalog.set_config('app.shop_internal_delete', 'on', true);

    -- If COMPLETED (active), restore Shop stock deterministically before delete.
    -- If CANCELLED, stock was already restored when cancelled.
    IF v_sale.status = 'COMPLETED' THEN
        FOR v_line IN
            SELECT product_id, SUM(quantity) AS qty
            FROM public.shop_sale_items
            WHERE sale_id = p_sale_id
              AND workspace_id = p_workspace_id
            GROUP BY product_id
            ORDER BY product_id
        LOOP
            INSERT INTO public.shop_inventory (workspace_id, product_id, quantity_on_hand, cost_price)
            VALUES (p_workspace_id, v_line.product_id, 0, 0)
            ON CONFLICT (workspace_id, product_id) DO NOTHING;

            SELECT * INTO v_inv
            FROM public.shop_inventory
            WHERE workspace_id = p_workspace_id
              AND product_id = v_line.product_id
            FOR UPDATE;

            UPDATE public.shop_inventory
            SET quantity_on_hand = v_inv.quantity_on_hand + v_line.qty,
                updated_at = NOW()
            WHERE id = v_inv.id;
        END LOOP;
    END IF;

    -- Remove linked customer payment records (FK is ON DELETE RESTRICT)
    DELETE FROM public.shop_records
    WHERE workspace_id = p_workspace_id
      AND sale_id = p_sale_id;

    -- Remove child line items and header row
    DELETE FROM public.shop_sale_items
    WHERE workspace_id = p_workspace_id
      AND sale_id = p_sale_id;

    DELETE FROM public.shop_sales
    WHERE workspace_id = p_workspace_id
      AND id = p_sale_id;

    PERFORM pg_catalog.set_config('app.shop_internal_delete', v_prev_del, true);
    PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', v_prev_skip, true);

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_delete_sale(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_delete_sale(UUID, UUID) TO authenticated, service_role;

-- 3. Atomic RPC: Delete a Shop Purchase (RECEIVED, PENDING, or CANCELLED)
CREATE OR REPLACE FUNCTION public.shop_delete_purchase(
    p_workspace_id UUID,
    p_purchase_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_purchase public.shop_purchases%ROWTYPE;
    v_inv public.shop_inventory%ROWTYPE;
    v_line RECORD;
    v_prev_skip TEXT := COALESCE(pg_catalog.current_setting('app.shop_skip_stock_trigger', true), '0');
    v_prev_del TEXT := COALESCE(pg_catalog.current_setting('app.shop_internal_delete', true), '');
BEGIN
    IF p_workspace_id IS NULL
       OR NOT public.has_module_access('shop_management')
       OR NOT public.can_write_shop_workspace(p_workspace_id) THEN
        RAISE EXCEPTION 'Unauthorized: active Business workspace & shop_management write role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_purchase_id IS NULL THEN
        RAISE EXCEPTION 'Purchase ID is required.' USING ERRCODE = '22004';
    END IF;

    SELECT * INTO v_purchase
    FROM public.shop_purchases
    WHERE id = p_purchase_id
      AND workspace_id = p_workspace_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase not found in workspace.' USING ERRCODE = 'P0002';
    END IF;

    PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', '1', true);
    PERFORM pg_catalog.set_config('app.shop_internal_delete', 'on', true);

    -- If RECEIVED (active), verify & reverse Shop stock deterministically.
    -- Reject if reversing would drop Shop stock below zero.
    -- If CANCELLED or PENDING, stock was already reversed or never added.
    IF v_purchase.status = 'RECEIVED' THEN
        FOR v_line IN
            SELECT
                i.product_id,
                SUM(i.quantity) AS qty,
                COALESCE(p.name, i.product_id::TEXT) AS product_name
            FROM public.shop_purchase_items i
            LEFT JOIN public.products p ON p.id = i.product_id
            WHERE i.purchase_id = p_purchase_id
              AND i.workspace_id = p_workspace_id
            GROUP BY i.product_id, p.name
            ORDER BY i.product_id
        LOOP
            SELECT * INTO v_inv
            FROM public.shop_inventory
            WHERE workspace_id = p_workspace_id
              AND product_id = v_line.product_id
            FOR UPDATE;

            IF NOT FOUND OR (v_inv.quantity_on_hand - v_line.qty) < 0 THEN
                RAISE EXCEPTION 'Cannot delete received purchase: Shop stock for "%" would drop below zero (available %, purchase qty %). Some items were likely already sold.',
                    v_line.product_name,
                    COALESCE(v_inv.quantity_on_hand, 0),
                    v_line.qty
                    USING ERRCODE = '22003';
            END IF;

            UPDATE public.shop_inventory
            SET quantity_on_hand = v_inv.quantity_on_hand - v_line.qty,
                updated_at = NOW()
            WHERE id = v_inv.id;
        END LOOP;
    END IF;

    -- Remove linked supplier payment records (FK is ON DELETE RESTRICT)
    DELETE FROM public.shop_records
    WHERE workspace_id = p_workspace_id
      AND purchase_id = p_purchase_id;

    -- Remove child line items and header row
    DELETE FROM public.shop_purchase_items
    WHERE workspace_id = p_workspace_id
      AND purchase_id = p_purchase_id;

    DELETE FROM public.shop_purchases
    WHERE workspace_id = p_workspace_id
      AND id = p_purchase_id;

    PERFORM pg_catalog.set_config('app.shop_internal_delete', v_prev_del, true);
    PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', v_prev_skip, true);

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_delete_purchase(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_delete_purchase(UUID, UUID) TO authenticated, service_role;

-- 4. Atomic RPC: Delete a Shop Expense (ACTIVE or CANCELLED)
CREATE OR REPLACE FUNCTION public.shop_delete_expense(
    p_workspace_id UUID,
    p_expense_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_expense public.shop_expenses%ROWTYPE;
BEGIN
    IF p_workspace_id IS NULL
       OR NOT public.has_module_access('shop_management')
       OR NOT public.can_write_shop_workspace(p_workspace_id) THEN
        RAISE EXCEPTION 'Unauthorized: active Business workspace & shop_management write role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_expense_id IS NULL THEN
        RAISE EXCEPTION 'Expense ID is required.' USING ERRCODE = '22004';
    END IF;

    SELECT * INTO v_expense
    FROM public.shop_expenses
    WHERE id = p_expense_id
      AND workspace_id = p_workspace_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Expense not found in workspace.' USING ERRCODE = 'P0002';
    END IF;

    DELETE FROM public.shop_expenses
    WHERE workspace_id = p_workspace_id
      AND id = p_expense_id;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_delete_expense(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_delete_expense(UUID, UUID) TO authenticated, service_role;

-- 5. Atomic RPC: Delete a Shop Record (Partner capital, payout, note, or payment record)
CREATE OR REPLACE FUNCTION public.shop_delete_record(
    p_workspace_id UUID,
    p_record_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_record public.shop_records%ROWTYPE;
    v_prev_del TEXT := COALESCE(pg_catalog.current_setting('app.shop_internal_delete', true), '');
BEGIN
    IF p_workspace_id IS NULL
       OR NOT public.has_module_access('shop_management')
       OR NOT public.can_write_shop_workspace(p_workspace_id) THEN
        RAISE EXCEPTION 'Unauthorized: active Business workspace & shop_management write role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_record_id IS NULL THEN
        RAISE EXCEPTION 'Record ID is required.' USING ERRCODE = '22004';
    END IF;

    SELECT * INTO v_record
    FROM public.shop_records
    WHERE id = p_record_id
      AND workspace_id = p_workspace_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Record not found in workspace.' USING ERRCODE = 'P0002';
    END IF;

    PERFORM pg_catalog.set_config('app.shop_internal_delete', 'on', true);

    DELETE FROM public.shop_records
    WHERE workspace_id = p_workspace_id
      AND id = p_record_id;

    PERFORM pg_catalog.set_config('app.shop_internal_delete', v_prev_del, true);

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_delete_record(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_delete_record(UUID, UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
