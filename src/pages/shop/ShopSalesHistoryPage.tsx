import { useContext, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"
import {
  ExternalLink,
  MessageCircle,
  Printer,
  Search,
  X,
} from "lucide-react"
import { PageContainer, PageHeader } from "@/components/shared"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"
import { RealtimeSyncContext } from "@/components/realtime/RealtimeSyncContext"
import { useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  decodeShopSaleInvoiceNotes,
  formatCustomerInvoiceQuantity,
  formatINR,
  getShopLocalDate,
  roundINR,
  sumINR,
} from "@/lib/shopAccounting"
import { triggerShopInvoicePrint } from "@/lib/utils"
import { normalizeIndianPhoneForWhatsApp, openWhatsAppInvoiceShare } from "@/utils/whatsappShare"
import type { ShopSale } from "@/types/shop"
import { ShopErrorState } from "./components/ShopErrorState"
import { ShopSubNav } from "./components/ShopSubNav"
import { ShopSalesInvoicePreview, type ShopInvoicePreviewModel } from "./components/ShopSalesInvoicePreview"
import { ShopPaginationBar } from "./components/ShopPaginationBar"

type DatePreset = "TODAY" | "YESTERDAY" | "THIS_MONTH" | "ALL" | "CUSTOM"

const PAYMENT_FILTER_OPTIONS: AppDropdownOption<string>[] = [
  { value: "ALL", label: "All Payments" },
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "Bank" },
  { value: "CREDIT", label: "Credit" },
]

function formatGroupDateHeading(dateStr: string, todayStr: string, yesterdayStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00`)
  const pretty = Number.isNaN(parsed.getTime())
    ? dateStr
    : parsed
        .toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
        .toUpperCase()
  if (dateStr === todayStr) return `TODAY — ${pretty}`
  if (dateStr === yesterdayStr) return `YESTERDAY — ${pretty}`
  return pretty
}

function formatBillTime(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
}

function buildPreviewModelFromSale(sale: ShopSale): ShopInvoicePreviewModel {
  const meta = decodeShopSaleInvoiceNotes(sale.notes, sale.id, sale.sale_date)
  return {
    invoiceNumber: meta.invoiceNumber,
    saleDate: sale.sale_date,
    saleType: sale.sale_type,
    customerName: sale.customer?.name || "Walk-in / Cash Customer",
    customerPhone: sale.customer_phone || sale.customer?.phone || null,
    paymentMethod: sale.payment_method,
    amountPaid: Number(sale.amount_paid || 0),
    discountTotal: Number(sale.discount_total || 0),
    notes: meta.cleanNotes || undefined,
    isCancelled: sale.status === "CANCELLED",
    items: (sale.items || []).map((it) => ({
      id: it.id,
      productName: it.product?.name || "Item",
      baseQuantity: Number(it.quantity || 0),
      catalogUnit: it.product?.unit || "Pcs",
      sellingRate: Number(it.selling_price || 0),
      discountAmount: Number(it.discount_amount || 0),
      lineTotal: Number(it.line_total || 0),
      notes: it.notes,
    })),
  }
}

export default function ShopSalesHistoryPage() {
  const [searchParams] = useSearchParams()
  const isStandalone = searchParams.get("standalone") === "1"
  const { isConnected } = useContext(RealtimeSyncContext)

  const {
    data: bundle,
    isLoading,
    isError,
    error,
    refetch,
    isRetailCounterOnly,
  } = useShopWorkspaceBundle()

  const todayStr = getShopLocalDate()
  const yesterdayStr = (() => {
    const d = new Date(`${todayStr}T00:00:00`)
    d.setDate(d.getDate() - 1)
    return getShopLocalDate(d)
  })()
  const currentMonthPrefix = todayStr.slice(0, 7)

  const [datePreset, setDatePreset] = useState<DatePreset>("TODAY")
  const [customDate, setCustomDate] = useState(todayStr)
  const [paymentFilter, setPaymentFilter] = useState("ALL")
  const [searchQuery, setSearchQuery] = useState("")
  const [page, setPage] = useState(1)
  const [printPreviewSale, setPrintPreviewSale] = useState<ShopSale | null>(null)
  const [waPromptSale, setWaPromptSale] = useState<ShopSale | null>(null)
  const [waPromptPhone, setWaPromptPhone] = useState("")
  const [waPromptError, setWaPromptError] = useState<string | null>(null)

  const PAGE_SIZE = 15

  const retailSales = useMemo(() => {
    const list = (bundle?.sales || []).filter(
      (s) => s.sale_type === "RETAIL" && s.status === "COMPLETED"
    )
    return list.sort((a, b) => {
      const dateCmp = b.sale_date.localeCompare(a.sale_date)
      if (dateCmp !== 0) return dateCmp
      return (b.created_at || "").localeCompare(a.created_at || "")
    })
  }, [bundle?.sales])

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return retailSales.filter((sale) => {
      if (datePreset === "TODAY" && sale.sale_date !== todayStr) return false
      if (datePreset === "YESTERDAY" && sale.sale_date !== yesterdayStr) return false
      if (datePreset === "THIS_MONTH" && !sale.sale_date.startsWith(currentMonthPrefix)) return false
      if (datePreset === "CUSTOM" && customDate && sale.sale_date !== customDate) return false
      if (paymentFilter !== "ALL" && (sale.payment_method || "").toUpperCase() !== paymentFilter) {
        return false
      }
      if (q) {
        const meta = decodeShopSaleInvoiceNotes(sale.notes, sale.id, sale.sale_date)
        const cust = (sale.customer?.name || "walk-in").toLowerCase()
        const itemsText = (sale.items || [])
          .map((i) => (i.product?.name || "").toLowerCase())
          .join(" ")
        if (
          !meta.invoiceNumber.toLowerCase().includes(q) &&
          !cust.includes(q) &&
          !itemsText.includes(q)
        ) {
          return false
        }
      }
      return true
    })
  }, [retailSales, datePreset, todayStr, yesterdayStr, currentMonthPrefix, customDate, paymentFilter, searchQuery])

  const summary = useMemo(() => {
    const totalSales = sumINR(filteredSales.map((s) => Number(s.total_amount || 0)))
    const cashSales = sumINR(
      filteredSales
        .filter((s) => (s.payment_method || "").toUpperCase() === "CASH")
        .map((s) => Number(s.total_amount || 0))
    )
    const upiSales = sumINR(
      filteredSales
        .filter((s) => (s.payment_method || "").toUpperCase() === "UPI")
        .map((s) => Number(s.total_amount || 0))
    )
    const discountsGiven = sumINR(filteredSales.map((s) => Number(s.discount_total || 0)))
    return {
      billCount: filteredSales.length,
      totalSales,
      cashSales,
      upiSales,
      discountsGiven,
    }
  }, [filteredSales])

  const totalPages = Math.max(1, Math.ceil(filteredSales.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedSales = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE
    return filteredSales.slice(start, start + PAGE_SIZE)
  }, [filteredSales, safePage])

  const groupedByDate = useMemo(() => {
    const map = new Map<string, ShopSale[]>()
    for (const s of pagedSales) {
      const arr = map.get(s.sale_date) || []
      arr.push(s)
      map.set(s.sale_date, arr)
    }
    return Array.from(map.entries()).map(([date, sales]) => ({
      date,
      heading: formatGroupDateHeading(date, todayStr, yesterdayStr),
      sales,
      total: sumINR(sales.map((s) => Number(s.total_amount || 0))),
    }))
  }, [pagedSales, todayStr, yesterdayStr])

  const handleOpenNewWindow = () => {
    const base = `${window.location.origin}${window.location.pathname}`
    window.open(`${base}#/shop/sales-history?standalone=1`, "_blank", "noopener,noreferrer")
  }

  const handlePrintBill = (sale: ShopSale) => {
    setPrintPreviewSale(sale)
    setTimeout(() => {
      triggerShopInvoicePrint("retail-history-print-sheet")
    }, 120)
  }

  const handleWhatsAppBill = (sale: ShopSale) => {
    const model = buildPreviewModelFromSale(sale)
    const normalized = normalizeIndianPhoneForWhatsApp(model.customerPhone)
    if (normalized) {
      openWhatsAppInvoiceShare({ ...model, customerPhone: normalized })
      return
    }
    setWaPromptSale(sale)
    setWaPromptPhone(model.customerPhone || "")
    setWaPromptError(null)
  }

  if (isLoading) {
    return (
      <PageContainer>
        <div className="py-12 text-center text-sm text-[#52627A]">Loading retail sales history...</div>
      </PageContainer>
    )
  }

  if (isError) {
    return (
      <PageContainer>
        <ShopErrorState
          title="Unable to Load Retail Sales History"
          error={error}
          onRetry={() => void refetch()}
        />
      </PageContainer>
    )
  }

  return (
    <PageContainer className="space-y-4">
      <PageHeader
        title="Retail Sales History"
        description="Live Retail bills with Print and WhatsApp share."
        actions={
          <div className="flex flex-wrap items-center gap-2 shop-no-print">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                isConnected
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-amber-50 text-amber-700 border-amber-200"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isConnected ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                }`}
              />
              {isConnected ? "Live Sync" : "Reconnecting..."}
            </span>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#D9E0E8] bg-white hover:bg-slate-50 text-xs font-semibold text-[#172B4D] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print List
            </button>
            {!isStandalone && (
              <button
                type="button"
                onClick={handleOpenNewWindow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer shadow-xs"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in New Window
              </button>
            )}
          </div>
        }
      />

      {!isStandalone && !isRetailCounterOnly && <ShopSubNav />}

      {/* 3-Card Summary Strip (Desktop 3-col; Mobile compact banner) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-3.5 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#66758A]">Total Bills</div>
          <div className="text-xl font-black text-[#172B4D] font-mono mt-0.5">{summary.billCount}</div>
          <div className="text-[11px] text-[#66758A]">Retail completed</div>
        </div>
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-3.5 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#66758A]">Total Sales</div>
          <div className="text-xl font-black text-[#2563EB] font-mono mt-0.5">{formatINR(summary.totalSales)}</div>
          <div className="text-[11px] text-[#66758A] font-mono">
            {`Cash ${formatINR(summary.cashSales)} • UPI ${formatINR(summary.upiSales)}`}
          </div>
        </div>
        <div className="bg-white border border-amber-200 rounded-2xl p-3.5 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">Discounts Given</div>
          <div className="text-xl font-black text-amber-700 font-mono mt-0.5">
            {formatINR(summary.discountsGiven)}
          </div>
          <div className="text-[11px] text-amber-700/80">Total rupee discounts</div>
        </div>
      </div>

      {/* Single-Row Filter Toolbar */}
      <div className="shop-no-print bg-white border border-[#D9E0E8] rounded-2xl p-3 shadow-2xs flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Filter Retail sales by date">
          {(
            [
              { id: "TODAY", label: "Today" },
              { id: "YESTERDAY", label: "Yesterday" },
              { id: "THIS_MONTH", label: "This Month" },
              { id: "ALL", label: "All Time" },
            ] as Array<{ id: DatePreset; label: string }>
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setDatePreset(p.id)
                setPage(1)
              }}
              aria-pressed={datePreset === p.id}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer border transition-colors ${
                datePreset === p.id
                  ? "bg-[#172B4D] text-white border-[#172B4D]"
                  : "bg-slate-50 text-[#52627A] border-[#D9E0E8] hover:bg-slate-100"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <input
          type="date"
          aria-label="Filter by custom date"
          value={customDate}
          onChange={(e) => {
            setCustomDate(e.target.value)
            setDatePreset("CUSTOM")
            setPage(1)
          }}
          className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
        />

        <div className="w-36">
          <AppDropdown<string>
            variant="simple"
            density="compact"
            ariaLabel="Payment filter"
            options={PAYMENT_FILTER_OPTIONS}
            value={paymentFilter}
            onValueChange={(val) => {
              setPaymentFilter(val)
              setPage(1)
            }}
          />
        </div>

        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-[#66758A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setPage(1)
            }}
            placeholder="Search bill #, customer, item..."
            aria-label="Search retail sales"
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
          />
        </div>
      </div>

      {/* Date-Grouped Bills */}
      {groupedByDate.length === 0 ? (
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-8 text-center text-xs text-[#66758A]">
          No Retail bills match the selected date or filters.
        </div>
      ) : (
        <div className="space-y-4">
          {groupedByDate.map((group) => (
            <section
              key={group.date}
              className="bg-white border border-[#D9E0E8] rounded-2xl overflow-hidden shadow-2xs"
            >
              <div className="px-4 py-2 bg-slate-50 border-b border-[#D9E0E8] flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-[#172B4D]">
                <span>{group.heading}</span>
                <span className="font-mono text-[#52627A]">
                  {`${group.sales.length} ${group.sales.length === 1 ? "bill" : "bills"} • ${formatINR(group.total)}`}
                </span>
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/60 text-[#66758A] font-semibold border-b border-slate-100">
                    <tr>
                      <th className="text-left px-3 py-2">Time &amp; Bill #</th>
                      <th className="text-left px-3 py-2">Customer</th>
                      <th className="text-left px-3 py-2">Items</th>
                      <th className="text-right px-3 py-2">Discount</th>
                      <th className="text-right px-3 py-2">Total</th>
                      <th className="text-center px-3 py-2">Payment</th>
                      <th className="text-right px-3 py-2 shop-no-print">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {group.sales.map((sale) => {
                      const meta = decodeShopSaleInvoiceNotes(sale.notes, sale.id, sale.sale_date)
                      const disc = roundINR(Number(sale.discount_total || 0))
                      return (
                        <tr key={sale.id} className="hover:bg-slate-50/60">
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-mono font-bold text-[#172B4D]">{meta.invoiceNumber}</div>
                            <div className="text-[10px] text-[#66758A]">{formatBillTime(sale.created_at) || sale.sale_date}</div>
                          </td>
                          <td className="px-3 py-2.5 font-medium text-[#172B4D]">
                            {sale.customer?.name || "Walk-in / Cash"}
                          </td>
                          <td className="px-3 py-2.5 text-[#52627A]">
                            {(sale.items || [])
                              .map((i) => `${i.product?.name || "Item"} (${formatCustomerInvoiceQuantity(Number(i.quantity || 0), i.product?.unit || "Pcs")})`)
                              .join(", ")}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                            {disc > 0 ? (
                              <span className="font-semibold text-amber-700">{`-${formatINR(disc)}`}</span>
                            ) : (
                              <span className="text-slate-400">{formatINR(0)}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-[#172B4D] whitespace-nowrap">
                            {formatINR(Number(sale.total_amount || 0))}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[#172B4D] text-[10px] font-bold">
                              {sale.payment_method}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap shop-no-print">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handlePrintBill(sale)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-50 text-[11px] font-semibold text-[#172B4D] cursor-pointer"
                              >
                                <Printer className="w-3 h-3" />
                                Print
                              </button>
                              <button
                                type="button"
                                onClick={() => handleWhatsAppBill(sale)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <MessageCircle className="w-3 h-3" />
                                WhatsApp
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {group.sales.map((sale) => {
                  const meta = decodeShopSaleInvoiceNotes(sale.notes, sale.id, sale.sale_date)
                  const disc = roundINR(Number(sale.discount_total || 0))
                  return (
                    <div key={sale.id} className="p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono text-xs font-bold text-[#172B4D]">{meta.invoiceNumber}</div>
                          <div className="text-[11px] text-[#66758A]">
                            {`${formatBillTime(sale.created_at) || sale.sale_date} • ${sale.customer?.name || "Walk-in"}`}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-sm font-black text-[#172B4D]">
                            {formatINR(Number(sale.total_amount || 0))}
                          </div>
                          {disc > 0 && (
                            <div className="text-[10px] font-mono font-semibold text-amber-700">
                              {`Disc -${formatINR(disc)}`}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="text-[11px] text-[#52627A]">
                        {(sale.items || [])
                          .map((i) => `${i.product?.name || "Item"} (${formatCustomerInvoiceQuantity(Number(i.quantity || 0), i.product?.unit || "Pcs")})`)
                          .join(", ")}
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[#172B4D] text-[10px] font-bold">
                          {sale.payment_method}
                        </span>
                        <div className="flex items-center gap-1.5 shop-no-print">
                          <button
                            type="button"
                            onClick={() => handlePrintBill(sale)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D9E0E8] bg-white text-[11px] font-semibold text-[#172B4D] cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            Print
                          </button>
                          <button
                            type="button"
                            onClick={() => handleWhatsAppBill(sale)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            <MessageCircle className="w-3 h-3" />
                            WhatsApp
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="shop-no-print">
          <ShopPaginationBar
            page={safePage}
            totalPages={totalPages}
            totalItems={filteredSales.length}
            onPageChange={setPage}
          />
        </div>
      )}

      {/* Hidden/printable single bill target */}
      {printPreviewSale && (
        <div className="hidden print:block">
          <ShopSalesInvoicePreview
            invoice={buildPreviewModelFromSale(printPreviewSale)}
            printTargetId="retail-history-print-sheet"
          />
        </div>
      )}

      {/* Quick-number WhatsApp modal for bills with no saved phone */}
      {waPromptSale && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-label="Customer WhatsApp Number"
        >
          <div className="bg-white rounded-2xl border border-[#D9E0E8] shadow-xl max-w-sm w-full p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172B4D]">Customer WhatsApp Number</h3>
              <button
                type="button"
                onClick={() => setWaPromptSale(null)}
                aria-label="Close WhatsApp prompt"
                className="text-[#66758A] hover:text-[#172B4D] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="tel"
              inputMode="numeric"
              placeholder="e.g. 9876543210"
              value={waPromptPhone}
              onChange={(e) => {
                setWaPromptPhone(e.target.value)
                setWaPromptError(null)
              }}
              className="w-full px-3 py-2 text-xs font-mono border border-[#D9E0E8] rounded-xl"
            />
            {waPromptError && (
              <p className="text-[11px] font-semibold text-rose-700">{waPromptError}</p>
            )}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  const normalized = normalizeIndianPhoneForWhatsApp(waPromptPhone)
                  if (!normalized) {
                    setWaPromptError("Enter a valid 10-digit WhatsApp number.")
                    return
                  }
                  const model = buildPreviewModelFromSale(waPromptSale)
                  openWhatsAppInvoiceShare({ ...model, customerPhone: normalized })
                  setWaPromptSale(null)
                }}
                className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                Send to This Number
              </button>
              <button
                type="button"
                onClick={() => {
                  const model = buildPreviewModelFromSale(waPromptSale)
                  openWhatsAppInvoiceShare({ ...model, customerPhone: null })
                  setWaPromptSale(null)
                }}
                className="w-full py-2 rounded-xl border border-[#D9E0E8] bg-white hover:bg-slate-50 text-xs font-semibold text-[#172B4D] cursor-pointer"
              >
                Pick Contact in WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}
    </PageContainer>
  )
}
