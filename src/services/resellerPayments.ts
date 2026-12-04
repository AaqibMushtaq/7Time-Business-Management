import { supabase } from "@/lib/supabase"
import { consolidateAllocations } from "./customerCredits"
import type { ResellerCustomer } from "./resellers"

export interface ResellerPayment {
  id: string
  workspace_id?: string | null
  customer_id: string
  payment_date: string
  amount: number
  payment_method: string | null
  reference: string | null
  notes: string | null
  created_at?: string
  customer?: ResellerCustomer
  allocations?: Array<{
    id: string
    payment_id: string
    credit_id: string | null
    amount: number
    notes: string | null
    credit?: {
      id: string
      product_name: string | null
      entry_type: string
      description: string | null
      total_amount: number
    } | null
  }>
}

export const getResellerPayments = async (workspaceId?: string | null): Promise<ResellerPayment[]> => {
  let query = supabase
    .from("reseller_payments")
    .select(`
      *,
      customer:reseller_customers(id, name),
      allocations:customer_payment_allocations(
        id,
        payment_id,
        credit_id,
        amount,
        notes,
        credit:customer_credits(id, product_name, entry_type, description, total_amount)
      )
    `)
    .order("payment_date", { ascending: false })

  if (workspaceId) {
    query = query.eq("workspace_id", workspaceId)
  }

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data || []
}

export const getResellerPaymentsByCustomer = async (
  customerId: string,
  workspaceId?: string | null
): Promise<ResellerPayment[]> => {
  let query = supabase
    .from("reseller_payments")
    .select(`
      *,
      customer:reseller_customers(id, name),
      allocations:customer_payment_allocations(
        id,
        payment_id,
        credit_id,
        amount,
        notes,
        credit:customer_credits(id, product_name, entry_type, description, total_amount)
      )
    `)
    .eq("customer_id", customerId)
    .order("payment_date", { ascending: false })

  if (workspaceId) {
    query = query.eq("workspace_id", workspaceId)
  }

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data || []
}

export const createResellerPayment = async (payment: Omit<ResellerPayment, "id" | "created_at" | "customer" | "allocations">): Promise<ResellerPayment> => {
  const { data, error } = await supabase
    .from("reseller_payments")
    .insert([payment])
    .select()
    .single()

  if (error) throw new Error(error.message)
  return data
}

export const updateResellerPayment = async (
  id: string,
  payment: Partial<Omit<ResellerPayment, "id" | "created_at" | "customer" | "allocations">>,
  allocations?: Array<{ creditId?: string | null; amount: number; notes?: string }>
): Promise<ResellerPayment> => {
  if (!id) throw new Error("Payment ID is required.")

  if (payment.amount !== undefined) {
    const parsedAmount = Number(payment.amount)
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      throw new Error("Settlement amount must be greater than zero.")
    }
  }

  let normalizedAllocations: Array<{ credit_id: string | null; amount: number; notes: string | null }> = []
  if (allocations !== undefined) {
    const consolidated = consolidateAllocations(allocations)
    if (payment.amount !== undefined) {
      const totalAllocated = consolidated.reduce((sum, a) => sum + a.amount, 0)
      if (totalAllocated > Number(payment.amount) + 0.01) {
        throw new Error("Total allocated amount exceeds settlement amount.")
      }
    }
    normalizedAllocations = consolidated.map(a => ({
      credit_id: a.credit_id,
      amount: a.amount,
      notes: a.notes
    }))
  }

  const trimmedReference = typeof payment.reference === "string" ? payment.reference.trim() : null
  const trimmedNotes = typeof payment.notes === "string" ? payment.notes.trim() : null

  const { data, error } = await (supabase as any).rpc(
    "update_reseller_payment_with_allocations",
    {
      p_payment_id: id,
      p_amount: payment.amount !== undefined ? Number(payment.amount) : null,
      p_payment_date: payment.payment_date ?? null,
      p_payment_method: payment.payment_method ?? null,
      p_reference: trimmedReference || null,
      p_notes: trimmedNotes || null,
      p_clear_reference: payment.reference !== undefined && !trimmedReference,
      p_clear_notes: payment.notes !== undefined && !trimmedNotes,
      p_replace_allocations: allocations !== undefined,
      p_allocations: normalizedAllocations
    }
  )

  if (error) {
    throw new Error(error.message || "Failed to update settlement record.")
  }

  if (!data) {
    throw new Error("Settlement update RPC returned no payment record.")
  }

  return data as ResellerPayment
}

export const deleteResellerPayment = async (id: string): Promise<void> => {
  if (!id) throw new Error("Payment ID is required.")

  const { error } = await (supabase as any).rpc(
    "delete_reseller_payment_safe",
    { p_payment_id: id }
  )

  if (error) throw new Error(error.message || "Failed to delete settlement record.")
}
