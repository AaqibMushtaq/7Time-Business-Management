import { describe, expect, it } from "vitest"
import { buildWhatsAppInvoiceUrl, normalizeIndianPhoneForWhatsApp } from "./whatsappShare"
import { buildShopInvoiceShareText } from "@/lib/shopAccounting"

describe("whatsappShare", () => {
  it("normalizes 10-digit Indian phone numbers with 91 prefix", () => {
    expect(normalizeIndianPhoneForWhatsApp("9876543210")).toBe("919876543210")
    expect(normalizeIndianPhoneForWhatsApp("+91 98765-43210")).toBe("919876543210")
    expect(normalizeIndianPhoneForWhatsApp("")).toBeNull()
    expect(normalizeIndianPhoneForWhatsApp("123")).toBeNull()
  })

  it("includes per-item discount, subtotal, and net grand total with zero profit/cost", () => {
    const text = buildShopInvoiceShareText({
      invoiceNumber: "INV-20261223-001",
      saleDate: "2026-12-23",
      saleType: "RETAIL",
      customerName: "Walk-in / Cash Customer",
      paymentMethod: "UPI",
      amountPaid: 96,
      discountTotal: 4,
      items: [
        {
          productName: "Safawi Dates",
          baseQuantity: 0.147059,
          catalogUnit: "Kg",
          sellingRate: 680,
          discountAmount: 4,
          lineTotal: 96,
        },
      ],
    })
    expect(text).toContain("Disc -₹4.00")
    expect(text).toContain("Subtotal: ₹100.00")
    expect(text).toContain("Discount: -₹4.00")
    expect(text).toContain("Grand Total: ₹96.00")
    expect(text.toLowerCase()).not.toContain("profit")
    expect(text.toLowerCase()).not.toContain("cost")

    const url = buildWhatsAppInvoiceUrl({
      invoiceNumber: "INV-20261223-001",
      saleDate: "2026-12-23",
      saleType: "RETAIL",
      customerName: "Aaqib",
      customerPhone: "9876543210",
      paymentMethod: "CASH",
      amountPaid: 160,
      discountTotal: 10,
      items: [
        {
          productName: "Safawi Dates",
          baseQuantity: 0.25,
          catalogUnit: "Kg",
          sellingRate: 680,
          discountAmount: 10,
          lineTotal: 160,
        },
      ],
    })
    expect(url.startsWith("https://wa.me/919876543210?text=")).toBe(true)
    expect(decodeURIComponent(url)).toContain("Grand Total: ₹160.00")
  })
})
