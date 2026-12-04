import { supabase } from "@/lib/supabase"
import type { ResellerCustomer } from "./resellers"

export type CustomerCreditType = "PRODUCT_CREDIT" | "CASH_LOAN" | "OTHER_CREDIT"
export type CustomerCreditStatus = "PENDING" | "PARTIAL" | "PAID"
export type CustomerCreditFundingSource = "7TIME_FUNDS" | "PERSONAL_FUNDS"

export interface CustomerCreditItem {
  id?: string
  name: string
  category?: string | null
  quantity: number
  unit: string
  rate_per_unit: number
  amount: number
}

export interface CustomerPaymentAllocation {
  id: string
  payment_id: string
  credit_id: string | null
  amount: number
  notes: string | null
  created_at?: string
  payment?: {
    id: string
    customer_id: string
    payment_date: string
    amount: number
    payment_method: string | null
    reference: string | null
    notes: string | null
    created_at?: string
  } | null
}

export interface CustomerCredit {
  id: string
  customer_id: string
  entry_type: CustomerCreditType
  entry_date: string
  funding_source?: CustomerCreditFundingSource | null
  account?: string | null
  shopkeeper_name?: string | null
  purchase_location?: string | null
  product_id: string | null
  product_name: string | null
  category: string | null
  quantity: number | null
  unit: string | null
  rate_per_unit: number | null
  description: string | null
  total_amount: number
  amount_paid: number
  balance: number
  status: CustomerCreditStatus
  notes: string | null
  items?: CustomerCreditItem[] | null
  created_at?: string
  updated_at?: string
  customer?: ResellerCustomer | null
  product?: {
    id: string
    name: string
    unit: string
    buying_cost: number
  } | null
  allocations?: CustomerPaymentAllocation[]
}

export interface CreateCustomerCreditInput {
  customer_id: string
  entry_type: CustomerCreditType
  entry_date?: string
  funding_source?: CustomerCreditFundingSource | null
  account?: string | null
  shopkeeper_name?: string | null
  purchase_location?: string | null
  // Product Credit fields
  product_id?: string | null
  product_name?: string | null
  category?: string | null
  quantity?: number | null
  unit?: string | null
  rate_per_unit?: number | null
  // Other Credit / Notes
  description?: string | null
  total_amount: number
  items?: CustomerCreditItem[] | null
  // Optional upfront payment on creation
  initial_payment_amount?: number
  initial_payment_method?: string
  initial_payment_reference?: string
  notes?: string | null
  workspace_id?: string | null
}

export interface UpdateCustomerCreditInput {
  entry_date?: string
  entry_type?: CustomerCreditType
  funding_source?: CustomerCreditFundingSource | null
  account?: string | null
  shopkeeper_name?: string | null
  purchase_location?: string | null
  product_id?: string | null
  product_name?: string | null
  category?: string | null
  quantity?: number | null
  unit?: string | null
  rate_per_unit?: number | null
  description?: string | null
  total_amount?: number
  items?: CustomerCreditItem[] | null
  notes?: string | null
}

export interface CustomerLedgerSummary {
  // Product Credit
  productCreditTotal: number
  productCreditPaid: number
  productCreditOutstanding: number
  productCreditCount: number

  // Cash Loans
  cashLoanTotal: number
  cashLoanPaid: number
  cashLoanOutstanding: number
  cashLoanCount: number

  // Other Credit
  otherCreditTotal: number
  otherCreditPaid: number
  otherCreditOutstanding: number
  otherCreditCount: number

  // Funding Source Breakdown
  funds7TimeTotal: number
  funds7TimePaid: number
  funds7TimeOutstanding: number
  funds7TimeCount: number

  fundsPersonalTotal: number
  fundsPersonalPaid: number
  fundsPersonalOutstanding: number
  fundsPersonalCount: number

  fundsUnallocatedTotal: number
  fundsUnallocatedPaid: number
  fundsUnallocatedOutstanding: number
  fundsUnallocatedCount: number

  // Wholesale Sales
  wholesaleSalesTotal: number
  wholesaleSalesPaid: number
  wholesaleSalesOutstanding: number

  // Opening Balance
  openingBalance: number
  openingBalancePaid: number
  openingBalanceOutstanding: number

  // Payments & Advances
  totalPaymentsRecorded: number
  totalAllocatedToCredits: number
  unallocatedPayments: number // Payments received not yet mapped to credit entries
  unallocatedAdvancePayments: number // Surplus advance (payments exceeding all charges)

  // Authoritative Overall Balance & Distinct Receivables / Payables
  totalCharges: number
  totalCredits: number
  netOutstanding: number
  amountTheyOweMe: number
  amountIOweThem: number
}

/**
 * Authoritative financial calculation for line item amount: Quantity × Rate
 * Rounded to 2 decimal places using cents precision to prevent floating-point drift.
 */
export function calculateLineAmount(quantity: number | string, rate: number | string): number {
  const q = typeof quantity === "number" ? quantity : parseFloat(quantity)
  const r = typeof rate === "number" ? rate : parseFloat(rate)
  if (isNaN(q) || isNaN(r) || q <= 0 || r < 0) return 0
  return Math.round(q * r * 100) / 100
}

/**
 * Authoritative financial calculation for grand total: Sum of line amounts
 * Uses integer cents accumulation to prevent IEEE 754 floating point inaccuracies.
 */
export function calculateGrandTotal(items: Array<{ quantity?: number | string; rate_per_unit?: number | string; rate?: number | string; amount?: number | string }>): number {
  const totalCents = items.reduce((acc, item) => {
    let lineAmt = 0
    const hasExplicitAmount = item.amount !== undefined && item.amount !== null && item.amount !== ""
    if (hasExplicitAmount) {
      const parsedAmt = typeof item.amount === "number" ? item.amount : parseFloat(String(item.amount))
      if (!isNaN(parsedAmt) && parsedAmt >= 0) {
        lineAmt = parsedAmt
      }
    }

    // If no explicit amount, compute from quantity and rate
    if (lineAmt === 0 && (item.quantity !== undefined || item.rate !== undefined || item.rate_per_unit !== undefined)) {
      const q = item.quantity !== undefined ? item.quantity : 1
      const rateVal = item.rate_per_unit !== undefined ? item.rate_per_unit : (item.rate !== undefined ? item.rate : 0)
      lineAmt = calculateLineAmount(q, rateVal)
    }

    return acc + Math.round(lineAmt * 100)
  }, 0)
  return totalCents / 100
}

/**
 * Parse line items from CustomerCredit, supporting both:
 * - New multi-item records stored as JSON in description
 * - Historical/existing single-item records constructed from top-level fields
 */
export function parseCustomerCreditItems(credit: Partial<CustomerCredit>): CustomerCreditItem[] {
  if (credit.description) {
    try {
      const parsed = JSON.parse(credit.description)
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === "object" && parsed[0]?.name) {
        return parsed.map((item: any, idx: number) => {
          const q = Number(item.quantity) || 1
          const r = Number(item.rate_per_unit !== undefined ? item.rate_per_unit : (item.rate || 0))
          const amt = Number(item.amount) || calculateLineAmount(q, r)
          return {
            id: item.id || `item-${idx + 1}`,
            name: String(item.name || "").trim(),
            category: item.category ? String(item.category).trim() : null,
            quantity: q,
            unit: item.unit ? String(item.unit).trim() : "pcs",
            rate_per_unit: r,
            amount: amt
          }
        })
      }
    } catch {
      // description is not JSON, ignore
    }
  }

  // Fallback to top-level single-item representation for PRODUCT_CREDIT
  if (credit.entry_type === "PRODUCT_CREDIT" && credit.product_name) {
    const qty = credit.quantity ?? 1
    const tot = credit.total_amount ?? 0
    const rate = credit.rate_per_unit ?? (qty > 0 ? Math.round((tot / qty) * 100) / 100 : tot)
    return [{
      id: "item-1",
      name: credit.product_name,
      category: credit.category || null,
      quantity: qty,
      unit: credit.unit || "pcs",
      rate_per_unit: rate,
      amount: tot
    }]
  }

  return []
}

/**
 * Fetch credits for a specific customer or all customers.
 * Joins linked product and payment allocations with payment metadata.
 */
export async function getCustomerCredits(customerId?: string, workspace_id?: string | null): Promise<CustomerCredit[]> {
  let query = supabase
    .from("customer_credits")
    .select(`
      *,
      customer:reseller_customers(id, name, phone, address),
      product:products(id, name, unit, buying_cost),
      allocations:customer_payment_allocations(
        id,
        payment_id,
        credit_id,
        amount,
        notes,
        created_at,
        payment:reseller_payments(
          id,
          customer_id,
          payment_date,
          amount,
          payment_method,
          reference,
          notes,
          created_at
        )
      )
    `)
    .order("entry_date", { ascending: false })
    .order("created_at", { ascending: false })

  if (customerId) {
    query = query.eq("customer_id", customerId)
  }
  if (workspace_id) {
    query = query.eq("workspace_id", workspace_id)
  }

  const { data, error } = await query

  if (error) throw new Error(error.message)
  return ((data || []) as CustomerCredit[]).map((c) => ({
    ...c,
    items: parseCustomerCreditItems(c)
  }))
}

/**
 * Fetch a single credit by ID with full details.
 */
export async function getCustomerCreditById(id: string): Promise<CustomerCredit | null> {
  const { data, error } = await supabase
    .from("customer_credits")
    .select(`
      *,
      customer:reseller_customers(id, name, phone, address),
      product:products(id, name, unit, buying_cost),
      allocations:customer_payment_allocations(
        id,
        payment_id,
        credit_id,
        amount,
        notes,
        created_at,
        payment:reseller_payments(
          id,
          customer_id,
          payment_date,
          amount,
          payment_method,
          reference,
          notes,
          created_at
        )
      )
    `)
    .eq("id", id)
    .single()

  if (error) {
    if (error.code === "PGRST116") return null
    throw new Error(error.message)
  }

  const credit = data as CustomerCredit
  credit.items = parseCustomerCreditItems(credit)
  return credit
}

/**
 * Create a new customer credit entry (Product Credit, Cash Loan, or Other Credit).
 * Validates requirements per entry type.
 * If initial payment is provided, records payment and creates explicit allocation.
 */
export async function createCustomerCredit(input: CreateCustomerCreditInput): Promise<CustomerCredit> {
  const {
    customer_id,
    entry_type,
    entry_date = new Date().toISOString().split("T")[0],
    product_id,
    product_name,
    category,
    quantity,
    unit,
    rate_per_unit,
    description,
    total_amount,
    items,
    initial_payment_amount = 0,
    initial_payment_method = "CASH",
    initial_payment_reference,
    notes
  } = input

  if (!customer_id) throw new Error("Customer profile is required.")

  let resolvedTotal = total_amount
  let resolvedProductName = product_name
  let resolvedCategory = category
  let resolvedQuantity = quantity
  let resolvedUnit = unit
  let resolvedRatePerUnit = rate_per_unit
  let resolvedDescription = description

  if (entry_type === "PRODUCT_CREDIT" && items && items.length > 0) {
    resolvedTotal = calculateGrandTotal(items)
    resolvedProductName = items.length === 1 ? items[0].name.trim() : items.map(i => i.name.trim()).join(", ")
    resolvedDescription = JSON.stringify(items)
    resolvedQuantity = items.length === 1 ? (items[0].quantity ?? 1) : items.reduce((s, i) => s + (Number(i.quantity) || 0), 0)
    resolvedUnit = items.length === 1 ? (items[0].unit || "pcs") : (items.every(i => i.unit === items[0].unit) ? items[0].unit : "items")
    resolvedRatePerUnit = items.length === 1 ? items[0].rate_per_unit : null
    resolvedCategory = items.length === 1 ? (items[0].category || null) : (items.every(i => i.category === items[0].category) ? items[0].category || null : null)
  }

  if (!resolvedTotal || resolvedTotal <= 0) throw new Error("Total amount must be greater than zero.")

  // Validation according to entry type
  if (entry_type === "PRODUCT_CREDIT") {
    if (!resolvedProductName || !resolvedProductName.trim()) {
      throw new Error("Product name is required for Product Credit.")
    }
  } else if (entry_type === "CASH_LOAN") {
    // Explicitly verify NO product name requirement
  } else if (entry_type === "OTHER_CREDIT") {
    if (!resolvedDescription || !resolvedDescription.trim()) {
      throw new Error("Description is required for Other Credit.")
    }
  } else {
    throw new Error(`Invalid entry type: ${entry_type}`)
  }

  const insertPayload = {
    customer_id,
    entry_type,
    entry_date,
    product_id: product_id || null,
    product_name: entry_type === "PRODUCT_CREDIT" ? resolvedProductName?.trim() || null : null,
    category: resolvedCategory?.trim() || null,
    quantity: resolvedQuantity ?? (entry_type === "PRODUCT_CREDIT" ? 1 : null),
    unit: resolvedUnit?.trim() || (entry_type === "PRODUCT_CREDIT" ? "pcs" : null),
    rate_per_unit: resolvedRatePerUnit ?? (entry_type === "PRODUCT_CREDIT" && resolvedQuantity ? resolvedTotal / resolvedQuantity : null),
    description: entry_type === "OTHER_CREDIT" ? resolvedDescription?.trim() || null : (resolvedDescription?.trim() || null),
    funding_source: input.funding_source || null,
    account: input.account?.trim() || null,
    shopkeeper_name: input.shopkeeper_name?.trim() || null,
    purchase_location: input.purchase_location?.trim() || null,
    total_amount: Number(resolvedTotal),
    amount_paid: 0,
    balance: Number(resolvedTotal),
    status: "PENDING",
    notes: notes?.trim() || null,
    ...(input.workspace_id ? { workspace_id: input.workspace_id } : {})
  }

  const { data: createdCredit, error: insertError } = await supabase
    .from("customer_credits")
    .insert([insertPayload])
    .select()
    .single()

  if (insertError) throw new Error(insertError.message)

  // Handle optional initial upfront payment atomically via database RPC
  if (initial_payment_amount > 0) {
    const paymentAmount = Math.min(Number(initial_payment_amount), Number(resolvedTotal))

    const { error: initPayRpcError } = await (supabase as any).rpc(
      "record_customer_payment_with_allocations",
      {
        p_customer_id: customer_id,
        p_amount: paymentAmount,
        p_payment_date: entry_date,
        p_payment_method: initial_payment_method || "CASH",
        p_reference: initial_payment_reference?.trim() || `Initial payment for ${entry_type}`,
        p_notes: `Upfront payment on creation of ${entry_type}`,
        p_allocations: [
          {
            credit_id: createdCredit.id,
            amount: paymentAmount,
            notes: "Initial upfront payment allocation"
          }
        ]
      }
    )

    if (initPayRpcError) {
      throw new Error(initPayRpcError.message || "Failed to record upfront payment for credit entry.")
    }
  }

  // Refetch full created credit with trigger-computed balance and allocations
  const refetched = await getCustomerCreditById(createdCredit.id)
  return refetched || createdCredit
}

/**
 * Update an existing customer credit entry.
 */
export async function updateCustomerCredit(id: string, input: UpdateCustomerCreditInput): Promise<CustomerCredit> {
  const updatePayload: Record<string, any> = {}

  if (input.entry_type !== undefined) {
    updatePayload.entry_type = input.entry_type
    if (input.entry_type === "PRODUCT_CREDIT") {
      if (input.product_name !== undefined && (!input.product_name || !input.product_name.trim())) {
        throw new Error("Product name is required for Product Credit.")
      }
    } else if (input.entry_type === "OTHER_CREDIT") {
      if (input.description !== undefined && (!input.description || !input.description.trim())) {
        throw new Error("Description is required for Other Credit.")
      }
    }
  }

  if (input.items !== undefined) {
    if (input.items && input.items.length > 0) {
      updatePayload.description = JSON.stringify(input.items)
      updatePayload.total_amount = calculateGrandTotal(input.items)
      if (input.product_name === undefined) {
        updatePayload.product_name = input.items.length === 1 ? input.items[0].name.trim() : input.items.map(i => i.name.trim()).join(", ")
      }
      if (input.quantity === undefined) {
        updatePayload.quantity = input.items.length === 1 ? (input.items[0].quantity ?? 1) : input.items.reduce((s, i) => s + (Number(i.quantity) || 0), 0)
      }
      if (input.unit === undefined) {
        updatePayload.unit = input.items.length === 1 ? (input.items[0].unit || "pcs") : (input.items.every(i => i.unit === input.items[0].unit) ? input.items[0].unit : "items")
      }
      if (input.rate_per_unit === undefined) {
        updatePayload.rate_per_unit = input.items.length === 1 ? input.items[0].rate_per_unit : null
      }
    } else {
      updatePayload.description = null
    }
  }

  if (input.entry_date !== undefined) updatePayload.entry_date = input.entry_date
  if (input.product_id !== undefined) updatePayload.product_id = input.product_id || null
  if (input.product_name !== undefined) updatePayload.product_name = input.product_name?.trim() || null
  if (input.category !== undefined) updatePayload.category = input.category?.trim() || null
  if (input.quantity !== undefined) updatePayload.quantity = input.quantity
  if (input.unit !== undefined) updatePayload.unit = input.unit?.trim() || null
  if (input.rate_per_unit !== undefined) updatePayload.rate_per_unit = input.rate_per_unit
  if (input.description !== undefined) updatePayload.description = input.description?.trim() || null
  if (input.total_amount !== undefined) {
    const tot = Number(input.total_amount)
    if (isNaN(tot) || tot <= 0) {
      throw new Error("Total amount must be greater than zero.")
    }
    updatePayload.total_amount = tot
  }
  if (input.funding_source !== undefined) updatePayload.funding_source = input.funding_source || null
  if (input.account !== undefined) updatePayload.account = input.account?.trim() || null
  if (input.shopkeeper_name !== undefined) updatePayload.shopkeeper_name = input.shopkeeper_name?.trim() || null
  if (input.purchase_location !== undefined) updatePayload.purchase_location = input.purchase_location?.trim() || null
  if (input.notes !== undefined) updatePayload.notes = input.notes?.trim() || null

  const { error } = await supabase
    .from("customer_credits")
    .update(updatePayload)
    .eq("id", id)

  if (error) throw new Error(error.message)

  const updated = await getCustomerCreditById(id)
  if (!updated) throw new Error("Customer credit not found after update.")
  return updated
}

/**
 * Delete a customer credit entry.
 */
export async function deleteCustomerCredit(id: string): Promise<void> {
  const { error } = await supabase
    .from("customer_credits")
    .delete()
    .eq("id", id)

  if (error) throw new Error(error.message)
}

/**
 * Record a single or multi-entry payment with explicit allocations.
 * If customer pays an amount that is partially or fully allocated across multiple entries:
 * 1. Creates a single `reseller_payments` row.
 * 2. Creates `customer_payment_allocations` rows for each targeted entry.
 * 3. Any unallocated amount becomes customer advance.
 */
export async function recordMultiEntryPayment(params: {
  customerId: string
  totalAmount: number
  paymentDate: string
  paymentMethod?: string
  reference?: string
  notes?: string
  allocations?: { creditId?: string | null; amount: number; notes?: string }[]
  workspace_id?: string | null
}): Promise<{ paymentId: string; totalAmount: number; allocatedAmount: number; advanceAmount: number }> {
  const {
    customerId,
    totalAmount,
    paymentDate,
    paymentMethod = "CASH",
    reference,
    notes,
    allocations = []
  } = params

  if (!customerId) throw new Error("Customer ID is required.")
  const parsedAmount = Number(totalAmount)
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw new Error("Payment amount must be greater than zero.")
  }

  const normalizedAllocations = consolidateAllocations(allocations)

  // Validate allocations sum does not exceed total payment
  const totalAllocated = normalizedAllocations.reduce((sum, a) => sum + a.amount, 0)
  if (totalAllocated > parsedAmount + 0.001) {
    throw new Error(`Total allocated amount (${totalAllocated}) cannot exceed payment amount (${parsedAmount}).`)
  }

  // Execute atomic transactional payment creation & allocation via database RPC
  const { data, error } = await (supabase as any).rpc(
    "record_customer_payment_with_allocations",
    {
      p_customer_id: customerId,
      p_amount: parsedAmount,
      p_payment_date: paymentDate,
      p_payment_method: paymentMethod || "CASH",
      p_reference: reference?.trim() || null,
      p_notes: notes?.trim() || null,
      p_allocations: normalizedAllocations.map(a => ({
        credit_id: a.credit_id,
        amount: a.amount,
        notes: a.notes
      }))
    }
  )

  if (error) {
    throw new Error(error.message || "Failed to record customer payment.")
  }

  return {
    paymentId: data.payment_id,
    totalAmount: Number(data.total_amount),
    allocatedAmount: Number(data.allocated_amount),
    advanceAmount: Number(data.advance_amount)
  }
}

/**
 * Allocate an existing payment across customer credit entries.
 */
export function normalizeCreditId(creditId?: string | null): string | null {
  if (typeof creditId !== "string") return creditId ?? null
  const trimmed = creditId.trim()
  if (!trimmed || trimmed === "null" || trimmed === "undefined") return null
  return trimmed
}

export interface ConsolidatedAllocation {
  credit_id: string | null
  amount: number
  notes: string | null
}

/**
 * Normalizes credit IDs, rejects negative/non-finite amounts, and consolidates
 * duplicate target entries (including credit_id = null opening-balance rows).
 */
export function consolidateAllocations(
  allocations: { creditId?: string | null; amount: number; notes?: string }[] = []
): ConsolidatedAllocation[] {
  const byTarget = new Map<string, ConsolidatedAllocation>()

  for (const raw of allocations) {
    const amount = Number(raw.amount)
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error("Allocation amount must be a valid non-negative number.")
    }
    if (amount === 0) continue

    const creditId = normalizeCreditId(raw.creditId)
    const key = creditId ?? "__opening_balance__"
    const notes = raw.notes?.trim() || null
    const existing = byTarget.get(key)

    if (existing) {
      existing.amount = Math.round((existing.amount + amount) * 100) / 100
      if (!existing.notes && notes) existing.notes = notes
    } else {
      byTarget.set(key, {
        credit_id: creditId,
        amount: Math.round(amount * 100) / 100,
        notes
      })
    }
  }

  return Array.from(byTarget.values())
}

export async function allocatePaymentToCredits(
  paymentId: string,
  allocations: { creditId?: string | null; amount: number; notes?: string }[]
): Promise<void> {
  if (!paymentId) throw new Error("Payment ID is required.")

  const requested = consolidateAllocations(allocations)
  if (requested.length === 0) return

  const existing = await getCustomerPaymentAllocations(paymentId)
  const merged = new Map<string, { creditId: string | null; amount: number; notes?: string }>()

  for (const row of existing) {
    const cid = normalizeCreditId(row.credit_id)
    const key = cid ?? "__opening_balance__"
    merged.set(key, {
      creditId: cid,
      amount: Number(row.amount || 0),
      notes: row.notes || undefined
    })
  }

  for (const req of requested) {
    const key = req.credit_id ?? "__opening_balance__"
    merged.set(key, {
      creditId: req.credit_id,
      amount: req.amount,
      notes: req.notes || undefined
    })
  }

  await reallocateExistingPayment(paymentId, Array.from(merged.values()))
}

/**
 * Fetch allocations for a specific payment or credit.
 */
export async function getCustomerPaymentAllocations(
  paymentId?: string,
  creditId?: string
): Promise<CustomerPaymentAllocation[]> {
  let query = supabase
    .from("customer_payment_allocations")
    .select(`
      *,
      payment:reseller_payments(
        id,
        customer_id,
        payment_date,
        amount,
        payment_method,
        reference,
        notes,
        created_at
      )
    `)
    .order("created_at", { ascending: false })

  if (paymentId) query = query.eq("payment_id", paymentId)
  if (creditId) query = query.eq("credit_id", creditId)

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data || []) as CustomerPaymentAllocation[]
}

/**
 * Comprehensive ledger calculator that maintains mathematical integrity:
 * Net Outstanding = Total Debits (opening balance + wholesale sales + product credits + cash loans + other credits)
 *                   - Total Payments Received (wholesale sales upfront + reseller_payments).
 *
 * Separately computes:
 * - Product Credit totals, payments, and balances
 * - Cash Loan totals, repayments, and remaining balances
 * - Other Credit totals, payments, and balances
 * - Unallocated customer advances
 */
export function calculateCustomerLedgerSummary(
  credits: CustomerCredit[] = [],
  sales: any[] = [],
  payments: any[] = [],
  openingBalance: number = 0
): CustomerLedgerSummary {
  let productCreditTotal = 0
  let productCreditPaid = 0
  let productCreditOutstanding = 0
  let productCreditCount = 0

  let cashLoanTotal = 0
  let cashLoanPaid = 0
  let cashLoanOutstanding = 0
  let cashLoanCount = 0

  let otherCreditTotal = 0
  let otherCreditPaid = 0
  let otherCreditOutstanding = 0
  let otherCreditCount = 0

  // Funding Source Breakdown
  let funds7TimeTotal = 0
  let funds7TimePaid = 0
  let funds7TimeOutstanding = 0
  let funds7TimeCount = 0

  let fundsPersonalTotal = 0
  let fundsPersonalPaid = 0
  let fundsPersonalOutstanding = 0
  let fundsPersonalCount = 0

  let fundsUnallocatedTotal = 0
  let fundsUnallocatedPaid = 0
  let fundsUnallocatedOutstanding = 0
  let fundsUnallocatedCount = 0

  credits.forEach(c => {
    const tot = Number(c.total_amount || 0)
    const paid = Number(c.amount_paid || 0)
    const bal = Number(c.balance !== undefined ? c.balance : Math.max(0, tot - paid))

    if (c.entry_type === "PRODUCT_CREDIT") {
      productCreditTotal += tot
      productCreditPaid += paid
      productCreditOutstanding += bal
      productCreditCount++
    } else if (c.entry_type === "CASH_LOAN") {
      cashLoanTotal += tot
      cashLoanPaid += paid
      cashLoanOutstanding += bal
      cashLoanCount++
    } else if (c.entry_type === "OTHER_CREDIT") {
      otherCreditTotal += tot
      otherCreditPaid += paid
      otherCreditOutstanding += bal
      otherCreditCount++
    }

    if (c.funding_source === "7TIME_FUNDS") {
      funds7TimeTotal += tot
      funds7TimePaid += paid
      funds7TimeOutstanding += bal
      funds7TimeCount++
    } else if (c.funding_source === "PERSONAL_FUNDS") {
      fundsPersonalTotal += tot
      fundsPersonalPaid += paid
      fundsPersonalOutstanding += bal
      fundsPersonalCount++
    } else {
      fundsUnallocatedTotal += tot
      fundsUnallocatedPaid += paid
      fundsUnallocatedOutstanding += bal
      fundsUnallocatedCount++
    }
  })

  const round2 = (num: number) => Math.round((num + Number.EPSILON) * 100) / 100

  // Wholesale Sales
  const wholesaleSalesTotal = round2(sales.reduce((sum, s) => sum + Number(s.total_sale || 0), 0))
  const wholesaleSalesPaid = round2(sales.reduce((sum, s) => sum + Number(s.amount_received || 0), 0))
  const wholesaleSalesOutstanding = round2(wholesaleSalesTotal - wholesaleSalesPaid)

  // Separate Customer Payments
  const totalSeparatePayments = round2(payments.reduce((sum, p) => sum + Number(p.amount || 0), 0))
  const totalPaymentsRecorded = round2(wholesaleSalesPaid + totalSeparatePayments)

  // Allocations to customer credits
  const totalAllocatedToCredits = round2(productCreditPaid + cashLoanPaid + otherCreditPaid)

  // Debits & Credits
  const opening = round2(Number(openingBalance || 0))
  const totalCharges = round2(opening + wholesaleSalesTotal + productCreditTotal + cashLoanTotal + otherCreditTotal)

  // Net outstanding
  const totalCredits = totalPaymentsRecorded
  const netOutstanding = round2(totalCharges - totalCredits)

  // Separate payments not yet explicitly allocated to credit entries
  const unallocatedStandalonePayments = round2(Math.max(0, totalSeparatePayments - totalAllocatedToCredits))

  // Historical opening balance debt is satisfied by unallocated standalone payments first
  const openingBalanceDebt = Math.max(0, opening)
  const openingBalancePaid = round2(Math.min(openingBalanceDebt, unallocatedStandalonePayments))
  const openingBalanceOutstanding = round2(Math.max(0, openingBalanceDebt - openingBalancePaid))

  // Unallocated payments on account: payments made by customer that have not yet been assigned to individual credit entries OR opening balance
  const unallocatedPayments = round2(Math.max(0, unallocatedStandalonePayments - openingBalancePaid))

  // Unallocated advance payments
  // An advance exists when total separate payments exceed what was allocated to credits, wholesale sales, and opening balance
  const unallocatedAdvancePayments = round2(Math.max(0, -netOutstanding))

  return {
    productCreditTotal,
    productCreditPaid,
    productCreditOutstanding,
    productCreditCount,

    cashLoanTotal,
    cashLoanPaid,
    cashLoanOutstanding,
    cashLoanCount,

    otherCreditTotal,
    otherCreditPaid,
    otherCreditOutstanding,
    otherCreditCount,

    funds7TimeTotal,
    funds7TimePaid,
    funds7TimeOutstanding,
    funds7TimeCount,

    fundsPersonalTotal,
    fundsPersonalPaid,
    fundsPersonalOutstanding,
    fundsPersonalCount,

    fundsUnallocatedTotal,
    fundsUnallocatedPaid,
    fundsUnallocatedOutstanding,
    fundsUnallocatedCount,

    wholesaleSalesTotal,
    wholesaleSalesPaid,
    wholesaleSalesOutstanding,

    openingBalance: opening,
    openingBalancePaid,
    openingBalanceOutstanding,

    totalPaymentsRecorded,
    totalAllocatedToCredits,
    unallocatedPayments,
    unallocatedAdvancePayments,

    totalCharges,
    totalCredits,
    netOutstanding,
    amountTheyOweMe: Math.max(0, netOutstanding),
    amountIOweThem: unallocatedAdvancePayments
  }
}

/**
 * Automatically allocates any unallocated payments for a customer across their pending credits
 * in chronological order (FIFO) via the authoritative database RPC.
 */
export async function autoAllocateCustomerPayments(
  customerId: string
): Promise<{ allocatedCount: number; totalAllocated: number }> {
  if (!customerId) throw new Error("Customer ID is required.")

  const { data, error } = await (supabase as any).rpc(
    "auto_allocate_customer_payments_rpc",
    { p_customer_id: customerId }
  )

  if (error) {
    throw new Error(error.message || "Failed to auto-allocate customer payments.")
  }

  const result = data as { allocatedCount?: number; totalAllocated?: number } | null
  return {
    allocatedCount: Number(result?.allocatedCount || 0),
    totalAllocated: Number(result?.totalAllocated || 0)
  }
}

/**
 * Re-allocates or updates allocations for an existing payment.
 */
export async function reallocateExistingPayment(
  paymentId: string,
  allocations: { creditId?: string | null; amount: number; notes?: string }[]
): Promise<void> {
  if (!paymentId) throw new Error("Payment ID is required.")

  const consolidated = consolidateAllocations(allocations)

  const { error } = await (supabase as any).rpc(
    "update_reseller_payment_with_allocations",
    {
      p_payment_id: paymentId,
      p_amount: null,
      p_payment_date: null,
      p_payment_method: null,
      p_reference: null,
      p_notes: null,
      p_clear_reference: false,
      p_clear_notes: false,
      p_replace_allocations: true,
      p_allocations: consolidated.map(a => ({
        credit_id: a.credit_id,
        amount: a.amount,
        notes: a.notes
      }))
    }
  )

  if (error) {
    throw new Error(error.message || "Failed to update payment allocations.")
  }
}

/**
 * Display label helper
 */
export function getCreditTypeLabel(type: CustomerCreditType): string {
  switch (type) {
    case "PRODUCT_CREDIT":
      return "Expense on Behalf"
    case "CASH_LOAN":
      return "Qard Hasan"
    case "OTHER_CREDIT":
      return "Other Personal"
    default:
      return type
  }
}

/**
 * Badge styling helper
 */
export function getCreditTypeBadgeClasses(type: CustomerCreditType): { bg: string; text: string; border: string } {
  switch (type) {
    case "PRODUCT_CREDIT":
      return { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200" }
    case "CASH_LOAN":
      return { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200" }
    case "OTHER_CREDIT":
      return { bg: "bg-purple-50", text: "text-purple-700", border: "border-purple-200" }
    default:
      return { bg: "bg-slate-50", text: "text-slate-700", border: "border-slate-200" }
  }
}

/**
 * Funding Source display label helper
 */
export function getFundingSourceLabel(source?: CustomerCreditFundingSource | null): string {
  if (source === "7TIME_FUNDS") return "Business Funds"
  if (source === "PERSONAL_FUNDS") return "Personal Funds"
  return "Unallocated"
}

/**
 * Funding Source badge styling helper
 * - 7TIME Funds: Green / Emerald
 * - Personal Funds: Purple / Violet
 * - Unallocated: Slate / Gray
 */
export function getFundingSourceBadgeClasses(source?: CustomerCreditFundingSource | null): { bg: string; text: string; border: string } {
  if (source === "7TIME_FUNDS") {
    return { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200" }
  }
  if (source === "PERSONAL_FUNDS") {
    return { bg: "bg-purple-50", text: "text-purple-700", border: "border-purple-200" }
  }
  return { bg: "bg-slate-100", text: "text-slate-600", border: "border-slate-200" }
}

