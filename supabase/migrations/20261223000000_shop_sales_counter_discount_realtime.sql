-- ============================================================================
-- SHOP MANAGEMENT: PER-ITEM DISCOUNT, RETAIL-ONLY COUNTER ROLE & REALTIME
-- ============================================================================
-- Forward-only migration adding:
--   1. Per-item rupee discount (discount_amount) on shop_sale_items,
--      bill-level discount_total and created_by attribution on shop_sales.
--   2. Scoped shop_sales_counter module entitlement allowing assigned active
--      non-VIEWER staff to read stock/customers/retail sales and create NEW
--      RETAIL sales ONLY (strictly blocking WHOLESALE, edits, cancels,
--      deletes, purchases, and expenses at the DB/RPC level).
--   3. Updated shop_save_sale preserving 6-decimal NUMERIC(18,6) precision,
--      deterministic inventory locks, idempotency, and discount validation.
--   4. Supabase Realtime publication for all 7 core shop_* tables.
-- ============================================================================

-- 1. Discount & Attribution Columns
ALTER TABLE public.shop_sale_items
    ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0
    CHECK (discount_amount >= 0);

ALTER TABLE public.shop_sales
    ADD COLUMN IF NOT EXISTS discount_total NUMERIC(12,2) NOT NULL DEFAULT 0
    CHECK (discount_total >= 0);

ALTER TABLE public.shop_sales
    ADD COLUMN IF NOT EXISTS created_by UUID;

CREATE INDEX IF NOT EXISTS idx_shop_sales_created_by
    ON public.shop_sales(created_by);

-- 2. Register shop_sales_counter in module_catalog
INSERT INTO public.module_catalog (
    id,
    name,
    category,
    description,
    icon_name,
    default_route,
    sort_order,
    is_active
) VALUES (
    'shop_sales_counter',
    'Daily Retail Sales Counter',
    'BUSINESS',
    'Retail-only sales counter billing and live Retail sales history (no cost, profit, wholesale, or edit/delete access).',
    'ShoppingCart',
    '/shop/sales',
    95,
    true
)
ON CONFLICT (id) DO NOTHING;

-- 3. Retail Counter Write Helper (active non-VIEWER member in active BUSINESS workspace)
CREATE OR REPLACE FUNCTION public.can_write_retail_counter_workspace(p_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
BEGIN
    IF v_uid IS NULL OR p_workspace_id IS NULL THEN
        RETURN FALSE;
    END IF;

    IF public.can_write_shop_workspace(p_workspace_id) THEN
        RETURN TRUE;
    END IF;

    IF NOT public.has_workspace_access(p_workspace_id) THEN
        RETURN FALSE;
    END IF;

    IF NOT public.has_module_access('shop_sales_counter') THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.workspace_members wm
        JOIN public.workspaces w ON w.id = wm.workspace_id
        WHERE wm.workspace_id = p_workspace_id
          AND wm.user_id = v_uid
          AND wm.is_active = true
          AND w.is_active = true
          AND w.workspace_type = 'BUSINESS'
          AND wm.role IN ('OWNER', 'ADMIN', 'MEMBER')
    );
END;
$$;

REVOKE ALL ON FUNCTION public.can_write_retail_counter_workspace(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_retail_counter_workspace(UUID) TO authenticated, service_role;

-- 4. Scoped Read RLS Policies + Retail Customer Insert for shop_sales_counter
DROP POLICY IF EXISTS shop_inventory_select_policy ON public.shop_inventory;
CREATE POLICY shop_inventory_select_policy ON public.shop_inventory
    FOR SELECT TO authenticated
    USING (
        public.has_workspace_access(workspace_id)
        AND (
            public.has_module_access('shop_management')
            OR public.has_module_access('shop_sales_counter')
        )
    );

DROP POLICY IF EXISTS shop_customers_select_policy ON public.shop_customers;
CREATE POLICY shop_customers_select_policy ON public.shop_customers
    FOR SELECT TO authenticated
    USING (
        public.has_workspace_access(workspace_id)
        AND (
            public.has_module_access('shop_management')
            OR public.has_module_access('shop_sales_counter')
        )
    );

DROP POLICY IF EXISTS shop_customers_insert_policy ON public.shop_customers;
CREATE POLICY shop_customers_insert_policy ON public.shop_customers
    FOR INSERT TO authenticated
    WITH CHECK (
        public.can_write_shop_workspace(workspace_id)
        OR public.can_write_retail_counter_workspace(workspace_id)
    );

DROP POLICY IF EXISTS shop_sales_select_policy ON public.shop_sales;
CREATE POLICY shop_sales_select_policy ON public.shop_sales
    FOR SELECT TO authenticated
    USING (
        public.has_workspace_access(workspace_id)
        AND (
            public.has_module_access('shop_management')
            OR (
                public.has_module_access('shop_sales_counter')
                AND sale_type = 'RETAIL'
            )
        )
    );

DROP POLICY IF EXISTS shop_sale_items_select_policy ON public.shop_sale_items;
CREATE POLICY shop_sale_items_select_policy ON public.shop_sale_items
    FOR SELECT TO authenticated
    USING (
        public.has_workspace_access(workspace_id)
        AND (
            public.has_module_access('shop_management')
            OR (
                public.has_module_access('shop_sales_counter')
                AND EXISTS (
                    SELECT 1
                    FROM public.shop_sales s
                    WHERE s.id = shop_sale_items.sale_id
                      AND s.workspace_id = shop_sale_items.workspace_id
                      AND s.sale_type = 'RETAIL'
                )
            )
        )
    );

-- 5. Update atomic shop_save_sale (6-dec weight, per-item rupee discount, created_by & counter guard)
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
    v_discount_total NUMERIC(12,2) := 0;
    v_total_cost NUMERIC(12,2) := 0;
    v_linked_paid NUMERIC(12,2) := 0;
    v_item JSONB;
    v_prod_id UUID;
    v_qty NUMERIC(18,6);
    v_sell_price NUMERIC(12,2);
    v_discount NUMERIC(12,2);
    v_gross_total NUMERIC(12,2);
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
    v_is_full_shop_writer BOOLEAN := public.can_write_shop_workspace(p_workspace_id);
BEGIN
    IF NOT v_is_full_shop_writer THEN
        IF NOT public.can_write_retail_counter_workspace(p_workspace_id) THEN
            RAISE EXCEPTION 'Unauthorized: active Business workspace & shop_management write role required.'
                USING ERRCODE = '42501';
        END IF;

        IF p_sale_id IS NOT NULL THEN
            RAISE EXCEPTION 'Unauthorized: Retail counter staff cannot edit existing bills.'
                USING ERRCODE = '42501';
        END IF;

        IF v_sale_type <> 'RETAIL' THEN
            RAISE EXCEPTION 'Unauthorized: Retail counter staff can create RETAIL sales only.'
                USING ERRCODE = '42501';
        END IF;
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
        v_discount := ROUND(COALESCE(NULLIF(TRIM(v_item->>'discount_amount'), '')::NUMERIC, 0), 2);

        IF v_prod_id IS NULL THEN
            RAISE EXCEPTION 'Every sale line requires a product.' USING ERRCODE = '22004';
        END IF;
        IF v_qty IS NULL OR v_qty <= 0 THEN
            RAISE EXCEPTION 'Quantity must be greater than zero.' USING ERRCODE = '22003';
        END IF;
        IF v_sell_price IS NULL OR v_sell_price < 0 THEN
            RAISE EXCEPTION 'Selling price must be zero or positive.' USING ERRCODE = '22003';
        END IF;
        IF v_discount < 0 THEN
            RAISE EXCEPTION 'Discount amount cannot be negative.' USING ERRCODE = '22003';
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

    -- Resolve line costs, validate per-line discounts, and compute net totals
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_prod_id := NULLIF(TRIM(v_item->>'product_id'), '')::UUID;
        v_qty := (v_item->>'quantity')::NUMERIC;
        v_sell_price := (v_item->>'selling_price')::NUMERIC;
        v_discount := ROUND(COALESCE(NULLIF(TRIM(v_item->>'discount_amount'), '')::NUMERIC, 0), 2);

        SELECT id, name, buying_cost INTO v_prod
        FROM public.products
        WHERE id = v_prod_id AND workspace_id = p_workspace_id;

        v_unit_cost := NULL;
        SELECT cost_price INTO v_unit_cost
        FROM public.shop_inventory
        WHERE workspace_id = p_workspace_id AND product_id = v_prod_id;

        IF v_is_full_shop_writer AND v_item ? 'unit_cost' AND NULLIF(TRIM(v_item->>'unit_cost'), '') IS NOT NULL THEN
            v_unit_cost := (v_item->>'unit_cost')::NUMERIC;
        ELSIF v_old_cost_map ? v_prod_id::TEXT THEN
            v_unit_cost := (v_old_cost_map->>v_prod_id::TEXT)::NUMERIC;
        ELSE
            v_unit_cost := COALESCE(v_unit_cost, v_prod.buying_cost, 0);
        END IF;

        IF v_unit_cost < 0 THEN
            RAISE EXCEPTION 'Unit cost cannot be negative.' USING ERRCODE = '22003';
        END IF;

        v_gross_total := ROUND(v_qty * v_sell_price, 2);
        IF v_discount > v_gross_total THEN
            RAISE EXCEPTION 'Discount (%) cannot exceed line subtotal (%).', v_discount, v_gross_total
                USING ERRCODE = '22003';
        END IF;

        v_line_total := ROUND(v_gross_total - v_discount, 2);
        v_discount_total := v_discount_total + v_discount;
        v_total := v_total + v_line_total;
        v_total_cost := v_total_cost + ROUND(v_qty * v_unit_cost, 2);

        v_resolved_lines := v_resolved_lines || jsonb_build_array(
            jsonb_build_object(
                'product_id', v_prod_id,
                'quantity', v_qty,
                'unit_cost', v_unit_cost,
                'selling_price', v_sell_price,
                'discount_amount', v_discount,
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
            discount_total = v_discount_total,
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
            discount_total,
            total_amount,
            total_cost,
            amount_paid,
            payment_method,
            notes,
            idempotency_key,
            created_by
        ) VALUES (
            p_workspace_id,
            v_sale_type,
            p_customer_id,
            COALESCE(p_sale_date, CURRENT_DATE),
            'COMPLETED',
            v_discount_total,
            v_total,
            v_total_cost,
            v_paid,
            v_payment_method,
            NULLIF(TRIM(p_notes), ''),
            v_idem_key,
            auth.uid()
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
            discount_amount,
            line_total,
            notes
        ) VALUES (
            p_workspace_id,
            v_sale_id,
            (v_item->>'product_id')::UUID,
            (v_item->>'quantity')::NUMERIC,
            (v_item->>'unit_cost')::NUMERIC,
            (v_item->>'selling_price')::NUMERIC,
            (v_item->>'discount_amount')::NUMERIC,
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

-- 6. Enable Supabase Realtime publication for all 7 core Shop tables
DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY[
            'shop_sales',
            'shop_sale_items',
            'shop_inventory',
            'shop_customers',
            'shop_purchases',
            'shop_records',
            'shop_expenses'
        ]
        LOOP
            BEGIN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
            EXCEPTION
                WHEN duplicate_object THEN NULL;
            END;
        END LOOP;
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
