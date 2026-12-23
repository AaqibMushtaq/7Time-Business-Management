import { supabase } from "@/lib/supabase"
import { createProduct, updateProduct } from "@/services/products"
import { escapeCSV } from "@/lib/utils"
import {
  computeCustomerReceivables,
  computeExpenseCategoryBreakdown,
  computeShopProfitSummary,
  computeSupplierPayables,
  isDateWithinRange,
  resolveShopDateRange,
  roundINR,
  roundQty,
  roundQty6,
  summarizeInventoryMetrics,
} from "@/lib/shopAccounting"
import type {
  ShopCustomer,
  ShopDateRangePreset,
  ShopExpense,
  ShopInventoryRecord,
  ShopPurchase,
  ShopPurchaseStatus,
  ShopRecord,
  ShopRecordType,
  ShopSale,
  ShopSaleType,
  ShopSaleTypeFilter,
} from "@/types/shop"

export interface ShopProductOption {
  id: string
  workspace_id: string
  dealer_id: string
  name: string
  unit: string
  category?: string | null
  image_url?: string | null
  buying_cost: number
  wholesale_price: number | null
  retail_price: number | null
}

export interface ShopDealerOption {
  id: string
  workspace_id: string
  name: string
  phone?: string | null
  notes?: string | null
}

export interface ShopWorkspaceBundle {
  products: ShopProductOption[]
  dealers: ShopDealerOption[]
  customers: ShopCustomer[]
  inventory: ShopInventoryRecord[]
  purchases: ShopPurchase[]
  sales: ShopSale[]
  expenses: ShopExpense[]
  records: ShopRecord[]
}

export type ShopErrorCategory =
  | "MISSING_TABLE"
  | "MISSING_RPC"
  | "PERMISSION_DENIED"
  | "MISSING_WORKSPACE"
  | "NETWORK_FAILURE"
  | "UNKNOWN"

export const SHOP_REQUIRED_TABLES = [
  "shop_customers",
  "shop_inventory",
  "shop_purchases",
  "shop_purchase_items",
  "shop_sales",
  "shop_sale_items",
  "shop_expenses",
  "shop_records",
] as const

export const SHOP_READONLY_MASTER_TABLES = ["products", "dealers"] as const

export const SHOP_BLOCKED_CAPABILITIES = [
  "Shop Customers & Receivables",
  "Shop Inventory",
  "Multi-Product Shop Purchases",
  "Unified Multi-Product Shop Sales (Retail & Wholesale)",
  "Shop Operating Expenses",
  "Shop Payments & Partner Records",
] as const

export interface ShopErrorDiagnostics {
  category: ShopErrorCategory
  retryable: boolean
  code?: string
  missingObject?: string
  message: string
  originalMessage: string
}

export class ShopDatabaseError extends Error {
  readonly category: ShopErrorCategory
  readonly code?: string
  readonly originalMessage: string
  readonly missingObject?: string
  readonly retryable: boolean

  constructor(details: ShopErrorDiagnostics) {
    super(details.message)
    this.name = "ShopDatabaseError"
    this.category = details.category
    this.code = details.code
    this.originalMessage = details.originalMessage
    this.missingObject = details.missingObject
    this.retryable = details.retryable
  }
}

let cachedSchemaBlocker: ShopDatabaseError | null = null
let pendingSchemaCheck: Promise<void> | null = null

export function createShopIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `shop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function resetShopAvailabilityCache(): void {
  cachedSchemaBlocker = null
  pendingSchemaCheck = null
}

function requireWorkspaceId(workspaceId?: string | null): string {
  if (!workspaceId) {
    throw new ShopDatabaseError({
      category: "MISSING_WORKSPACE",
      originalMessage: "No active business workspace selected.",
      message: "Active business workspace is required for Shop Management.",
      retryable: false,
    })
  }
  return workspaceId
}

function extractMissingObjectName(message: string): string | undefined {
  const tableMatch =
    message.match(/table ['"]?([a-zA-Z0-9_.]+)['"]?/i) ||
    message.match(/relation ['"]?([a-zA-Z0-9_.]+)['"]?/i)
  if (tableMatch?.[1]) return tableMatch[1]
  const fnMatch = message.match(/function ([a-zA-Z0-9_.]+)/i)
  return fnMatch?.[1]
}

function formatShopSupabaseError(error: {
  code?: string
  message?: string
  details?: string | null
  hint?: string | null
}): ShopDatabaseError {
  if (error instanceof ShopDatabaseError) return error
  const code = error?.code || ""
  const message = error?.message || "Unknown Supabase database error"
  const missingObject = extractMissingObjectName(message)

  if (
    code === "PGRST202" ||
    code === "42883" ||
    /could not find the function .* in the schema cache/i.test(message) ||
    /function .* does not exist/i.test(message)
  ) {
    const isDeleteRpc = /shop_delete_/i.test(message)
    const schemaErr = new ShopDatabaseError({
      category: "MISSING_RPC",
      code: code || undefined,
      missingObject,
      originalMessage: message,
      retryable: false,
      message: isDeleteRpc
        ? `Shop delete RPC (${missingObject || "shop_delete_*"}) is not deployed yet; apply forward migration 20261218000000_shop_delete_entry_rpcs.sql and reload schema. Original error: ${message}`
        : `Shop database schema is not deployed or PostgREST schema cache is stale (${missingObject || "Shop RPC function"} missing; apply Shop migration 20261208000000 and reload schema). Original error: ${message}`,
    })
    if (!isDeleteRpc) {
      cachedSchemaBlocker = schemaErr
    }
    return schemaErr
  }

  if (
    code === "PGRST205" ||
    code === "PGRST200" ||
    code === "42P01" ||
    /in the schema cache/i.test(message) ||
    /relation .* does not exist/i.test(message)
  ) {
    const schemaErr = new ShopDatabaseError({
      category: "MISSING_TABLE",
      code: code || undefined,
      missingObject,
      originalMessage: message,
      retryable: false,
      message: `Shop database schema is not deployed or PostgREST schema cache is stale (${missingObject || "Shop tables"} missing; apply Shop migration 20261208000000 and reload schema). Existing wholesale/personal tables cannot be substituted. Original error: ${message}`,
    })
    cachedSchemaBlocker = schemaErr
    return schemaErr
  }

  if (
    code === "42501" ||
    code === "PGRST301" ||
    code === "PGRST302" ||
    code === "PGRST303" ||
    /permission denied|insufficient_privilege|row-level security|not authorized|unauthorized|jwt/i.test(message)
  ) {
    return new ShopDatabaseError({
      category: "PERMISSION_DENIED",
      code: code || undefined,
      originalMessage: message,
      retryable: false,
      message: `Shop operation denied by workspace role or RLS permissions. Original error: ${message}`,
    })
  }

  if (
    code === "23505" ||
    /duplicate key value violates unique constraint/i.test(message)
  ) {
    const isIdempotencyConflict =
      /idempotency/i.test(message) || /uq_shop_.*_idempotency/i.test(message)
    const isInventoryConflict = /uq_shop_inventory/i.test(message)
    return new ShopDatabaseError({
      category: "UNKNOWN",
      code: code || "23505",
      originalMessage: message,
      retryable: false,
      message: isIdempotencyConflict
        ? "This entry was already submitted. Please refresh to view the saved record."
        : isInventoryConflict
          ? "Shop inventory entry already exists for this product. Edit the existing inventory row instead."
          : `Duplicate Shop record conflict. Refresh and verify existing entries. Original error: ${message}`,
    })
  }

  if (
    code === "PGRST000" ||
    code === "PGRST001" ||
    code === "PGRST002" ||
    code === "PGRST003" ||
    /failed to fetch|networkerror|network request failed|fetch failed|enotfound|econnrefused|timed out|timeout|load failed|err_internet_disconnected/i.test(
      message
    )
  ) {
    return new ShopDatabaseError({
      category: "NETWORK_FAILURE",
      code: code || undefined,
      originalMessage: message,
      retryable: true,
      message: `Network or Supabase connectivity error while loading Shop data. Original error: ${message}`,
    })
  }

  if (
    code === "22003" ||
    code === "22004" ||
    code === "22023" ||
    code === "23503" ||
    code === "23514" ||
    code === "P0002" ||
    /insufficient shop stock|would drop below zero|would become negative|already sold|cannot exceed|cannot be negative|cannot be modified|cannot be edited|cannot be deleted|cannot delete|cancelled|does not belong|not found in workspace|select a shop customer/i.test(
      message
    )
  ) {
    return new ShopDatabaseError({
      category: "UNKNOWN",
      code: code || undefined,
      originalMessage: message,
      retryable: false,
      message,
    })
  }

  return new ShopDatabaseError({
    category: "UNKNOWN",
    code: code || undefined,
    originalMessage: message,
    retryable: true,
    message,
  })
}

export function classifyShopError(err: unknown): ShopErrorDiagnostics | null {
  if (!err) return null
  if (err instanceof ShopDatabaseError) {
    return {
      category: err.category,
      retryable: err.retryable,
      code: err.code,
      missingObject: err.missingObject,
      message: err.message,
      originalMessage: err.originalMessage,
    }
  }
  const errObj = err as { code?: string; message?: string }
  const msg = errObj?.message || String(err)
  if (/active business workspace|personal workspace/i.test(msg)) {
    return {
      category: "MISSING_WORKSPACE",
      retryable: false,
      message: msg,
      originalMessage: msg,
    }
  }
  const formatted = formatShopSupabaseError({ code: errObj?.code, message: msg })
  return {
    category: formatted.category,
    retryable: formatted.retryable,
    code: formatted.code,
    missingObject: formatted.missingObject,
    message: msg,
    originalMessage: formatted.originalMessage,
  }
}

export function isRetryableShopError(err: unknown): boolean {
  const diagnostics = classifyShopError(err)
  if (!diagnostics) return true
  return diagnostics.retryable
}

function assertShopSchemaReady(): void {
  if (cachedSchemaBlocker) throw cachedSchemaBlocker
}

async function checkShopDatabaseAvailability(workspaceId: string): Promise<void> {
  const wsId = requireWorkspaceId(workspaceId)
  if (cachedSchemaBlocker) throw cachedSchemaBlocker
  if (!pendingSchemaCheck) {
    pendingSchemaCheck = (async () => {
      const { error } = await supabase
        .from("shop_customers")
        .select("id")
        .eq("workspace_id", wsId)
        .limit(1)
      if (error) throw formatShopSupabaseError(error)
    })().finally(() => {
      pendingSchemaCheck = null
    })
  }
  await pendingSchemaCheck
}

// ============================================================================
// FETCH WORKSPACE BUNDLE (READS ONLY 8 SHOP TABLES + PRODUCTS/DEALERS CATALOG)
// ============================================================================

export async function getShopWorkspaceBundle(workspaceId: string): Promise<ShopWorkspaceBundle> {
  const wsId = requireWorkspaceId(workspaceId)
  await checkShopDatabaseAvailability(wsId)

  const [
    productsRes,
    dealersRes,
    customersRes,
    inventoryRes,
    purchasesRes,
    salesRes,
    expensesRes,
    recordsRes,
  ] = await Promise.all([
    supabase
      .from("products")
      .select("*")
      .eq("workspace_id", wsId)
      .order("name"),
    supabase
      .from("dealers")
      .select("id, workspace_id, name, phone, notes")
      .eq("workspace_id", wsId)
      .order("name"),
    supabase
      .from("shop_customers")
      .select("*")
      .eq("workspace_id", wsId)
      .order("name"),
    supabase
      .from("shop_inventory")
      .select("*, product:products(*)")
      .eq("workspace_id", wsId)
      .order("updated_at", { ascending: false }),
    supabase
      .from("shop_purchases")
      .select("*, dealer:dealers(id, name, phone), items:shop_purchase_items(*, product:products(id, name, unit))")
      .eq("workspace_id", wsId)
      .order("purchase_date", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("shop_sales")
      .select("*, customer:shop_customers(id, name, phone), items:shop_sale_items(*, product:products(id, name, unit))")
      .eq("workspace_id", wsId)
      .order("sale_date", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("shop_expenses")
      .select("*")
      .eq("workspace_id", wsId)
      .order("expense_date", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("shop_records")
      .select("*, customer:shop_customers(id, name), dealer:dealers(id, name)")
      .eq("workspace_id", wsId)
      .order("record_date", { ascending: false })
      .order("created_at", { ascending: false }),
  ])

  const responses = [
    productsRes,
    dealersRes,
    customersRes,
    inventoryRes,
    purchasesRes,
    salesRes,
    expensesRes,
    recordsRes,
  ]

  for (const r of responses) {
    if (r.error) throw formatShopSupabaseError(r.error)
  }

  return {
    products: (productsRes.data || []) as ShopProductOption[],
    dealers: (dealersRes.data || []) as ShopDealerOption[],
    customers: (customersRes.data || []) as ShopCustomer[],
    inventory: (inventoryRes.data || []) as ShopInventoryRecord[],
    purchases: (purchasesRes.data || []) as ShopPurchase[],
    sales: (salesRes.data || []) as ShopSale[],
    expenses: (expensesRes.data || []) as ShopExpense[],
    records: (recordsRes.data || []) as ShopRecord[],
  }
}

// ============================================================================
// CUSTOMERS & SUPPLIERS
// ============================================================================

export async function createShopCustomer(input: {
  workspace_id: string
  name: string
  phone?: string
  notes?: string
  opening_balance?: number
}): Promise<ShopCustomer> {
  const wsId = requireWorkspaceId(input.workspace_id)
  assertShopSchemaReady()
  const cleanName = input.name.trim()
  if (!cleanName) throw new Error("Customer name is required.")

  const { data, error } = await supabase
    .from("shop_customers")
    .insert({
      workspace_id: wsId,
      name: cleanName,
      phone: input.phone?.trim() || null,
      notes: input.notes?.trim() || null,
      opening_balance: roundINR(Number(input.opening_balance || 0)),
    })
    .select()
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopCustomer
}

export async function updateShopCustomer(
  customerId: string,
  workspaceId: string,
  updates: Partial<{ name: string; phone: string | null; notes: string | null; opening_balance: number; is_active: boolean }>
): Promise<ShopCustomer> {
  const wsId = requireWorkspaceId(workspaceId)
  assertShopSchemaReady()
  if (updates.name !== undefined && !updates.name.trim()) {
    throw new Error("Customer name is required.")
  }

  const payload: Record<string, unknown> = {}
  if (updates.name !== undefined) payload.name = updates.name.trim()
  if (updates.phone !== undefined) payload.phone = updates.phone?.trim() || null
  if (updates.notes !== undefined) payload.notes = updates.notes?.trim() || null
  if (updates.opening_balance !== undefined) payload.opening_balance = roundINR(Number(updates.opening_balance))
  if (updates.is_active !== undefined) payload.is_active = updates.is_active

  const { data, error } = await supabase
    .from("shop_customers")
    .update(payload)
    .eq("id", customerId)
    .eq("workspace_id", wsId)
    .select()
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopCustomer
}

export async function createShopSupplier(input: {
  workspace_id: string
  name: string
  phone?: string
  notes?: string
}): Promise<ShopDealerOption> {
  const wsId = requireWorkspaceId(input.workspace_id)
  const cleanName = input.name.trim()
  if (!cleanName) throw new Error("Supplier name is required.")

  const { data, error } = await supabase
    .from("dealers")
    .insert({
      workspace_id: wsId,
      name: cleanName,
      phone: input.phone?.trim() || null,
      notes: input.notes?.trim() || null,
      opening_balance: 0,
    })
    .select("id, workspace_id, name, phone, notes")
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopDealerOption
}

export async function updateShopSupplier(input: {
  workspace_id: string
  dealer_id: string
  name: string
  phone?: string | null
  notes?: string | null
}): Promise<ShopDealerOption> {
  const wsId = requireWorkspaceId(input.workspace_id)
  if (!input.dealer_id?.trim()) throw new Error("Supplier ID is required.")
  const cleanName = input.name.trim()
  if (!cleanName) throw new Error("Supplier name is required.")

  const { data, error } = await supabase
    .from("dealers")
    .update({
      name: cleanName,
      phone: input.phone?.trim() || null,
      notes: input.notes?.trim() || null,
    })
    .eq("id", input.dealer_id)
    .eq("workspace_id", wsId)
    .select("id, workspace_id, name, phone, notes")
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopDealerOption
}

export async function createShopProduct(input: {
  workspace_id: string
  dealer_id: string
  name: string
  unit: string
  category?: string | null
  image_url?: string | null
  buying_cost: number
  wholesale_price?: number | null
  retail_price?: number | null
}): Promise<ShopProductOption> {
  const wsId = requireWorkspaceId(input.workspace_id)
  const cleanName = input.name.trim()
  if (!cleanName) throw new Error("Product name is required.")
  if (!input.dealer_id) throw new Error("Please select or add a Buying Dealer first.")
  const buyingCost = Number(input.buying_cost)
  if (!Number.isFinite(buyingCost) || buyingCost < 0) {
    throw new Error("Buy cost must be zero or positive.")
  }
  const wholesale =
    input.wholesale_price !== undefined && input.wholesale_price !== null
      ? Number(input.wholesale_price)
      : null
  const retail =
    input.retail_price !== undefined && input.retail_price !== null ? Number(input.retail_price) : null
  if (wholesale !== null && (!Number.isFinite(wholesale) || wholesale < 0)) {
    throw new Error("Wholesale price cannot be negative.")
  }
  if (retail !== null && (!Number.isFinite(retail) || retail < 0)) {
    throw new Error("Retail price cannot be negative.")
  }

  const trimmedImage = input.image_url?.trim() || null

  // Strictly pass stock_quantity: 0 so Shop never mutates Wholesale products.stock_quantity.
  const created = await createProduct({
    workspace_id: wsId,
    dealer_id: input.dealer_id,
    name: cleanName,
    unit: input.unit.trim() || "pcs",
    category: input.category?.trim() || null,
    ...(trimmedImage ? { image_url: trimmedImage } : {}),
    buying_cost: roundINR(buyingCost),
    wholesale_price: wholesale !== null ? roundINR(wholesale) : null,
    retail_price: retail !== null ? roundINR(retail) : null,
    stock_quantity: 0,
  })

  return {
    id: created.id,
    workspace_id: created.workspace_id || wsId,
    dealer_id: created.dealer_id,
    name: created.name,
    unit: created.unit,
    category: created.category ?? null,
    image_url: created.image_url ?? trimmedImage ?? null,
    buying_cost: Number(created.buying_cost || 0),
    wholesale_price: created.wholesale_price ?? null,
    retail_price: created.retail_price ?? null,
  }
}

export async function updateShopProductCatalog(input: {
  workspace_id: string
  product_id: string
  name?: string
  dealer_id?: string
  unit?: string
  category?: string | null
  image_url?: string | null
  buying_cost?: number
  wholesale_price?: number | null
  retail_price?: number | null
}): Promise<ShopProductOption> {
  const wsId = requireWorkspaceId(input.workspace_id)
  if (!input.product_id) throw new Error("Product is required.")

  const updates: Record<string, unknown> = {}
  if (input.name !== undefined) {
    const clean = input.name.trim()
    if (!clean) throw new Error("Product name is required.")
    updates.name = clean
  }
  if (input.dealer_id !== undefined) updates.dealer_id = input.dealer_id
  if (input.unit !== undefined) updates.unit = input.unit.trim() || "pcs"
  if (input.category !== undefined) updates.category = input.category?.trim() || null
  if (input.image_url !== undefined) updates.image_url = input.image_url?.trim() || null
  if (input.buying_cost !== undefined) {
    const buyingCost = Number(input.buying_cost)
    if (!Number.isFinite(buyingCost) || buyingCost < 0) {
      throw new Error("Buy cost cannot be negative.")
    }
    updates.buying_cost = roundINR(buyingCost)
  }
  if (input.wholesale_price !== undefined) {
    updates.wholesale_price =
      input.wholesale_price !== null ? roundINR(Number(input.wholesale_price)) : null
  }
  if (input.retail_price !== undefined) {
    updates.retail_price = input.retail_price !== null ? roundINR(Number(input.retail_price)) : null
  }

  // Never modifies products.stock_quantity (Shop inventory stays isolated in shop_inventory).
  const updated = await updateProduct(input.product_id, updates)
  return {
    id: updated.id,
    workspace_id: updated.workspace_id || wsId,
    dealer_id: updated.dealer_id,
    name: updated.name,
    unit: updated.unit,
    category: updated.category ?? null,
    image_url: updated.image_url ?? (input.image_url !== undefined ? input.image_url : null),
    buying_cost: Number(updated.buying_cost || 0),
    wholesale_price: updated.wholesale_price ?? null,
    retail_price: updated.retail_price ?? null,
  }
}

export async function syncShopProductPricing(input: {
  workspace_id: string
  product_id: string
  buying_cost: number
  wholesale_price?: number | null
  retail_price?: number | null
  unit?: string
}): Promise<void> {
  requireWorkspaceId(input.workspace_id)
  if (!input.product_id) throw new Error("Product is required.")
  const buyingCost = Number(input.buying_cost)
  if (!Number.isFinite(buyingCost) || buyingCost < 0) {
    throw new Error("Buy cost cannot be negative.")
  }
  const updates: {
    buying_cost: number
    wholesale_price?: number | null
    retail_price?: number | null
    unit?: string
  } = {
    buying_cost: roundINR(buyingCost),
  }
  if (input.wholesale_price !== undefined) {
    updates.wholesale_price =
      input.wholesale_price !== null ? roundINR(Number(input.wholesale_price)) : null
  }
  if (input.retail_price !== undefined) {
    updates.retail_price = input.retail_price !== null ? roundINR(Number(input.retail_price)) : null
  }
  if (input.unit !== undefined && input.unit.trim()) {
    updates.unit = input.unit.trim()
  }
  await updateProduct(input.product_id, updates)
}

// ============================================================================
// INVENTORY CRUD (ISOLATED FROM public.products.stock_quantity)
// ============================================================================

export async function upsertShopInventory(input: {
  workspace_id: string
  product_id: string
  quantity_on_hand: number
  cost_price: number
  low_stock_threshold?: number | null
  notes?: string | null
}): Promise<ShopInventoryRecord> {
  const wsId = requireWorkspaceId(input.workspace_id)
  assertShopSchemaReady()
  if (!input.product_id) throw new Error("Product is required.")
  if (input.quantity_on_hand < 0) throw new Error("Stock quantity cannot be negative.")
  if (input.cost_price < 0) throw new Error("Cost price cannot be negative.")

  const { data, error } = await supabase
    .from("shop_inventory")
    .upsert(
      {
        workspace_id: wsId,
        product_id: input.product_id,
        quantity_on_hand: roundQty(Number(input.quantity_on_hand)),
        cost_price: roundINR(Number(input.cost_price)),
        low_stock_threshold:
          input.low_stock_threshold !== undefined && input.low_stock_threshold !== null
            ? roundQty(Number(input.low_stock_threshold))
            : null,
        notes: input.notes?.trim() || null,
      },
      { onConflict: "workspace_id,product_id" }
    )
    .select("*, product:products(*)")
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopInventoryRecord
}

// ============================================================================
// MULTI-PRODUCT PURCHASES (ATOMIC CREATE, EDIT, STATUS CHANGE, CANCEL)
// ============================================================================

export interface SaveShopPurchaseInput {
  workspace_id: string
  purchase_id?: string | null
  dealer_id: string
  purchase_date: string
  status?: Exclude<ShopPurchaseStatus, "CANCELLED">
  amount_paid?: number
  payment_method?: string
  reference?: string
  notes?: string
  idempotency_key?: string | null
  items: Array<{ product_id: string; quantity: number; unit_cost: number; notes?: string }>
}

export async function saveShopPurchase(input: SaveShopPurchaseInput): Promise<string> {
  const wsId = requireWorkspaceId(input.workspace_id)
  assertShopSchemaReady()
  if (!input.dealer_id) throw new Error("Supplier is required.")
  if (!input.items.length) throw new Error("At least one product line is required.")
  const idempotencyKey = !input.purchase_id ? input.idempotency_key?.trim() || null : null

  const { data, error } = await supabase.rpc("shop_save_purchase", {
    p_workspace_id: wsId,
    p_purchase_id: input.purchase_id || null,
    p_dealer_id: input.dealer_id,
    p_purchase_date: input.purchase_date,
    p_status: input.status || "RECEIVED",
    p_amount_paid: roundINR(Number(input.amount_paid || 0)),
    p_payment_method: (input.payment_method || "CASH").toUpperCase(),
    p_reference: input.reference?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_items: input.items.map((it) => ({
      product_id: it.product_id,
      quantity: roundQty(Number(it.quantity)),
      unit_cost: roundINR(Number(it.unit_cost)),
      notes: it.notes?.trim() || null,
    })),
    ...(idempotencyKey ? { p_idempotency_key: idempotencyKey } : {}),
  })

  if (error) throw formatShopSupabaseError(error)
  return data as string
}

export async function markShopPurchaseReceived(workspaceId: string, purchaseId: string): Promise<void> {
  const wsId = requireWorkspaceId(workspaceId)
  assertShopSchemaReady()
  const { error } = await supabase
    .from("shop_purchases")
    .update({ status: "RECEIVED" })
    .eq("id", purchaseId)
    .eq("workspace_id", wsId)

  if (error) throw formatShopSupabaseError(error)
}

export async function cancelShopPurchase(
  workspaceId: string,
  purchaseId: string,
  reason?: string
): Promise<void> {
  const wsId = requireWorkspaceId(workspaceId)
  assertShopSchemaReady()
  const { error } = await supabase
    .from("shop_purchases")
    .update({
      status: "CANCELLED",
      cancel_reason: reason?.trim() || "Cancelled by user",
    })
    .eq("id", purchaseId)
    .eq("workspace_id", wsId)

  if (error) throw formatShopSupabaseError(error)
}

// ============================================================================
// MULTI-PRODUCT SALES (UNIFIED RETAIL & WHOLESALE ATOMIC CREATE, EDIT, CANCEL)
// ============================================================================

export interface SaveShopSaleInput {
  workspace_id: string
  sale_id?: string | null
  sale_type: ShopSaleType
  customer_id?: string | null
  customer_phone?: string | null
  sale_date: string
  amount_paid?: number
  payment_method?: string
  notes?: string
  idempotency_key?: string | null
  items: Array<{
    product_id: string
    quantity: number
    selling_price: number
    discount_amount?: number
    unit_cost?: number
    notes?: string
  }>
}

export async function saveShopSale(input: SaveShopSaleInput): Promise<string> {
  const wsId = requireWorkspaceId(input.workspace_id)
  assertShopSchemaReady()
  if (!input.items.length) throw new Error("At least one product line is required.")
  const idempotencyKey = !input.sale_id ? input.idempotency_key?.trim() || null : null

  const { data, error } = await supabase.rpc("shop_save_sale", {
    p_workspace_id: wsId,
    p_sale_id: input.sale_id || null,
    p_sale_type: input.sale_type,
    p_customer_id: input.customer_id || null,
    p_sale_date: input.sale_date,
    p_amount_paid: roundINR(Number(input.amount_paid || 0)),
    p_payment_method: (input.payment_method || "CASH").toUpperCase(),
    p_notes: input.notes?.trim() || null,
    p_items: input.items.map((it) => ({
      product_id: it.product_id,
      quantity: roundQty6(Number(it.quantity)),
      selling_price: roundINR(Number(it.selling_price)),
      ...(it.discount_amount && Number(it.discount_amount) > 0
        ? { discount_amount: roundINR(Number(it.discount_amount)) }
        : { discount_amount: 0 }),
      ...(it.unit_cost !== undefined ? { unit_cost: roundINR(Number(it.unit_cost)) } : {}),
      notes: it.notes?.trim() || null,
    })),
    p_idempotency_key: idempotencyKey || undefined,
    p_customer_phone: input.customer_phone?.trim() || null,
  })

  if (error) throw formatShopSupabaseError(error)
  return data as string
}

export async function cancelShopSale(
  workspaceId: string,
  saleId: string,
  reason?: string
): Promise<void> {
  const wsId = requireWorkspaceId(workspaceId)
  assertShopSchemaReady()
  const { error } = await supabase
    .from("shop_sales")
    .update({
      status: "CANCELLED",
      cancel_reason: reason?.trim() || "Cancelled by user",
    })
    .eq("id", saleId)
    .eq("workspace_id", wsId)

  if (error) throw formatShopSupabaseError(error)
}

// ============================================================================
// EXPENSES CRUD
// ============================================================================

export async function createShopExpense(input: {
  workspace_id: string
  expense_date: string
  category: string
  description: string
  amount: number
  payment_method?: string
  payment_status?: "PAID" | "UNPAID"
  notes?: string
  idempotency_key?: string | null
}): Promise<ShopExpense> {
  const wsId = requireWorkspaceId(input.workspace_id)
  assertShopSchemaReady()
  if (!(input.amount > 0)) throw new Error("Expense amount must be greater than zero.")
  if (!input.description.trim()) throw new Error("Expense description is required.")
  const idempotencyKey = input.idempotency_key?.trim() || null

  const { data, error } = await supabase
    .from("shop_expenses")
    .insert({
      workspace_id: wsId,
      expense_date: input.expense_date,
      category: input.category,
      description: input.description.trim(),
      amount: roundINR(Number(input.amount)),
      payment_method: (input.payment_method || "CASH").toUpperCase(),
      payment_status: input.payment_status || "PAID",
      notes: input.notes?.trim() || null,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
    })
    .select()
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopExpense
}

export async function updateShopExpense(
  expenseId: string,
  workspaceId: string,
  updates: Partial<{
    expense_date: string
    category: string
    description: string
    amount: number
    payment_method: string
    payment_status: "PAID" | "UNPAID"
    notes: string | null
  }>
): Promise<ShopExpense> {
  const wsId = requireWorkspaceId(workspaceId)
  assertShopSchemaReady()
  if (updates.amount !== undefined && !(updates.amount > 0)) {
    throw new Error("Expense amount must be greater than zero.")
  }
  if (updates.description !== undefined && !updates.description.trim()) {
    throw new Error("Expense description is required.")
  }

  const { data, error } = await supabase
    .from("shop_expenses")
    .update({
      ...updates,
      ...(updates.amount !== undefined ? { amount: roundINR(Number(updates.amount)) } : {}),
      ...(updates.description !== undefined ? { description: updates.description.trim() } : {}),
      ...(updates.payment_method !== undefined ? { payment_method: updates.payment_method.toUpperCase() } : {}),
    })
    .eq("id", expenseId)
    .eq("workspace_id", wsId)
    .select()
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopExpense
}

export async function cancelShopExpense(workspaceId: string, expenseId: string): Promise<void> {
  const wsId = requireWorkspaceId(workspaceId)
  assertShopSchemaReady()
  const { error } = await supabase
    .from("shop_expenses")
    .update({ status: "CANCELLED" })
    .eq("id", expenseId)
    .eq("workspace_id", wsId)

  if (error) throw formatShopSupabaseError(error)
}

// ============================================================================
// SIMPLE RECORDS CRUD (PAYMENTS, CAPITAL, PROFIT PAYOUTS, NOTES)
// ============================================================================

export async function createShopRecord(input: {
  workspace_id: string
  record_type: ShopRecordType
  record_date: string
  customer_id?: string | null
  dealer_id?: string | null
  purchase_id?: string | null
  sale_id?: string | null
  party_label?: string | null
  amount: number
  payment_method?: string | null
  notes?: string | null
  idempotency_key?: string | null
}): Promise<ShopRecord> {
  const wsId = requireWorkspaceId(input.workspace_id)
  assertShopSchemaReady()
  if (input.record_type !== "NOTE" && !(input.amount > 0)) {
    throw new Error("Amount must be greater than zero.")
  }
  const idempotencyKey = input.idempotency_key?.trim() || null

  const { data, error } = await supabase
    .from("shop_records")
    .insert({
      workspace_id: wsId,
      record_type: input.record_type,
      record_date: input.record_date,
      customer_id: input.customer_id || null,
      dealer_id: input.dealer_id || null,
      purchase_id: input.purchase_id || null,
      sale_id: input.sale_id || null,
      party_label: input.party_label?.trim() || null,
      amount: roundINR(Number(input.amount || 0)),
      payment_method: input.payment_method
        ? input.payment_method.toUpperCase()
        : input.record_type === "NOTE"
          ? null
          : "CASH",
      notes: input.notes?.trim() || null,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
    })
    .select("*, customer:shop_customers(id, name), dealer:dealers(id, name)")
    .single()

  if (error) throw formatShopSupabaseError(error)
  return data as ShopRecord
}

export async function cancelShopRecord(workspaceId: string, recordId: string): Promise<void> {
  const wsId = requireWorkspaceId(workspaceId)
  assertShopSchemaReady()
  const { error } = await supabase
    .from("shop_records")
    .update({ status: "CANCELLED" })
    .eq("id", recordId)
    .eq("workspace_id", wsId)

  if (error) throw formatShopSupabaseError(error)
}

// ============================================================================
// SAFE PERMANENT DELETE RPCS (SALES, PURCHASES, EXPENSES, RECORDS)
// ============================================================================

async function callShopDeleteRpc(
  rpcName: "shop_delete_sale" | "shop_delete_purchase" | "shop_delete_expense" | "shop_delete_record",
  idParamKey: "p_sale_id" | "p_purchase_id" | "p_expense_id" | "p_record_id",
  entryId: string,
  entryLabel: string,
  workspaceId: string
): Promise<void> {
  const wsId = requireWorkspaceId(workspaceId)
  const cleanId = entryId?.trim()
  if (!cleanId) {
    throw new ShopDatabaseError({
      category: "UNKNOWN",
      retryable: false,
      originalMessage: `${entryLabel} ID is required.`,
      message: `${entryLabel} ID is required.`,
    })
  }
  assertShopSchemaReady()

  const { error } = await supabase.rpc(rpcName, {
    p_workspace_id: wsId,
    [idParamKey]: cleanId,
  })

  if (error) throw formatShopSupabaseError(error)
}

export async function deleteShopSale(workspaceId: string, saleId: string): Promise<void> {
  return callShopDeleteRpc("shop_delete_sale", "p_sale_id", saleId, "Sale", workspaceId)
}

export async function deleteShopPurchase(workspaceId: string, purchaseId: string): Promise<void> {
  return callShopDeleteRpc("shop_delete_purchase", "p_purchase_id", purchaseId, "Purchase", workspaceId)
}

export async function deleteShopExpense(workspaceId: string, expenseId: string): Promise<void> {
  return callShopDeleteRpc("shop_delete_expense", "p_expense_id", expenseId, "Expense", workspaceId)
}

export async function deleteShopRecord(workspaceId: string, recordId: string): Promise<void> {
  return callShopDeleteRpc("shop_delete_record", "p_record_id", recordId, "Record", workspaceId)
}

// ============================================================================
// DASHBOARD & REPORTING AGGREGATOR
// ============================================================================

export interface ShopSalesPeriodSnapshot {
  totalSales: number
  retailSales: number
  wholesaleSales: number
  totalCost: number
  grossProfit: number
  recognizedExpenses: number
  netProfit: number
  salesCount: number
  marginPercent: number
}

export function computeShopSalesSnapshots(
  bundle: Pick<ShopWorkspaceBundle, "sales" | "expenses" | "records">,
  saleTypeFilter: ShopSaleTypeFilter = "ALL"
): {
  thisMonth: ShopSalesPeriodSnapshot
  overall: ShopSalesPeriodSnapshot
} {
  const buildSnapshot = (startDate: string | null, endDate: string | null): ShopSalesPeriodSnapshot => {
    const summary = computeShopProfitSummary({
      sales: bundle.sales,
      expenses: bundle.expenses,
      records: bundle.records,
      saleTypeFilter,
      startDate,
      endDate,
    })
    const completedInRange = bundle.sales.filter(
      (s) =>
        s.status === "COMPLETED" &&
        (saleTypeFilter === "ALL" || s.sale_type === saleTypeFilter) &&
        isDateWithinRange(s.sale_date, startDate, endDate)
    )
    const retailSales = roundINR(
      completedInRange
        .filter((s) => s.sale_type === "RETAIL")
        .reduce((acc, s) => roundINR(acc + Number(s.total_amount || 0)), 0)
    )
    const wholesaleSales = roundINR(
      completedInRange
        .filter((s) => s.sale_type === "WHOLESALE")
        .reduce((acc, s) => roundINR(acc + Number(s.total_amount || 0)), 0)
    )
    const salesCount = completedInRange.length
    const marginPercent =
      summary.grossSalesRevenue > 0
        ? roundINR((summary.grossProfit / summary.grossSalesRevenue) * 100)
        : 0

    return {
      totalSales: summary.grossSalesRevenue,
      retailSales,
      wholesaleSales,
      totalCost: summary.totalCost,
      grossProfit: summary.grossProfit,
      recognizedExpenses: summary.recognizedExpenses,
      netProfit: summary.netProfit,
      salesCount,
      marginPercent,
    }
  }

  const monthRange = resolveShopDateRange("THIS_MONTH")
  return {
    thisMonth: buildSnapshot(monthRange.startDate, monthRange.endDate),
    overall: buildSnapshot(null, null),
  }
}

export interface ShopSalesDateRow {
  date: string
  salesCount: number
  retailSales: number
  wholesaleSales: number
  totalSales: number
  totalCost: number
  grossProfit: number
  amountPaid: number
  balanceDue: number
}

export interface ShopSalesMonthRow {
  month: string
  label: string
  salesCount: number
  retailSales: number
  wholesaleSales: number
  totalSales: number
  totalCost: number
  grossProfit: number
  expensesTotal: number
  netProfit: number
  amountPaid: number
  balanceDue: number
}

export function formatShopMonthLabel(monthKey: string): string {
  const parts = monthKey.split("-")
  if (parts.length !== 2) return monthKey
  const y = Number(parts[0])
  const m = Number(parts[1])
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return monthKey
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  })
}

export function buildShopSalesBreakdownByDateAndMonth(
  bundle: Pick<ShopWorkspaceBundle, "sales" | "expenses" | "customers" | "records">,
  saleTypeFilter: ShopSaleTypeFilter = "ALL"
): {
  byDate: ShopSalesDateRow[]
  byMonth: ShopSalesMonthRow[]
  availableMonths: string[]
} {
  const { linkedPaymentBySaleId } = computeCustomerReceivables(
    bundle.sales,
    bundle.customers,
    bundle.records
  )

  const dateMap = new Map<string, ShopSalesDateRow>()
  const monthMap = new Map<string, ShopSalesMonthRow>()
  const monthsSet = new Set<string>()

  const getOrInitMonth = (monthKey: string): ShopSalesMonthRow => {
    const existing = monthMap.get(monthKey)
    if (existing) return existing
    const row: ShopSalesMonthRow = {
      month: monthKey,
      label: formatShopMonthLabel(monthKey),
      salesCount: 0,
      retailSales: 0,
      wholesaleSales: 0,
      totalSales: 0,
      totalCost: 0,
      grossProfit: 0,
      expensesTotal: 0,
      netProfit: 0,
      amountPaid: 0,
      balanceDue: 0,
    }
    monthMap.set(monthKey, row)
    return row
  }

  for (const s of bundle.sales) {
    if (s.status !== "COMPLETED") continue
    const monthKey = s.sale_date.slice(0, 7)
    if (monthKey) monthsSet.add(monthKey)
    if (saleTypeFilter !== "ALL" && s.sale_type !== saleTypeFilter) continue

    const dateKey = s.sale_date.slice(0, 10)
    const rev = Number(s.total_amount || 0)
    const cost = Number(s.total_cost || 0)
    const gp = roundINR(rev - cost)
    const laterPaid = linkedPaymentBySaleId.get(s.id) || 0
    const paid = roundINR(Number(s.amount_paid || 0) + laterPaid)
    const due = Math.max(0, roundINR(rev - paid))

    const d = dateMap.get(dateKey) || {
      date: dateKey,
      salesCount: 0,
      retailSales: 0,
      wholesaleSales: 0,
      totalSales: 0,
      totalCost: 0,
      grossProfit: 0,
      amountPaid: 0,
      balanceDue: 0,
    }
    d.salesCount += 1
    if (s.sale_type === "RETAIL") d.retailSales = roundINR(d.retailSales + rev)
    else d.wholesaleSales = roundINR(d.wholesaleSales + rev)
    d.totalSales = roundINR(d.totalSales + rev)
    d.totalCost = roundINR(d.totalCost + cost)
    d.grossProfit = roundINR(d.grossProfit + gp)
    d.amountPaid = roundINR(d.amountPaid + paid)
    d.balanceDue = roundINR(d.balanceDue + due)
    dateMap.set(dateKey, d)

    const m = getOrInitMonth(monthKey)
    m.salesCount += 1
    if (s.sale_type === "RETAIL") m.retailSales = roundINR(m.retailSales + rev)
    else m.wholesaleSales = roundINR(m.wholesaleSales + rev)
    m.totalSales = roundINR(m.totalSales + rev)
    m.totalCost = roundINR(m.totalCost + cost)
    m.grossProfit = roundINR(m.grossProfit + gp)
    m.netProfit = roundINR(m.grossProfit - m.expensesTotal)
    m.amountPaid = roundINR(m.amountPaid + paid)
    m.balanceDue = roundINR(m.balanceDue + due)
  }

  for (const e of bundle.expenses) {
    if (e.status !== "ACTIVE") continue
    const monthKey = e.expense_date.slice(0, 7)
    if (!monthKey) continue
    monthsSet.add(monthKey)
    const m = getOrInitMonth(monthKey)
    m.expensesTotal = roundINR(m.expensesTotal + Number(e.amount || 0))
    m.netProfit = roundINR(m.grossProfit - m.expensesTotal)
  }

  const byDate = Array.from(dateMap.values()).sort((a, b) => b.date.localeCompare(a.date))
  const byMonth = Array.from(monthMap.values())
    .filter((m) => m.salesCount > 0 || m.expensesTotal > 0)
    .sort((a, b) => b.month.localeCompare(a.month))
  const availableMonths = Array.from(monthsSet).sort((a, b) => b.localeCompare(a))

  return { byDate, byMonth, availableMonths }
}

export function buildShopDashboardSummary(
  bundle: ShopWorkspaceBundle,
  options: {
    preset: ShopDateRangePreset
    customStart?: string
    customEnd?: string
    saleTypeFilter?: ShopSaleTypeFilter
  }
) {
  const saleTypeFilter = options.saleTypeFilter || "ALL"
  const { startDate, endDate } = resolveShopDateRange(options.preset, options.customStart, options.customEnd)

  const activeSalesInPeriod = bundle.sales.filter(
    (s) => s.status === "COMPLETED" && isDateWithinRange(s.sale_date, startDate, endDate)
  )
  const retailSalesInPeriod = activeSalesInPeriod.filter((s) => s.sale_type === "RETAIL")
  const wholesaleSalesInPeriod = activeSalesInPeriod.filter((s) => s.sale_type === "WHOLESALE")
  const filteredSales =
    saleTypeFilter === "ALL"
      ? activeSalesInPeriod
      : activeSalesInPeriod.filter((s) => s.sale_type === saleTypeFilter)

  const filteredPurchases = bundle.purchases.filter(
    (p) => p.status !== "CANCELLED" && isDateWithinRange(p.purchase_date, startDate, endDate)
  )
  const filteredExpenses = bundle.expenses.filter(
    (e) => e.status === "ACTIVE" && isDateWithinRange(e.expense_date, startDate, endDate)
  )

  const profitSummary = computeShopProfitSummary({
    sales: bundle.sales,
    expenses: bundle.expenses,
    records: bundle.records,
    saleTypeFilter,
    startDate,
    endDate,
  })

  const retailSalesTotal = retailSalesInPeriod.reduce((s, r) => roundINR(s + Number(r.total_amount || 0)), 0)
  const wholesaleSalesTotal = wholesaleSalesInPeriod.reduce((s, r) => roundINR(s + Number(r.total_amount || 0)), 0)
  const allSalesUnfilteredTotal = activeSalesInPeriod.reduce((s, r) => roundINR(s + Number(r.total_amount || 0)), 0)
  const totalPurchases = filteredPurchases.reduce((s, p) => roundINR(s + Number(p.total_amount || 0)), 0)
  const cashCollectedOnSales = filteredSales.reduce((s, r) => roundINR(s + Number(r.amount_paid || 0)), 0)

  const invMetrics = summarizeInventoryMetrics(bundle.inventory)
  const supplierSummary = computeSupplierPayables(bundle.purchases, bundle.dealers, bundle.records)
  const customerSummary = computeCustomerReceivables(bundle.sales, bundle.customers, bundle.records)
  const expenseBreakdown = computeExpenseCategoryBreakdown(filteredExpenses)
  const salesSnapshots = computeShopSalesSnapshots(bundle, saleTypeFilter)

  const dailyMap = new Map<string, { date: string; sales: number; netProfit: number }>()
  const monthlyMap = new Map<string, { month: string; sales: number; grossProfit: number; netProfit: number }>()

  for (const s of filteredSales) {
    const day = s.sale_date.slice(0, 10)
    const month = day.slice(0, 7)
    const rev = Number(s.total_amount || 0)
    const gp = roundINR(rev - Number(s.total_cost || 0))

    const d = dailyMap.get(day) || { date: day, sales: 0, netProfit: 0 }
    d.sales = roundINR(d.sales + rev)
    d.netProfit = roundINR(d.netProfit + gp)
    dailyMap.set(day, d)

    const m = monthlyMap.get(month) || { month, sales: 0, grossProfit: 0, netProfit: 0 }
    m.sales = roundINR(m.sales + rev)
    m.grossProfit = roundINR(m.grossProfit + gp)
    m.netProfit = roundINR(m.netProfit + gp)
    monthlyMap.set(month, m)
  }

  for (const e of filteredExpenses) {
    const day = e.expense_date.slice(0, 10)
    const month = day.slice(0, 7)
    const amt = Number(e.amount || 0)

    const d = dailyMap.get(day) || { date: day, sales: 0, netProfit: 0 }
    d.netProfit = roundINR(d.netProfit - amt)
    dailyMap.set(day, d)

    const m = monthlyMap.get(month) || { month, sales: 0, grossProfit: 0, netProfit: 0 }
    m.netProfit = roundINR(m.netProfit - amt)
    monthlyMap.set(month, m)
  }

  // Best-selling product breakdown
  const prodMap = new Map<
    string,
    { productId: string; productName: string; unit: string; quantitySold: number; revenue: number; cost: number; profit: number }
  >()
  for (const s of filteredSales) {
    for (const item of s.items || []) {
      const cur = prodMap.get(item.product_id) || {
        productId: item.product_id,
        productName: item.product?.name || "Product",
        unit: item.product?.unit || "pcs",
        quantitySold: 0,
        revenue: 0,
        cost: 0,
        profit: 0,
      }
      const qty = Number(item.quantity || 0)
      const rev = Number(item.line_total || 0)
      const cost = roundINR(qty * Number(item.unit_cost || 0))
      cur.quantitySold = roundQty(cur.quantitySold + qty)
      cur.revenue = roundINR(cur.revenue + rev)
      cur.cost = roundINR(cur.cost + cost)
      cur.profit = roundINR(cur.revenue - cur.cost)
      prodMap.set(item.product_id, cur)
    }
  }
  const productBreakdown = Array.from(prodMap.values()).sort((a, b) => b.revenue - a.revenue)

  return {
    range: { startDate, endDate },
    saleTypeFilter,
    kpis: {
      totalSales: profitSummary.grossSalesRevenue,
      retailSales: retailSalesTotal,
      wholesaleSales: wholesaleSalesTotal,
      retailSalesCount: retailSalesInPeriod.length,
      wholesaleSalesCount: wholesaleSalesInPeriod.length,
      allSalesUnfilteredTotal,
      allSalesEqualsRetailPlusWholesale:
        Math.abs(allSalesUnfilteredTotal - (retailSalesTotal + wholesaleSalesTotal)) < 0.01,
      cashCollectedOnSales,
      totalPurchases,
      grossProfit: profitSummary.grossProfit,
      totalExpenses: profitSummary.recognizedExpenses,
      netProfit: profitSummary.netProfit,
      aaqibShare: profitSummary.aaqibShare,
      umarShare: profitSummary.umarShare,
      netCapital: profitSummary.netCapital,
      currentInventoryQuantity: invMetrics.totalUnits,
      currentInventoryValue: invMetrics.totalCostValue,
      supplierPayable: supplierSummary.totalPayable,
      customerReceivable: customerSummary.totalOutstanding,
      thisMonthSales: salesSnapshots.thisMonth.totalSales,
      thisMonthGrossProfit: salesSnapshots.thisMonth.grossProfit,
      thisMonthNetProfit: salesSnapshots.thisMonth.netProfit,
      overallSales: salesSnapshots.overall.totalSales,
      overallGrossProfit: salesSnapshots.overall.grossProfit,
      overallNetProfit: salesSnapshots.overall.netProfit,
    },
    salesSnapshots,
    profitSummary,
    expenseBreakdown,
    productBreakdown,
    lowStockItems: invMetrics.lowStockItems,
    filteredSales,
    filteredPurchases,
    dailyTrends: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    monthlyTrends: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
  }
}

export type ShopCSVReportType =
  | "SHOP_SALES"
  | "SHOP_PURCHASES"
  | "SHOP_INVENTORY"
  | "SHOP_EXPENSES"
  | "SHOP_PROFIT_AND_CAPITAL"

export function buildShopReportCSV(
  type: ShopCSVReportType,
  bundle: ShopWorkspaceBundle,
  options?: { saleTypeFilter?: ShopSaleTypeFilter }
): string {
  if (type === "SHOP_SALES") {
    const header = "ID,Date,Type,Customer,Items,Total,Cost,Profit,PaidAtSale,Method,Status,PaymentStatus,Notes"
    const activeFilter = options?.saleTypeFilter || "ALL"
    const targetSales =
      activeFilter === "ALL"
        ? bundle.sales
        : bundle.sales.filter((s) => s.sale_type === activeFilter)
    const rows = targetSales.map((s) => {
      const itemsSummary = (s.items || [])
        .map((i) => `${i.product?.name || i.product_id} (${i.quantity} @ ${i.selling_price})`)
        .join("; ")
      const profit = roundINR(Number(s.total_amount || 0) - Number(s.total_cost || 0))
      return [
        escapeCSV(s.id),
        escapeCSV(s.sale_date),
        escapeCSV(s.sale_type),
        escapeCSV(s.customer?.name || "Walk-in"),
        escapeCSV(itemsSummary),
        escapeCSV(s.total_amount),
        escapeCSV(s.total_cost),
        escapeCSV(profit),
        escapeCSV(s.amount_paid),
        escapeCSV(s.payment_method),
        escapeCSV(s.status),
        escapeCSV(s.payment_status),
        escapeCSV(s.notes || ""),
      ].join(",")
    })
    return [header, ...rows].join("\n")
  }

  if (type === "SHOP_PURCHASES") {
    const header = "ID,Date,Supplier,Status,Items,Total,PaidAtPurchase,BalanceDue,PaymentStatus,Reference"
    const rows = bundle.purchases.map((p) => {
      const itemsSummary = (p.items || [])
        .map((i) => `${i.product?.name || i.product_id} (${i.quantity} @ ${i.unit_cost})`)
        .join("; ")
      return [
        escapeCSV(p.id),
        escapeCSV(p.purchase_date),
        escapeCSV(p.dealer?.name || p.dealer_id),
        escapeCSV(p.status),
        escapeCSV(itemsSummary),
        escapeCSV(p.total_amount),
        escapeCSV(p.amount_paid),
        escapeCSV(p.balance_due),
        escapeCSV(p.payment_status),
        escapeCSV(p.reference || ""),
      ].join(",")
    })
    return [header, ...rows].join("\n")
  }

  if (type === "SHOP_INVENTORY") {
    const header = "Product,Unit,QuantityOnHand,CostPrice,InventoryValue,RetailPrice,WholesalePrice,LowStockThreshold"
    const rows = bundle.inventory.map((inv) =>
      [
        escapeCSV(inv.product?.name || inv.product_id),
        escapeCSV(inv.product?.unit || ""),
        escapeCSV(inv.quantity_on_hand),
        escapeCSV(inv.cost_price),
        escapeCSV(roundINR(Number(inv.quantity_on_hand) * Number(inv.cost_price))),
        escapeCSV(inv.product?.retail_price ?? ""),
        escapeCSV(inv.product?.wholesale_price ?? ""),
        escapeCSV(inv.low_stock_threshold ?? 2),
      ].join(",")
    )
    return [header, ...rows].join("\n")
  }

  if (type === "SHOP_EXPENSES") {
    const header = "ID,Date,Category,Description,Amount,Method,PaymentStatus,RecordStatus,Notes"
    const rows = bundle.expenses.map((e) =>
      [
        escapeCSV(e.id),
        escapeCSV(e.expense_date),
        escapeCSV(e.category),
        escapeCSV(e.description),
        escapeCSV(e.amount),
        escapeCSV(e.payment_method),
        escapeCSV(e.payment_status),
        escapeCSV(e.status),
        escapeCSV(e.notes || ""),
      ].join(",")
    )
    return [header, ...rows].join("\n")
  }

  const profit = computeShopProfitSummary({
    sales: bundle.sales,
    expenses: bundle.expenses,
    records: bundle.records,
  })
  return [
    "Metric,Amount",
    `Gross Sales Revenue,${profit.grossSalesRevenue}`,
    `Total Cost,${profit.totalCost}`,
    `Gross Profit,${profit.grossProfit}`,
    `Recognized Expenses,${profit.recognizedExpenses}`,
    `Net Profit,${profit.netProfit}`,
    `Aaqib Share (70%),${profit.aaqibShare}`,
    `Umar Hameed Share (30%),${profit.umarShare}`,
    `Aaqib Paid Out,${profit.aaqibPaidOut}`,
    `Umar Hameed Paid Out,${profit.umarPaidOut}`,
    `Net Investor Capital,${profit.netCapital}`,
  ].join("\n")
}

export function buildShopDealerProfileCSV(
  dealerName: string,
  summary: {
    bills: ShopPurchase[]
    linkedPaymentByPurchaseId: Map<string, number>
  }
): string {
  const header = "Date,Dealer,Reference,Status,Items,Total,PaidTotal,RemainingDue,Notes"
  const rows = summary.bills.map((p) => {
    const later = summary.linkedPaymentByPurchaseId.get(p.id) || 0
    const paidTotal = roundINR(Number(p.amount_paid || 0) + later)
    const due = p.status === "CANCELLED" ? 0 : Math.max(0, roundINR(Number(p.total_amount || 0) - paidTotal))
    const itemsText = (p.items || [])
      .map((i) => `${i.product?.name || i.product_id} (${i.quantity} @ ${i.unit_cost})`)
      .join("; ")
    return [
      escapeCSV(p.purchase_date),
      escapeCSV(dealerName),
      escapeCSV(p.reference || ""),
      escapeCSV(p.status),
      escapeCSV(itemsText),
      escapeCSV(p.total_amount),
      escapeCSV(paidTotal),
      escapeCSV(due),
      escapeCSV(p.notes || ""),
    ].join(",")
  })
  return [header, ...rows].join("\n")
}
