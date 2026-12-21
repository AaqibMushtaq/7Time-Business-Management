import { useMemo, useState, type ReactNode } from "react"
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Download,
  Pencil,
  Plus,
  ShoppingBag,
  Wallet,
} from "lucide-react"
import { SectionCard, StatusBadge } from "@/components/shared"
import { ShopProductImage } from "./ShopProductImage"
import { ShopInlineActionError } from "./ShopDeleteConfirmDialog"
import {
  buildShopDealerProfileSummary,
  formatINR,
  formatQuantityDisplay,
  isDateWithinRange,
  normalizePurchaseUnitLabel,
  roundINR,
  subtractINR,
} from "@/lib/shopAccounting"
import { buildShopDealerProfileCSV, type ShopDealerOption, type ShopProductOption } from "@/services/shopService"
import type { ShopPurchase, ShopRecord } from "@/types/shop"
import { downloadCSV } from "@/lib/utils"

type DealerProfileTab = "BILLS" | "PRODUCTS" | "PAYMENTS"

function getDealerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "DL"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase()
}

export interface ShopBuyingDealerProfileProps {
  dealer: ShopDealerOption
  purchases: ShopPurchase[]
  records: ShopRecord[]
  products: ShopProductOption[]
  productMap: Map<string, ShopProductOption>
  canWriteShop: boolean
  markingPurchaseId: string | null
  purchaseDeleteError: string | null
  recordDeleteError: string | null
  onDismissPurchaseError: () => void
  onDismissRecordError: () => void
  onBack: () => void
  onBuyStock: (dealerId: string) => void
  onReorderProduct: (dealerId: string, productId: string) => void
  onRecordPayment: (dealerId: string) => void
  onSaveDealerEdit: (updates: { name: string; phone: string; notes: string }) => Promise<void>
  onEditPurchase: (purchase: ShopPurchase) => void
  onCancelPurchase: (purchase: ShopPurchase) => void
  onDeletePurchase: (purchase: ShopPurchase) => void
  onMarkReceived: (purchaseId: string) => void
  onCancelRecord: (record: ShopRecord) => void
  onDeleteRecord: (record: ShopRecord) => void
  paymentPanelOpen: boolean
  renderPaymentPanel: () => ReactNode
}

export function ShopBuyingDealerProfile({
  dealer,
  purchases,
  records,
  products,
  productMap,
  canWriteShop,
  markingPurchaseId,
  purchaseDeleteError,
  recordDeleteError,
  onDismissPurchaseError,
  onDismissRecordError,
  onBack,
  onBuyStock,
  onReorderProduct,
  onRecordPayment,
  onSaveDealerEdit,
  onEditPurchase,
  onCancelPurchase,
  onDeletePurchase,
  onMarkReceived,
  onCancelRecord,
  onDeleteRecord,
  paymentPanelOpen,
  renderPaymentPanel,
}: ShopBuyingDealerProfileProps) {
  const [activeTab, setActiveTab] = useState<DealerProfileTab>("BILLS")
  const [searchQuery, setSearchQuery] = useState("")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [billExpandOverrides, setBillExpandOverrides] = useState<Record<string, boolean>>({})

  const [editingDealer, setEditingDealer] = useState(false)
  const [editName, setEditName] = useState(dealer.name)
  const [editPhone, setEditPhone] = useState(dealer.phone || "")
  const [editNotes, setEditNotes] = useState(dealer.notes || "")
  const [editError, setEditError] = useState<string | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)

  const summary = useMemo(
    () =>
      buildShopDealerProfileSummary({
        dealerId: dealer.id,
        purchases,
        records,
        products,
      }),
    [dealer.id, purchases, records, products]
  )

  const q = searchQuery.trim().toLowerCase()

  const filteredBills = useMemo(
    () =>
      summary.bills.filter((p) => {
        if (!isDateWithinRange(p.purchase_date, startDate || null, endDate || null)) return false
        if (!q) return true
        const itemsText = (p.items || [])
          .map((i) => `${i.product?.name || productMap.get(i.product_id)?.name || ""} ${i.notes || ""}`)
          .join(" ")
        const hay = `${p.purchase_date} ${p.reference || ""} ${p.notes || ""} ${itemsText}`.toLowerCase()
        return hay.includes(q)
      }),
    [summary.bills, startDate, endDate, q, productMap]
  )

  const filteredProductsBought = useMemo(() => {
    if (!q) return summary.productsBought
    return summary.productsBought.filter((row) =>
      `${row.productName} ${row.unit}`.toLowerCase().includes(q)
    )
  }, [summary.productsBought, q])

  const filteredPayments = useMemo(
    () =>
      summary.paymentLedger.filter((entry) => {
        if (!isDateWithinRange(entry.date, startDate || null, endDate || null)) return false
        if (!q) return true
        const hay = `${entry.date} ${entry.reference || ""} ${entry.paymentMethod} ${entry.notes || ""}`.toLowerCase()
        return hay.includes(q)
      }),
    [summary.paymentLedger, startDate, endDate, q]
  )

  const defaultExpanded = filteredBills.length <= 5
  const isBillExpanded = (billId: string) => billExpandOverrides[billId] ?? defaultExpanded
  const toggleBill = (billId: string) => {
    setBillExpandOverrides((prev) => ({
      ...prev,
      [billId]: !(prev[billId] ?? defaultExpanded),
    }))
  }

  const handleOpenEdit = () => {
    setEditName(dealer.name)
    setEditPhone(dealer.phone || "")
    setEditNotes(dealer.notes || "")
    setEditError(null)
    setEditingDealer((prev) => !prev)
  }

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingEdit) return
    setEditError(null)
    if (!editName.trim()) {
      setEditError("Dealer name is required.")
      return
    }
    setSavingEdit(true)
    try {
      await onSaveDealerEdit({
        name: editName.trim(),
        phone: editPhone.trim(),
        notes: editNotes.trim(),
      })
      setEditingDealer(false)
    } catch (err) {
      setEditError((err as Error).message)
    } finally {
      setSavingEdit(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header Card */}
      <div className="rounded-2xl border border-[#D9E0E8] bg-white p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> ← Back to Buying Dealers
            </button>

            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#EBF2FE] border border-blue-200 text-[#2563EB] font-bold text-sm flex items-center justify-center shrink-0">
                {getDealerInitials(dealer.name)}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg sm:text-xl font-bold text-[#172B4D]">{dealer.name}</h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 border border-emerald-200 text-emerald-800 uppercase tracking-wider">
                    Active
                  </span>
                </div>
                <p className="text-xs text-[#52627A] mt-0.5">
                  Buying Dealer (Supplier)
                  {dealer.phone ? ` • ${dealer.phone}` : ""}
                  {dealer.notes ? ` • ${dealer.notes}` : ""}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canWriteShop && (
              <>
                <button
                  type="button"
                  onClick={() => onBuyStock(dealer.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" /> + Buy Stock
                </button>
                <button
                  type="button"
                  onClick={() => onRecordPayment(dealer.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shadow-2xs"
                >
                  <Wallet className="w-3.5 h-3.5" /> Record Payment
                </button>
                <button
                  type="button"
                  onClick={handleOpenEdit}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-[#172B4D] text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit Dealer
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() =>
                downloadCSV(
                  `dealer_${dealer.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
                  buildShopDealerProfileCSV(dealer.name, summary),
                  summary.lastPurchaseDate || undefined
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-[#172B4D] text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Dealer CSV
            </button>
          </div>
        </div>

        {editingDealer && (
          <form onSubmit={handleSubmitEdit} className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2.5 text-xs">
            <div className="font-bold text-[#172B4D]">Edit Buying Dealer Details</div>
            {editError && (
              <div role="alert" className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                {editError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="edit-dealer-name" className="block font-semibold mb-1">Dealer Name</label>
                <input
                  id="edit-dealer-name"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg bg-white"
                  required
                />
              </div>
              <div>
                <label htmlFor="edit-dealer-phone" className="block font-semibold mb-1">Phone</label>
                <input
                  id="edit-dealer-phone"
                  type="text"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg bg-white"
                />
              </div>
              <div>
                <label htmlFor="edit-dealer-notes" className="block font-semibold mb-1">Notes</label>
                <input
                  id="edit-dealer-notes"
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg bg-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingDealer(false)}
                className="px-3 py-1.5 rounded-lg border border-[#D9E0E8] bg-white font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingEdit ? "Saving..." : "Save Dealer Details"}
              </button>
            </div>
          </form>
        )}

        {/* 4 KPI Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-3">
            <div className="text-[11px] font-semibold text-blue-900">Total Purchases</div>
            <div className="mt-1 text-lg font-bold font-mono text-blue-950">{formatINR(summary.totalPurchases)}</div>
            <div className="mt-0.5 text-[11px] text-blue-800">
              {summary.activeBillsCount} {summary.activeBillsCount === 1 ? "bill" : "bills"}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-3">
            <div className="text-[11px] font-semibold text-emerald-900">Paid Total</div>
            <div className="mt-1 text-lg font-bold font-mono text-emerald-950">{formatINR(summary.totalPaid)}</div>
            <div className="mt-0.5 text-[11px] text-emerald-800">
              {summary.paymentCount} {summary.paymentCount === 1 ? "payment" : "payments"}
            </div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-3">
            <div className="text-[11px] font-semibold text-amber-900">Outstanding Due</div>
            <div className={`mt-1 text-lg font-bold font-mono ${summary.outstandingDue > 0 ? "text-amber-800" : "text-emerald-700"}`}>
              {formatINR(summary.outstandingDue)}
            </div>
            <div className="mt-0.5 text-[11px] text-amber-900">
              {summary.outstandingDue > 0 ? "Unpaid balance" : "Fully settled"}
            </div>
          </div>
          <div className="rounded-xl border border-[#D9E0E8] bg-slate-50/80 px-3.5 py-3">
            <div className="text-[11px] font-semibold text-[#52627A]">Last Purchase</div>
            <div className="mt-1 text-lg font-bold font-mono text-[#172B4D]">
              {summary.lastPurchaseDate || "—"}
            </div>
            <div className="mt-0.5 text-[11px] text-[#66758A]">
              {summary.uniqueProductsCount} unique {summary.uniqueProductsCount === 1 ? "product" : "products"} bought
            </div>
          </div>
        </div>
      </div>

      {/* Inline Record Payment panel pre-locked to this dealer */}
      {paymentPanelOpen && (
        <SectionCard
          title={`Pay Supplier: ${dealer.name}`}
          description="Settle individual purchase bills or general supplier balance into shop_records"
        >
          {renderPaymentPanel()}
        </SectionCard>
      )}

      {/* 3 Inner Tabs + Search & Date Filter */}
      <SectionCard
        title={`${dealer.name} — Ledger & Buying History`}
        description="Strict Shop-only historical bills, rates, products bought & supplier settlements"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search dealer history"
              placeholder="Search bill #, product, notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            <input
              type="date"
              aria-label="Filter dealer from date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            <input
              type="date"
              aria-label="Filter dealer to date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            {(searchQuery || startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("")
                  setStartDate("")
                  setEndDate("")
                }}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-[#D9E0E8] bg-white hover:bg-slate-50 cursor-pointer"
              >
                Clear Filters
              </button>
            )}
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-1.5 mb-4 pb-3 border-b border-slate-100" role="tablist" aria-label="Dealer profile sections">
          {(
            [
              { id: "BILLS", label: `Purchase Bills & Items (${filteredBills.length})` },
              { id: "PRODUCTS", label: `Products Bought (${filteredProductsBought.length})` },
              { id: "PAYMENTS", label: `Payment Ledger (${filteredPayments.length})` },
            ] as Array<{ id: DealerProfileTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                activeTab === tab.id
                  ? "bg-[#172B4D] text-white border-[#172B4D]"
                  : "bg-white text-[#52627A] border-[#D9E0E8] hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* TAB 1: PURCHASE BILLS & ITEMS */}
        {activeTab === "BILLS" && (
          <div className="space-y-4">
            <ShopInlineActionError message={purchaseDeleteError} onDismiss={onDismissPurchaseError} />

            {filteredBills.length === 0 ? (
              <p className="text-xs text-[#66758A]">No matching purchase bills found for {dealer.name}.</p>
            ) : (
              <div className="space-y-3">
                {filteredBills.map((p) => {
                  const laterPaid = summary.linkedPaymentByPurchaseId.get(p.id) || 0
                  const totalPaid = roundINR(Number(p.amount_paid || 0) + laterPaid)
                  const remDue =
                    p.status === "CANCELLED"
                      ? 0
                      : Math.max(0, subtractINR(Number(p.total_amount || 0), totalPaid))
                  const expanded = isBillExpanded(p.id)

                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border border-[#D9E0E8] overflow-hidden ${
                        p.status === "CANCELLED" ? "opacity-65 bg-slate-50/70" : "bg-white"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50/70 border-b border-slate-100 text-xs">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => toggleBill(p.id)}
                            aria-expanded={expanded}
                            aria-label={`${expanded ? "Hide" : "Show"} items for ${p.reference || p.purchase_date}`}
                            className="inline-flex items-center gap-1 font-semibold text-[#172B4D] hover:text-[#2563EB] cursor-pointer"
                          >
                            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            <span className="font-mono">{p.purchase_date}</span>
                          </button>
                          <span className="font-semibold text-[#172B4D]">
                            {p.reference ? `Bill #${p.reference}` : "No Invoice #"}
                          </span>
                          <StatusBadge
                            status={p.status === "RECEIVED" ? "success" : p.status === "PENDING" ? "warning" : "danger"}
                            label={p.status}
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <div className="flex items-center gap-2 font-mono text-[11px]">
                            <span>Total: <strong>{formatINR(p.total_amount)}</strong></span>
                            <span className="text-emerald-700">Paid: <strong>{formatINR(totalPaid)}</strong></span>
                            <span className={remDue > 0 ? "text-amber-700" : "text-slate-500"}>
                              Due: <strong>{formatINR(remDue)}</strong>
                            </span>
                          </div>

                          <div className="flex items-center gap-2 whitespace-nowrap">
                            {canWriteShop ? (
                              <>
                                {p.status === "PENDING" && (
                                  <button
                                    type="button"
                                    disabled={markingPurchaseId === p.id}
                                    onClick={() => onMarkReceived(p.id)}
                                    className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer disabled:opacity-50"
                                  >
                                    {markingPurchaseId === p.id ? "Receiving..." : "Mark Received"}
                                  </button>
                                )}
                                {p.status !== "CANCELLED" && (
                                  <>
                                    <button type="button" onClick={() => onEditPurchase(p)} className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer">
                                      Edit
                                    </button>
                                    <button type="button" onClick={() => onCancelPurchase(p)} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                                      Cancel
                                    </button>
                                  </>
                                )}
                                <button type="button" onClick={() => onDeletePurchase(p)} className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer">
                                  Delete
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px] text-slate-400">Read-only</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {expanded && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead className="bg-white text-[#66758A] font-semibold border-b border-slate-100">
                              <tr>
                                <th className="text-left px-3 py-1.5">Product</th>
                                <th className="text-right px-3 py-1.5">Qty &amp; Unit</th>
                                <th className="text-right px-3 py-1.5">Buy Rate / Unit</th>
                                <th className="text-right px-3 py-1.5">Line Total</th>
                                <th className="text-left px-3 py-1.5">Line Notes</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {(p.items || []).length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="px-3 py-2 text-[#66758A]">
                                    No line items recorded on this bill.
                                  </td>
                                </tr>
                              ) : (
                                (p.items || []).map((it) => {
                                  const prod = productMap.get(it.product_id)
                                  const unitLabel = normalizePurchaseUnitLabel(it.product?.unit || prod?.unit)
                                  return (
                                    <tr key={it.id}>
                                      <td className="px-3 py-2">
                                        <div className="flex items-center gap-2">
                                          <ShopProductImage
                                            name={it.product?.name || prod?.name || "Item"}
                                            imageUrl={prod?.image_url}
                                            category={prod?.category}
                                            className="w-6 h-6 rounded border border-[#D9E0E8] shrink-0"
                                            fallbackClassName="w-4 h-4"
                                          />
                                          <span className="font-medium text-[#172B4D]">
                                            {it.product?.name || prod?.name || "Item"}
                                          </span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono">
                                        {formatQuantityDisplay(Number(it.quantity))} {unitLabel}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono">
                                        {formatINR(it.unit_cost)} / {unitLabel}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono font-semibold text-[#172B4D]">
                                        {formatINR(it.line_total)}
                                      </td>
                                      <td className="px-3 py-2 text-[#66758A]">{it.notes || "—"}</td>
                                    </tr>
                                  )
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Items Usually Bought Summary Strip */}
            {summary.productsBought.length > 0 && (
              <div className="rounded-xl border border-blue-200/80 bg-blue-50/40 p-3.5 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#172B4D]">
                  <ShoppingBag className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>Items Usually Bought from {dealer.name}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {summary.productsBought.slice(0, 6).map((item) => {
                    const prod = productMap.get(item.productId)
                    return (
                      <div
                        key={item.productId}
                        className="rounded-xl border border-[#D9E0E8] bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ShopProductImage
                            name={item.productName}
                            imageUrl={prod?.image_url}
                            category={prod?.category}
                            className="w-7 h-7 rounded-lg border border-[#D9E0E8] shrink-0"
                            fallbackClassName="w-4 h-4"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#172B4D] truncate">{item.productName}</div>
                            <div className="text-[10px] text-[#66758A] font-mono">
                              {item.timesBought}× • {formatQuantityDisplay(item.totalQty)} {item.unit} • Last {formatINR(item.lastBuyRate)}
                            </div>
                          </div>
                        </div>
                        {canWriteShop && (
                          <button
                            type="button"
                            onClick={() => onReorderProduct(dealer.id, item.productId)}
                            className="px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[#2563EB] hover:bg-blue-100 text-[11px] font-semibold cursor-pointer shrink-0"
                          >
                            + Reorder
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: PRODUCTS BOUGHT */}
        {activeTab === "PRODUCTS" && (
          <div>
            {filteredProductsBought.length === 0 ? (
              <p className="text-xs text-[#66758A]">No active purchased products found for {dealer.name}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[#66758A] font-semibold">
                    <tr>
                      <th className="text-left px-3 py-2">Product</th>
                      <th className="text-right px-3 py-2">Times Bought</th>
                      <th className="text-right px-3 py-2">Total Qty</th>
                      <th className="text-right px-3 py-2">Last Buy Rate</th>
                      <th className="text-right px-3 py-2">Avg Buy Rate</th>
                      <th className="text-right px-3 py-2">Total Spent</th>
                      <th className="text-left px-3 py-2">Last Bought</th>
                      <th className="text-right px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProductsBought.map((row) => {
                      const prod = productMap.get(row.productId)
                      return (
                        <tr key={row.productId}>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <ShopProductImage
                                name={row.productName}
                                imageUrl={prod?.image_url}
                                category={prod?.category}
                                className="w-7 h-7 rounded-lg border border-[#D9E0E8] shrink-0"
                                fallbackClassName="w-4 h-4"
                              />
                              <span className="font-semibold text-[#172B4D]">{row.productName}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{row.timesBought}</td>
                          <td className="px-3 py-2 text-right font-mono">
                            {formatQuantityDisplay(row.totalQty)} {row.unit}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">
                            {formatINR(row.lastBuyRate)}/{row.unit}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">
                            {formatINR(row.avgBuyRate)}/{row.unit}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-[#172B4D]">
                            {formatINR(row.totalSpent)}
                          </td>
                          <td className="px-3 py-2 font-mono">{row.lastBoughtDate}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {canWriteShop ? (
                              <button
                                type="button"
                                onClick={() => onReorderProduct(dealer.id, row.productId)}
                                className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[#2563EB] hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
                              >
                                + Reorder
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Read-only</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PAYMENT LEDGER */}
        {activeTab === "PAYMENTS" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#66758A]">
                Includes upfront purchase payments and supplier settlement records
              </span>
              {canWriteShop && (
                <button
                  type="button"
                  onClick={() => onRecordPayment(dealer.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <Wallet className="w-3 h-3" /> Record Payment
                </button>
              )}
            </div>

            <ShopInlineActionError message={recordDeleteError} onDismiss={onDismissRecordError} />

            {filteredPayments.length === 0 ? (
              <p className="text-xs text-[#66758A]">No payments recorded yet for {dealer.name}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[#66758A] font-semibold">
                    <tr>
                      <th className="text-left px-3 py-2">Date</th>
                      <th className="text-left px-3 py-2">Linked Bill #</th>
                      <th className="text-left px-3 py-2">Method</th>
                      <th className="text-right px-3 py-2">Amount (₹)</th>
                      <th className="text-left px-3 py-2">Notes</th>
                      <th className="text-center px-3 py-2">Status</th>
                      <th className="text-right px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayments.map((entry) => (
                      <tr key={entry.id} className={entry.status === "CANCELLED" ? "opacity-55 bg-slate-50" : ""}>
                        <td className="px-3 py-2 font-mono">{entry.date}</td>
                        <td className="px-3 py-2">
                          {entry.reference ? `Bill #${entry.reference}` : entry.purchaseId ? "Linked Bill" : "General"}
                        </td>
                        <td className="px-3 py-2">{entry.paymentMethod}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                          {formatINR(entry.amount)}
                        </td>
                        <td className="px-3 py-2 text-[#66758A]">{entry.notes || "—"}</td>
                        <td className="px-3 py-2 text-center">
                          <StatusBadge
                            status={entry.status === "ACTIVE" ? "success" : "danger"}
                            label={entry.status}
                          />
                        </td>
                        <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                          {entry.source === "SETTLEMENT" && entry.record ? (
                            canWriteShop ? (
                              <>
                                {entry.status === "ACTIVE" && (
                                  <button
                                    type="button"
                                    onClick={() => onCancelRecord(entry.record!)}
                                    className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onDeleteRecord(entry.record!)}
                                  className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                                >
                                  Delete
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px] text-slate-400">Read-only</span>
                            )
                          ) : (
                            <span className="text-[10px] text-[#66758A]">Paid at purchase</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </SectionCard>
    </div>
  )
}
