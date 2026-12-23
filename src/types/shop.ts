export type ShopSaleType = "RETAIL" | "WHOLESALE"
export type ShopSaleTypeFilter = "ALL" | ShopSaleType
export type ShopPurchaseStatus = "PENDING" | "RECEIVED" | "CANCELLED"
export type ShopSaleStatus = "COMPLETED" | "CANCELLED"
export type ShopPaymentStatus = "PAID" | "PARTIAL" | "UNPAID"
export type ShopPaymentMethod = "CASH" | "UPI" | "BANK" | "CREDIT" | "OTHER"

export type ShopExpenseCategory =
  | "Shop rent"
  | "Electricity"
  | "Transportation"
  | "Staff expenses"
  | "Maintenance"
  | "Other expenses"

export type ShopRecordType =
  | "CUSTOMER_PAYMENT"
  | "SUPPLIER_PAYMENT"
  | "CAPITAL_IN"
  | "CAPITAL_OUT"
  | "PROFIT_PAYOUT"
  | "NOTE"

export type ShopDateRangePreset =
  | "TODAY"
  | "YESTERDAY"
  | "THIS_WEEK"
  | "THIS_MONTH"
  | "PREVIOUS_MONTH"
  | "ALL"
  | "CUSTOM"

export interface ShopCustomer {
  id: string
  workspace_id: string
  name: string
  phone?: string | null
  notes?: string | null
  opening_balance: number
  is_active: boolean
  created_at?: string
  updated_at?: string
}

export interface ShopInventoryRecord {
  id: string
  workspace_id: string
  product_id: string
  quantity_on_hand: number
  cost_price: number
  low_stock_threshold?: number | null
  notes?: string | null
  created_at?: string
  updated_at?: string
  product?: {
    id: string
    name: string
    unit: string
    category?: string | null
    image_url?: string | null
    buying_cost: number
    wholesale_price: number | null
    retail_price: number | null
  } | null
}

export interface ShopPurchaseItem {
  id: string
  workspace_id: string
  purchase_id: string
  product_id: string
  quantity: number
  unit_cost: number
  line_total: number
  notes?: string | null
  created_at?: string
  product?: { id: string; name: string; unit: string } | null
}

export interface ShopPurchase {
  id: string
  workspace_id: string
  dealer_id: string
  purchase_date: string
  status: ShopPurchaseStatus
  total_amount: number
  amount_paid: number
  balance_due: number
  payment_status: ShopPaymentStatus
  payment_method: string
  reference?: string | null
  notes?: string | null
  idempotency_key?: string | null
  cancelled_at?: string | null
  cancel_reason?: string | null
  created_at?: string
  updated_at?: string
  dealer?: { id: string; name: string; phone?: string | null } | null
  items?: ShopPurchaseItem[]
}

export interface ShopSaleItem {
  id: string
  workspace_id: string
  sale_id: string
  product_id: string
  quantity: number
  unit_cost: number
  selling_price: number
  discount_amount?: number
  line_total: number
  notes?: string | null
  created_at?: string
  product?: { id: string; name: string; unit: string } | null
}

export interface ShopSale {
  id: string
  workspace_id: string
  sale_type: ShopSaleType
  customer_id?: string | null
  customer_phone?: string | null
  sale_date: string
  status: ShopSaleStatus
  discount_total?: number
  total_amount: number
  total_cost: number
  amount_paid: number
  balance_due: number
  payment_status: ShopPaymentStatus
  payment_method: string
  notes?: string | null
  idempotency_key?: string | null
  created_by?: string | null
  cancelled_at?: string | null
  cancel_reason?: string | null
  created_at?: string
  updated_at?: string
  customer?: { id: string; name: string; phone?: string | null } | null
  items?: ShopSaleItem[]
}

export interface ShopExpense {
  id: string
  workspace_id: string
  expense_date: string
  category: ShopExpenseCategory | string
  description: string
  amount: number
  payment_method: string
  payment_status: "PAID" | "UNPAID"
  status: "ACTIVE" | "CANCELLED"
  notes?: string | null
  idempotency_key?: string | null
  created_at?: string
  updated_at?: string
}

export interface ShopRecord {
  id: string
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
  status: "ACTIVE" | "CANCELLED"
  notes?: string | null
  idempotency_key?: string | null
  created_at?: string
  updated_at?: string
  customer?: { id: string; name: string } | null
  dealer?: { id: string; name: string } | null
}
