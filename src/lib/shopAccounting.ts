import type {
  ShopCustomer,
  ShopDateRangePreset,
  ShopExpense,
  ShopInventoryRecord,
  ShopPaymentStatus,
  ShopPurchase,
  ShopRecord,
  ShopSale,
  ShopSaleType,
  ShopSaleTypeFilter,
} from "@/types/shop"

function toPaise(value: number): number {
  if (!Number.isFinite(value)) return 0
  const sign = value < 0 ? -1 : 1
  const scaled = Number((Math.abs(value) * 100).toFixed(6))
  const res = sign * Math.round(scaled)
  return res === 0 ? 0 : res
}

export function roundINR(value: number): number {
  return toPaise(value) / 100
}

export function roundQty6(value: number): number {
  if (!Number.isFinite(value)) return 0
  const sign = value < 0 ? -1 : 1
  const scaled = Number((Math.abs(value) * 1000000).toFixed(4))
  const res = (sign * Math.round(scaled)) / 1000000
  return res === 0 ? 0 : res
}

export function roundQty(value: number): number {
  return roundQty6(value)
}

export function sumINR(values: number[]): number {
  let totalPaise = 0
  for (const val of values) {
    totalPaise += toPaise(val)
  }
  const res = totalPaise / 100
  return res === 0 ? 0 : res
}

export function subtractINR(left: number, right: number): number {
  const res = (toPaise(left) - toPaise(right)) / 100
  return res === 0 ? 0 : res
}

export function multiplyQtyByRateINR(quantity: number, unitRate: number): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(unitRate)) return 0
  const qtyScaled = Math.round(Number((Math.abs(quantity) * 1000000).toFixed(4)))
  const ratePaise = Math.round(Number((Math.abs(unitRate) * 100).toFixed(6)))
  const rawProduct = BigInt(qtyScaled) * BigInt(ratePaise)
  const roundedPaise = Number((rawProduct + 500000n) / 1000000n)
  const sign = (quantity < 0 ? -1 : 1) * (unitRate < 0 ? -1 : 1)
  const res = (sign * roundedPaise) / 100
  return res === 0 ? 0 : res
}

export const SHOP_PURCHASE_UNIT_PRESETS = ["Kg", "g", "Pcs", "Box", "L"] as const

export function normalizePurchaseUnitLabel(rawUnit: string | null | undefined): string {
  const trimmed = (rawUnit || "").trim()
  if (!trimmed) return "Pcs"
  const lower = trimmed.toLowerCase()
  if (lower === "kg" || lower === "kilogram" || lower === "kilograms") return "Kg"
  if (lower === "g" || lower === "gm" || lower === "gram" || lower === "grams") return "g"
  if (lower === "pcs" || lower === "pc" || lower === "piece" || lower === "pieces") return "Pcs"
  if (lower === "box" || lower === "boxes") return "Box"
  if (lower === "l" || lower === "ltr" || lower === "liter" || lower === "litre" || lower === "liters") return "L"
  return trimmed
}

export function sanitizeDecimalInput(raw: string, maxDecimals = 2): string {
  if (!raw) return ""
  const cleaned = raw.replace(/[^\d.]/g, "")
  if (!cleaned) return ""
  const firstDot = cleaned.indexOf(".")
  if (firstDot === -1) {
    return cleaned
  }
  const intPartRaw = cleaned.slice(0, firstDot)
  const intPart = intPartRaw === "" ? "0" : intPartRaw
  const fracRaw = cleaned.slice(firstDot + 1).replace(/\./g, "")
  return `${intPart}.${fracRaw.slice(0, Math.max(0, maxDecimals))}`
}

export function sanitizeCounterInput(raw: string, maxDecimals = 4): string {
  if (!raw) return ""
  const cleaned = raw.replace(/[^\d.]/g, "")
  if (!cleaned) return ""
  const firstDot = cleaned.indexOf(".")
  if (firstDot === -1) {
    return cleaned
  }
  const intPart = cleaned.slice(0, firstDot)
  const fracRaw = cleaned.slice(firstDot + 1).replace(/\./g, "")
  return `${intPart}.${fracRaw.slice(0, Math.max(0, maxDecimals))}`
}

export function stepDecimalQuantity(raw: string, delta: 1 | -1, step = 1): string {
  const current = Number(raw)
  if (delta > 0) {
    const base = Number.isFinite(current) && current > 0 ? current : 0
    return String(roundQty(base + step))
  }
  if (!Number.isFinite(current) || current <= 0) {
    return "0.25"
  }
  if (current > step) {
    return String(roundQty(current - step))
  }
  if (current > 0.25) {
    return String(roundQty(Math.max(0.25, current - 0.25)))
  }
  return String(roundQty(current))
}

export function formatQuantityDisplay(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return "0"
  const q = roundQty(qty)
  if (Number.isInteger(q)) return String(q)
  if (Math.abs(Math.round(q * 100) - q * 100) < 1e-6) {
    return q.toFixed(2)
  }
  return String(q)
}

export interface LineSellingMarginSummary {
  configured: boolean
  profit: number
  marginPercent: number | null
  displayPercent: string
  isPositive: boolean
  isNegative: boolean
}

export function computeLineSellingMargin(
  buyCostRaw: number | string | null | undefined,
  sellingPriceRaw: number | string | null | undefined
): LineSellingMarginSummary {
  if (sellingPriceRaw === null || sellingPriceRaw === undefined || String(sellingPriceRaw).trim() === "") {
    return { configured: false, profit: 0, marginPercent: null, displayPercent: "—", isPositive: false, isNegative: false }
  }
  const price = Number(sellingPriceRaw)
  if (!Number.isFinite(price)) {
    return { configured: false, profit: 0, marginPercent: null, displayPercent: "—", isPositive: false, isNegative: false }
  }
  const cost = Number(buyCostRaw || 0)
  const safeCost = Number.isFinite(cost) && cost >= 0 ? roundINR(cost) : 0
  const safePrice = roundINR(price)
  const profit = subtractINR(safePrice, safeCost)
  const marginPercent =
    safeCost > 0 ? Math.round(((safePrice - safeCost) / safeCost) * 1000) / 10 : null
  const displayPercent =
    marginPercent === null
      ? "—"
      : `${marginPercent > 0 ? "+" : ""}${marginPercent.toFixed(1)}%`
  return {
    configured: true,
    profit,
    marginPercent,
    displayPercent,
    isPositive: profit > 0,
    isNegative: profit < 0,
  }
}

export function summarizePurchaseDraftQuantities(
  lines: Array<{ productId?: string; quantity: number; unit: string }>
): {
  productCount: number
  summaryText: string
  unitsText: string
} {
  const valid = lines.filter((l) => Boolean(l.productId) && Number.isFinite(l.quantity) && l.quantity > 0)
  if (!valid.length) {
    return {
      productCount: 0,
      summaryText: "0 products • 0 units total",
      unitsText: "0 units",
    }
  }
  const totalsByUnit = new Map<string, number>()
  const orderedUnits: string[] = []
  for (const line of valid) {
    const unitLabel = normalizePurchaseUnitLabel(line.unit)
    if (!totalsByUnit.has(unitLabel)) orderedUnits.push(unitLabel)
    totalsByUnit.set(unitLabel, roundQty((totalsByUnit.get(unitLabel) || 0) + line.quantity))
  }
  const parts = orderedUnits.map((u) => `${formatQuantityDisplay(totalsByUnit.get(u) || 0)} ${u}`)
  const unitsText = parts.join(" + ")
  return {
    productCount: valid.length,
    summaryText: `${valid.length} ${valid.length === 1 ? "product" : "products"} • ${unitsText} total`,
    unitsText,
  }
}

export function formatINR(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(roundINR(value))
}

export function getShopLocalDate(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function resolveShopDateRange(
  preset: ShopDateRangePreset,
  customStart?: string,
  customEnd?: string,
  referenceDate: Date = new Date()
): { startDate: string | null; endDate: string | null } {
  const y = referenceDate.getFullYear()
  const m = referenceDate.getMonth()
  const todayStr = getShopLocalDate(referenceDate)

  switch (preset) {
    case "TODAY":
      return { startDate: todayStr, endDate: todayStr }
    case "YESTERDAY": {
      const prev = new Date(referenceDate)
      prev.setDate(prev.getDate() - 1)
      const s = getShopLocalDate(prev)
      return { startDate: s, endDate: s }
    }
    case "THIS_WEEK": {
      const start = new Date(referenceDate)
      const day = start.getDay()
      const diff = day === 0 ? -6 : 1 - day
      start.setDate(start.getDate() + diff)
      return { startDate: getShopLocalDate(start), endDate: todayStr }
    }
    case "THIS_MONTH":
      return {
        startDate: getShopLocalDate(new Date(y, m, 1)),
        endDate: getShopLocalDate(new Date(y, m + 1, 0)),
      }
    case "PREVIOUS_MONTH":
      return {
        startDate: getShopLocalDate(new Date(y, m - 1, 1)),
        endDate: getShopLocalDate(new Date(y, m, 0)),
      }
    case "CUSTOM":
      return {
        startDate: customStart || null,
        endDate: customEnd || null,
      }
    case "ALL":
    default:
      return { startDate: null, endDate: null }
  }
}

export function isDateWithinRange(
  dateStr: string | null | undefined,
  startDate: string | null,
  endDate: string | null
): boolean {
  if (!startDate && !endDate) return true
  if (!dateStr) return false
  const day = dateStr.slice(0, 10)
  if (startDate && day < startDate) return false
  if (endDate && day > endDate) return false
  return true
}

export function getDefaultSellingRate(
  product: { wholesale_price?: number | null; retail_price?: number | null; buying_cost?: number | null } | null | undefined,
  saleType: ShopSaleType,
  fallbackCost = 0
): number {
  if (!product) return roundINR(fallbackCost)
  if (saleType === "WHOLESALE") {
    return roundINR(Number(product.wholesale_price ?? product.retail_price ?? fallbackCost ?? 0))
  }
  return roundINR(Number(product.retail_price ?? product.wholesale_price ?? fallbackCost ?? 0))
}

function derivePaymentStatus(totalAmount: number, amountPaid: number): ShopPaymentStatus {
  const total = roundINR(totalAmount)
  const paid = roundINR(amountPaid)
  if (total === 0 || paid >= total) return "PAID"
  if (paid > 0) return "PARTIAL"
  return "UNPAID"
}

export interface DraftPurchaseLineCalculation {
  productId: string
  quantity: number
  unitCost: number
  lineTotal: number
  notes?: string
}

export function calculatePurchaseDraftTotals(
  lines: Array<{ productId: string; quantity: number; unitCost: number; notes?: string }>,
  amountPaid: number
): {
  lines: DraftPurchaseLineCalculation[]
  totalAmount: number
  amountPaid: number
  balanceDue: number
  paymentStatus: ShopPaymentStatus
} {
  if (!lines.length) {
    throw new Error("At least one product line is required.")
  }

  let totalPaise = 0
  const computed = lines.map((line) => {
    if (!line.productId) throw new Error("Every line must select a product.")
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new Error("Line quantity must be greater than zero.")
    }
    if (!Number.isFinite(line.unitCost) || line.unitCost < 0) {
      throw new Error("Unit cost cannot be negative.")
    }
    const lineTotal = multiplyQtyByRateINR(line.quantity, line.unitCost)
    totalPaise += toPaise(lineTotal)
    return {
      productId: line.productId,
      quantity: roundQty(line.quantity),
      unitCost: roundINR(line.unitCost),
      lineTotal,
      notes: line.notes,
    }
  })

  const totalAmount = totalPaise / 100
  if (!Number.isFinite(amountPaid)) throw new Error("Amount paid cannot be negative.")
  const paid = roundINR(amountPaid)
  if (paid < 0) throw new Error("Amount paid cannot be negative.")
  if (paid > totalAmount) throw new Error("Amount paid cannot exceed purchase total.")

  const balanceDue = Math.max(0, subtractINR(totalAmount, paid))
  return {
    lines: computed,
    totalAmount,
    amountPaid: paid,
    balanceDue,
    paymentStatus: derivePaymentStatus(totalAmount, paid),
  }
}

export interface DraftSaleLineCalculation {
  productId: string
  quantity: number
  unitCost: number
  sellingPrice: number
  lineTotal: number
  lineCost: number
  lineProfit: number
  notes?: string
}

export function calculateSaleDraftTotals(
  lines: Array<{ productId: string; quantity: number; unitCost: number; sellingPrice: number; notes?: string }>,
  amountPaid: number
): {
  lines: DraftSaleLineCalculation[]
  totalAmount: number
  totalCost: number
  grossProfit: number
  amountPaid: number
  balanceDue: number
  paymentStatus: ShopPaymentStatus
} {
  if (!lines.length) {
    throw new Error("At least one product line is required.")
  }

  let totalPaise = 0
  let totalCostPaise = 0
  const computed = lines.map((line) => {
    if (!line.productId) throw new Error("Every line must select a product.")
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new Error("Line quantity must be greater than zero.")
    }
    if (!Number.isFinite(line.sellingPrice) || line.sellingPrice < 0) {
      throw new Error("Selling price cannot be negative.")
    }
    if (!Number.isFinite(line.unitCost) || line.unitCost < 0) {
      throw new Error("Unit cost cannot be negative.")
    }

    const lineTotal = multiplyQtyByRateINR(line.quantity, line.sellingPrice)
    const lineCost = multiplyQtyByRateINR(line.quantity, line.unitCost)
    totalPaise += toPaise(lineTotal)
    totalCostPaise += toPaise(lineCost)

    return {
      productId: line.productId,
      quantity: roundQty(line.quantity),
      unitCost: roundINR(line.unitCost),
      sellingPrice: roundINR(line.sellingPrice),
      lineTotal,
      lineCost,
      lineProfit: subtractINR(lineTotal, lineCost),
      notes: line.notes,
    }
  })

  const totalAmount = totalPaise / 100
  const totalCost = totalCostPaise / 100
  if (!Number.isFinite(amountPaid)) throw new Error("Amount paid cannot be negative.")
  const paid = roundINR(amountPaid)
  if (paid < 0) throw new Error("Amount paid cannot be negative.")
  if (paid > totalAmount) throw new Error("Amount paid cannot exceed sale total.")

  const balanceDue = Math.max(0, subtractINR(totalAmount, paid))
  return {
    lines: computed,
    totalAmount,
    totalCost,
    grossProfit: subtractINR(totalAmount, totalCost),
    amountPaid: paid,
    balanceDue,
    paymentStatus: derivePaymentStatus(totalAmount, paid),
  }
}

export interface CustomerLedgerRow {
  customerId: string
  customerName: string
  phone?: string | null
  openingBalance: number
  totalSales: number
  paidAtSale: number
  laterPayments: number
  outstandingBalance: number
}

export interface SupplierPayableRow {
  dealerId: string
  dealerName: string
  totalPurchases: number
  paidAtPurchase: number
  laterPayments: number
  outstandingPayable: number
}

export interface ShopProfitSummary {
  grossSalesRevenue: number
  totalCost: number
  grossProfit: number
  recognizedExpenses: number
  paidExpenses: number
  unpaidExpenses: number
  netProfit: number
  aaqibShare: number
  umarShare: number
  aaqibPaidOut: number
  umarPaidOut: number
  aaqibRemaining: number
  umarRemaining: number
  totalCapitalIn: number
  totalCapitalOut: number
  netCapital: number
}

export function computeCustomerReceivables(
  sales: ShopSale[],
  customers: ShopCustomer[],
  records: ShopRecord[]
): {
  totalOutstanding: number
  rows: CustomerLedgerRow[]
  linkedPaymentBySaleId: Map<string, number>
} {
  const activeSales = sales.filter((s) => s.status === "COMPLETED")
  const customerPayments = records.filter((r) => r.status === "ACTIVE" && r.record_type === "CUSTOMER_PAYMENT")

  const linkedPaymentBySaleId = new Map<string, number>()
  const salesMap = new Map<string, { billed: number; paidAtSale: number }>()
  const paymentByCustomer = new Map<string, number>()

  for (const s of activeSales) {
    if (!s.customer_id) continue
    const cur = salesMap.get(s.customer_id) || { billed: 0, paidAtSale: 0 }
    cur.billed = roundINR(cur.billed + Number(s.total_amount || 0))
    cur.paidAtSale = roundINR(cur.paidAtSale + Number(s.amount_paid || 0))
    salesMap.set(s.customer_id, cur)
  }

  for (const p of customerPayments) {
    if (p.sale_id) {
      linkedPaymentBySaleId.set(p.sale_id, roundINR((linkedPaymentBySaleId.get(p.sale_id) || 0) + Number(p.amount || 0)))
    }
    if (p.customer_id) {
      paymentByCustomer.set(p.customer_id, roundINR((paymentByCustomer.get(p.customer_id) || 0) + Number(p.amount || 0)))
    }
  }

  let totalOutstanding = 0
  const rows: CustomerLedgerRow[] = customers.map((c) => {
    const agg = salesMap.get(c.id) || { billed: 0, paidAtSale: 0 }
    const later = paymentByCustomer.get(c.id) || 0
    const opening = Number(c.opening_balance || 0)
    const outstanding = roundINR(opening + agg.billed - agg.paidAtSale - later)
    if (outstanding > 0) {
      totalOutstanding = roundINR(totalOutstanding + outstanding)
    }
    return {
      customerId: c.id,
      customerName: c.name,
      phone: c.phone,
      openingBalance: opening,
      totalSales: agg.billed,
      paidAtSale: agg.paidAtSale,
      laterPayments: later,
      outstandingBalance: outstanding,
    }
  })

  rows.sort((a, b) => b.outstandingBalance - a.outstandingBalance)

  return { totalOutstanding, rows, linkedPaymentBySaleId }
}

export function computeSupplierPayables(
  purchases: ShopPurchase[],
  dealers: Array<{ id: string; name: string }>,
  records: ShopRecord[]
): {
  totalPayable: number
  rows: SupplierPayableRow[]
  linkedPaymentByPurchaseId: Map<string, number>
} {
  const activePurchases = purchases.filter((p) => p.status !== "CANCELLED")
  const supplierPayments = records.filter((r) => r.status === "ACTIVE" && r.record_type === "SUPPLIER_PAYMENT")

  const linkedPaymentByPurchaseId = new Map<string, number>()
  const dealerNameMap = new Map<string, string>(dealers.map((d) => [d.id, d.name]))
  const byDealer = new Map<string, { purchases: number; paidAtPurchase: number }>()
  const paymentsByDealer = new Map<string, number>()

  for (const p of activePurchases) {
    if (p.dealer?.name && !dealerNameMap.has(p.dealer_id)) {
      dealerNameMap.set(p.dealer_id, p.dealer.name)
    }
    const cur = byDealer.get(p.dealer_id) || { purchases: 0, paidAtPurchase: 0 }
    cur.purchases = roundINR(cur.purchases + Number(p.total_amount || 0))
    cur.paidAtPurchase = roundINR(cur.paidAtPurchase + Number(p.amount_paid || 0))
    byDealer.set(p.dealer_id, cur)
  }

  for (const p of supplierPayments) {
    if (p.purchase_id) {
      linkedPaymentByPurchaseId.set(
        p.purchase_id,
        roundINR((linkedPaymentByPurchaseId.get(p.purchase_id) || 0) + Number(p.amount || 0))
      )
    }
    if (p.dealer_id) {
      paymentsByDealer.set(p.dealer_id, roundINR((paymentsByDealer.get(p.dealer_id) || 0) + Number(p.amount || 0)))
    }
  }

  const dealerIds = new Set<string>([...byDealer.keys(), ...paymentsByDealer.keys()])
  let totalPayable = 0
  const rows: SupplierPayableRow[] = []

  for (const dealerId of dealerIds) {
    const agg = byDealer.get(dealerId) || { purchases: 0, paidAtPurchase: 0 }
    const later = paymentsByDealer.get(dealerId) || 0
    const outstanding = roundINR(agg.purchases - agg.paidAtPurchase - later)
    if (outstanding > 0) {
      totalPayable = roundINR(totalPayable + outstanding)
    }
    rows.push({
      dealerId,
      dealerName: dealerNameMap.get(dealerId) || "Supplier",
      totalPurchases: agg.purchases,
      paidAtPurchase: agg.paidAtPurchase,
      laterPayments: later,
      outstandingPayable: outstanding,
    })
  }

  rows.sort((a, b) => b.outstandingPayable - a.outstandingPayable)

  return { totalPayable, rows, linkedPaymentByPurchaseId }
}

export interface ShopDealerBoughtProductRow {
  productId: string
  productName: string
  unit: string
  timesBought: number
  totalQty: number
  lastBuyRate: number
  avgBuyRate: number
  totalSpent: number
  lastBoughtDate: string
}

export interface ShopDealerPaymentLedgerEntry {
  id: string
  date: string
  source: "AT_PURCHASE" | "SETTLEMENT"
  purchaseId: string | null
  reference: string | null
  paymentMethod: string
  amount: number
  notes: string | null
  status: "ACTIVE" | "CANCELLED"
  record?: ShopRecord
}

export interface ShopDealerProfileSummary {
  totalPurchases: number
  activeBillsCount: number
  totalPaid: number
  paymentCount: number
  outstandingDue: number
  lastPurchaseDate: string | null
  uniqueProductsCount: number
  bills: ShopPurchase[]
  productsBought: ShopDealerBoughtProductRow[]
  paymentLedger: ShopDealerPaymentLedgerEntry[]
  linkedPaymentByPurchaseId: Map<string, number>
}

export function buildShopDealerProfileSummary(params: {
  dealerId: string
  purchases: ShopPurchase[]
  records: ShopRecord[]
  products?: Array<{ id: string; name: string; unit?: string | null }>
}): ShopDealerProfileSummary {
  const { dealerId, purchases, records, products = [] } = params
  const productMeta = new Map(products.map((p) => [p.id, p]))

  const bills = purchases
    .filter((p) => p.dealer_id === dealerId)
    .slice()
    .sort((a, b) => {
      const dateCmp = (b.purchase_date || "").localeCompare(a.purchase_date || "")
      if (dateCmp !== 0) return dateCmp
      return (b.created_at || "").localeCompare(a.created_at || "")
    })

  const purchaseById = new Map(bills.map((b) => [b.id, b]))
  const activeBills = bills.filter((p) => p.status !== "CANCELLED")

  const dealerRecords = records.filter(
    (r) =>
      r.record_type === "SUPPLIER_PAYMENT" &&
      (r.dealer_id === dealerId || (r.purchase_id ? purchaseById.has(r.purchase_id) : false))
  )
  const activeRecords = dealerRecords.filter((r) => r.status === "ACTIVE")

  const linkedPaymentByPurchaseId = new Map<string, number>()
  for (const r of activeRecords) {
    if (r.purchase_id) {
      linkedPaymentByPurchaseId.set(
        r.purchase_id,
        roundINR((linkedPaymentByPurchaseId.get(r.purchase_id) || 0) + Number(r.amount || 0))
      )
    }
  }

  const totalPurchases = sumINR(activeBills.map((p) => Number(p.total_amount || 0)))
  const paidAtPurchaseEntries = activeBills.filter((p) => Number(p.amount_paid || 0) > 0)
  const totalPaidAtPurchase = sumINR(paidAtPurchaseEntries.map((p) => Number(p.amount_paid || 0)))
  const totalLaterSettlements = sumINR(activeRecords.map((r) => Number(r.amount || 0)))
  const totalPaid = roundINR(totalPaidAtPurchase + totalLaterSettlements)
  const paymentCount = paidAtPurchaseEntries.length + activeRecords.length
  const outstandingDue = subtractINR(totalPurchases, totalPaid)
  const lastPurchaseDate = activeBills[0]?.purchase_date || bills[0]?.purchase_date || null

  // Group historical shop_purchase_items by product_id (bills already sorted newest-first)
  const productAggMap = new Map<
    string,
    {
      productId: string
      productName: string
      unit: string
      billIds: Set<string>
      totalQty: number
      totalSpent: number
      lastBuyRate: number
      lastBoughtDate: string
    }
  >()

  for (const bill of activeBills) {
    for (const item of bill.items || []) {
      const pid = item.product_id
      const qty = roundQty(Number(item.quantity || 0))
      const rate = roundINR(Number(item.unit_cost || 0))
      const lineTotal =
        item.line_total !== undefined && item.line_total !== null
          ? roundINR(Number(item.line_total))
          : multiplyQtyByRateINR(qty, rate)
      const meta = productMeta.get(pid)
      const prodName = item.product?.name || meta?.name || "Item"
      const unitLabel = normalizePurchaseUnitLabel(item.product?.unit || meta?.unit)

      const existing = productAggMap.get(pid)
      if (!existing) {
        productAggMap.set(pid, {
          productId: pid,
          productName: prodName,
          unit: unitLabel,
          billIds: new Set([bill.id]),
          totalQty: qty,
          totalSpent: lineTotal,
          lastBuyRate: rate,
          lastBoughtDate: bill.purchase_date,
        })
      } else {
        existing.billIds.add(bill.id)
        existing.totalQty = roundQty(existing.totalQty + qty)
        existing.totalSpent = roundINR(existing.totalSpent + lineTotal)
      }
    }
  }

  const productsBought: ShopDealerBoughtProductRow[] = Array.from(productAggMap.values())
    .map((entry) => ({
      productId: entry.productId,
      productName: entry.productName,
      unit: entry.unit,
      timesBought: entry.billIds.size,
      totalQty: entry.totalQty,
      lastBuyRate: entry.lastBuyRate,
      avgBuyRate: entry.totalQty > 0 ? roundINR(entry.totalSpent / entry.totalQty) : 0,
      totalSpent: entry.totalSpent,
      lastBoughtDate: entry.lastBoughtDate,
    }))
    .sort((a, b) => {
      if (b.timesBought !== a.timesBought) return b.timesBought - a.timesBought
      return b.totalSpent - a.totalSpent
    })

  const paymentLedger: ShopDealerPaymentLedgerEntry[] = [
    ...paidAtPurchaseEntries.map((p) => ({
      id: `purchase-paid-${p.id}`,
      date: p.purchase_date,
      source: "AT_PURCHASE" as const,
      purchaseId: p.id,
      reference: p.reference || null,
      paymentMethod: p.payment_method || "CASH",
      amount: roundINR(Number(p.amount_paid || 0)),
      notes: p.notes || "Paid at purchase",
      status: "ACTIVE" as const,
    })),
    ...dealerRecords.map((r) => {
      const linkedBill = r.purchase_id ? purchaseById.get(r.purchase_id) : undefined
      return {
        id: r.id,
        date: r.record_date,
        source: "SETTLEMENT" as const,
        purchaseId: r.purchase_id || null,
        reference: linkedBill?.reference || null,
        paymentMethod: r.payment_method || "CASH",
        amount: roundINR(Number(r.amount || 0)),
        notes: r.notes || null,
        status: r.status,
        record: r,
      }
    }),
  ].sort((a, b) => (b.date || "").localeCompare(a.date || ""))

  return {
    totalPurchases,
    activeBillsCount: activeBills.length,
    totalPaid,
    paymentCount,
    outstandingDue,
    lastPurchaseDate,
    uniqueProductsCount: productsBought.length,
    bills,
    productsBought,
    paymentLedger,
    linkedPaymentByPurchaseId,
  }
}

export function computeExpenseCategoryBreakdown(expenses: ShopExpense[]) {
  const active = expenses.filter((e) => e.status === "ACTIVE")
  const map = new Map<string, { category: string; count: number; paid: number; unpaid: number; total: number }>()
  for (const exp of active) {
    const key = exp.category || "Other expenses"
    const cur = map.get(key) || { category: key, count: 0, paid: 0, unpaid: 0, total: 0 }
    cur.count += 1
    const amt = Number(exp.amount || 0)
    if (exp.payment_status === "PAID") {
      cur.paid = roundINR(cur.paid + amt)
    } else {
      cur.unpaid = roundINR(cur.unpaid + amt)
    }
    cur.total = roundINR(cur.total + amt)
    map.set(key, cur)
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total)
}

export function computeShopProfitSummary(params: {
  sales: ShopSale[]
  expenses: ShopExpense[]
  records: ShopRecord[]
  saleTypeFilter?: ShopSaleTypeFilter
  startDate?: string | null
  endDate?: string | null
}): ShopProfitSummary {
  const { sales, expenses, records, saleTypeFilter = "ALL", startDate = null, endDate = null } = params

  const includedSales = sales.filter(
    (s) =>
      s.status === "COMPLETED" &&
      (saleTypeFilter === "ALL" || s.sale_type === saleTypeFilter) &&
      isDateWithinRange(s.sale_date, startDate, endDate)
  )
  const includedExpenses = expenses.filter(
    (e) => e.status === "ACTIVE" && isDateWithinRange(e.expense_date, startDate, endDate)
  )
  const activeRecords = records.filter(
    (r) => r.status === "ACTIVE" && isDateWithinRange(r.record_date, startDate, endDate)
  )

  let grossSalesRevenue = 0
  let totalCost = 0
  for (const s of includedSales) {
    grossSalesRevenue = roundINR(grossSalesRevenue + Number(s.total_amount || 0))
    totalCost = roundINR(totalCost + Number(s.total_cost || 0))
  }
  const grossProfit = roundINR(grossSalesRevenue - totalCost)

  let recognizedExpenses = 0
  let paidExpenses = 0
  let unpaidExpenses = 0
  for (const e of includedExpenses) {
    const amt = Number(e.amount || 0)
    recognizedExpenses = roundINR(recognizedExpenses + amt)
    if (e.payment_status === "PAID") paidExpenses = roundINR(paidExpenses + amt)
    else unpaidExpenses = roundINR(unpaidExpenses + amt)
  }

  const netProfit = roundINR(grossProfit - recognizedExpenses)
  const aaqibShare = netProfit > 0 ? roundINR(netProfit * 0.7) : 0
  const umarShare = netProfit > 0 ? roundINR(netProfit - aaqibShare) : 0

  let aaqibPaidOut = 0
  let umarPaidOut = 0
  let totalCapitalIn = 0
  let totalCapitalOut = 0

  for (const r of activeRecords) {
    const amt = Number(r.amount || 0)
    const label = (r.party_label || "").toLowerCase()
    if (r.record_type === "PROFIT_PAYOUT") {
      if (label.includes("umar")) umarPaidOut = roundINR(umarPaidOut + amt)
      else aaqibPaidOut = roundINR(aaqibPaidOut + amt)
    } else if (r.record_type === "CAPITAL_IN") {
      totalCapitalIn = roundINR(totalCapitalIn + amt)
    } else if (r.record_type === "CAPITAL_OUT") {
      totalCapitalOut = roundINR(totalCapitalOut + amt)
    }
  }

  return {
    grossSalesRevenue,
    totalCost,
    grossProfit,
    recognizedExpenses,
    paidExpenses,
    unpaidExpenses,
    netProfit,
    aaqibShare,
    umarShare,
    aaqibPaidOut,
    umarPaidOut,
    aaqibRemaining: Math.max(0, roundINR(aaqibShare - aaqibPaidOut)),
    umarRemaining: Math.max(0, roundINR(umarShare - umarPaidOut)),
    totalCapitalIn,
    totalCapitalOut,
    netCapital: roundINR(totalCapitalIn - totalCapitalOut),
  }
}

export function summarizeInventoryMetrics(inventory: ShopInventoryRecord[]) {
  let totalUnits = 0
  let totalCostValue = 0
  const lowStockItems: ShopInventoryRecord[] = []

  for (const item of inventory) {
    const qty = Number(item.quantity_on_hand || 0)
    const cost = Number(item.cost_price || 0)
    totalUnits = roundQty(totalUnits + qty)
    totalCostValue = roundINR(totalCostValue + qty * cost)
    const threshold = item.low_stock_threshold ?? 2
    if (qty <= threshold) {
      lowStockItems.push(item)
    }
  }

  return { totalUnits, totalCostValue, lowStockItems }
}

export interface ShopBalanceStripSummary {
  iOweTotal: number
  unpaidSuppliersCount: number
  settledSuppliersCount: number
  suppliersCount: number
  paidToSuppliersTotal: number
  activePurchaseBillsCount: number

  theyOweTotal: number
  unpaidBuyersCount: number
  settledBuyersCount: number
  buyersCount: number
  collectedFromBuyersTotal: number
  activeBuyerSalesCount: number

  netPosition: number
  netStatus: "IN_YOUR_FAVOR" | "YOU_OWE_NET" | "ALL_SETTLED"
  netLabel: "In your favor" | "You owe net" | "All Settled"
}

/**
 * Computes the "Who Owes Whom" balance summary strip strictly from Shop-isolated data
 * (`shop_purchases`, `shop_sales`, `shop_customers`, `dealers`, and `shop_records`).
 */
export function buildShopBalanceStripSummary(input: {
  purchases: ShopPurchase[]
  sales: ShopSale[]
  customers: ShopCustomer[]
  dealers: Array<{ id: string; name: string }>
  records: ShopRecord[]
}): ShopBalanceStripSummary {
  const supplierPayables = computeSupplierPayables(input.purchases, input.dealers, input.records)
  const customerReceivables = computeCustomerReceivables(input.sales, input.customers, input.records)

  const supplierRowById = new Map(supplierPayables.rows.map((r) => [r.dealerId, r]))
  const supplierIds = new Set<string>([
    ...input.dealers.map((d) => d.id),
    ...supplierPayables.rows.map((r) => r.dealerId),
  ])

  let unpaidSuppliersCount = 0
  let settledSuppliersCount = 0
  for (const id of supplierIds) {
    const outstanding = supplierRowById.get(id)?.outstandingPayable || 0
    if (outstanding > 0) {
      unpaidSuppliersCount += 1
    } else {
      settledSuppliersCount += 1
    }
  }

  const paidToSuppliersTotal = sumINR(
    supplierPayables.rows.map((r) => roundINR(r.paidAtPurchase + r.laterPayments))
  )
  const activePurchaseBillsCount = input.purchases.filter((p) => p.status !== "CANCELLED").length

  let unpaidBuyersCount = 0
  let settledBuyersCount = 0
  for (const row of customerReceivables.rows) {
    if (row.outstandingBalance > 0) {
      unpaidBuyersCount += 1
    } else {
      settledBuyersCount += 1
    }
  }

  const collectedFromBuyersTotal = sumINR(
    customerReceivables.rows.map((r) => roundINR(r.paidAtSale + r.laterPayments))
  )
  const activeBuyerSalesCount = input.sales.filter(
    (s) => s.status === "COMPLETED" && Boolean(s.customer_id)
  ).length

  const iOweTotal = supplierPayables.totalPayable
  const theyOweTotal = customerReceivables.totalOutstanding
  const netPosition = subtractINR(theyOweTotal, iOweTotal)

  const netStatus: ShopBalanceStripSummary["netStatus"] =
    netPosition > 0 ? "IN_YOUR_FAVOR" : netPosition < 0 ? "YOU_OWE_NET" : "ALL_SETTLED"
  const netLabel: ShopBalanceStripSummary["netLabel"] =
    netPosition > 0 ? "In your favor" : netPosition < 0 ? "You owe net" : "All Settled"

  return {
    iOweTotal,
    unpaidSuppliersCount,
    settledSuppliersCount,
    suppliersCount: supplierIds.size,
    paidToSuppliersTotal,
    activePurchaseBillsCount,

    theyOweTotal,
    unpaidBuyersCount,
    settledBuyersCount,
    buyersCount: customerReceivables.rows.length,
    collectedFromBuyersTotal,
    activeBuyerSalesCount,

    netPosition,
    netStatus,
    netLabel,
  }
}

export interface ExecutiveShopCardsSummary {
  sales: {
    totalSales: number
    retailSales: number
    wholesaleSales: number
    netProfit: number
  }
  buyingDealers: {
    iOweTotal: number
    periodPurchases: number
    periodPaid: number
    href: string
  }
  resellDealers: {
    theyOweTotal: number
    periodCollected: number
    unpaidBuyersCount: number
    href: string
  }
  inventory: {
    stockValue: number
    totalUnits: number
    skuCount: number
    lowStockCount: number
  }
}

/**
 * Computes the 4 Row-1 Shop cards on the Executive Business Dashboard strictly from
 * isolated Shop tables. Period metrics respect `[startDate, endDate]`, while supplier
 * payables, buyer receivables, and inventory valuation always reflect live current state.
 */
export function buildExecutiveDashboardShopCardsSummary(
  input:
    | {
        purchases?: ShopPurchase[]
        sales?: ShopSale[]
        customers?: ShopCustomer[]
        dealers?: Array<{ id: string; name: string }>
        inventory?: ShopInventoryRecord[]
        expenses?: ShopExpense[]
        records?: ShopRecord[]
      }
    | null
    | undefined,
  options: { startDate: string | null; endDate: string | null }
): ExecutiveShopCardsSummary {
  const purchases = input?.purchases || []
  const sales = input?.sales || []
  const customers = input?.customers || []
  const dealers = input?.dealers || []
  const inventory = input?.inventory || []
  const expenses = input?.expenses || []
  const records = input?.records || []

  const { startDate, endDate } = options

  const activeSalesInPeriod = sales.filter(
    (s) => s.status === "COMPLETED" && isDateWithinRange(s.sale_date, startDate, endDate)
  )
  const totalSales = sumINR(activeSalesInPeriod.map((s) => Number(s.total_amount || 0)))
  const retailSales = sumINR(
    activeSalesInPeriod
      .filter((s) => s.sale_type === "RETAIL")
      .map((s) => Number(s.total_amount || 0))
  )
  const wholesaleSales = sumINR(
    activeSalesInPeriod
      .filter((s) => s.sale_type === "WHOLESALE")
      .map((s) => Number(s.total_amount || 0))
  )
  const profitSummary = computeShopProfitSummary({
    sales,
    expenses,
    records,
    saleTypeFilter: "ALL",
    startDate,
    endDate,
  })

  // Buying Dealers: live payables + period Purchases & Paid
  const supplierPayables = computeSupplierPayables(purchases, dealers, records)
  const iOweTotal = supplierPayables.totalPayable
  const activePurchasesInPeriod = purchases.filter(
    (p) => p.status !== "CANCELLED" && isDateWithinRange(p.purchase_date, startDate, endDate)
  )
  const periodPurchases = sumINR(activePurchasesInPeriod.map((p) => Number(p.total_amount || 0)))
  const paidAtPurchaseInPeriod = sumINR(
    activePurchasesInPeriod.map((p) => Number(p.amount_paid || 0))
  )
  const supplierPaymentsInPeriod = sumINR(
    records
      .filter(
        (r) =>
          r.status === "ACTIVE" &&
          r.record_type === "SUPPLIER_PAYMENT" &&
          isDateWithinRange(r.record_date, startDate, endDate)
      )
      .map((r) => Number(r.amount || 0))
  )
  const periodPaid = roundINR(paidAtPurchaseInPeriod + supplierPaymentsInPeriod)

  // Resell Dealers: live receivables + period Collected from buyers
  const customerReceivables = computeCustomerReceivables(sales, customers, records)
  const theyOweTotal = customerReceivables.totalOutstanding
  const unpaidBuyersCount = customerReceivables.rows.filter(
    (r) => r.outstandingBalance > 0
  ).length
  const paidAtCustomerSaleInPeriod = sumINR(
    activeSalesInPeriod
      .filter((s) => Boolean(s.customer_id))
      .map((s) => Number(s.amount_paid || 0))
  )
  const customerPaymentsInPeriod = sumINR(
    records
      .filter(
        (r) =>
          r.status === "ACTIVE" &&
          r.record_type === "CUSTOMER_PAYMENT" &&
          isDateWithinRange(r.record_date, startDate, endDate)
      )
      .map((r) => Number(r.amount || 0))
  )
  const periodCollected = roundINR(paidAtCustomerSaleInPeriod + customerPaymentsInPeriod)

  // Shop Inventory: live valuation & stock counts strictly from shop_inventory
  const invMetrics = summarizeInventoryMetrics(inventory)
  const skuCount = new Set(inventory.map((i) => i.product_id)).size

  return {
    sales: {
      totalSales,
      retailSales,
      wholesaleSales,
      netProfit: profitSummary.netProfit,
    },
    buyingDealers: {
      iOweTotal,
      periodPurchases,
      periodPaid,
      href: iOweTotal > 0 ? "/shop/buying-dealers?filter=owed" : "/shop/buying-dealers",
    },
    resellDealers: {
      theyOweTotal,
      periodCollected,
      unpaidBuyersCount,
      href: theyOweTotal > 0 ? "/shop/resell-dealers?filter=owed" : "/shop/resell-dealers",
    },
    inventory: {
      stockValue: invMetrics.totalCostValue,
      totalUnits: invMetrics.totalUnits,
      skuCount,
      lowStockCount: invMetrics.lowStockItems.length,
    },
  }
}

export function isShopWeightUnit(unit: string | null | undefined): boolean {
  const norm = normalizePurchaseUnitLabel(unit)
  return norm === "Kg" || norm === "g"
}

export function formatScaleGramsDisplay(grams: number): string {
  if (!Number.isFinite(grams) || grams <= 0) return "0"
  if (grams < 1) {
    return String(Math.round(grams * 100) / 100)
  }
  return String(Math.round(grams * 10) / 10)
}

export function convertShopWeightUnit(
  qty: number,
  fromUnit: "g" | "Kg",
  toUnit: "g" | "Kg"
): number {
  if (!Number.isFinite(qty) || qty < 0) return 0
  if (fromUnit === toUnit) {
    return fromUnit === "g" ? Math.round(qty * 100) / 100 : roundQty6(qty)
  }
  if (fromUnit === "g" && toUnit === "Kg") {
    return roundQty6(qty / 1000)
  }
  return Math.round(qty * 1000 * 10) / 10
}

export function computeSaleLineFromQuantity(input: {
  displayedQty: number
  displayUnit: "g" | "Kg" | string
  catalogUnit: string | null | undefined
  sellingRate: number
}): {
  baseQuantity: number
  qtyInKg: number | null
  qtyInGrams: number | null
  lineTotal: number
} {
  const safeQty = Number.isFinite(input.displayedQty) && input.displayedQty > 0 ? input.displayedQty : 0
  const safeRate = Number.isFinite(input.sellingRate) && input.sellingRate >= 0 ? roundINR(input.sellingRate) : 0
  const normCatalog = normalizePurchaseUnitLabel(input.catalogUnit)

  if (isShopWeightUnit(normCatalog)) {
    const dUnit: "g" | "Kg" = input.displayUnit === "g" ? "g" : "Kg"
    const baseQuantity =
      normCatalog === "g"
        ? dUnit === "Kg"
          ? roundQty(safeQty * 1000)
          : roundQty(safeQty)
        : dUnit === "g"
          ? roundQty(safeQty / 1000)
          : roundQty(safeQty)

    const qtyInKg = normCatalog === "g" ? roundQty(baseQuantity / 1000) : baseQuantity
    const qtyInGrams = convertShopWeightUnit(qtyInKg, "Kg", "g")
    return {
      baseQuantity,
      qtyInKg,
      qtyInGrams,
      lineTotal: multiplyQtyByRateINR(baseQuantity, safeRate),
    }
  }

  const baseQuantity = roundQty(safeQty)
  return {
    baseQuantity,
    qtyInKg: null,
    qtyInGrams: null,
    lineTotal: multiplyQtyByRateINR(baseQuantity, safeRate),
  }
}

export function computeSaleLineFromAmount(input: {
  targetAmount: number
  catalogUnit: string | null | undefined
  sellingRate: number
  preferredWeightUnit?: "g" | "Kg"
}): {
  baseQuantity: number
  displayQuantity: number
  displayUnit: "g" | "Kg" | string
  qtyInKg: number | null
  qtyInGrams: number | null
  reconciledAmount: number
  wasAdjusted: boolean
} {
  const normCatalog = normalizePurchaseUnitLabel(input.catalogUnit)
  const isWeight = isShopWeightUnit(normCatalog)
  const fallbackUnit = isWeight
    ? input.preferredWeightUnit || (normCatalog === "g" ? "g" : "Kg")
    : normCatalog

  if (
    !Number.isFinite(input.targetAmount) ||
    input.targetAmount <= 0 ||
    !Number.isFinite(input.sellingRate) ||
    input.sellingRate <= 0
  ) {
    return {
      baseQuantity: 0,
      displayQuantity: 0,
      displayUnit: fallbackUnit,
      qtyInKg: isWeight ? 0 : null,
      qtyInGrams: isWeight ? 0 : null,
      reconciledAmount: 0,
      wasAdjusted: false,
    }
  }

  const safeTarget = roundINR(input.targetAmount)
  const safeRate = roundINR(input.sellingRate)
  const rawQty = safeTarget / safeRate
  const centerQty = roundQty6(rawQty)

  if (centerQty <= 0) {
    return {
      baseQuantity: 0,
      displayQuantity: 0,
      displayUnit: fallbackUnit,
      qtyInKg: isWeight ? 0 : null,
      qtyInGrams: isWeight ? 0 : null,
      reconciledAmount: 0,
      wasAdjusted: false,
    }
  }

  const candidateList = Array.from(
    new Set([
      roundQty6(Math.max(0.000001, centerQty - 0.000002)),
      roundQty6(Math.max(0.000001, centerQty - 0.000001)),
      centerQty,
      roundQty6(centerQty + 0.000001),
      roundQty6(centerQty + 0.000002),
    ])
  ).filter((q) => q > 0)

  let bestQty = centerQty
  let bestLineTotal = multiplyQtyByRateINR(centerQty, safeRate)
  let bestDiff = Math.abs(toPaise(bestLineTotal) - toPaise(safeTarget))

  for (const cand of candidateList) {
    const tot = multiplyQtyByRateINR(cand, safeRate)
    const diff = Math.abs(toPaise(tot) - toPaise(safeTarget))
    if (diff < bestDiff) {
      bestDiff = diff
      bestQty = cand
      bestLineTotal = tot
    }
  }

  const wasAdjusted = toPaise(bestLineTotal) !== toPaise(safeTarget)

  if (isWeight) {
    const qtyInKg = normCatalog === "g" ? roundQty6(bestQty / 1000) : bestQty
    const qtyInGrams = convertShopWeightUnit(qtyInKg, "Kg", "g")
    const displayUnit: "g" | "Kg" =
      input.preferredWeightUnit || (qtyInKg < 1 ? "g" : "Kg")
    const displayQuantity = displayUnit === "g" ? qtyInGrams : qtyInKg

    return {
      baseQuantity: bestQty,
      displayQuantity,
      displayUnit,
      qtyInKg,
      qtyInGrams,
      reconciledAmount: bestLineTotal,
      wasAdjusted,
    }
  }

  return {
    baseQuantity: bestQty,
    displayQuantity: bestQty,
    displayUnit: normCatalog,
    qtyInKg: null,
    qtyInGrams: null,
    reconciledAmount: bestLineTotal,
    wasAdjusted,
  }
}

export function formatCustomerInvoiceQuantity(
  baseQty: number,
  catalogUnit: string | null | undefined
): string {
  if (!Number.isFinite(baseQty) || baseQty <= 0) {
    return `0 ${normalizePurchaseUnitLabel(catalogUnit)}`
  }
  const norm = normalizePurchaseUnitLabel(catalogUnit)
  if (norm === "Kg") {
    if (baseQty < 1) {
      const grams = convertShopWeightUnit(baseQty, "Kg", "g")
      return `${formatScaleGramsDisplay(grams)} g`
    }
    const twoDec = Math.round(baseQty * 100) / 100
    const formatted =
      Math.abs(baseQty - twoDec) < 0.000001
        ? Number.isInteger(baseQty)
          ? String(baseQty)
          : baseQty.toFixed(2)
        : formatQuantityDisplay(baseQty)
    return `${formatted} Kg`
  }
  if (norm === "g") {
    if (baseQty >= 1000) {
      return `${formatQuantityDisplay(roundQty6(baseQty / 1000))} Kg`
    }
    return `${formatScaleGramsDisplay(baseQty)} g`
  }
  return `${formatQuantityDisplay(baseQty)} ${norm}`
}

export function formatStockQuantityShort(
  baseQty: number,
  catalogUnit: string | null | undefined
): string {
  const norm = normalizePurchaseUnitLabel(catalogUnit)
  if (norm === "Kg" && baseQty > 0 && baseQty < 1) {
    return `${formatScaleGramsDisplay(convertShopWeightUnit(baseQty, "Kg", "g"))} g (${formatQuantityDisplay(baseQty)} Kg)`
  }
  return `${formatQuantityDisplay(baseQty)} ${norm}`
}

export function suggestShopInvoiceNumber(
  saleDate: string,
  existingSales: Array<{ sale_date: string }>
): string {
  const compactDate = (saleDate || getShopLocalDate()).replace(/-/g, "").slice(0, 8)
  const matchingCount = existingSales.filter((s) => s.sale_date.slice(0, 10) === saleDate).length
  return `INV-${compactDate}-${String(matchingCount + 1).padStart(3, "0")}`
}

export function encodeShopSaleInvoiceNotes(invoiceNumber: string, cleanNotes: string): string {
  const cleanInv = invoiceNumber.trim()
  const cleanOrderNotes = cleanNotes.trim()
  if (!cleanInv) return cleanOrderNotes
  return cleanOrderNotes ? `[Invoice: ${cleanInv}] ${cleanOrderNotes}` : `[Invoice: ${cleanInv}]`
}

export function decodeShopSaleInvoiceNotes(
  rawNotes: string | null | undefined,
  fallbackSaleId?: string,
  fallbackSaleDate?: string
): { invoiceNumber: string; cleanNotes: string } {
  const text = (rawNotes || "").trim()
  const match = text.match(/^\[Invoice:\s*([^\]]+)\]\s*(.*)$/i)
  if (match) {
    return {
      invoiceNumber: match[1].trim(),
      cleanNotes: (match[2] || "").trim(),
    }
  }
  const datePart = (fallbackSaleDate || getShopLocalDate()).replace(/-/g, "").slice(0, 8)
  const idPart = fallbackSaleId ? fallbackSaleId.slice(0, 4).toUpperCase() : "000"
  return {
    invoiceNumber: fallbackSaleId ? `INV-${datePart}-${idPart}` : "",
    cleanNotes: text,
  }
}

export function buildShopInvoiceShareText(invoice: {
  invoiceNumber: string
  saleDate: string
  saleType: ShopSaleType
  customerName: string
  paymentMethod: string
  amountPaid: number
  discountTotal?: number
  items: Array<{
    productName: string
    baseQuantity: number
    catalogUnit: string
    sellingRate: number
    discountAmount?: number
    lineTotal: number
  }>
}): string {
  const netTotal = sumINR(invoice.items.map((it) => it.lineTotal))
  const itemDiscountSum = sumINR(invoice.items.map((it) => Math.max(0, roundINR(Number(it.discountAmount || 0)))))
  const discountTotal =
    invoice.discountTotal !== undefined
      ? Math.max(0, roundINR(Number(invoice.discountTotal || 0)))
      : itemDiscountSum
  const grossSubtotal = roundINR(netTotal + discountTotal)
  const paid = Math.min(netTotal, Math.max(0, roundINR(invoice.amountPaid)))
  const balanceDue = Math.max(0, subtractINR(netTotal, paid))
  const lines = [
    "7TIME Business Management - SALES INVOICE",
    `Invoice: ${invoice.invoiceNumber || "Draft"} (${invoice.saleType})`,
    `Date: ${invoice.saleDate}`,
    `Bill To: ${invoice.customerName || "Walk-in / Cash Customer"}`,
    "--------------------------------",
    ...invoice.items.map((it, idx) => {
      const disc = Math.max(0, roundINR(Number(it.discountAmount || 0)))
      const discSuffix = disc > 0 ? ` (Disc -${formatINR(disc)})` : ""
      return `${idx + 1}. ${it.productName} — ${formatCustomerInvoiceQuantity(it.baseQuantity, it.catalogUnit)} × ${formatINR(it.sellingRate)}/${normalizePurchaseUnitLabel(it.catalogUnit)}${discSuffix} = ${formatINR(it.lineTotal)}`
    }),
    "--------------------------------",
    ...(discountTotal > 0
      ? [`Subtotal: ${formatINR(grossSubtotal)}`, `Discount: -${formatINR(discountTotal)}`]
      : []),
    `Grand Total: ${formatINR(netTotal)}`,
    `Paid (${invoice.paymentMethod}): ${formatINR(paid)}`,
    balanceDue > 0 ? `Balance Due: ${formatINR(balanceDue)}` : "Status: Paid in Full",
    "Thank you for your business!",
  ]
  return lines.join("\n")
}

export interface ShopCustomerClassification {
  primaryType: ShopSaleType
  wholesaleCount: number
  retailCount: number
  hasWholesale: boolean
  hasRetail: boolean
}

export function classifyShopCustomers(
  customers: ShopCustomer[],
  sales: ShopSale[]
): Map<string, ShopCustomerClassification> {
  const counts = new Map<string, { wholesale: number; retail: number }>()
  for (const s of sales) {
    if (s.status !== "COMPLETED" || !s.customer_id) continue
    const entry = counts.get(s.customer_id) || { wholesale: 0, retail: 0 }
    if (s.sale_type === "WHOLESALE") {
      entry.wholesale += 1
    } else {
      entry.retail += 1
    }
    counts.set(s.customer_id, entry)
  }

  const result = new Map<string, ShopCustomerClassification>()
  for (const c of customers) {
    const agg = counts.get(c.id) || { wholesale: 0, retail: 0 }
    const hasExplicitWholesaleNote = /\bwholesale\b|\bresell/i.test(c.notes || "")
    const primaryType: ShopSaleType =
      agg.wholesale > 0 || agg.retail > 0
        ? agg.wholesale >= agg.retail
          ? "WHOLESALE"
          : "RETAIL"
        : hasExplicitWholesaleNote
          ? "WHOLESALE"
          : "RETAIL"
    result.set(c.id, {
      primaryType,
      wholesaleCount: agg.wholesale,
      retailCount: agg.retail,
      hasWholesale: agg.wholesale > 0 || (agg.wholesale === 0 && agg.retail === 0 && primaryType === "WHOLESALE"),
      hasRetail: agg.retail > 0 || (agg.wholesale === 0 && agg.retail === 0 && primaryType === "RETAIL"),
    })
  }
  return result
}

export function resolveShopCustomerPaymentSaleType(
  record: ShopRecord,
  salesById: Map<string, ShopSale>,
  customerClassMap: Map<string, ShopCustomerClassification>
): ShopSaleType {
  if (record.sale_id) {
    const linked = salesById.get(record.sale_id)
    if (linked) return linked.sale_type
  }
  if (record.customer_id) {
    const cls = customerClassMap.get(record.customer_id)
    if (cls) return cls.primaryType
  }
  return "RETAIL"
}
