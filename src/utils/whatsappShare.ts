import { buildShopInvoiceShareText } from "@/lib/shopAccounting"
import type { ShopSaleType } from "@/types/shop"

export interface WhatsAppInvoicePayload {
  invoiceNumber: string
  saleDate: string
  saleType: ShopSaleType
  customerName: string
  customerPhone?: string | null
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
}

export function normalizeIndianPhoneForWhatsApp(phone?: string | null): string | null {
  if (!phone) return null
  const digits = phone.replace(/\D/g, "")
  if (!digits) return null
  if (digits.length === 10) return `91${digits}`
  if (digits.length >= 11 && digits.length <= 15) return digits
  return null
}

export function buildWhatsAppInvoiceUrl(payload: WhatsAppInvoicePayload): string {
  const message = buildShopInvoiceShareText(payload)
  const phone = normalizeIndianPhoneForWhatsApp(payload.customerPhone)
  const encoded = encodeURIComponent(message)
  return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`
}

export function openWhatsAppInvoiceShare(payload: WhatsAppInvoicePayload): string {
  const url = buildWhatsAppInvoiceUrl(payload)
  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(url, "_blank", "noopener,noreferrer")
  }
  return url
}
