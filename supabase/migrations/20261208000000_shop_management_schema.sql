-- ============================================================================
-- MIGRATION: 20261208000000_shop_management_schema.sql
-- Module: 7TIME Lightweight Multi-Product Shop Management (8-Table Schema)
--
-- Target Project: haofuuvwciqsambgeqyn
-- STATUS: LOCAL MIGRATION PROPOSAL ONLY — DO NOT EXECUTE WITHOUT APPROVAL.
--
-- Architecture Summary:
--   1. Reuses existing public.workspaces, public.workspace_members,
--      public.profiles, public.module_catalog, public.user_module_entitlements,
--      public.app_settings, public.dealers (suppliers), and public.products
--      (catalog metadata & default rates ONLY — NEVER products.stock_quantity).
--   2. Adds ONLY the 8 lightweight Shop tables:
--        1) shop_customers
--        2) shop_inventory
--        3) shop_purchases       (purchase header)
--        4) shop_purchase_items  (multiple product lines per purchase)
--        5) shop_sales           (sale header: RETAIL & WHOLESALE unified)
--        6) shop_sale_items      (multiple product lines per sale)
--        7) shop_expenses
--        8) shop_records         (simple payments, capital & profit payouts/notes)
--   3. Completely isolated from public.purchases, public.wholesale_sales,
--      public.dealer_payments, public.reseller_customers, and
--      public.reseller_payments.
--   4. Strictly non-negative Shop inventory with atomic reversal on edit/cancel.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. PRE-FLIGHT CHECKS
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'workspaces') THEN
        RAISE EXCEPTION 'Precondition failed: public.workspaces not found.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'products') THEN
        RAISE EXCEPTION 'Precondition failed: public.products not found.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'dealers') THEN
        RAISE EXCEPTION 'Precondition failed: public.dealers not found.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'has_workspace_access') THEN
        RAISE EXCEPTION 'Precondition failed: public.has_workspace_access() not found.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'has_module_access') THEN
        RAISE EXCEPTION 'Precondition failed: public.has_module_access() not found.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'resolve_business_workspace') THEN
        RAISE EXCEPTION 'Precondition failed: public.resolve_business_workspace() not found.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'prevent_workspace_reassignment') THEN
        RAISE EXCEPTION 'Precondition failed: public.prevent_workspace_reassignment() not found.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'set_updated_at') THEN
        RAISE EXCEPTION 'Precondition failed: public.set_updated_at() not found.';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. MODULE CATALOG & SUPER_ADMIN ENTITLEMENT SEED
-- ----------------------------------------------------------------------------
INSERT INTO public.module_catalog (
    id,
    name,
    category,
    description,
    icon_name,
    default_route,
    sort_order,
    is_active
)
VALUES (
    'shop_management',
    'Shop Management',
    'BUSINESS',
    'Lightweight multi-product Shop purchases, retail & wholesale sales, isolated inventory, expenses & simple records.',
    'Store',
    '/shop',
    85,
    true
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_module_entitlements (user_id, module_id, is_enabled)
SELECT p.id, 'shop_management', true
FROM public.profiles p
WHERE p.system_role = 'SUPER_ADMIN'
  AND p.is_active = true
ON CONFLICT (user_id, module_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. WRITE-ROLE RLS HELPER (BLOCKS VIEWER ROLE & INACTIVE ACCOUNTS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_write_shop_workspace(p_workspace_id UUID)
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

    IF NOT public.has_workspace_access(p_workspace_id) THEN
        RETURN FALSE;
    END IF;

    IF NOT public.has_module_access('shop_management') THEN
        RETURN FALSE;
    END IF;

    IF public.is_super_admin() THEN
        RETURN EXISTS (
            SELECT 1
            FROM public.workspaces w
            WHERE w.id = p_workspace_id
              AND w.is_active = true
              AND w.workspace_type = 'BUSINESS'
        );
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

REVOKE ALL ON FUNCTION public.can_write_shop_workspace(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_shop_workspace(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. EIGHT LIGHTWEIGHT SHOP TABLES
-- ----------------------------------------------------------------------------

-- 3.1 Shop Customers (isolated from reseller_customers / Personal Ledger)
CREATE TABLE IF NOT EXISTS public.shop_customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
    phone TEXT,
    notes TEXT,
    opening_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.2 Shop Inventory (isolated from public.products.stock_quantity)
CREATE TABLE IF NOT EXISTS public.shop_inventory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    quantity_on_hand NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
    cost_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
    low_stock_threshold NUMERIC(12,4) CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_shop_inventory_workspace_product UNIQUE (workspace_id, product_id)
);

-- 3.3 Shop Purchases (Header)
CREATE TABLE IF NOT EXISTS public.shop_purchases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    dealer_id UUID NOT NULL REFERENCES public.dealers(id) ON DELETE RESTRICT,
    purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
    status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('PENDING', 'RECEIVED', 'CANCELLED')),
    total_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0 AND amount_paid <= total_amount),
    balance_due NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (balance_due >= 0),
    payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID')),
    payment_method TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_method IN ('CASH', 'UPI', 'BANK', 'CREDIT', 'OTHER')),
    reference TEXT,
    notes TEXT,
    idempotency_key TEXT,
    cancelled_at TIMESTAMPTZ,
    cancel_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.4 Shop Purchase Items (Multiple product lines per purchase)
CREATE TABLE IF NOT EXISTS public.shop_purchase_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    purchase_id UUID NOT NULL REFERENCES public.shop_purchases(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0),
    line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.5 Shop Sales (Header: Unified Retail & Wholesale)
CREATE TABLE IF NOT EXISTS public.shop_sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    sale_type TEXT NOT NULL DEFAULT 'RETAIL' CHECK (sale_type IN ('RETAIL', 'WHOLESALE')),
    customer_id UUID REFERENCES public.shop_customers(id) ON DELETE RESTRICT,
    sale_date DATE NOT NULL DEFAULT CURRENT_DATE,
    status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'CANCELLED')),
    total_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    total_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
    amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0 AND amount_paid <= total_amount),
    balance_due NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (balance_due >= 0),
    payment_status TEXT NOT NULL DEFAULT 'PAID' CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID')),
    payment_method TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_method IN ('CASH', 'UPI', 'BANK', 'CREDIT', 'OTHER')),
    notes TEXT,
    idempotency_key TEXT,
    cancelled_at TIMESTAMPTZ,
    cancel_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.6 Shop Sale Items (Multiple product lines per sale, preserves historical cost & price)
CREATE TABLE IF NOT EXISTS public.shop_sale_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    sale_id UUID NOT NULL REFERENCES public.shop_sales(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    selling_price NUMERIC(12,2) NOT NULL CHECK (selling_price >= 0),
    line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.7 Shop Expenses
CREATE TABLE IF NOT EXISTS public.shop_expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
    category TEXT NOT NULL CHECK (length(btrim(category)) > 0),
    description TEXT NOT NULL CHECK (length(btrim(description)) > 0),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_method IN ('CASH', 'UPI', 'BANK', 'OTHER')),
    payment_status TEXT NOT NULL DEFAULT 'PAID' CHECK (payment_status IN ('PAID', 'UNPAID')),
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED')),
    notes TEXT,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.8 Shop Simple Records (customer/supplier payments, capital inflows/outflows, profit payouts, notes)
CREATE TABLE IF NOT EXISTS public.shop_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    record_type TEXT NOT NULL CHECK (record_type IN (
        'CUSTOMER_PAYMENT',
        'SUPPLIER_PAYMENT',
        'CAPITAL_IN',
        'CAPITAL_OUT',
        'PROFIT_PAYOUT',
        'NOTE'
    )),
    record_date DATE NOT NULL DEFAULT CURRENT_DATE,
    customer_id UUID REFERENCES public.shop_customers(id) ON DELETE RESTRICT,
    dealer_id UUID REFERENCES public.dealers(id) ON DELETE RESTRICT,
    purchase_id UUID REFERENCES public.shop_purchases(id) ON DELETE RESTRICT,
    sale_id UUID REFERENCES public.shop_sales(id) ON DELETE RESTRICT,
    party_label TEXT,
    amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
    payment_method TEXT DEFAULT 'CASH' CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'UPI', 'BANK', 'OTHER')),
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED')),
    notes TEXT,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 4. INDEXES
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_shop_customers_ws ON public.shop_customers (workspace_id, is_active, name);
CREATE INDEX IF NOT EXISTS idx_shop_inventory_ws ON public.shop_inventory (workspace_id, product_id);
CREATE INDEX IF NOT EXISTS idx_shop_purchases_ws_date ON public.shop_purchases (workspace_id, purchase_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_shop_purchases_dealer ON public.shop_purchases (workspace_id, dealer_id);
CREATE INDEX IF NOT EXISTS idx_shop_purchase_items_pur ON public.shop_purchase_items (purchase_id);
CREATE INDEX IF NOT EXISTS idx_shop_purchase_items_prod ON public.shop_purchase_items (workspace_id, product_id);
CREATE INDEX IF NOT EXISTS idx_shop_sales_ws_date ON public.shop_sales (workspace_id, sale_date DESC, sale_type, status);
CREATE INDEX IF NOT EXISTS idx_shop_sales_cust ON public.shop_sales (workspace_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_shop_sale_items_sale ON public.shop_sale_items (sale_id);
CREATE INDEX IF NOT EXISTS idx_shop_sale_items_prod ON public.shop_sale_items (workspace_id, product_id);
CREATE INDEX IF NOT EXISTS idx_shop_expenses_ws_date ON public.shop_expenses (workspace_id, expense_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_shop_records_ws_type_date ON public.shop_records (workspace_id, record_type, record_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_shop_records_cust ON public.shop_records (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shop_records_dealer ON public.shop_records (dealer_id) WHERE dealer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shop_records_purchase ON public.shop_records (purchase_id) WHERE purchase_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shop_records_sale ON public.shop_records (sale_id) WHERE sale_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_purchases_ws_idempotency
    ON public.shop_purchases (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_sales_ws_idempotency
    ON public.shop_sales (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_expenses_ws_idempotency
    ON public.shop_expenses (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_records_ws_idempotency
    ON public.shop_records (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 5. WORKSPACE, CROSS-TENANT FK & PAYMENT CONSISTENCY TRIGGERS
-- ----------------------------------------------------------------------------

-- Resolve business workspace cleanly on direct table inserts
DROP TRIGGER IF EXISTS trg_shop_customers_ws_resolve ON public.shop_customers;
DROP TRIGGER IF EXISTS trg_shop_customers_0_ws_resolve ON public.shop_customers;
CREATE TRIGGER trg_shop_customers_0_ws_resolve
    BEFORE INSERT ON public.shop_customers
    FOR EACH ROW EXECUTE FUNCTION public.resolve_business_workspace();

DROP TRIGGER IF EXISTS trg_shop_inventory_ws_resolve ON public.shop_inventory;
DROP TRIGGER IF EXISTS trg_shop_inventory_0_ws_resolve ON public.shop_inventory;
CREATE TRIGGER trg_shop_inventory_0_ws_resolve
    BEFORE INSERT ON public.shop_inventory
    FOR EACH ROW EXECUTE FUNCTION public.resolve_business_workspace();

DROP TRIGGER IF EXISTS trg_shop_purchases_ws_resolve ON public.shop_purchases;
DROP TRIGGER IF EXISTS trg_shop_purchases_0_ws_resolve ON public.shop_purchases;
CREATE TRIGGER trg_shop_purchases_0_ws_resolve
    BEFORE INSERT ON public.shop_purchases
    FOR EACH ROW EXECUTE FUNCTION public.resolve_business_workspace();

DROP TRIGGER IF EXISTS trg_shop_sales_ws_resolve ON public.shop_sales;
DROP TRIGGER IF EXISTS trg_shop_sales_0_ws_resolve ON public.shop_sales;
CREATE TRIGGER trg_shop_sales_0_ws_resolve
    BEFORE INSERT ON public.shop_sales
    FOR EACH ROW EXECUTE FUNCTION public.resolve_business_workspace();

DROP TRIGGER IF EXISTS trg_shop_expenses_ws_resolve ON public.shop_expenses;
DROP TRIGGER IF EXISTS trg_shop_expenses_0_ws_resolve ON public.shop_expenses;
CREATE TRIGGER trg_shop_expenses_0_ws_resolve
    BEFORE INSERT ON public.shop_expenses
    FOR EACH ROW EXECUTE FUNCTION public.resolve_business_workspace();

DROP TRIGGER IF EXISTS trg_shop_records_ws_resolve ON public.shop_records;
DROP TRIGGER IF EXISTS trg_shop_records_0_ws_resolve ON public.shop_records;
CREATE TRIGGER trg_shop_records_0_ws_resolve
    BEFORE INSERT ON public.shop_records
    FOR EACH ROW EXECUTE FUNCTION public.resolve_business_workspace();

-- Prevent workspace reassignment & maintain updated_at
DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY[
        'shop_customers',
        'shop_inventory',
        'shop_purchases',
        'shop_sales',
        'shop_expenses',
        'shop_records'
    ]
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_ws_immutable ON public.%I', v_tbl, v_tbl);
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_0_ws_immutable ON public.%I', v_tbl, v_tbl);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_0_ws_immutable BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_workspace_reassignment()',
            v_tbl, v_tbl
        );
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I', v_tbl, v_tbl);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
            v_tbl, v_tbl
        );
    END LOOP;
END $$;

-- Internal helper: validate child/parent workspace isolation across FKs
CREATE OR REPLACE FUNCTION public.shop_validate_relations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ref_ws UUID;
    v_parent_status TEXT;
    v_parent_dealer UUID;
    v_parent_cust UUID;
    v_parent_total NUMERIC;
    v_parent_paid NUMERIC;
    v_other_linked_paid NUMERIC;
BEGIN
    IF TG_TABLE_NAME = 'shop_inventory' THEN
        SELECT workspace_id INTO v_ref_ws FROM public.products WHERE id = NEW.product_id;
        IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
            RAISE EXCEPTION 'Product % does not belong to Shop workspace %.', NEW.product_id, NEW.workspace_id
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'shop_purchases' THEN
        SELECT workspace_id INTO v_ref_ws FROM public.dealers WHERE id = NEW.dealer_id;
        IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
            RAISE EXCEPTION 'Supplier % does not belong to Shop workspace %.', NEW.dealer_id, NEW.workspace_id
                USING ERRCODE = '42501';
        END IF;
        NEW.payment_method := UPPER(COALESCE(NULLIF(TRIM(NEW.payment_method), ''), 'CASH'));
        NEW.idempotency_key := NULLIF(TRIM(NEW.idempotency_key), '');
        NEW.balance_due := GREATEST(0, ROUND(COALESCE(NEW.total_amount, 0) - COALESCE(NEW.amount_paid, 0), 2));
        NEW.payment_status := CASE
            WHEN NEW.total_amount = 0 OR NEW.amount_paid >= NEW.total_amount THEN 'PAID'
            WHEN NEW.amount_paid > 0 THEN 'PARTIAL'
            ELSE 'UNPAID'
        END;
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'shop_purchase_items' THEN
        IF TG_OP = 'UPDATE' AND NEW.purchase_id IS DISTINCT FROM OLD.purchase_id THEN
            RAISE EXCEPTION 'Cannot reassign purchase_id on shop_purchase_items.' USING ERRCODE = '42501';
        END IF;
        SELECT workspace_id, status INTO v_ref_ws, v_parent_status FROM public.shop_purchases WHERE id = NEW.purchase_id;
        IF v_ref_ws IS NULL THEN
            RAISE EXCEPTION 'Parent purchase % not found.', NEW.purchase_id USING ERRCODE = 'P0002';
        END IF;
        IF v_parent_status = 'CANCELLED' THEN
            RAISE EXCEPTION 'Cannot add or modify items of a cancelled purchase.' USING ERRCODE = '42501';
        END IF;
        IF NEW.workspace_id IS NOT NULL AND NEW.workspace_id <> v_ref_ws THEN
            RAISE EXCEPTION 'Purchase item workspace mismatch.' USING ERRCODE = '42501';
        END IF;
        NEW.workspace_id := v_ref_ws;

        SELECT workspace_id INTO v_ref_ws FROM public.products WHERE id = NEW.product_id;
        IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
            RAISE EXCEPTION 'Product % does not belong to purchase workspace.', NEW.product_id USING ERRCODE = '42501';
        END IF;
        NEW.line_total := ROUND(NEW.quantity * NEW.unit_cost, 2);
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'shop_sales' THEN
        IF NEW.customer_id IS NOT NULL THEN
            SELECT workspace_id INTO v_ref_ws FROM public.shop_customers WHERE id = NEW.customer_id;
            IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Customer % does not belong to Shop workspace %.', NEW.customer_id, NEW.workspace_id
                    USING ERRCODE = '42501';
            END IF;
        END IF;
        NEW.payment_method := UPPER(COALESCE(NULLIF(TRIM(NEW.payment_method), ''), 'CASH'));
        NEW.idempotency_key := NULLIF(TRIM(NEW.idempotency_key), '');
        NEW.balance_due := GREATEST(0, ROUND(COALESCE(NEW.total_amount, 0) - COALESCE(NEW.amount_paid, 0), 2));
        IF NEW.balance_due > 0 AND NEW.customer_id IS NULL AND NEW.status = 'COMPLETED' THEN
            RAISE EXCEPTION 'Select a Shop customer for partial or credit sales.' USING ERRCODE = '22004';
        END IF;
        NEW.payment_status := CASE
            WHEN NEW.total_amount = 0 OR NEW.amount_paid >= NEW.total_amount THEN 'PAID'
            WHEN NEW.amount_paid > 0 THEN 'PARTIAL'
            ELSE 'UNPAID'
        END;
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'shop_sale_items' THEN
        IF TG_OP = 'UPDATE' AND NEW.sale_id IS DISTINCT FROM OLD.sale_id THEN
            RAISE EXCEPTION 'Cannot reassign sale_id on shop_sale_items.' USING ERRCODE = '42501';
        END IF;
        SELECT workspace_id, status INTO v_ref_ws, v_parent_status FROM public.shop_sales WHERE id = NEW.sale_id;
        IF v_ref_ws IS NULL THEN
            RAISE EXCEPTION 'Parent sale % not found.', NEW.sale_id USING ERRCODE = 'P0002';
        END IF;
        IF v_parent_status = 'CANCELLED' THEN
            RAISE EXCEPTION 'Cannot add or modify items of a cancelled sale.' USING ERRCODE = '42501';
        END IF;
        IF NEW.workspace_id IS NOT NULL AND NEW.workspace_id <> v_ref_ws THEN
            RAISE EXCEPTION 'Sale item workspace mismatch.' USING ERRCODE = '42501';
        END IF;
        NEW.workspace_id := v_ref_ws;

        SELECT workspace_id INTO v_ref_ws FROM public.products WHERE id = NEW.product_id;
        IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
            RAISE EXCEPTION 'Product % does not belong to sale workspace.', NEW.product_id USING ERRCODE = '42501';
        END IF;
        NEW.line_total := ROUND(NEW.quantity * NEW.selling_price, 2);
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'shop_expenses' THEN
        IF TG_OP = 'UPDATE' AND OLD.status = 'CANCELLED' THEN
            RAISE EXCEPTION 'Cancelled expense cannot be modified or reopened.';
        END IF;
        NEW.payment_method := UPPER(COALESCE(NULLIF(TRIM(NEW.payment_method), ''), 'CASH'));
        NEW.idempotency_key := NULLIF(TRIM(NEW.idempotency_key), '');
        IF TG_OP = 'INSERT' AND NEW.idempotency_key IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.shop_expenses
            WHERE workspace_id = NEW.workspace_id AND idempotency_key = NEW.idempotency_key
        ) THEN
            RAISE EXCEPTION 'duplicate key value violates unique constraint "uq_shop_expenses_ws_idempotency"'
                USING ERRCODE = '23505';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'shop_records' THEN
        IF TG_OP = 'UPDATE' THEN
            IF OLD.status = 'CANCELLED' THEN
                RAISE EXCEPTION 'Cancelled record cannot be modified or reopened.';
            END IF;
            IF NEW.record_type IS DISTINCT FROM OLD.record_type
               OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
               OR NEW.dealer_id IS DISTINCT FROM OLD.dealer_id
               OR NEW.purchase_id IS DISTINCT FROM OLD.purchase_id
               OR NEW.sale_id IS DISTINCT FROM OLD.sale_id THEN
                RAISE EXCEPTION 'Shop record type and relational links cannot be modified after creation.'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

        NEW.payment_method := CASE
            WHEN NULLIF(TRIM(NEW.payment_method), '') IS NULL THEN
                CASE WHEN NEW.record_type = 'NOTE' THEN NULL ELSE 'CASH' END
            ELSE UPPER(TRIM(NEW.payment_method))
        END;
        NEW.idempotency_key := NULLIF(TRIM(NEW.idempotency_key), '');

        IF TG_OP = 'INSERT' AND NEW.idempotency_key IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.shop_records
            WHERE workspace_id = NEW.workspace_id AND idempotency_key = NEW.idempotency_key
        ) THEN
            RAISE EXCEPTION 'duplicate key value violates unique constraint "uq_shop_records_ws_idempotency"'
                USING ERRCODE = '23505';
        END IF;

        IF NEW.record_type <> 'NOTE' AND COALESCE(NEW.amount, 0) <= 0 THEN
            RAISE EXCEPTION 'Amount must be greater than zero for financial records.' USING ERRCODE = '22003';
        END IF;

        IF NEW.customer_id IS NOT NULL THEN
            SELECT workspace_id INTO v_ref_ws FROM public.shop_customers WHERE id = NEW.customer_id;
            IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Customer % does not belong to Shop workspace.', NEW.customer_id USING ERRCODE = '42501';
            END IF;
        END IF;

        IF NEW.dealer_id IS NOT NULL THEN
            SELECT workspace_id INTO v_ref_ws FROM public.dealers WHERE id = NEW.dealer_id;
            IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Supplier % does not belong to Shop workspace.', NEW.dealer_id USING ERRCODE = '42501';
            END IF;
        END IF;

        IF NEW.purchase_id IS NOT NULL THEN
            IF NEW.record_type <> 'SUPPLIER_PAYMENT' THEN
                RAISE EXCEPTION 'purchase_id can only be linked to SUPPLIER_PAYMENT records.';
            END IF;
            SELECT workspace_id, dealer_id, status, total_amount, amount_paid
            INTO v_ref_ws, v_parent_dealer, v_parent_status, v_parent_total, v_parent_paid
            FROM public.shop_purchases WHERE id = NEW.purchase_id
            FOR UPDATE;
            IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Purchase % does not belong to Shop workspace.', NEW.purchase_id USING ERRCODE = '42501';
            END IF;
            IF v_parent_status = 'CANCELLED' AND NEW.status = 'ACTIVE' THEN
                RAISE EXCEPTION 'Cannot record supplier payment against a cancelled purchase.';
            END IF;
            IF NEW.dealer_id IS NULL THEN
                NEW.dealer_id := v_parent_dealer;
            ELSIF NEW.dealer_id <> v_parent_dealer THEN
                RAISE EXCEPTION 'Payment supplier does not match the linked purchase supplier.';
            END IF;
            IF NEW.status = 'ACTIVE' THEN
                SELECT COALESCE(SUM(amount), 0) INTO v_other_linked_paid
                FROM public.shop_records
                WHERE purchase_id = NEW.purchase_id
                  AND record_type = 'SUPPLIER_PAYMENT'
                  AND status = 'ACTIVE'
                  AND id IS DISTINCT FROM NEW.id;
                IF (v_parent_paid + v_other_linked_paid + NEW.amount) > (v_parent_total + 0.01) THEN
                    RAISE EXCEPTION 'Total supplier payments exceed purchase total (%).', v_parent_total USING ERRCODE = '22003';
                END IF;
            END IF;
        END IF;

        IF NEW.sale_id IS NOT NULL THEN
            IF NEW.record_type <> 'CUSTOMER_PAYMENT' THEN
                RAISE EXCEPTION 'sale_id can only be linked to CUSTOMER_PAYMENT records.';
            END IF;
            SELECT workspace_id, customer_id, status, total_amount, amount_paid
            INTO v_ref_ws, v_parent_cust, v_parent_status, v_parent_total, v_parent_paid
            FROM public.shop_sales WHERE id = NEW.sale_id
            FOR UPDATE;
            IF v_ref_ws IS NULL OR v_ref_ws <> NEW.workspace_id THEN
                RAISE EXCEPTION 'Sale % does not belong to Shop workspace.', NEW.sale_id USING ERRCODE = '42501';
            END IF;
            IF v_parent_status = 'CANCELLED' AND NEW.status = 'ACTIVE' THEN
                RAISE EXCEPTION 'Cannot record customer payment against a cancelled sale.';
            END IF;
            IF NEW.customer_id IS NULL THEN
                NEW.customer_id := v_parent_cust;
            ELSIF v_parent_cust IS NOT NULL AND NEW.customer_id <> v_parent_cust THEN
                RAISE EXCEPTION 'Payment customer does not match the linked sale customer.';
            END IF;
            IF NEW.status = 'ACTIVE' THEN
                SELECT COALESCE(SUM(amount), 0) INTO v_other_linked_paid
                FROM public.shop_records
                WHERE sale_id = NEW.sale_id
                  AND record_type = 'CUSTOMER_PAYMENT'
                  AND status = 'ACTIVE'
                  AND id IS DISTINCT FROM NEW.id;
                IF (v_parent_paid + v_other_linked_paid + NEW.amount) > (v_parent_total + 0.01) THEN
                    RAISE EXCEPTION 'Total customer payments exceed sale total (%).', v_parent_total USING ERRCODE = '22003';
                END IF;
            END IF;
        END IF;

        IF NEW.record_type = 'CUSTOMER_PAYMENT' AND NEW.customer_id IS NULL AND NEW.sale_id IS NULL THEN
            RAISE EXCEPTION 'Customer or linked sale is required for CUSTOMER_PAYMENT.';
        END IF;
        IF NEW.record_type = 'SUPPLIER_PAYMENT' AND NEW.dealer_id IS NULL AND NEW.purchase_id IS NULL THEN
            RAISE EXCEPTION 'Supplier or linked purchase is required for SUPPLIER_PAYMENT.';
        END IF;

        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_validate_relations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_validate_relations() TO service_role;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY[
        'shop_inventory',
        'shop_purchases',
        'shop_purchase_items',
        'shop_sales',
        'shop_sale_items',
        'shop_expenses',
        'shop_records'
    ]
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_validate_rel ON public.%I', v_tbl, v_tbl);
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_z_validate_rel ON public.%I', v_tbl, v_tbl);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_z_validate_rel BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.shop_validate_relations()',
            v_tbl, v_tbl
        );
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 6. ISOLATED SHOP INVENTORY SYNC + SAFE CANCELLATION / DELETE GUARDS
-- ----------------------------------------------------------------------------

-- Internal inventory delta helper (never exposed via PostgREST RPC)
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
    v_new_qty NUMERIC(12,4);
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

-- Header guards (prevent unsafe direct deletes & maintain cancellation timestamps)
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

DROP TRIGGER IF EXISTS trg_shop_purchases_guard ON public.shop_purchases;
CREATE TRIGGER trg_shop_purchases_guard
    BEFORE UPDATE OR DELETE ON public.shop_purchases
    FOR EACH ROW EXECUTE FUNCTION public.shop_guard_purchase_change();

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

DROP TRIGGER IF EXISTS trg_shop_sales_guard ON public.shop_sales;
CREATE TRIGGER trg_shop_sales_guard
    BEFORE UPDATE OR DELETE ON public.shop_sales
    FOR EACH ROW EXECUTE FUNCTION public.shop_guard_sale_change();

-- Guard deletion of active financial shop_records (prefer cancellation)
CREATE OR REPLACE FUNCTION public.shop_guard_record_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF OLD.status = 'ACTIVE' AND OLD.record_type <> 'NOTE' THEN
        RAISE EXCEPTION 'Active financial records cannot be deleted directly. Mark as CANCELLED to preserve audit history.';
    END IF;
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_guard_record_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_guard_record_delete() TO service_role;

DROP TRIGGER IF EXISTS trg_shop_records_guard_delete ON public.shop_records;
CREATE TRIGGER trg_shop_records_guard_delete
    BEFORE DELETE ON public.shop_records
    FOR EACH ROW EXECUTE FUNCTION public.shop_guard_record_delete();

-- Guard direct item deletion on cancelled purchases/sales
CREATE OR REPLACE FUNCTION public.shop_guard_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_parent_status TEXT;
BEGIN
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

DROP TRIGGER IF EXISTS trg_shop_purchase_items_guard_delete ON public.shop_purchase_items;
CREATE TRIGGER trg_shop_purchase_items_guard_delete
    BEFORE DELETE ON public.shop_purchase_items
    FOR EACH ROW EXECUTE FUNCTION public.shop_guard_item_delete();

DROP TRIGGER IF EXISTS trg_shop_sale_items_guard_delete ON public.shop_sale_items;
CREATE TRIGGER trg_shop_sale_items_guard_delete
    BEFORE DELETE ON public.shop_sale_items
    FOR EACH ROW EXECUTE FUNCTION public.shop_guard_item_delete();

-- Status-transition inventory triggers (e.g. PENDING -> RECEIVED or RECEIVED -> CANCELLED, COMPLETED -> CANCELLED)
CREATE OR REPLACE FUNCTION public.shop_trg_purchase_status_stock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_line RECORD;
BEGIN
    IF COALESCE(current_setting('app.shop_skip_stock_trigger', true), '') = '1' THEN
        RETURN NULL;
    END IF;

    IF OLD.status <> 'RECEIVED' AND NEW.status = 'RECEIVED' THEN
        FOR v_line IN
            SELECT product_id, SUM(quantity) AS qty, SUM(line_total) AS val
            FROM public.shop_purchase_items
            WHERE purchase_id = NEW.id
            GROUP BY product_id
            ORDER BY product_id
        LOOP
            PERFORM public.shop_apply_inventory_delta(
                NEW.workspace_id,
                v_line.product_id,
                v_line.qty,
                CASE WHEN v_line.qty > 0 THEN ROUND(v_line.val / v_line.qty, 2) ELSE NULL END
            );
        END LOOP;
    ELSIF OLD.status = 'RECEIVED' AND NEW.status <> 'RECEIVED' THEN
        FOR v_line IN
            SELECT product_id, SUM(quantity) AS qty
            FROM public.shop_purchase_items
            WHERE purchase_id = NEW.id
            GROUP BY product_id
            ORDER BY product_id
        LOOP
            PERFORM public.shop_apply_inventory_delta(
                NEW.workspace_id,
                v_line.product_id,
                -v_line.qty,
                NULL
            );
        END LOOP;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_trg_purchase_status_stock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_trg_purchase_status_stock() TO service_role;

DROP TRIGGER IF EXISTS trg_shop_purchases_status_stock ON public.shop_purchases;
CREATE TRIGGER trg_shop_purchases_status_stock
    AFTER UPDATE OF status ON public.shop_purchases
    FOR EACH ROW EXECUTE FUNCTION public.shop_trg_purchase_status_stock();

CREATE OR REPLACE FUNCTION public.shop_trg_sale_status_stock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_line RECORD;
BEGIN
    IF COALESCE(current_setting('app.shop_skip_stock_trigger', true), '') = '1' THEN
        RETURN NULL;
    END IF;

    IF OLD.status = 'COMPLETED' AND NEW.status = 'CANCELLED' THEN
        FOR v_line IN
            SELECT product_id, SUM(quantity) AS qty
            FROM public.shop_sale_items
            WHERE sale_id = NEW.id
            GROUP BY product_id
            ORDER BY product_id
        LOOP
            PERFORM public.shop_apply_inventory_delta(
                NEW.workspace_id,
                v_line.product_id,
                v_line.qty,
                NULL
            );
        END LOOP;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_trg_sale_status_stock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_trg_sale_status_stock() TO service_role;

DROP TRIGGER IF EXISTS trg_shop_sales_status_stock ON public.shop_sales;
CREATE TRIGGER trg_shop_sales_status_stock
    AFTER UPDATE OF status ON public.shop_sales
    FOR EACH ROW EXECUTE FUNCTION public.shop_trg_sale_status_stock();

-- Direct item-level stock sync triggers (when items are modified directly outside RPCs)
CREATE OR REPLACE FUNCTION public.shop_trg_purchase_item_stock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_status TEXT;
BEGIN
    IF COALESCE(current_setting('app.shop_skip_stock_trigger', true), '') = '1' THEN
        RETURN NULL;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        SELECT status INTO v_status FROM public.shop_purchases WHERE id = OLD.purchase_id;
        IF v_status = 'RECEIVED' THEN
            PERFORM public.shop_apply_inventory_delta(OLD.workspace_id, OLD.product_id, -OLD.quantity, NULL);
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        SELECT status INTO v_status FROM public.shop_purchases WHERE id = NEW.purchase_id;
        IF v_status = 'RECEIVED' THEN
            PERFORM public.shop_apply_inventory_delta(NEW.workspace_id, NEW.product_id, NEW.quantity, NEW.unit_cost);
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_trg_purchase_item_stock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_trg_purchase_item_stock() TO service_role;

DROP TRIGGER IF EXISTS trg_shop_purchase_items_stock ON public.shop_purchase_items;
CREATE TRIGGER trg_shop_purchase_items_stock
    AFTER INSERT OR UPDATE OR DELETE ON public.shop_purchase_items
    FOR EACH ROW EXECUTE FUNCTION public.shop_trg_purchase_item_stock();

CREATE OR REPLACE FUNCTION public.shop_trg_sale_item_stock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_status TEXT;
BEGIN
    IF COALESCE(current_setting('app.shop_skip_stock_trigger', true), '') = '1' THEN
        RETURN NULL;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        SELECT status INTO v_status FROM public.shop_sales WHERE id = OLD.sale_id;
        IF v_status = 'COMPLETED' THEN
            PERFORM public.shop_apply_inventory_delta(OLD.workspace_id, OLD.product_id, OLD.quantity, NULL);
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        SELECT status INTO v_status FROM public.shop_sales WHERE id = NEW.sale_id;
        IF v_status = 'COMPLETED' THEN
            PERFORM public.shop_apply_inventory_delta(NEW.workspace_id, NEW.product_id, -NEW.quantity, NULL);
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.shop_trg_sale_item_stock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_trg_sale_item_stock() TO service_role;

DROP TRIGGER IF EXISTS trg_shop_sale_items_stock ON public.shop_sale_items;
CREATE TRIGGER trg_shop_sale_items_stock
    AFTER INSERT OR UPDATE OR DELETE ON public.shop_sale_items
    FOR EACH ROW EXECUTE FUNCTION public.shop_trg_sale_item_stock();

-- ----------------------------------------------------------------------------
-- 7. TWO ATOMIC MULTI-PRODUCT SAVE RPCS (CREATE & EDIT IN ONE TRANSACTION)
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.shop_save_purchase(UUID, UUID, UUID, DATE, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB);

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
    v_qty NUMERIC(12,4);
    v_cost NUMERIC(12,2);
    v_line_total NUMERIC(12,2);
    v_old_map JSONB := '{}'::jsonb;
    v_new_map JSONB := '{}'::jsonb;
    v_new_val_map JSONB := '{}'::jsonb;
    v_pid_rec RECORD;
    v_old_qty NUMERIC(12,4);
    v_new_qty NUMERIC(12,4);
    v_new_val NUMERIC(12,2);
    v_net_delta NUMERIC(12,4);
    v_inv public.shop_inventory%ROWTYPE;
    v_base_qty NUMERIC(12,4);
    v_final_qty NUMERIC(12,4);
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
                        ((v_base_qty * v_inv.cost_price) + v_new_val) / GREATEST(v_base_qty + v_new_qty, 0.0001),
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

DROP FUNCTION IF EXISTS public.shop_save_sale(UUID, UUID, TEXT, UUID, DATE, NUMERIC, TEXT, TEXT, JSONB);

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
    v_qty NUMERIC(12,4);
    v_sell_price NUMERIC(12,2);
    v_unit_cost NUMERIC(12,2);
    v_line_total NUMERIC(12,2);
    v_old_qty_map JSONB := '{}'::jsonb;
    v_old_cost_map JSONB := '{}'::jsonb;
    v_new_qty_map JSONB := '{}'::jsonb;
    v_pid_rec RECORD;
    v_old_qty NUMERIC(12,4);
    v_new_qty NUMERIC(12,4);
    v_net_inv_delta NUMERIC(12,4);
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

-- ----------------------------------------------------------------------------
-- 8. ROW-LEVEL SECURITY & LEAST-PRIVILEGE GRANTS ON ALL 8 TABLES
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY[
        'shop_customers',
        'shop_inventory',
        'shop_purchases',
        'shop_purchase_items',
        'shop_sales',
        'shop_sale_items',
        'shop_expenses',
        'shop_records'
    ]
    LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role', v_tbl);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);

        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_select_policy', v_tbl);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.has_workspace_access(workspace_id) AND public.has_module_access(''shop_management''))',
            v_tbl || '_select_policy', v_tbl
        );

        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_insert_policy', v_tbl);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.can_write_shop_workspace(workspace_id))',
            v_tbl || '_insert_policy', v_tbl
        );

        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_update_policy', v_tbl);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.can_write_shop_workspace(workspace_id)) WITH CHECK (public.can_write_shop_workspace(workspace_id))',
            v_tbl || '_update_policy', v_tbl
        );

        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_delete_policy', v_tbl);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.can_write_shop_workspace(workspace_id))',
            v_tbl || '_delete_policy', v_tbl
        );
    END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
