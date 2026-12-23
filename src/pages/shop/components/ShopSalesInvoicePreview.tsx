import { useId, useState } from "react"
import { Check, MessageCircle, Printer, Share2, X } from "lucide-react"
import {
  buildShopInvoiceShareText,
  formatCustomerInvoiceQuantity,
  formatINR,
  normalizePurchaseUnitLabel,
  roundINR,
  subtractINR,
  sumINR,
} from "@/lib/shopAccounting"
import { triggerShopInvoicePrint } from "@/lib/utils"
import { openWhatsAppInvoiceShare, normalizeIndianPhoneForWhatsApp } from "@/utils/whatsappShare"
import type { ShopSaleType } from "@/types/shop"

export interface ShopInvoicePreviewItem {
  id: string
  productName: string
  baseQuantity: number
  catalogUnit: string
  sellingRate: number
  discountAmount?: number
  lineTotal: number
  notes?: string | null
}

export interface ShopInvoicePreviewModel {
  invoiceNumber: string
  saleDate: string
  saleType: ShopSaleType
  customerName: string
  customerPhone?: string | null
  paymentMethod: string
  amountPaid: number
  discountTotal?: number
  notes?: string
  isCancelled?: boolean
  items: ShopInvoicePreviewItem[]
}

interface ShopSalesInvoicePreviewProps {
  invoice: ShopInvoicePreviewModel
  title?: string
  printTargetId?: string
  onClose?: () => void
}

export function ShopSalesInvoicePreview({
  invoice,
  title = "Live Invoice Preview",
  printTargetId,
  onClose,
}: ShopSalesInvoicePreviewProps) {
  const generatedId = useId()
  const resolvedPrintId = printTargetId || `shop-invoice-sheet-${generatedId}`
  const [shareStatus, setShareStatus] = useState<string | null>(null)
  const [waPromptOpen, setWaPromptOpen] = useState(false)
  const [waPromptPhone, setWaPromptPhone] = useState(invoice.customerPhone || "")
  const [waPromptError, setWaPromptError] = useState<string | null>(null)
  const [prevWaSyncKey, setPrevWaSyncKey] = useState(`${invoice.invoiceNumber}|${invoice.customerPhone || ""}`)
  const isSavedReceipt = /saved/i.test(title)

  const currentWaSyncKey = `${invoice.invoiceNumber}|${invoice.customerPhone || ""}`
  if (currentWaSyncKey !== prevWaSyncKey) {
    setPrevWaSyncKey(currentWaSyncKey)
    setWaPromptPhone(invoice.customerPhone || "")
    setWaPromptError(null)
  }

  const netTotal = sumINR(invoice.items.map((it) => it.lineTotal))
  const itemDiscountSum = sumINR(invoice.items.map((it) => Math.max(0, roundINR(Number(it.discountAmount || 0)))))
  const discountTotal =
    invoice.discountTotal !== undefined
      ? Math.max(0, roundINR(Number(invoice.discountTotal || 0)))
      : itemDiscountSum
  const subtotal = roundINR(netTotal + discountTotal)
  const grandTotal = netTotal
  const paid = Math.min(grandTotal, Math.max(0, roundINR(invoice.amountPaid)))
  const balanceDue = Math.max(0, subtractINR(grandTotal, paid))
  const isPaidInFull = grandTotal > 0 && balanceDue === 0

  const handlePrint = () => {
    triggerShopInvoicePrint(resolvedPrintId)
  }

  const handleWhatsApp = () => {
    setWaPromptPhone((prev) => prev || invoice.customerPhone || "")
    setWaPromptError(null)
    setWaPromptOpen((v) => !v)
  }

  const handleSendToPromptPhone = () => {
    const normalized = normalizeIndianPhoneForWhatsApp(waPromptPhone)
    if (!normalized) {
      setWaPromptError("Enter a valid 10-digit WhatsApp number.")
      return
    }
    openWhatsAppInvoiceShare({
      ...invoice,
      customerPhone: normalized,
      discountTotal,
    })
    setWaPromptOpen(false)
    setWaPromptError(null)
  }

  const handlePickContactInWhatsApp = () => {
    openWhatsAppInvoiceShare({
      ...invoice,
      customerPhone: null,
      discountTotal,
    })
    setWaPromptOpen(false)
    setWaPromptError(null)
  }

  const handleShare = async () => {
    const text = buildShopInvoiceShareText(invoice)
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({
          title: `Sales Invoice ${invoice.invoiceNumber || ""}`.trim(),
          text,
        })
        setShareStatus("Invoice shared")
        setTimeout(() => setShareStatus(null), 2500)
        return
      }
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      }
      setShareStatus("Invoice summary copied")
      setTimeout(() => setShareStatus(null), 2500)
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text)
        }
        setShareStatus("Invoice summary copied")
        setTimeout(() => setShareStatus(null), 2500)
      } catch {
        setShareStatus("Unable to share invoice")
      }
    }
  }

  return (
    <div
      className="bg-white rounded-2xl border border-[#D9E0E8] shadow-2xs overflow-y-auto max-h-[90dvh] min-w-0"
      aria-label="Live Customer Invoice Preview"
    >
      {/* Toolbar */}
      <div className="shop-no-print px-4 py-3 border-b border-[#D9E0E8] bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#172B4D]">{title}</h3>
          <p className="text-[11px] text-[#66758A]">
            {isSavedReceipt
              ? "Saved bill receipt • Ready to print or share"
              : "Updates live as you enter weights or amounts"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handlePrint}
            disabled={invoice.items.length === 0}
            className="min-h-[40px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#172B4D] hover:bg-[#0F1F38] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-45"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
          <button
            type="button"
            onClick={handleWhatsApp}
            disabled={invoice.items.length === 0}
            className="min-h-[40px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-45"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            WhatsApp
          </button>
          <button
            type="button"
            onClick={handleShare}
            disabled={invoice.items.length === 0}
            className="min-h-[40px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-50 text-[#172B4D] text-[11px] font-semibold cursor-pointer disabled:opacity-45"
          >
            <Share2 className="w-3.5 h-3.5" />
            Share
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice preview"
              className="min-h-[40px] min-w-[40px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-50 text-[#52627A] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {waPromptOpen && (
        <div
          role="dialog"
          aria-label="Customer WhatsApp Number"
          className="shop-no-print px-4 py-3 bg-emerald-50/80 border-b border-emerald-200 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`wa-prompt-${resolvedPrintId}`}
              className="text-[11px] font-bold text-emerald-900"
            >
              Customer WhatsApp Number
            </label>
            <button
              type="button"
              onClick={() => setWaPromptOpen(false)}
              aria-label="Close WhatsApp prompt"
              className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id={`wa-prompt-${resolvedPrintId}`}
              type="tel"
              inputMode="numeric"
              placeholder="e.g. 9876543210"
              value={waPromptPhone}
              onChange={(e) => {
                setWaPromptPhone(e.target.value)
                setWaPromptError(null)
              }}
              className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-emerald-300 rounded-lg bg-white"
            />
            <button
              type="button"
              onClick={handleSendToPromptPhone}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
            >
              Send to This Number
            </button>
          </div>
          {waPromptError && (
            <p className="text-[10px] font-semibold text-rose-700">{waPromptError}</p>
          )}
          <button
            type="button"
            onClick={handlePickContactInWhatsApp}
            className="text-[11px] font-semibold text-emerald-800 hover:underline cursor-pointer"
          >
            Pick Contact in WhatsApp
          </button>
        </div>
      )}

      {shareStatus && (
        <div className="shop-no-print px-4 py-1.5 bg-emerald-50 border-b border-emerald-200 text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5" />
          <span>{shareStatus}</span>
        </div>
      )}

      {/* Printable Invoice Body */}
      <div id={resolvedPrintId} className="p-4 sm:p-5 bg-white text-xs text-[#172B4D] space-y-4">
        {/* Invoice Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <div className="text-sm font-black tracking-tight text-[#172B4D]">
              7TIME Business Management
            </div>
            <div className="text-[11px] font-extrabold uppercase tracking-widest text-[#2563EB] mt-0.5">
              SALES INVOICE
            </div>
            {invoice.isCancelled && (
              <span className="inline-block mt-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold uppercase">
                CANCELLED
              </span>
            )}
          </div>
          <div className="text-right space-y-0.5">
            <div className="font-mono font-bold text-[#172B4D]">
              {invoice.invoiceNumber || "INV-DRAFT"}
            </div>
            <div className="font-mono text-[11px] text-[#52627A]">{invoice.saleDate}</div>
            <span
              className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                invoice.saleType === "WHOLESALE"
                  ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                  : "bg-blue-50 text-[#2563EB] border-blue-200"
              }`}
            >
              {invoice.saleType === "WHOLESALE" ? "WHOLESALE BILL" : "RETAIL BILL"}
            </span>
          </div>
        </div>

        {/* Bill To */}
        <div className="rounded-xl bg-slate-50/90 border border-slate-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#66758A] block">
              Bill To
            </span>
            <span className="font-bold text-[#172B4D] block">
              {invoice.customerName || "Walk-in / Cash Customer"}
            </span>
            {invoice.customerPhone && (
              <span className="text-[11px] font-mono text-[#52627A] block mt-0.5">
                {`Phone: ${invoice.customerPhone}`}
              </span>
            )}
          </div>
        </div>

        {/* Itemized Table */}
        {invoice.items.length === 0 ? (
          <div className="py-8 text-center text-[11px] text-[#66758A] border border-dashed border-slate-200 rounded-xl">
            Add products on the left to see the live customer invoice here.
          </div>
        ) : (
          <div className="border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-[#66758A] font-semibold border-b border-slate-200">
                <tr>
                  <th className="text-left px-2.5 py-2">Item</th>
                  <th className="text-right px-2 py-2">Qty</th>
                  <th className="text-right px-2 py-2">Rate</th>
                  <th className="text-right px-2.5 py-2">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoice.items.map((item) => {
                  const unitLabel = normalizePurchaseUnitLabel(item.catalogUnit)
                  const disc = Math.max(0, roundINR(Number(item.discountAmount || 0)))
                  return (
                    <tr key={item.id}>
                      <td className="px-2.5 py-2">
                        <div className="font-semibold text-[#172B4D]">{item.productName}</div>
                        {disc > 0 && (
                          <div className="text-[10px] font-semibold text-amber-700">
                            Disc -{formatINR(disc)}
                          </div>
                        )}
                        {item.notes && (
                          <div className="text-[10px] text-[#66758A]">{item.notes}</div>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right font-mono font-semibold whitespace-nowrap">
                        {formatCustomerInvoiceQuantity(item.baseQuantity, item.catalogUnit)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-[#52627A] whitespace-nowrap">
                        {`${formatINR(item.sellingRate).replace(/\.00$/, "")}/${unitLabel}`}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-[#172B4D] whitespace-nowrap">
                        {formatINR(item.lineTotal)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Totals Summary */}
        <div className="border-t border-slate-200 pt-3 space-y-1.5">
          <div className="flex justify-between text-[11px] text-[#52627A]">
            <span>Subtotal</span>
            <span className="font-mono font-semibold text-[#172B4D]">{formatINR(subtotal)}</span>
          </div>
          {discountTotal > 0 && (
            <div className="flex justify-between text-[11px] text-amber-700 font-semibold">
              <span>Discount</span>
              <span className="font-mono">-{formatINR(discountTotal)}</span>
            </div>
          )}
          <div className="flex justify-between items-baseline text-sm font-black text-[#172B4D]">
            <span>Grand Total</span>
            <span className="font-mono text-base">{formatINR(grandTotal)}</span>
          </div>
          <div className="flex justify-between text-[11px] text-[#52627A]">
            <span>Paid ({invoice.paymentMethod})</span>
            <span className="font-mono font-semibold text-emerald-700">{formatINR(paid)}</span>
          </div>
          <div className="flex justify-between items-center pt-1.5 border-t border-slate-100">
            <span className="text-[11px] font-bold text-[#172B4D]">Balance Due</span>
            {isPaidInFull ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                Paid in Full
              </span>
            ) : balanceDue > 0 ? (
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                {invoice.saleType === "WHOLESALE" && (
                  <span className="text-[10px] font-semibold text-amber-700">(Added to Dealer Due)</span>
                )}
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold font-mono">
                  {formatINR(balanceDue)}
                </span>
              </div>
            ) : (
              <span className="font-mono font-semibold text-[#52627A]">{formatINR(0)}</span>
            )}
          </div>
        </div>

        {invoice.notes && (
          <div className="text-[11px] text-[#52627A] bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-200/70">
            <span className="font-semibold text-[#172B4D]">Note:</span> {invoice.notes}
          </div>
        )}

        <div className="pt-2 border-t border-dashed border-slate-200 text-center text-[11px] text-[#66758A]">
          Thank you for your business!
        </div>
      </div>
    </div>
  )
}
