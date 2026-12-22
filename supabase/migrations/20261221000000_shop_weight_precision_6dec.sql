-- ============================================================================
-- SHOP MANAGEMENT: 6-DECIMAL WEIGHT/QUANTITY PRECISION FOR EXACT MONEY BILLING
-- ============================================================================
-- Forward-only migration widening Shop quantity & stock columns from
-- NUMERIC(12,4) to NUMERIC(18,6) and updating atomic Shop RPC local variables
-- so weight derived from rupee entry (e.g. ₹20 / ₹680 = 0.029412 Kg,
-- ₹50 / ₹680 = 0.073529 Kg, ₹70 / ₹680 = 0.102941 Kg) bills exact ₹20.00,
-- ₹50.00, ₹70.00 inside ROUND(v_qty * v_sell_price, 2) with zero paise drift
-- and exact inventory deduction/restoration.
--
-- Safety invariants preserved:
--   - Shop inventory stays strictly isolated from public.products.stock_quantity,
--     Wholesale tables, and Personal Ledger.
--   - All SECURITY DEFINER search_path, row locks, RLS, and EXECUTE grants
--     remain unchanged.
-- ============================================================================

-- 1. Widen Shop quantity & inventory columns (lossless widening, zero table drop)
ALTER TABLE public.shop_inventory
    ALTER COLUMN quantity_on_hand TYPE NUMERIC(18,6),
    ALTER COLUMN low_stock_threshold TYPE NUMERIC(18,6);

ALTER TABLE public.shop_purchase_items
    ALTER COLUMN quantity TYPE NUMERIC(18,6);

ALTER TABLE public.shop_sale_items
    ALTER COLUMN quantity TYPE NUMERIC(18,6);

-- 2. Update internal delta helper variable precision to NUMERIC(18,6)
CREATE OR REPLACE FUNCTION public.shop_apply_inventory_delta(
    p_workspace_id UUID,
    p_product_id UUID,
    p_qty_delta NUMERIC,
    p_weighted_cost_in NUMERIC DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_inv public.shop_inventory%ROWTYPE;
    v_prod_name TEXT;
    v_new_qty NUMERIC(18,6);
    v_new_cost NUMERIC(12,2);
BEGIN
    IF p_qty_delta = 0 AND p_weighted_cost_in IS NULL THEN
        RETURN;
    END IF;

    SELECT name INTO v_prod_name FROM public.products WHERE id = p_product_id;

    IF p_qty_delta >= 0 THEN
        INSERT INTO public.shop_inventory (
            workspace_id,
            product_id,
            quantity_on_hand,
            cost_price
        ) VALUES (
            p_workspace_id,
            p_product_id,
            0,
            GREATEST(0, COALESCE(p_weighted_cost_in, 0))
        )
        ON CONFLICT (workspace_id, product_id) DO NOTHING;
    END IF;

    SELECT * INTO v_inv
    FROM public.shop_inventory
    WHERE workspace_id = p_workspace_id AND product_id = p_product_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Insufficient Shop stock for "%": available 0, requested %.',
            COALESCE(v_prod_name, p_product_id::TEXT), ABS(p_qty_delta);
    END IF;

    v_new_qty := v_inv.quantity_on_hand + p_qty_delta;
    IF v_new_qty < 0 THEN
        RAISE EXCEPTION 'Insufficient Shop stock for "%": available %, required %.',
            COALESCE(v_prod_name, p_product_id::TEXT), v_inv.quantity_on_hand, ABS(p_qty_delta);
    END IF;

    v_new_cost := v_inv.cost_price;
    IF p_qty_delta > 0 AND p_weighted_cost_in IS NOT NULL AND p_weighted_cost_in >= 0 AND v_new_qty > 0 THEN
        v_new_cost := ROUND(
            ((v_inv.quantity_on_hand * v_inv.cost_price) + (p_qty_delta * p_weighted_cost_in)) / v_new_qty,
            2
        );
    END IF;

    UPDATE public.shop_inventory
    SET quantity_on_hand = v_new_qty,
        cost_price = v_new_cost,
        updated_at = NOW()
    WHERE id = v_inv.id;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_apply_inventory_delta(UUID, UUID, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_apply_inventory_delta(UUID, UUID, NUMERIC, NUMERIC) TO service_role;

-- 3. Update atomic shop_save_purchase local quantity variables to NUMERIC(18,6)
CREATE OR REPLACE FUNCTION public.shop_save_purchase(
    p_workspace_id UUID,
    p_purchase_id UUID DEFAULT NULL,
    p_dealer_id UUID DEFAULT NULL,
    p_purchase_date DATE DEFAULT CURRENT_DATE,
    p_status TEXT DEFAULT 'RECEIVED',
    p_amount_paid NUMERIC DEFAULT 0,
    p_payment_method TEXT DEFAULT 'CASH',
    p_reference TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_items JSONB DEFAULT '[]'::jsonb,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_purchase_id UUID;
    v_old_status TEXT;
    v_status TEXT := UPPER(COALESCE(NULLIF(TRIM(p_status), ''), 'RECEIVED'));
    v_payment_method TEXT := UPPER(COALESCE(NULLIF(TRIM(p_payment_method), ''), 'CASH'));
    v_idem_key TEXT := NULLIF(TRIM(p_idempotency_key), '');
    v_paid NUMERIC(12,2) := ROUND(COALESCE(p_amount_paid, 0), 2);
    v_total NUMERIC(12,2) := 0;
    v_linked_paid NUMERIC(12,2) := 0;
    v_item JSONB;
    v_prod_id UUID;
    v_qty NUMERIC(18,6);
    v_cost NUMERIC(12,2);
    v_line_total NUMERIC(12,2);
    v_old_map JSONB := '{}'::jsonb;
    v_new_map JSONB := '{}'::jsonb;
    v_new_val_map JSONB := '{}'::jsonb;
    v_pid_rec RECORD;
    v_old_qty NUMERIC(18,6);
    v_new_qty NUMERIC(18,6);
    v_new_val NUMERIC(12,2);
    v_net_delta NUMERIC(18,6);
    v_inv public.shop_inventory%ROWTYPE;
    v_base_qty NUMERIC(18,6);
    v_final_qty NUMERIC(18,6);
    v_next_cost NUMERIC(12,2);
    v_prod_name TEXT;
    v_prev_skip TEXT := COALESCE(pg_catalog.current_setting('app.shop_skip_stock_trigger', true), '0');
BEGIN
    IF NOT public.can_write_shop_workspace(p_workspace_id) THEN
        RAISE EXCEPTION 'Unauthorized: active Business workspace & shop_management write role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_purchase_id IS NULL AND v_idem_key IS NOT NULL THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtext(p_workspace_id::TEXT || '|shop_pur'),
            pg_catalog.hashtext(v_idem_key)
        );
        SELECT id INTO v_purchase_id
        FROM public.shop_purchases
        WHERE workspace_id = p_workspace_id
          AND idempotency_key = v_idem_key;
        IF FOUND THEN
            RETURN v_purchase_id;
        END IF;
    END IF;

    IF p_dealer_id IS NULL THEN
        RAISE EXCEPTION 'Supplier is required.' USING ERRCODE = '22004';
    END IF;

    IF v_status NOT IN ('PENDING', 'RECEIVED') THEN
        RAISE EXCEPTION 'Purchase save status must be PENDING or RECEIVED.' USING ERRCODE = '22023';
    END IF;

    IF v_paid < 0 THEN
        RAISE EXCEPTION 'Amount paid cannot be negative.' USING ERRCODE = '22003';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'At least one product line is required.' USING ERRCODE = '22004';
    END IF;

    -- Validate all line items and compute server-authoritative total
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_prod_id := NULLIF(TRIM(v_item->>'product_id'), '')::UUID;
        v_qty := (v_item->>'quantity')::NUMERIC;
        v_cost := (v_item->>'unit_cost')::NUMERIC;

        IF v_prod_id IS NULL THEN
            RAISE EXCEPTION 'Every purchase line requires a product.' USING ERRCODE = '22004';
        END IF;
        IF v_qty IS NULL OR v_qty <= 0 THEN
            RAISE EXCEPTION 'Quantity must be greater than zero.' USING ERRCODE = '22003';
        END IF;
        IF v_cost IS NULL OR v_cost < 0 THEN
            RAISE EXCEPTION 'Unit cost must be zero or positive.' USING ERRCODE = '22003';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.products WHERE id = v_prod_id AND workspace_id = p_workspace_id
        ) THEN
            RAISE EXCEPTION 'Product % not found in workspace.', v_prod_id USING ERRCODE = '42501';
        END IF;

        v_line_total := ROUND(v_qty * v_cost, 2);
        v_total := v_total + v_line_total;

        IF v_status = 'RECEIVED' THEN
            v_new_map := jsonb_set(
                v_new_map,
                ARRAY[v_prod_id::TEXT],
                to_jsonb(COALESCE((v_new_map->>v_prod_id::TEXT)::NUMERIC, 0) + v_qty)
            );
            v_new_val_map := jsonb_set(
                v_new_val_map,
                ARRAY[v_prod_id::TEXT],
                to_jsonb(COALESCE((v_new_val_map->>v_prod_id::TEXT)::NUMERIC, 0) + v_line_total)
            );
        END IF;
    END LOOP;

    IF v_paid > v_total THEN
        RAISE EXCEPTION 'Amount paid (%) cannot exceed purchase total (%).', v_paid, v_total USING ERRCODE = '22003';
    END IF;

    PERFORM set_config('app.shop_skip_stock_trigger', '1', true);

    IF p_purchase_id IS NOT NULL THEN
        SELECT status INTO v_old_status
        FROM public.shop_purchases
        WHERE id = p_purchase_id AND workspace_id = p_workspace_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Shop purchase % not found in workspace.', p_purchase_id USING ERRCODE = 'P0002';
        END IF;
        IF v_old_status = 'CANCELLED' THEN
            RAISE EXCEPTION 'Cancelled purchase cannot be edited.';
        END IF;

        SELECT COALESCE(SUM(amount), 0) INTO v_linked_paid
        FROM public.shop_records
        WHERE purchase_id = p_purchase_id AND record_type = 'SUPPLIER_PAYMENT' AND status = 'ACTIVE';

        IF (v_paid + v_linked_paid) > (v_total + 0.01) THEN
            RAISE EXCEPTION 'Purchase total (%) cannot be less than total payments recorded (%).',
                v_total, (v_paid + v_linked_paid);
        END IF;

        IF v_old_status = 'RECEIVED' THEN
            FOR v_pid_rec IN
                SELECT product_id, SUM(quantity) AS qty
                FROM public.shop_purchase_items
                WHERE purchase_id = p_purchase_id
                GROUP BY product_id
            LOOP
                v_old_map := jsonb_set(v_old_map, ARRAY[v_pid_rec.product_id::TEXT], to_jsonb(v_pid_rec.qty));
            END LOOP;
        END IF;

        UPDATE public.shop_purchases
        SET dealer_id = p_dealer_id,
            purchase_date = COALESCE(p_purchase_date, CURRENT_DATE),
            status = v_status,
            total_amount = v_total,
            amount_paid = v_paid,
            payment_method = v_payment_method,
            reference = NULLIF(TRIM(p_reference), ''),
            notes = NULLIF(TRIM(p_notes), '')
        WHERE id = p_purchase_id;

        DELETE FROM public.shop_purchase_items WHERE purchase_id = p_purchase_id;
        v_purchase_id := p_purchase_id;
    ELSE
        INSERT INTO public.shop_purchases (
            workspace_id,
            dealer_id,
            purchase_date,
            status,
            total_amount,
            amount_paid,
            payment_method,
            reference,
            notes,
            idempotency_key
        ) VALUES (
            p_workspace_id,
            p_dealer_id,
            COALESCE(p_purchase_date, CURRENT_DATE),
            v_status,
            v_total,
            v_paid,
            v_payment_method,
            NULLIF(TRIM(p_reference), ''),
            NULLIF(TRIM(p_notes), ''),
            v_idem_key
        )
        RETURNING id INTO v_purchase_id;
    END IF;

    -- Insert new lines
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_prod_id := (v_item->>'product_id')::UUID;
        v_qty := (v_item->>'quantity')::NUMERIC;
        v_cost := (v_item->>'unit_cost')::NUMERIC;
        v_line_total := ROUND(v_qty * v_cost, 2);

        INSERT INTO public.shop_purchase_items (
            workspace_id,
            purchase_id,
            product_id,
            quantity,
            unit_cost,
            line_total,
            notes
        ) VALUES (
            p_workspace_id,
            v_purchase_id,
            v_prod_id,
            v_qty,
            v_cost,
            v_line_total,
            NULLIF(TRIM(v_item->>'notes'), '')
        );
    END LOOP;

    -- Apply atomic net inventory reversal + update in sorted product order
    FOR v_pid_rec IN
        SELECT key::UUID AS product_id
        FROM (
            SELECT key FROM jsonb_each(v_old_map)
            UNION
            SELECT key FROM jsonb_each(v_new_map)
        ) u
        ORDER BY key::UUID
    LOOP
        v_old_qty := COALESCE((v_old_map->>v_pid_rec.product_id::TEXT)::NUMERIC, 0);
        v_new_qty := COALESCE((v_new_map->>v_pid_rec.product_id::TEXT)::NUMERIC, 0);
        v_new_val := COALESCE((v_new_val_map->>v_pid_rec.product_id::TEXT)::NUMERIC, 0);
        v_net_delta := v_new_qty - v_old_qty;

        IF v_net_delta >= 0 AND v_new_qty > 0 THEN
            INSERT INTO public.shop_inventory (workspace_id, product_id, quantity_on_hand, cost_price)
            VALUES (
                p_workspace_id,
                v_pid_rec.product_id,
                0,
                ROUND(v_new_val / v_new_qty, 2)
            )
            ON CONFLICT (workspace_id, product_id) DO NOTHING;
        END IF;

        SELECT * INTO v_inv
        FROM public.shop_inventory
        WHERE workspace_id = p_workspace_id AND product_id = v_pid_rec.product_id
        FOR UPDATE;

        SELECT name INTO v_prod_name FROM public.products WHERE id = v_pid_rec.product_id;

        IF NOT FOUND THEN
            IF v_net_delta < 0 THEN
                RAISE EXCEPTION 'Insufficient Shop stock for "%".', COALESCE(v_prod_name, v_pid_rec.product_id::TEXT);
            END IF;
        ELSE
            v_final_qty := v_inv.quantity_on_hand + v_net_delta;
            IF v_final_qty < 0 THEN
                RAISE EXCEPTION 'Cannot save purchase edit: Shop stock for "%" would drop below zero (available %, adjustment %).',
                    COALESCE(v_prod_name, v_pid_rec.product_id::TEXT), v_inv.quantity_on_hand, v_net_delta;
            END IF;

            v_next_cost := v_inv.cost_price;
            IF v_new_qty > 0 AND v_final_qty > 0 THEN
                IF v_inv.quantity_on_hand >= v_old_qty THEN
                    v_base_qty := v_inv.quantity_on_hand - v_old_qty;
                    v_next_cost := ROUND(
                        ((v_base_qty * v_inv.cost_price) + v_new_val) / GREATEST(v_base_qty + v_new_qty, 0.000001),
                        2
                    );
                ELSIF v_net_delta > 0 THEN
                    v_next_cost := ROUND(
                        ((v_inv.quantity_on_hand * v_inv.cost_price) + (v_net_delta * ROUND(v_new_val / v_new_qty, 2))) / v_final_qty,
                        2
                    );
                END IF;
            END IF;

            UPDATE public.shop_inventory
            SET quantity_on_hand = v_final_qty,
                cost_price = v_next_cost,
                updated_at = NOW()
            WHERE id = v_inv.id;
        END IF;
    END LOOP;

    PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', v_prev_skip, true);
    RETURN v_purchase_id;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_save_purchase(UUID, UUID, UUID, DATE, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_save_purchase(UUID, UUID, UUID, DATE, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB, TEXT) TO authenticated, service_role;

-- 4. Update atomic shop_save_sale local quantity variables to NUMERIC(18,6)
CREATE OR REPLACE FUNCTION public.shop_save_sale(
    p_workspace_id UUID,
    p_sale_id UUID DEFAULT NULL,
    p_sale_type TEXT DEFAULT 'RETAIL',
    p_customer_id UUID DEFAULT NULL,
    p_sale_date DATE DEFAULT CURRENT_DATE,
    p_amount_paid NUMERIC DEFAULT 0,
    p_payment_method TEXT DEFAULT 'CASH',
    p_notes TEXT DEFAULT NULL,
    p_items JSONB DEFAULT '[]'::jsonb,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_sale_id UUID;
    v_old_status TEXT;
    v_sale_type TEXT := UPPER(COALESCE(NULLIF(TRIM(p_sale_type), ''), 'RETAIL'));
    v_payment_method TEXT := UPPER(COALESCE(NULLIF(TRIM(p_payment_method), ''), 'CASH'));
    v_idem_key TEXT := NULLIF(TRIM(p_idempotency_key), '');
    v_paid NUMERIC(12,2) := ROUND(COALESCE(p_amount_paid, 0), 2);
    v_total NUMERIC(12,2) := 0;
    v_total_cost NUMERIC(12,2) := 0;
    v_linked_paid NUMERIC(12,2) := 0;
    v_item JSONB;
    v_prod_id UUID;
    v_qty NUMERIC(18,6);
    v_sell_price NUMERIC(12,2);
    v_unit_cost NUMERIC(12,2);
    v_line_total NUMERIC(12,2);
    v_old_qty_map JSONB := '{}'::jsonb;
    v_old_cost_map JSONB := '{}'::jsonb;
    v_new_qty_map JSONB := '{}'::jsonb;
    v_pid_rec RECORD;
    v_old_qty NUMERIC(18,6);
    v_new_qty NUMERIC(18,6);
    v_net_inv_delta NUMERIC(18,6);
    v_inv public.shop_inventory%ROWTYPE;
    v_prod RECORD;
    v_resolved_lines JSONB := '[]'::jsonb;
    v_prev_skip TEXT := COALESCE(pg_catalog.current_setting('app.shop_skip_stock_trigger', true), '0');
BEGIN
    IF NOT public.can_write_shop_workspace(p_workspace_id) THEN
        RAISE EXCEPTION 'Unauthorized: active Business workspace & shop_management write role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_sale_id IS NULL AND v_idem_key IS NOT NULL THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtext(p_workspace_id::TEXT || '|shop_sale'),
            pg_catalog.hashtext(v_idem_key)
        );
        SELECT id INTO v_sale_id
        FROM public.shop_sales
        WHERE workspace_id = p_workspace_id
          AND idempotency_key = v_idem_key;
        IF FOUND THEN
            RETURN v_sale_id;
        END IF;
    END IF;

    IF v_sale_type NOT IN ('RETAIL', 'WHOLESALE') THEN
        RAISE EXCEPTION 'sale_type must be RETAIL or WHOLESALE.' USING ERRCODE = '22023';
    END IF;

    IF v_paid < 0 THEN
        RAISE EXCEPTION 'Amount paid cannot be negative.' USING ERRCODE = '22003';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'At least one product line is required.' USING ERRCODE = '22004';
    END IF;

    IF p_sale_id IS NOT NULL THEN
        SELECT status INTO v_old_status
        FROM public.shop_sales
        WHERE id = p_sale_id AND workspace_id = p_workspace_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Shop sale % not found in workspace.', p_sale_id USING ERRCODE = 'P0002';
        END IF;
        IF v_old_status = 'CANCELLED' THEN
            RAISE EXCEPTION 'Cancelled sale cannot be edited.';
        END IF;

        IF v_old_status = 'COMPLETED' THEN
            FOR v_pid_rec IN
                SELECT product_id,
                       SUM(quantity) AS qty,
                       ROUND(SUM(quantity * unit_cost) / NULLIF(SUM(quantity), 0), 2) AS hist_cost
                FROM public.shop_sale_items
                WHERE sale_id = p_sale_id
                GROUP BY product_id
            LOOP
                v_old_qty_map := jsonb_set(v_old_qty_map, ARRAY[v_pid_rec.product_id::TEXT], to_jsonb(v_pid_rec.qty));
                IF v_pid_rec.hist_cost IS NOT NULL THEN
                    v_old_cost_map := jsonb_set(v_old_cost_map, ARRAY[v_pid_rec.product_id::TEXT], to_jsonb(v_pid_rec.hist_cost));
                END IF;
            END LOOP;
        END IF;
    END IF;

    -- Validate line inputs first and collect target product quantities
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_prod_id := NULLIF(TRIM(v_item->>'product_id'), '')::UUID;
        v_qty := (v_item->>'quantity')::NUMERIC;
        v_sell_price := (v_item->>'selling_price')::NUMERIC;

        IF v_prod_id IS NULL THEN
            RAISE EXCEPTION 'Every sale line requires a product.' USING ERRCODE = '22004';
        END IF;
        IF v_qty IS NULL OR v_qty <= 0 THEN
            RAISE EXCEPTION 'Quantity must be greater than zero.' USING ERRCODE = '22003';
        END IF;
        IF v_sell_price IS NULL OR v_sell_price < 0 THEN
            RAISE EXCEPTION 'Selling price must be zero or positive.' USING ERRCODE = '22003';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.products WHERE id = v_prod_id AND workspace_id = p_workspace_id
        ) THEN
            RAISE EXCEPTION 'Product % not found in workspace.', v_prod_id USING ERRCODE = '42501';
        END IF;

        v_new_qty_map := jsonb_set(
            v_new_qty_map,
            ARRAY[v_prod_id::TEXT],
            to_jsonb(COALESCE((v_new_qty_map->>v_prod_id::TEXT)::NUMERIC, 0) + v_qty)
        );
    END LOOP;

    -- Acquire deterministic inventory row locks BEFORE reading weighted cost snapshots
    FOR v_pid_rec IN
        SELECT key::UUID AS product_id
        FROM (
            SELECT key FROM jsonb_each(v_old_qty_map)
            UNION
            SELECT key FROM jsonb_each(v_new_qty_map)
        ) u
        ORDER BY key::UUID
    LOOP
        PERFORM 1
        FROM public.shop_inventory
        WHERE workspace_id = p_workspace_id AND product_id = v_pid_rec.product_id
        FOR UPDATE;
    END LOOP;

    -- Resolve line costs (preserving prior historical cost on edits, or snapshotting locked current cost) and totals
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_prod_id := NULLIF(TRIM(v_item->>'product_id'), '')::UUID;
        v_qty := (v_item->>'quantity')::NUMERIC;
        v_sell_price := (v_item->>'selling_price')::NUMERIC;

        SELECT id, name, buying_cost INTO v_prod
        FROM public.products
        WHERE id = v_prod_id AND workspace_id = p_workspace_id;

        v_unit_cost := NULL;
        SELECT cost_price INTO v_unit_cost
        FROM public.shop_inventory
        WHERE workspace_id = p_workspace_id AND product_id = v_prod_id;

        IF v_item ? 'unit_cost' AND NULLIF(TRIM(v_item->>'unit_cost'), '') IS NOT NULL THEN
            v_unit_cost := (v_item->>'unit_cost')::NUMERIC;
        ELSIF v_old_cost_map ? v_prod_id::TEXT THEN
            v_unit_cost := (v_old_cost_map->>v_prod_id::TEXT)::NUMERIC;
        ELSE
            v_unit_cost := COALESCE(v_unit_cost, v_prod.buying_cost, 0);
        END IF;

        IF v_unit_cost < 0 THEN
            RAISE EXCEPTION 'Unit cost cannot be negative.' USING ERRCODE = '22003';
        END IF;

        v_line_total := ROUND(v_qty * v_sell_price, 2);
        v_total := v_total + v_line_total;
        v_total_cost := v_total_cost + ROUND(v_qty * v_unit_cost, 2);

        v_resolved_lines := v_resolved_lines || jsonb_build_array(
            jsonb_build_object(
                'product_id', v_prod_id,
                'quantity', v_qty,
                'unit_cost', v_unit_cost,
                'selling_price', v_sell_price,
                'line_total', v_line_total,
                'notes', NULLIF(TRIM(v_item->>'notes'), '')
            )
        );
    END LOOP;

    IF v_paid > v_total THEN
        RAISE EXCEPTION 'Amount paid (%) cannot exceed sale total (%).', v_paid, v_total USING ERRCODE = '22003';
    END IF;

    IF (v_total - v_paid) > 0 AND p_customer_id IS NULL THEN
        RAISE EXCEPTION 'Select a Shop customer for partial or credit sales.' USING ERRCODE = '22004';
    END IF;

    IF p_sale_id IS NOT NULL THEN
        SELECT COALESCE(SUM(amount), 0) INTO v_linked_paid
        FROM public.shop_records
        WHERE sale_id = p_sale_id AND record_type = 'CUSTOMER_PAYMENT' AND status = 'ACTIVE';

        IF (v_paid + v_linked_paid) > (v_total + 0.01) THEN
            RAISE EXCEPTION 'Sale total (%) cannot be less than total payments received (%).',
                v_total, (v_paid + v_linked_paid);
        END IF;
    END IF;

    -- Lock affected inventory in deterministic product order, reverse previous effect & apply updated deduction
    FOR v_pid_rec IN
        SELECT key::UUID AS product_id
        FROM (
            SELECT key FROM jsonb_each(v_old_qty_map)
            UNION
            SELECT key FROM jsonb_each(v_new_qty_map)
        ) u
        ORDER BY key::UUID
    LOOP
        v_old_qty := COALESCE((v_old_qty_map->>v_pid_rec.product_id::TEXT)::NUMERIC, 0);
        v_new_qty := COALESCE((v_new_qty_map->>v_pid_rec.product_id::TEXT)::NUMERIC, 0);
        v_net_inv_delta := v_old_qty - v_new_qty;

        SELECT name INTO v_prod FROM public.products WHERE id = v_pid_rec.product_id;

        SELECT * INTO v_inv
        FROM public.shop_inventory
        WHERE workspace_id = p_workspace_id AND product_id = v_pid_rec.product_id
        FOR UPDATE;

        IF NOT FOUND THEN
            IF v_net_inv_delta < 0 THEN
                RAISE EXCEPTION 'No Shop stock available for "%". Record a Shop purchase or initial inventory first.',
                    COALESCE(v_prod.name, v_pid_rec.product_id::TEXT);
            END IF;
        ELSE
            IF (v_inv.quantity_on_hand + v_net_inv_delta) < 0 THEN
                RAISE EXCEPTION 'Insufficient Shop stock for "%": available %, required additional %.',
                    COALESCE(v_prod.name, v_pid_rec.product_id::TEXT),
                    v_inv.quantity_on_hand,
                    ABS(v_net_inv_delta);
            END IF;

            UPDATE public.shop_inventory
            SET quantity_on_hand = v_inv.quantity_on_hand + v_net_inv_delta,
                updated_at = NOW()
            WHERE id = v_inv.id;
        END IF;
    END LOOP;

    IF p_sale_id IS NOT NULL THEN
        PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', '1', true);

        UPDATE public.shop_sales
        SET sale_type = v_sale_type,
            customer_id = p_customer_id,
            sale_date = COALESCE(p_sale_date, CURRENT_DATE),
            total_amount = v_total,
            total_cost = v_total_cost,
            amount_paid = v_paid,
            payment_method = v_payment_method,
            notes = NULLIF(TRIM(p_notes), '')
        WHERE id = p_sale_id;

        DELETE FROM public.shop_sale_items WHERE sale_id = p_sale_id;
        v_sale_id := p_sale_id;
    ELSE
        PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', '1', true);

        INSERT INTO public.shop_sales (
            workspace_id,
            sale_type,
            customer_id,
            sale_date,
            status,
            total_amount,
            total_cost,
            amount_paid,
            payment_method,
            notes,
            idempotency_key
        ) VALUES (
            p_workspace_id,
            v_sale_type,
            p_customer_id,
            COALESCE(p_sale_date, CURRENT_DATE),
            'COMPLETED',
            v_total,
            v_total_cost,
            v_paid,
            v_payment_method,
            NULLIF(TRIM(p_notes), ''),
            v_idem_key
        )
        RETURNING id INTO v_sale_id;
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(v_resolved_lines)
    LOOP
        INSERT INTO public.shop_sale_items (
            workspace_id,
            sale_id,
            product_id,
            quantity,
            unit_cost,
            selling_price,
            line_total,
            notes
        ) VALUES (
            p_workspace_id,
            v_sale_id,
            (v_item->>'product_id')::UUID,
            (v_item->>'quantity')::NUMERIC,
            (v_item->>'unit_cost')::NUMERIC,
            (v_item->>'selling_price')::NUMERIC,
            (v_item->>'line_total')::NUMERIC,
            NULLIF(v_item->>'notes', '')
        );
    END LOOP;

    PERFORM pg_catalog.set_config('app.shop_skip_stock_trigger', v_prev_skip, true);
    RETURN v_sale_id;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_save_sale(UUID, UUID, TEXT, UUID, DATE, NUMERIC, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shop_save_sale(UUID, UUID, TEXT, UUID, DATE, NUMERIC, TEXT, TEXT, JSONB, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
