import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  SHOP_REQUIRED_TABLES,
  classifyShopError,
  resetShopAvailabilityCache,
  saveShopSale,
  saveShopPurchase,
  cancelShopSale,
  cancelShopPurchase,
  deleteShopSale,
  deleteShopPurchase,
  deleteShopExpense,
  deleteShopRecord,
  createShopCustomer,
  createShopProduct,
  createShopSupplier,
  upsertShopInventory,
  createShopExpense,
  createShopRecord,
  syncShopProductPricing,
  computeShopSalesSnapshots,
  buildShopSalesBreakdownByDateAndMonth,
  buildShopDashboardSummary,
  buildShopReportCSV,
  type ShopWorkspaceBundle,
} from "./shopService"

const mockRpc = vi.fn()
const mockFrom = vi.fn()

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: any[]) => mockRpc(...args),
    from: (...args: any[]) => mockFrom(...args),
  },
}))

describe("shopService 8-Table CRUD, Multi-Product RPCs & Security Boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetShopAvailabilityCache()
  })

  it("declares the exact 8 Shop tables and refuses cross-module table substitutions", () => {
    expect(SHOP_REQUIRED_TABLES).toEqual([
      "shop_customers",
      "shop_inventory",
      "shop_purchases",
      "shop_purchase_items",
      "shop_sales",
      "shop_sale_items",
      "shop_expenses",
      "shop_records",
    ])
  })

  it("enforces workspace_id before executing Shop writes", async () => {
    await expect(
      saveShopSale({
        workspace_id: "",
        sale_type: "RETAIL",
        sale_date: "2026-12-10",
        items: [{ product_id: "p1", quantity: 1, selling_price: 100 }],
      })
    ).rejects.toThrow(/workspace is required/i)
  })

  it("calls shop_save_sale with multi-product lines, unit cost preservation & line notes", async () => {
    mockRpc.mockResolvedValueOnce({ data: "sale-uuid-1", error: null })

    const id = await saveShopSale({
      workspace_id: "ws-biz-1",
      sale_type: "WHOLESALE",
      customer_id: "cust-1",
      sale_date: "2026-12-10",
      amount_paid: 750,
      payment_method: "UPI",
      notes: "Bulk box order",
      items: [
        { product_id: "prod-1", quantity: 4, selling_price: 200, unit_cost: 120, notes: "Line 1" },
        { product_id: "prod-2", quantity: 2, selling_price: 150, notes: "Line 2" },
      ],
    })

    expect(id).toBe("sale-uuid-1")
    expect(mockRpc).toHaveBeenCalledWith("shop_save_sale", {
      p_workspace_id: "ws-biz-1",
      p_sale_id: null,
      p_sale_type: "WHOLESALE",
      p_customer_id: "cust-1",
      p_sale_date: "2026-12-10",
      p_amount_paid: 750,
      p_payment_method: "UPI",
      p_notes: "Bulk box order",
      p_items: [
        { product_id: "prod-1", quantity: 4, selling_price: 200, discount_amount: 0, unit_cost: 120, notes: "Line 1" },
        { product_id: "prod-2", quantity: 2, selling_price: 150, discount_amount: 0, notes: "Line 2" },
      ],
      p_idempotency_key: undefined,
      p_customer_phone: null,
    })
  })

  it("calls shop_save_purchase with multi-product lines & status", async () => {
    mockRpc.mockResolvedValueOnce({ data: "pur-1", error: null })

    const id = await saveShopPurchase({
      workspace_id: "ws-biz-1",
      dealer_id: "dealer-1",
      purchase_date: "2026-12-10",
      status: "RECEIVED",
      amount_paid: 500,
      items: [
        { product_id: "prod-1", quantity: 10, unit_cost: 85, notes: "Batch 1" },
        { product_id: "prod-2", quantity: 5, unit_cost: 40 },
      ],
    })

    expect(id).toBe("pur-1")
    expect(mockRpc).toHaveBeenCalledWith("shop_save_purchase", expect.objectContaining({
      p_dealer_id: "dealer-1",
      p_status: "RECEIVED",
      p_amount_paid: 500,
    }))
  })

  it("uses direct PostgREST CRUD for shop_customers, dealers, shop_inventory, shop_expenses, shop_records & cancellations", async () => {
    const single = vi.fn().mockResolvedValue({ data: { id: "row-1", name: "Test" }, error: null })
    const select = vi.fn(() => ({ single }))
    const insert = vi.fn(() => ({ select }))
    const upsert = vi.fn(() => ({ select }))
    const eqWs = vi.fn().mockResolvedValue({ error: null })
    const eqId = vi.fn(() => ({ eq: eqWs }))
    const update = vi.fn(() => ({ eq: eqId }))
    mockFrom.mockReturnValue({ insert, upsert, update })

    await createShopCustomer({ workspace_id: "ws-1", name: "Ali", opening_balance: 50 })
    expect(mockFrom).toHaveBeenCalledWith("shop_customers")

    await createShopSupplier({ workspace_id: "ws-1", name: "Khan Traders" })
    expect(mockFrom).toHaveBeenCalledWith("dealers")
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ opening_balance: 0 }))

    await upsertShopInventory({ workspace_id: "ws-1", product_id: "p1", quantity_on_hand: 15, cost_price: 90 })
    expect(mockFrom).toHaveBeenCalledWith("shop_inventory")

    await createShopExpense({ workspace_id: "ws-1", expense_date: "2026-12-10", category: "Electricity", description: "Bill", amount: 300 })
    expect(mockFrom).toHaveBeenCalledWith("shop_expenses")

    await createShopRecord({ workspace_id: "ws-1", record_type: "CUSTOMER_PAYMENT", record_date: "2026-12-10", customer_id: "c1", amount: 200 })
    expect(mockFrom).toHaveBeenCalledWith("shop_records")

    await cancelShopSale("ws-1", "s1", "Wrong qty")
    expect(mockFrom).toHaveBeenCalledWith("shop_sales")

    await cancelShopPurchase("ws-1", "p1", "Cancelled")
    expect(mockFrom).toHaveBeenCalledWith("shop_purchases")
  })

  it("diagnoses missing 8-table schema, RLS permission denied & network errors accurately", async () => {
    const limit = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "PGRST205", message: "Could not find the table 'public.shop_customers' in the schema cache" },
    })
    const eq = vi.fn(() => ({ limit }))
    const select = vi.fn(() => ({ eq }))
    mockFrom.mockReturnValue({ select })

    const { getShopWorkspaceBundle } = await import("./shopService")
    await expect(getShopWorkspaceBundle("ws-1")).rejects.toThrow(
      /Shop database schema is not deployed.*public\.shop_customers/i
    )

    expect(classifyShopError({ code: "42501", message: "permission denied for table shop_sales" })).toMatchObject({
      category: "PERMISSION_DENIED",
      retryable: false,
    })

    expect(classifyShopError({ message: "TypeError: Failed to fetch" })).toMatchObject({
      category: "NETWORK_FAILURE",
      retryable: true,
    })
  })

  it("builds consistent dashboard metrics & CSVs over the 8-table bundle", () => {
    const bundle: ShopWorkspaceBundle = {
      products: [
        { id: "p1", workspace_id: "ws1", dealer_id: "d1", name: "Watch A", unit: "pcs", buying_cost: 100, wholesale_price: 130, retail_price: 160 },
      ],
      dealers: [{ id: "d1", workspace_id: "ws1", name: "Dealer One" }],
      customers: [{ id: "c1", workspace_id: "ws1", name: "Customer One", opening_balance: 0, is_active: true }],
      inventory: [{ id: "inv1", workspace_id: "ws1", product_id: "p1", quantity_on_hand: 5, cost_price: 100 }],
      purchases: [
        {
          id: "pur1",
          workspace_id: "ws1",
          dealer_id: "d1",
          purchase_date: "2026-12-05",
          status: "RECEIVED",
          total_amount: 1000,
          amount_paid: 600,
          balance_due: 400,
          payment_status: "PARTIAL",
          payment_method: "CASH",
        },
      ],
      sales: [
        {
          id: "s1",
          workspace_id: "ws1",
          sale_type: "RETAIL",
          sale_date: "2026-12-05",
          status: "COMPLETED",
          total_amount: 320,
          total_cost: 200,
          amount_paid: 320,
          balance_due: 0,
          payment_status: "PAID",
          payment_method: "CASH",
        },
        {
          id: "s2",
          workspace_id: "ws1",
          sale_type: "WHOLESALE",
          customer_id: "c1",
          sale_date: "2026-12-05",
          status: "COMPLETED",
          total_amount: 390,
          total_cost: 300,
          amount_paid: 190,
          balance_due: 200,
          payment_status: "PARTIAL",
          payment_method: "CASH",
        },
      ],
      expenses: [
        {
          id: "e1",
          workspace_id: "ws1",
          expense_date: "2026-12-05",
          category: "Electricity",
          description: "Bill",
          amount: 50,
          payment_method: "CASH",
          payment_status: "UNPAID",
          status: "ACTIVE",
        },
      ],
      records: [
        {
          id: "r1",
          workspace_id: "ws1",
          record_type: "CAPITAL_IN",
          record_date: "2026-12-01",
          party_label: "Umar Hameed",
          amount: 10000,
          status: "ACTIVE",
        },
      ],
    }

    const dash = buildShopDashboardSummary(bundle, { preset: "ALL", saleTypeFilter: "ALL" })
    expect(dash.kpis.totalSales).toBe(710)
    expect(dash.kpis.retailSales).toBe(320)
    expect(dash.kpis.wholesaleSales).toBe(390)
    expect(dash.kpis.grossProfit).toBe(210)
    expect(dash.kpis.netProfit).toBe(160)
    expect(dash.kpis.aaqibShare).toBe(112)
    expect(dash.kpis.umarShare).toBe(48)
    expect(dash.kpis.supplierPayable).toBe(400)
    expect(dash.kpis.customerReceivable).toBe(200)
    expect(dash.kpis.netCapital).toBe(10000)

    const csv = buildShopReportCSV("SHOP_PROFIT_AND_CAPITAL", bundle)
    expect(csv).toContain("Aaqib Share (70%),112")
    expect(csv).toContain("Umar Hameed Share (30%),48")

    // Month vs Overall sales & profit snapshots
    const now = new Date()
    const thisMonthDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-05`
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 10)
    const prevMonthDate = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}-10`

    const multiMonthBundle: ShopWorkspaceBundle = {
      ...bundle,
      sales: [
        { ...bundle.sales[0], id: "s-cur", sale_date: thisMonthDate, total_amount: 1000, total_cost: 600 },
        { ...bundle.sales[1], id: "s-prev", sale_date: prevMonthDate, total_amount: 500, total_cost: 300 },
      ],
      expenses: [
        { ...bundle.expenses[0], id: "e-cur", expense_date: thisMonthDate, amount: 100 },
        { ...bundle.expenses[0], id: "e-prev", expense_date: prevMonthDate, amount: 50 },
      ],
    }

    const snapshots = computeShopSalesSnapshots(multiMonthBundle, "ALL")
    expect(snapshots.thisMonth).toMatchObject({
      totalSales: 1000,
      retailSales: 1000,
      wholesaleSales: 0,
      totalCost: 600,
      grossProfit: 400,
      netProfit: 300,
      salesCount: 1,
    })
    expect(snapshots.overall).toMatchObject({
      totalSales: 1500,
      retailSales: 1000,
      wholesaleSales: 500,
      totalCost: 900,
      grossProfit: 600,
      netProfit: 450,
      salesCount: 2,
    })

    const wholesaleCsv = buildShopReportCSV("SHOP_SALES", multiMonthBundle, { saleTypeFilter: "WHOLESALE" })
    expect(wholesaleCsv).toContain("WHOLESALE")
    expect(wholesaleCsv).not.toContain(",RETAIL,")

    const breakdown = buildShopSalesBreakdownByDateAndMonth(multiMonthBundle, "ALL")
    expect(breakdown.availableMonths).toEqual([thisMonthDate.slice(0, 7), prevMonthDate.slice(0, 7)])
    expect(breakdown.byDate).toHaveLength(2)
    expect(breakdown.byDate[0]).toMatchObject({
      date: thisMonthDate,
      totalSales: 1000,
      grossProfit: 400,
      salesCount: 1,
    })
    expect(breakdown.byMonth).toHaveLength(2)
    expect(breakdown.byMonth[0]).toMatchObject({
      month: thisMonthDate.slice(0, 7),
      totalSales: 1000,
      grossProfit: 400,
      expensesTotal: 100,
      netProfit: 300,
    })
  })

  it("forwards idempotency keys for new sales/purchases/records, omits them on edits, and classifies 23505 conflicts", async () => {
    mockRpc.mockResolvedValue({ data: "tx-uuid", error: null })

    await saveShopSale({
      workspace_id: "ws-biz-1",
      sale_type: "RETAIL",
      sale_date: "2026-12-10",
      amount_paid: 100,
      payment_method: "upi",
      idempotency_key: "sale-key-1",
      items: [{ product_id: "prod-1", quantity: 1, selling_price: 100 }],
    })
    expect(mockRpc).toHaveBeenLastCalledWith(
      "shop_save_sale",
      expect.objectContaining({
        p_payment_method: "UPI",
        p_idempotency_key: "sale-key-1",
      })
    )

    await saveShopPurchase({
      workspace_id: "ws-biz-1",
      purchase_id: "pur-existing",
      dealer_id: "d1",
      purchase_date: "2026-12-10",
      payment_method: "bank",
      idempotency_key: "ignored-on-edit",
      items: [{ product_id: "prod-1", quantity: 2, unit_cost: 50 }],
    })
    const lastPurchaseCall = mockRpc.mock.calls[mockRpc.mock.calls.length - 1][1] as Record<string, unknown>
    expect(lastPurchaseCall.p_payment_method).toBe("BANK")
    expect(lastPurchaseCall.p_idempotency_key).toBeUndefined()

    const single = vi.fn().mockResolvedValue({ data: { id: "rec-1" }, error: null })
    const select = vi.fn(() => ({ single }))
    const insert = vi.fn(() => ({ select }))
    mockFrom.mockReturnValue({ insert })

    await createShopRecord({
      workspace_id: "ws-1",
      record_type: "SUPPLIER_PAYMENT",
      record_date: "2026-12-10",
      dealer_id: "d1",
      amount: 200,
      payment_method: "bank",
      idempotency_key: "pay-key-1",
    })
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_method: "BANK",
        idempotency_key: "pay-key-1",
      })
    )

    expect(
      classifyShopError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "uq_shop_records_ws_idempotency"',
      })
    ).toMatchObject({
      category: "UNKNOWN",
      retryable: false,
    })

    expect(
      classifyShopError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "uq_shop_inventory_workspace_product"',
      })
    ).toMatchObject({
      retryable: false,
    })
  })

  it("marks deterministic PostgreSQL constraint codes and Shop domain rejections as non-retryable", () => {
    for (const code of ["22003", "22004", "22023", "23503", "23514", "P0002"]) {
      expect(classifyShopError({ code, message: `SQL error ${code}` })).toMatchObject({
        category: "UNKNOWN",
        code,
        retryable: false,
      })
    }

    expect(
      classifyShopError({ message: "Insufficient Shop stock for Seiko Mod (available 2, requested 5)" })
    ).toMatchObject({
      category: "UNKNOWN",
      retryable: false,
    })

    expect(classifyShopError({ message: "Cancelled sale cannot be edited." })).toMatchObject({
      category: "UNKNOWN",
      retryable: false,
    })
  })

  it("creates catalog products with stock_quantity = 0 and syncs pricing without altering Wholesale stock", async () => {
    const single = vi.fn().mockResolvedValue({
      data: {
        id: "prod-new",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Ajwa Dates 500g",
        unit: "pack",
        category: "Dates",
        buying_cost: 250,
        wholesale_price: 300,
        retail_price: 350,
        stock_quantity: 0,
      },
      error: null,
    })
    const select = vi.fn(() => ({ single }))
    const insert = vi.fn(() => ({ select }))
    const eq = vi.fn(() => ({ select }))
    const update = vi.fn(() => ({ eq }))

    mockFrom.mockImplementation((table: string) => {
      if (table === "products") {
        return { insert, update }
      }
      return { insert, select }
    })

    const created = await createShopProduct({
      workspace_id: "ws-1",
      dealer_id: "d1",
      name: "  Ajwa Dates 500g  ",
      unit: "pack",
      category: "Dates",
      buying_cost: 250,
      wholesale_price: 300,
      retail_price: 350,
    })

    expect(created.id).toBe("prod-new")
    expect(insert).toHaveBeenCalledWith([
      expect.objectContaining({
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Ajwa Dates 500g",
        buying_cost: 250,
        wholesale_price: 300,
        retail_price: 350,
        stock_quantity: 0,
      }),
    ])

    await syncShopProductPricing({
      workspace_id: "ws-1",
      product_id: "prod-new",
      buying_cost: 275,
      retail_price: 380,
      wholesale_price: 320,
    })

    const updatePayload = (update.mock.calls[0] as any)?.[0]
    expect(updatePayload).toEqual({
      buying_cost: 275,
      retail_price: 380,
      wholesale_price: 320,
    })
    expect(updatePayload).not.toHaveProperty("stock_quantity")
  })

  it("calls atomic delete RPCs for sales, purchases, expenses, and records and classifies non-retryable stock/permission errors", async () => {
    mockRpc.mockResolvedValue({ data: true, error: null })

    await deleteShopSale("ws-1", "s-1")
    await deleteShopPurchase("ws-1", "pur-1")
    await deleteShopExpense("ws-1", "exp-1")
    await deleteShopRecord("ws-1", "rec-1")

    expect(mockRpc).toHaveBeenNthCalledWith(1, "shop_delete_sale", {
      p_workspace_id: "ws-1",
      p_sale_id: "s-1",
    })
    expect(mockRpc).toHaveBeenNthCalledWith(2, "shop_delete_purchase", {
      p_workspace_id: "ws-1",
      p_purchase_id: "pur-1",
    })
    expect(mockRpc).toHaveBeenNthCalledWith(3, "shop_delete_expense", {
      p_workspace_id: "ws-1",
      p_expense_id: "exp-1",
    })
    expect(mockRpc).toHaveBeenNthCalledWith(4, "shop_delete_record", {
      p_workspace_id: "ws-1",
      p_record_id: "rec-1",
    })

    await expect(deleteShopSale("", "s-1")).rejects.toThrow(/Active business workspace is required/i)
    await expect(deleteShopSale("ws-1", "   ")).rejects.toThrow(/Sale ID is required/i)

    // Insufficient stock reversal on purchase delete -> non-retryable
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "22003",
        message: 'Cannot delete received purchase: Shop stock for "Seiko" would drop below zero (available 2, purchase qty 5). Some items were likely already sold.',
      },
    })
    await expect(deleteShopPurchase("ws-1", "pur-1")).rejects.toMatchObject({
      retryable: false,
      category: "UNKNOWN",
      message: expect.stringMatching(/would drop below zero/i),
    })

    // VIEWER / unauthorized write role -> PERMISSION_DENIED, non-retryable
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "42501",
        message: "Unauthorized: active Business workspace & shop_management write role required.",
      },
    })
    await expect(deleteShopExpense("ws-1", "exp-1")).rejects.toMatchObject({
      retryable: false,
      category: "PERMISSION_DENIED",
    })
  })

  it("preserves exact 6-decimal weight quantities in shop_save_sale RPC payload without 4-decimal truncation", async () => {
    mockRpc.mockResolvedValueOnce({ data: "sale-6dec-1", error: null })

    await saveShopSale({
      workspace_id: "ws-biz-1",
      sale_type: "RETAIL",
      sale_date: "2026-12-21",
      amount_paid: 20,
      payment_method: "CASH",
      items: [
        { product_id: "prod-dates", quantity: 0.029412, selling_price: 680, unit_cost: 420 },
      ],
    })

    expect(mockRpc).toHaveBeenCalledWith(
      "shop_save_sale",
      expect.objectContaining({
        p_amount_paid: 20,
        p_items: [
          expect.objectContaining({
            product_id: "prod-dates",
            quantity: 0.029412,
            selling_price: 680,
          }),
        ],
      })
    )
  })
})
