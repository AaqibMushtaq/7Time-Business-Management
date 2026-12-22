import { describe, it, expect } from "vitest"
import {
  buildExecutiveDashboardShopCardsSummary,
  buildShopBalanceStripSummary,
  buildShopDealerProfileSummary,
  calculatePurchaseDraftTotals,
  calculateSaleDraftTotals,
  classifyShopCustomers,
  computeCustomerReceivables,
  computeExpenseCategoryBreakdown,
  computeLineSellingMargin,
  computeSaleLineFromAmount,
  computeSaleLineFromQuantity,
  computeShopProfitSummary,
  computeSupplierPayables,
  convertShopWeightUnit,
  decodeShopSaleInvoiceNotes,
  encodeShopSaleInvoiceNotes,
  formatCustomerInvoiceQuantity,
  formatQuantityDisplay,
  getDefaultSellingRate,
  isShopWeightUnit,
  multiplyQtyByRateINR,
  normalizePurchaseUnitLabel,
  resolveShopCustomerPaymentSaleType,
  resolveShopDateRange,
  sanitizeCounterInput,
  sanitizeDecimalInput,
  stepDecimalQuantity,
  suggestShopInvoiceNumber,
  summarizeInventoryMetrics,
  summarizePurchaseDraftQuantities,
} from "./shopAccounting"
import type { ShopCustomer, ShopExpense, ShopInventoryRecord, ShopPurchase, ShopRecord, ShopSale } from "@/types/shop"

describe("Lightweight Multi-Product Shop Accounting Helpers", () => {
  it("calculates multi-product purchase totals, payment status, and validates quantities/overpayments", () => {
    const calc = calculatePurchaseDraftTotals(
      [
        { productId: "p1", quantity: 10, unitCost: 100, notes: "Box A" },
        { productId: "p2", quantity: 2.5, unitCost: 40 },
      ],
      600
    )

    expect(calc.totalAmount).toBe(1100)
    expect(calc.balanceDue).toBe(500)
    expect(calc.paymentStatus).toBe("PARTIAL")
    expect(calc.lines[0].lineTotal).toBe(1000)
    expect(calc.lines[1].lineTotal).toBe(100)

    expect(() =>
      calculatePurchaseDraftTotals([{ productId: "p1", quantity: 0, unitCost: 100 }], 0)
    ).toThrow(/greater than zero/i)
    expect(() =>
      calculatePurchaseDraftTotals([{ productId: "p1", quantity: 2, unitCost: 100 }], 250)
    ).toThrow(/exceed purchase total/i)
  })

  it("calculates multi-product unified sales totals, preserved unit costs, and gross profit", () => {
    const calc = calculateSaleDraftTotals(
      [
        { productId: "p1", quantity: 4, unitCost: 100, sellingPrice: 150, notes: "Gift wrap" },
        { productId: "p2", quantity: 2, unitCost: 40, sellingPrice: 75 },
      ],
      500
    )

    expect(calc.totalAmount).toBe(750)
    expect(calc.totalCost).toBe(480)
    expect(calc.grossProfit).toBe(270)
    expect(calc.balanceDue).toBe(250)
    expect(calc.paymentStatus).toBe("PARTIAL")
  })

  it("selects retail vs wholesale default rates cleanly", () => {
    const prod = { buying_cost: 80, wholesale_price: 110, retail_price: 150 }
    expect(getDefaultSellingRate(prod, "RETAIL")).toBe(150)
    expect(getDefaultSellingRate(prod, "WHOLESALE")).toBe(110)
    expect(getDefaultSellingRate({ buying_cost: 80, wholesale_price: null, retail_price: null }, "RETAIL", 85)).toBe(85)
  })

  it("reconciles customer receivables & supplier payables cleanly with upfront + later shop_records payments", () => {
    const customers: ShopCustomer[] = [
      { id: "c1", workspace_id: "ws1", name: "Zaid", opening_balance: 100, is_active: true },
    ]
    const sales: ShopSale[] = [
      {
        id: "s1",
        workspace_id: "ws1",
        sale_type: "WHOLESALE",
        customer_id: "c1",
        sale_date: "2026-12-05",
        status: "COMPLETED",
        total_amount: 500,
        total_cost: 350,
        amount_paid: 200,
        balance_due: 300,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
      {
        id: "s-cancelled",
        workspace_id: "ws1",
        sale_type: "RETAIL",
        customer_id: "c1",
        sale_date: "2026-12-05",
        status: "CANCELLED",
        total_amount: 999,
        total_cost: 500,
        amount_paid: 0,
        balance_due: 999,
        payment_status: "UNPAID",
        payment_method: "CREDIT",
      },
    ]
    const purchases: ShopPurchase[] = [
      {
        id: "pur1",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-04",
        status: "RECEIVED",
        total_amount: 1000,
        amount_paid: 400,
        balance_due: 600,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
    ]
    const records: ShopRecord[] = [
      {
        id: "r1",
        workspace_id: "ws1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: "2026-12-06",
        customer_id: "c1",
        sale_id: "s1",
        amount: 150,
        status: "ACTIVE",
      },
      {
        id: "r2",
        workspace_id: "ws1",
        record_type: "SUPPLIER_PAYMENT",
        record_date: "2026-12-06",
        dealer_id: "d1",
        purchase_id: "pur1",
        amount: 250,
        status: "ACTIVE",
      },
    ]

    const custSummary = computeCustomerReceivables(sales, customers, records)
    // 100 opening + (500 - 200) sale bal - 150 later payment = 250
    expect(custSummary.totalOutstanding).toBe(250)
    expect(custSummary.linkedPaymentBySaleId.get("s1")).toBe(150)

    const supSummary = computeSupplierPayables(purchases, [{ id: "d1", name: "Delhi Traders" }], records)
    // (1000 - 400) - 250 = 350
    expect(supSummary.totalPayable).toBe(350)
    expect(supSummary.linkedPaymentByPurchaseId.get("pur1")).toBe(250)
  })

  it("computes profit, 70/30 partner split, expenses & capital from shop_sales, shop_expenses and shop_records", () => {
    const sales: ShopSale[] = [
      {
        id: "s1",
        workspace_id: "ws1",
        sale_type: "RETAIL",
        sale_date: "2026-12-10",
        status: "COMPLETED",
        total_amount: 1500,
        total_cost: 900,
        amount_paid: 1500,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
      },
    ]
    const expenses: ShopExpense[] = [
      {
        id: "e1",
        workspace_id: "ws1",
        expense_date: "2026-12-10",
        category: "Shop rent",
        description: "Rent",
        amount: 100,
        payment_method: "CASH",
        payment_status: "PAID",
        status: "ACTIVE",
      },
    ]
    const records: ShopRecord[] = [
      { id: "r1", workspace_id: "ws1", record_type: "CAPITAL_IN", record_date: "2026-12-01", party_label: "Aaqib", amount: 5000, status: "ACTIVE" },
      { id: "r2", workspace_id: "ws1", record_type: "CAPITAL_OUT", record_date: "2026-12-05", party_label: "Aaqib", amount: 1000, status: "ACTIVE" },
      { id: "r3", workspace_id: "ws1", record_type: "PROFIT_PAYOUT", record_date: "2026-12-10", party_label: "Umar Hameed", amount: 50, status: "ACTIVE" },
    ]

    const profit = computeShopProfitSummary({ sales, expenses, records })
    expect(profit.grossProfit).toBe(600)
    expect(profit.netProfit).toBe(500)
    expect(profit.aaqibShare).toBe(350)
    expect(profit.umarShare).toBe(150)
    expect(profit.umarRemaining).toBe(100)
    expect(profit.netCapital).toBe(4000)

    const expBreakdown = computeExpenseCategoryBreakdown(expenses)
    expect(expBreakdown[0]).toMatchObject({ category: "Shop rent", total: 100 })

    const inv: ShopInventoryRecord[] = [
      { id: "i1", workspace_id: "ws1", product_id: "p1", quantity_on_hand: 2, cost_price: 100, low_stock_threshold: 2 },
      { id: "i2", workspace_id: "ws1", product_id: "p2", quantity_on_hand: 10, cost_price: 50, low_stock_threshold: 2 },
    ]
    const invSummary = summarizeInventoryMetrics(inv)
    expect(invSummary.totalUnits).toBe(12)
    expect(invSummary.totalCostValue).toBe(700)
    expect(invSummary.lowStockItems.length).toBe(1)

    const range = resolveShopDateRange("THIS_MONTH", undefined, undefined, new Date("2026-12-10T10:00:00Z"))
    expect(range).toEqual({ startDate: "2026-12-01", endDate: "2026-12-31" })
  })

  it("excludes cancelled expenses, purchases, sales, and records from balances and profit totals", () => {
    const customers: ShopCustomer[] = [
      { id: "c1", workspace_id: "ws1", name: "Zaid", opening_balance: 50, is_active: true },
    ]
    const purchases: ShopPurchase[] = [
      {
        id: "pur-active",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-05",
        status: "RECEIVED",
        total_amount: 400,
        amount_paid: 100,
        balance_due: 300,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
      {
        id: "pur-cancelled",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-06",
        status: "CANCELLED",
        total_amount: 900,
        amount_paid: 0,
        balance_due: 900,
        payment_status: "UNPAID",
        payment_method: "CREDIT",
      },
    ]
    const sales: ShopSale[] = [
      {
        id: "s-active",
        workspace_id: "ws1",
        sale_type: "RETAIL",
        customer_id: "c1",
        sale_date: "2026-12-07",
        status: "COMPLETED",
        total_amount: 300,
        total_cost: 200,
        amount_paid: 100,
        balance_due: 200,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
      {
        id: "s-cancelled",
        workspace_id: "ws1",
        sale_type: "WHOLESALE",
        customer_id: "c1",
        sale_date: "2026-12-08",
        status: "CANCELLED",
        total_amount: 5000,
        total_cost: 3000,
        amount_paid: 0,
        balance_due: 5000,
        payment_status: "UNPAID",
        payment_method: "CREDIT",
      },
    ]
    const expenses: ShopExpense[] = [
      {
        id: "e-cancelled",
        workspace_id: "ws1",
        expense_date: "2026-12-07",
        category: "Shop rent",
        description: "Cancelled rent",
        amount: 999,
        payment_method: "CASH",
        payment_status: "PAID",
        status: "CANCELLED",
      },
    ]
    const records: ShopRecord[] = [
      {
        id: "rec-pay-active",
        workspace_id: "ws1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: "2026-12-08",
        customer_id: "c1",
        sale_id: "s-active",
        amount: 50,
        status: "ACTIVE",
      },
      {
        id: "rec-pay-cancelled",
        workspace_id: "ws1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: "2026-12-08",
        customer_id: "c1",
        sale_id: "s-active",
        amount: 200,
        status: "CANCELLED",
      },
      {
        id: "rec-cap-cancelled",
        workspace_id: "ws1",
        record_type: "CAPITAL_IN",
        record_date: "2026-12-08",
        party_label: "Aaqib",
        amount: 5000,
        status: "CANCELLED",
      },
    ]

    const custSummary = computeCustomerReceivables(sales, customers, records)
    expect(custSummary.totalOutstanding).toBe(200)

    const supSummary = computeSupplierPayables(purchases, [{ id: "d1", name: "Supplier" }], records)
    expect(supSummary.totalPayable).toBe(300)

    const profit = computeShopProfitSummary({ sales, expenses, records })
    expect(profit.grossProfit).toBe(100)
    expect(profit.recognizedExpenses).toBe(0)
    expect(profit.netProfit).toBe(100)
    expect(profit.netCapital).toBe(0)
  })

  it("rejects NaN and non-finite quantities, rates, and paid amounts in purchase and sale drafts", () => {
    expect(() =>
      calculatePurchaseDraftTotals([{ productId: "p1", quantity: Number.NaN, unitCost: 100 }], 0)
    ).toThrow(/greater than zero/i)
    expect(() =>
      calculatePurchaseDraftTotals([{ productId: "p1", quantity: 2, unitCost: Number.NaN }], 0)
    ).toThrow(/negative/i)
    expect(() =>
      calculatePurchaseDraftTotals([{ productId: "p1", quantity: 2, unitCost: 100 }], Number.POSITIVE_INFINITY)
    ).toThrow(/negative/i)

    expect(() =>
      calculateSaleDraftTotals([{ productId: "p1", quantity: Number.NaN, unitCost: 50, sellingPrice: 100 }], 0)
    ).toThrow(/greater than zero/i)
    expect(() =>
      calculateSaleDraftTotals([{ productId: "p1", quantity: 2, unitCost: 50, sellingPrice: Number.NaN }], 0)
    ).toThrow(/negative/i)
    expect(() =>
      calculateSaleDraftTotals([{ productId: "p1", quantity: 2, unitCost: Number.NaN, sellingPrice: 100 }], 0)
    ).toThrow(/negative/i)
    expect(() =>
      calculateSaleDraftTotals([{ productId: "p1", quantity: 2, unitCost: 50, sellingPrice: 100 }], Number.NaN)
    ).toThrow(/negative/i)
  })

  it("handles decimal quantities, exact INR math without float drift, steppers, margins, and unit summaries", () => {
    // 2.50 * 420.50 = 1051.25 and 1.25 * 580.40 = 725.50 -> exact 1776.75; 0.125 * 80.04 = 10.01 (half-up)
    expect(multiplyQtyByRateINR(2.5, 420.5)).toBe(1051.25)
    expect(multiplyQtyByRateINR(1.25, 580.4)).toBe(725.5)
    expect(multiplyQtyByRateINR(0.125, 80.04)).toBe(10.01)

    const purCalc = calculatePurchaseDraftTotals(
      [
        { productId: "p1", quantity: 2.5, unitCost: 420.5 },
        { productId: "p2", quantity: 1.25, unitCost: 580.4 },
      ],
      1000.5
    )
    expect(purCalc.totalAmount).toBe(1776.75)
    expect(purCalc.balanceDue).toBe(776.25)
    expect(purCalc.lines[0].lineTotal).toBe(1051.25)
    expect(purCalc.lines[1].lineTotal).toBe(725.5)

    // Input sanitizer preserves partial typing ("2.", "0.", "2.50") & caps fractional precision
    expect(sanitizeDecimalInput(".", 4)).toBe("0.")
    expect(sanitizeDecimalInput("2.", 4)).toBe("2.")
    expect(sanitizeDecimalInput("2.50", 2)).toBe("2.50")
    expect(sanitizeDecimalInput("0.12578", 4)).toBe("0.1257")
    expect(sanitizeDecimalInput("12abc.349", 2)).toBe("12.34")

    // Steppers increment/decrement without float noise or <= 0
    expect(stepDecimalQuantity("0.25", 1)).toBe("1.25")
    expect(stepDecimalQuantity("1.25", -1)).toBe("0.25")
    expect(stepDecimalQuantity("0.5", -1)).toBe("0.25")
    expect(stepDecimalQuantity("0.25", -1)).toBe("0.25")

    // Live margins match exact profit/unit and percentage
    const retailMargin = computeLineSellingMargin(420.5, "600")
    expect(retailMargin).toMatchObject({
      configured: true,
      profit: 179.5,
      displayPercent: "+42.7%",
      isPositive: true,
      isNegative: false,
    })
    const wholesaleMargin = computeLineSellingMargin(420.5, "500")
    expect(wholesaleMargin).toMatchObject({
      configured: true,
      profit: 79.5,
      displayPercent: "+18.9%",
      isPositive: true,
    })

    // Quantity display & unit summaries (both uniform and mixed units)
    expect(normalizePurchaseUnitLabel("kg")).toBe("Kg")
    expect(formatQuantityDisplay(2.5)).toBe("2.50")
    expect(formatQuantityDisplay(0.125)).toBe("0.125")
    expect(formatQuantityDisplay(4)).toBe("4")

    const kgSummary = summarizePurchaseDraftQuantities([
      { productId: "p1", quantity: 2.5, unit: "kg" },
      { productId: "p2", quantity: 1.25, unit: "Kg" },
    ])
    expect(kgSummary.summaryText).toBe("2 products • 3.75 Kg total")
    expect(kgSummary.unitsText).toBe("3.75 Kg")

    const mixedSummary = summarizePurchaseDraftQuantities([
      { productId: "p1", quantity: 2.5, unit: "Kg" },
      { productId: "p2", quantity: 4, unit: "pcs" },
    ])
    expect(mixedSummary.summaryText).toBe("2 products • 2.50 Kg + 4 Pcs total")
  })

  it("computes single dealer KPIs, grouped Products Bought with historical rates, and chronological Payment Ledger", () => {
    const purchases: ShopPurchase[] = [
      {
        id: "pur-1",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-01",
        reference: "INV-01",
        status: "RECEIVED",
        total_amount: 237.5,
        amount_paid: 100,
        balance_due: 137.5,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        items: [
          {
            id: "i1",
            workspace_id: "ws1",
            purchase_id: "pur-1",
            product_id: "p1",
            quantity: 2.5,
            unit_cost: 95,
            line_total: 237.5,
            product: { id: "p1", name: "Saffron", unit: "kg" },
          },
        ],
      },
      {
        id: "pur-2",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-10",
        reference: "INV-02",
        status: "RECEIVED",
        total_amount: 157.5,
        amount_paid: 0,
        balance_due: 157.5,
        payment_status: "UNPAID",
        payment_method: "CREDIT",
        items: [
          {
            id: "i2",
            workspace_id: "ws1",
            purchase_id: "pur-2",
            product_id: "p1",
            quantity: 1.5,
            unit_cost: 105,
            line_total: 157.5,
            product: { id: "p1", name: "Saffron", unit: "kg" },
          },
        ],
      },
      {
        id: "pur-cancelled",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-12",
        reference: "INV-CANCEL",
        status: "CANCELLED",
        total_amount: 999,
        amount_paid: 0,
        balance_due: 999,
        payment_status: "UNPAID",
        payment_method: "CASH",
        items: [
          {
            id: "i-canc",
            workspace_id: "ws1",
            purchase_id: "pur-cancelled",
            product_id: "p1",
            quantity: 10,
            unit_cost: 99.9,
            line_total: 999,
          },
        ],
      },
    ]

    const records: ShopRecord[] = [
      {
        id: "rec-sp-1",
        workspace_id: "ws1",
        record_type: "SUPPLIER_PAYMENT",
        record_date: "2026-12-11",
        dealer_id: "d1",
        purchase_id: "pur-1",
        amount: 50,
        payment_method: "UPI",
        status: "ACTIVE",
      },
      {
        id: "rec-sp-canc",
        workspace_id: "ws1",
        record_type: "SUPPLIER_PAYMENT",
        record_date: "2026-12-12",
        dealer_id: "d1",
        purchase_id: "pur-2",
        amount: 500,
        status: "CANCELLED",
      },
    ]

    const profile = buildShopDealerProfileSummary({
      dealerId: "d1",
      purchases,
      records,
      products: [{ id: "p1", name: "Saffron", unit: "kg" }],
    })

    // KPI totals exclude cancelled entries cleanly
    expect(profile.totalPurchases).toBe(395) // 237.5 + 157.5
    expect(profile.activeBillsCount).toBe(2)
    expect(profile.totalPaid).toBe(150) // 100 at pur-1 + 50 rec-sp-1
    expect(profile.paymentCount).toBe(2)
    expect(profile.outstandingDue).toBe(245) // 395 - 150
    expect(profile.lastPurchaseDate).toBe("2026-12-10")
    expect(profile.uniqueProductsCount).toBe(1)

    // Products Bought preserves historical unit_cost (last=105, total=395 over 4 Kg -> avg=98.75)
    expect(profile.productsBought).toHaveLength(1)
    expect(profile.productsBought[0]).toMatchObject({
      productId: "p1",
      unit: "Kg",
      timesBought: 2,
      totalQty: 4,
      lastBuyRate: 105,
      avgBuyRate: 98.75,
      totalSpent: 395,
      lastBoughtDate: "2026-12-10",
    })

    // Payment ledger includes upfront pur-1 payment + settlement records
    expect(profile.paymentLedger.length).toBe(3)
    expect(profile.linkedPaymentByPurchaseId.get("pur-1")).toBe(50)
  })

  it("computes Who Owes Whom balance summary strip across suppliers, buyers, and net position", () => {
    const dealers = [
      { id: "d1", name: "Owed Supplier" },
      { id: "d2", name: "Settled Supplier" },
      { id: "d3", name: "No Bills Supplier" },
    ]
    const customers: ShopCustomer[] = [
      { id: "c1", workspace_id: "ws1", name: "Buyer Owes", opening_balance: 100, is_active: true },
      { id: "c2", workspace_id: "ws1", name: "Settled Buyer", opening_balance: 0, is_active: true },
    ]
    const purchases: ShopPurchase[] = [
      {
        id: "pur-1",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-01",
        status: "RECEIVED",
        total_amount: 1000,
        amount_paid: 300,
        balance_due: 700,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
      {
        id: "pur-2",
        workspace_id: "ws1",
        dealer_id: "d2",
        purchase_date: "2026-12-02",
        status: "RECEIVED",
        total_amount: 500,
        amount_paid: 500,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
      },
      {
        id: "pur-cancelled",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-03",
        status: "CANCELLED",
        total_amount: 9000,
        amount_paid: 0,
        balance_due: 9000,
        payment_status: "UNPAID",
        payment_method: "CASH",
      },
    ]
    const sales: ShopSale[] = [
      {
        id: "s-1",
        workspace_id: "ws1",
        sale_type: "WHOLESALE",
        customer_id: "c1",
        sale_date: "2026-12-04",
        status: "COMPLETED",
        total_amount: 1500,
        total_cost: 900,
        amount_paid: 400,
        balance_due: 1100,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
      {
        id: "s-2",
        workspace_id: "ws1",
        sale_type: "WHOLESALE",
        customer_id: "c2",
        sale_date: "2026-12-05",
        status: "COMPLETED",
        total_amount: 200,
        total_cost: 120,
        amount_paid: 200,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "UPI",
      },
    ]
    const records: ShopRecord[] = [
      {
        id: "rec-sp",
        workspace_id: "ws1",
        record_type: "SUPPLIER_PAYMENT",
        record_date: "2026-12-06",
        dealer_id: "d1",
        purchase_id: "pur-1",
        amount: 200,
        status: "ACTIVE",
      },
      {
        id: "rec-cp",
        workspace_id: "ws1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: "2026-12-06",
        customer_id: "c1",
        sale_id: "s-1",
        amount: 100,
        status: "ACTIVE",
      },
    ]

    const inFavor = buildShopBalanceStripSummary({ purchases, sales, customers, dealers, records })
    // d1 owes 1000 - 300 - 200 = 500; c1 owes 100 + 1500 - 400 - 100 = 1100; net = 600 In your favor
    expect(inFavor).toMatchObject({
      iOweTotal: 500,
      unpaidSuppliersCount: 1,
      settledSuppliersCount: 2,
      suppliersCount: 3,
      paidToSuppliersTotal: 1000, // 300 + 500 + 200
      activePurchaseBillsCount: 2,
      theyOweTotal: 1100,
      unpaidBuyersCount: 1,
      settledBuyersCount: 1,
      buyersCount: 2,
      collectedFromBuyersTotal: 700, // 400 + 200 + 100
      activeBuyerSalesCount: 2,
      netPosition: 600,
      netStatus: "IN_YOUR_FAVOR",
      netLabel: "In your favor",
    })

    // Equal payables and receivables -> All Settled
    const balanced = buildShopBalanceStripSummary({
      purchases,
      sales: [
        {
          ...sales[0],
          total_amount: 900,
          amount_paid: 400,
        },
      ],
      customers: [{ ...customers[0], opening_balance: 100 }],
      dealers,
      records,
    })
    expect(balanced.netPosition).toBe(0)
    expect(balanced.netLabel).toBe("All Settled")

    // Payables exceed receivables -> You owe net
    const oweNet = buildShopBalanceStripSummary({
      purchases,
      sales: [],
      customers: [],
      dealers,
      records: records.filter((r) => r.record_type === "SUPPLIER_PAYMENT"),
    })
    expect(oweNet.netPosition).toBe(-500)
    expect(oweNet.netLabel).toBe("You owe net")
  })

  it("builds Executive Business Dashboard 4 Shop cards separating period metrics from live balances", () => {
    const dealers = [{ id: "d1", name: "Supplier One" }]
    const customers: ShopCustomer[] = [
      { id: "c1", workspace_id: "ws1", name: "Reseller One", opening_balance: 0, is_active: true },
      { id: "c2", workspace_id: "ws1", name: "Settled Buyer", opening_balance: 0, is_active: true },
    ]
    const purchases: ShopPurchase[] = [
      {
        id: "pur-prev",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-11-15",
        status: "RECEIVED",
        total_amount: 1000,
        amount_paid: 400,
        balance_due: 600,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
      {
        id: "pur-cur",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-10",
        status: "RECEIVED",
        total_amount: 500,
        amount_paid: 300,
        balance_due: 200,
        payment_status: "PARTIAL",
        payment_method: "UPI",
      },
      {
        id: "pur-cancelled",
        workspace_id: "ws1",
        dealer_id: "d1",
        purchase_date: "2026-12-11",
        status: "CANCELLED",
        total_amount: 4000,
        amount_paid: 0,
        balance_due: 4000,
        payment_status: "UNPAID",
        payment_method: "CASH",
      },
    ]
    const sales: ShopSale[] = [
      {
        id: "s-prev",
        workspace_id: "ws1",
        sale_type: "WHOLESALE",
        customer_id: "c1",
        sale_date: "2026-11-20",
        status: "COMPLETED",
        total_amount: 2000,
        total_cost: 1200,
        amount_paid: 500,
        balance_due: 1500,
        payment_status: "PARTIAL",
        payment_method: "CASH",
      },
      {
        id: "s-dec-ret",
        workspace_id: "ws1",
        sale_type: "RETAIL",
        sale_date: "2026-12-05",
        status: "COMPLETED",
        total_amount: 800,
        total_cost: 500,
        amount_paid: 800,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
      },
      {
        id: "s-dec-wh",
        workspace_id: "ws1",
        sale_type: "WHOLESALE",
        customer_id: "c1",
        sale_date: "2026-12-08",
        status: "COMPLETED",
        total_amount: 1200,
        total_cost: 700,
        amount_paid: 400,
        balance_due: 800,
        payment_status: "PARTIAL",
        payment_method: "UPI",
      },
    ]
    const expenses: ShopExpense[] = [
      {
        id: "exp-dec",
        workspace_id: "ws1",
        expense_date: "2026-12-09",
        category: "Misc",
        description: "Tea & bags",
        amount: 100,
        payment_method: "CASH",
        payment_status: "PAID",
        status: "ACTIVE",
      },
    ]
    const records: ShopRecord[] = [
      {
        id: "rec-sp-dec",
        workspace_id: "ws1",
        record_type: "SUPPLIER_PAYMENT",
        record_date: "2026-12-12",
        dealer_id: "d1",
        purchase_id: "pur-prev",
        amount: 250,
        status: "ACTIVE",
      },
      {
        id: "rec-cp-dec",
        workspace_id: "ws1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: "2026-12-12",
        customer_id: "c1",
        sale_id: "s-prev",
        amount: 300,
        status: "ACTIVE",
      },
    ]
    const inventory: ShopInventoryRecord[] = [
      { id: "inv1", workspace_id: "ws1", product_id: "p1", quantity_on_hand: 10, cost_price: 50, low_stock_threshold: 2 },
      { id: "inv2", workspace_id: "ws1", product_id: "p2", quantity_on_hand: 1, cost_price: 200, low_stock_threshold: 2 },
    ]

    const decSummary = buildExecutiveDashboardShopCardsSummary(
      { purchases, sales, customers, dealers, expenses, records, inventory },
      { startDate: "2026-12-01", endDate: "2026-12-31" }
    )
    // Dec Sales = 800 + 1200 = 2000; COGS = 500 + 700 = 1200; Expense = 100 -> Net Profit = 700
    expect(decSummary.sales).toEqual({
      totalSales: 2000,
      retailSales: 800,
      wholesaleSales: 1200,
      netProfit: 700,
    })
    // Live I Owe = (1000 + 500) - (400 + 300 + 250) = 550; Dec Purchases = 500; Dec Paid = 300 + 250 = 550
    expect(decSummary.buyingDealers).toEqual({
      iOweTotal: 550,
      periodPurchases: 500,
      periodPaid: 550,
      href: "/shop/buying-dealers?filter=owed",
    })
    // Live They Owe = (2000 + 1200) - (500 + 400 + 300) = 2000; Dec Buyer Collected = 400 + 300 = 700
    expect(decSummary.resellDealers).toEqual({
      theyOweTotal: 2000,
      periodCollected: 700,
      unpaidBuyersCount: 1,
      href: "/shop/resell-dealers?filter=owed",
    })
    // Live Shop Inventory: 10*50 + 1*200 = 700, 11 units, 2 SKUs, 1 low stock
    expect(decSummary.inventory).toEqual({
      stockValue: 700,
      totalUnits: 11,
      skuCount: 2,
      lowStockCount: 1,
    })

    // All Time expands period figures while keeping live dues identical
    const allTimeSummary = buildExecutiveDashboardShopCardsSummary(
      { purchases, sales, customers, dealers, expenses, records, inventory },
      { startDate: null, endDate: null }
    )
    expect(allTimeSummary.sales.totalSales).toBe(4000)
    expect(allTimeSummary.buyingDealers.periodPurchases).toBe(1500)
    expect(allTimeSummary.buyingDealers.periodPaid).toBe(950)
    expect(allTimeSummary.resellDealers.periodCollected).toBe(1200)
    expect(allTimeSummary.buyingDealers.iOweTotal).toBe(550)
    expect(allTimeSummary.resellDealers.theyOweTotal).toBe(2000)

    // Empty / settled state routes cleanly without ?filter=owed
    const settledSummary = buildExecutiveDashboardShopCardsSummary(undefined, { startDate: null, endDate: null })
    expect(settledSummary.buyingDealers.href).toBe("/shop/buying-dealers")
    expect(settledSummary.resellDealers.href).toBe("/shop/resell-dealers")
  })

  it("performs exact two-way g/Kg weight <-> ₹ money conversions and reconciles non-divisible amounts", () => {
    expect(isShopWeightUnit("Kg")).toBe(true)
    expect(isShopWeightUnit("gram")).toBe(true)
    expect(isShopWeightUnit("Pcs")).toBe(false)

    // g <-> Kg conversion without float drift
    expect(convertShopWeightUnit(250, "g", "Kg")).toBe(0.25)
    expect(convertShopWeightUnit(1.5, "Kg", "g")).toBe(1500)
    expect(convertShopWeightUnit(0.29, "Kg", "g")).toBe(290)

    // Weight -> Money: 250g at ₹680/Kg = 0.25 Kg * 680 = ₹170.00
    const weightToMoney = computeSaleLineFromQuantity({
      displayedQty: 250,
      displayUnit: "g",
      catalogUnit: "Kg",
      sellingRate: 680,
    })
    expect(weightToMoney).toEqual({
      baseQuantity: 0.25,
      qtyInKg: 0.25,
      qtyInGrams: 250,
      lineTotal: 170,
    })

    // Divisible Money -> Weight: ₹180 at ₹600/Kg -> 300g / 0.30 Kg exact
    const exactRev = computeSaleLineFromAmount({
      targetAmount: 180,
      catalogUnit: "Kg",
      sellingRate: 600,
    })
    expect(exactRev).toEqual({
      baseQuantity: 0.3,
      displayQuantity: 300,
      displayUnit: "g",
      qtyInKg: 0.3,
      qtyInGrams: 300,
      reconciledAmount: 180,
      wasAdjusted: false,
    })

    // >= 1 Kg switches display to Kg
    const largeRev = computeSaleLineFromAmount({
      targetAmount: 900,
      catalogUnit: "Kg",
      sellingRate: 600,
    })
    expect(largeRev).toMatchObject({
      baseQuantity: 1.5,
      displayQuantity: 1.5,
      displayUnit: "Kg",
      reconciledAmount: 900,
      wasAdjusted: false,
    })

    // 6-decimal Money -> Weight exact billing: ₹100 at ₹300/Kg -> 0.333333 Kg (333.3 g) = ₹100.00 exact
    const divisible6Dec = computeSaleLineFromAmount({
      targetAmount: 100,
      catalogUnit: "Kg",
      sellingRate: 300,
    })
    expect(divisible6Dec).toEqual({
      baseQuantity: 0.333333,
      displayQuantity: 333.3,
      displayUnit: "g",
      qtyInKg: 0.333333,
      qtyInGrams: 333.3,
      reconciledAmount: 100,
      wasAdjusted: false,
    })

    // Non-weight native unit conversion
    const nonWeightRev = computeSaleLineFromAmount({
      targetAmount: 260,
      catalogUnit: "pcs",
      sellingRate: 130,
    })
    expect(nonWeightRev).toEqual({
      baseQuantity: 2,
      displayQuantity: 2,
      displayUnit: "Pcs",
      qtyInKg: null,
      qtyInGrams: null,
      reconciledAmount: 260,
      wasAdjusted: false,
    })

    // Customer-friendly invoice quantity formatting
    expect(formatCustomerInvoiceQuantity(0.25, "Kg")).toBe("250 g")
    expect(formatCustomerInvoiceQuantity(0.3, "Kg")).toBe("300 g")
    expect(formatCustomerInvoiceQuantity(0.029412, "Kg")).toBe("29.4 g")
    expect(formatCustomerInvoiceQuantity(0.073529, "Kg")).toBe("73.5 g")
    expect(formatCustomerInvoiceQuantity(1.5, "Kg")).toBe("1.50 Kg")
    expect(formatCustomerInvoiceQuantity(2, "pcs")).toBe("2 Pcs")

    // Invoice numbering & note encoding round-trip
    expect(suggestShopInvoiceNumber("2026-12-21", [{ sale_date: "2026-12-21" }])).toBe("INV-20261221-002")
    const encoded = encodeShopSaleInvoiceNotes("INV-20261221-002", "Urgent")
    expect(encoded).toBe("[Invoice: INV-20261221-002] Urgent")
    expect(decodeShopSaleInvoiceNotes(encoded)).toEqual({
      invoiceNumber: "INV-20261221-002",
      cleanNotes: "Urgent",
    })

    // Counter draft sanitizer keeps raw decimals without cursor jumps
    expect(sanitizeCounterInput("")).toBe("")
    expect(sanitizeCounterInput(".")).toBe(".")
    expect(sanitizeCounterInput(".25", 4)).toBe(".25")
    expect(sanitizeCounterInput("100.12345", 4)).toBe("100.1234")
    expect(sanitizeCounterInput("70abc.55", 2)).toBe("70.55")

    // Exact 6-decimal DB reconciliation for ₹20, ₹50, ₹70 at ₹680/Kg + preferred display unit toggle without NaN
    const dates20 = computeSaleLineFromAmount({
      targetAmount: 20,
      catalogUnit: "Kg",
      sellingRate: 680,
    })
    expect(dates20).toEqual({
      baseQuantity: 0.029412,
      displayQuantity: 29.4,
      displayUnit: "g",
      qtyInKg: 0.029412,
      qtyInGrams: 29.4,
      reconciledAmount: 20,
      wasAdjusted: false,
    })

    const dates50 = computeSaleLineFromAmount({
      targetAmount: 50,
      catalogUnit: "Kg",
      sellingRate: 680,
    })
    expect(dates50).toEqual({
      baseQuantity: 0.073529,
      displayQuantity: 73.5,
      displayUnit: "g",
      qtyInKg: 0.073529,
      qtyInGrams: 73.5,
      reconciledAmount: 50,
      wasAdjusted: false,
    })

    const datesAuto = computeSaleLineFromAmount({
      targetAmount: 70,
      catalogUnit: "Kg",
      sellingRate: 680,
    })
    expect(datesAuto).toEqual({
      baseQuantity: 0.102941,
      displayQuantity: 102.9,
      displayUnit: "g",
      qtyInKg: 0.102941,
      qtyInGrams: 102.9,
      reconciledAmount: 70,
      wasAdjusted: false,
    })

    const datesLockedKg = computeSaleLineFromAmount({
      targetAmount: 70,
      catalogUnit: "Kg",
      sellingRate: 680,
      preferredWeightUnit: "Kg",
    })
    expect(datesLockedKg).toMatchObject({
      baseQuantity: 0.102941,
      displayQuantity: 0.102941,
      displayUnit: "Kg",
      reconciledAmount: 70,
      wasAdjusted: false,
    })

    const clearedPref = computeSaleLineFromAmount({
      targetAmount: 0,
      catalogUnit: "Kg",
      sellingRate: 680,
      preferredWeightUnit: "g",
    })
    expect(clearedPref).toEqual({
      baseQuantity: 0,
      displayQuantity: 0,
      displayUnit: "g",
      qtyInKg: 0,
      qtyInGrams: 0,
      reconciledAmount: 0,
      wasAdjusted: false,
    })

    // Buyer classification (Wholesale vs Retail) & payment record attribution
    const buyers: ShopCustomer[] = [
      { id: "c-wh", workspace_id: "ws1", name: "Bulk Dealer", opening_balance: 0, is_active: true },
      { id: "c-rt", workspace_id: "ws1", name: "Walk-in Regular", opening_balance: 0, is_active: true },
      { id: "c-new-wh", workspace_id: "ws1", name: "New Wholesaler", notes: "Wholesale Resell Dealer", opening_balance: 0, is_active: true },
    ]
    const buyerSales: ShopSale[] = [
      {
        id: "s-w1",
        workspace_id: "ws1",
        sale_type: "WHOLESALE",
        customer_id: "c-wh",
        sale_date: "2026-12-10",
        status: "COMPLETED",
        total_amount: 1200,
        total_cost: 900,
        amount_paid: 200,
        balance_due: 1000,
        payment_status: "PARTIAL",
        payment_method: "CREDIT",
      },
      {
        id: "s-r1",
        workspace_id: "ws1",
        sale_type: "RETAIL",
        customer_id: "c-rt",
        sale_date: "2026-12-11",
        status: "COMPLETED",
        total_amount: 300,
        total_cost: 200,
        amount_paid: 300,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
      },
    ]
    const classMap = classifyShopCustomers(buyers, buyerSales)
    expect(classMap.get("c-wh")).toMatchObject({ primaryType: "WHOLESALE", hasWholesale: true, hasRetail: false })
    expect(classMap.get("c-rt")).toMatchObject({ primaryType: "RETAIL", hasWholesale: false, hasRetail: true })
    expect(classMap.get("c-new-wh")).toMatchObject({ primaryType: "WHOLESALE", hasWholesale: true, hasRetail: false })

    const saleMap = new Map(buyerSales.map((s) => [s.id, s]))
    expect(
      resolveShopCustomerPaymentSaleType(
        { id: "p-linked", workspace_id: "ws1", record_type: "CUSTOMER_PAYMENT", record_date: "2026-12-12", customer_id: "c-rt", sale_id: "s-w1", amount: 200, status: "ACTIVE" },
        saleMap,
        classMap
      )
    ).toBe("WHOLESALE")
    expect(
      resolveShopCustomerPaymentSaleType(
        { id: "p-gen", workspace_id: "ws1", record_type: "CUSTOMER_PAYMENT", record_date: "2026-12-12", customer_id: "c-wh", sale_id: null, amount: 500, status: "ACTIVE" },
        saleMap,
        classMap
      )
    ).toBe("WHOLESALE")
  })
})
