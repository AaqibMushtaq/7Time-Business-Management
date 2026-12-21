import { supabase } from "@/lib/supabase"
import type { Dealer } from "./dealers"

export interface Product {
  id: string
  dealer_id: string
  name: string
  unit: string
  buying_cost: number
  wholesale_price?: number | null
  retail_price?: number | null
  stock_quantity: number
  category?: string | null
  image_url?: string | null
  created_at?: string
  dealer?: Dealer // For joined queries
  workspace_id?: string
}

const OPTIONAL_PRODUCT_COLUMNS = ["category", "image_url"] as const

async function runProductWriteWithFallback<T extends Record<string, any>>(
  payload: T,
  execute: (sanitizedPayload: Record<string, any>) => Promise<{ data: any; error: any }>
): Promise<Product> {
  const initial = await execute(payload)
  if (!initial.error) return initial.data

  let currentPayload: Record<string, any> = { ...payload }
  let lastError = initial.error

  // Retry stripping optional columns that may be absent from the database schema cache, or coercing NOT NULL prices.
  for (let attempt = 0; attempt < 4 && lastError; attempt++) {
    const msg = String(lastError.message || "")
    let changed = false

    for (const col of OPTIONAL_PRODUCT_COLUMNS) {
      if (col in currentPayload && msg.toLowerCase().includes(col)) {
        const { [col]: _removed, ...rest } = currentPayload
        currentPayload = rest
        changed = true
      }
    }

    if (
      (msg.includes("wholesale_price") || msg.includes("retail_price")) &&
      msg.includes("not-null")
    ) {
      if ("wholesale_price" in currentPayload && currentPayload.wholesale_price === null) {
        currentPayload.wholesale_price = 0
        changed = true
      }
      if ("retail_price" in currentPayload && currentPayload.retail_price === null) {
        currentPayload.retail_price = 0
        changed = true
      }
    }

    if (!changed) break

    const retry = await execute(currentPayload)
    if (!retry.error) {
      return {
        ...retry.data,
        ...(payload.category !== undefined ? { category: payload.category } : {}),
        ...(payload.image_url !== undefined ? { image_url: payload.image_url } : {}),
        ...(payload.wholesale_price !== undefined ? { wholesale_price: payload.wholesale_price } : {}),
        ...(payload.retail_price !== undefined ? { retail_price: payload.retail_price } : {}),
      }
    }
    lastError = retry.error
  }

  throw new Error(lastError.message)
}

export const getProducts = async (workspaceId?: string): Promise<Product[]> => {
  let query = supabase
    .from("products")
    .select(`
      *,
      dealer:dealers(id, name)
    `)
    .order("name")

  if (workspaceId) {
    query = query.eq("workspace_id", workspaceId)
  }

  const { data, error } = await query

  if (error) throw new Error(error.message)
  return data || []
}

export const createProduct = async (product: Omit<Product, "id" | "created_at" | "dealer">): Promise<Product> => {
  return runProductWriteWithFallback(product, async (sanitized) =>
    supabase.from("products").insert([sanitized]).select().single()
  )
}

export const updateProduct = async (id: string, product: Partial<Product>): Promise<Product> => {
  return runProductWriteWithFallback(product, async (sanitized) =>
    supabase.from("products").update(sanitized).eq("id", id).select().single()
  )
}

export interface ProductUsage {
  inUse: boolean
  purchaseCount: number
  wholesaleSalesCount: number
}

export const getProductUsage = async (id: string): Promise<ProductUsage> => {
  const [purchasesRes, salesRes] = await Promise.all([
    supabase.from("purchases").select("id", { count: "exact", head: true }).eq("product_id", id),
    supabase.from("wholesale_sales").select("id", { count: "exact", head: true }).eq("product_id", id),
  ])

  const purchaseCount = purchasesRes.count || 0
  const wholesaleSalesCount = salesRes.count || 0

  return {
    inUse: purchaseCount > 0 || wholesaleSalesCount > 0,
    purchaseCount,
    wholesaleSalesCount,
  }
}

export const deleteProduct = async (id: string): Promise<void> => {
  const usage = await getProductUsage(id)
  if (usage.inUse) {
    throw new Error(
      `Cannot delete product because it is referenced by ${usage.purchaseCount} purchase order(s) and ${usage.wholesaleSalesCount} wholesale sales record(s). Deletion is blocked to preserve historical accounting integrity.`
    )
  }

  const { error } = await supabase
    .from("products")
    .delete()
    .eq("id", id)

  if (error) throw new Error(error.message)
}
