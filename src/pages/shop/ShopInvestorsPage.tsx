import { useMemo, useRef, useState } from "react"
import { Download } from "lucide-react"
import {
  PageContainer,
  PageHeader,
  SectionCard,
  StatusBadge,
  ConfirmDialog,
  LoadingState,
} from "@/components/shared"
import { ShopErrorState } from "./components/ShopErrorState"
import { ShopPaginationBar } from "./components/ShopPaginationBar"
import { useShopPagination } from "./components/useShopPagination"
import { useDeleteShopRecord, useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopReportCSV,
  cancelShopRecord,
  createShopIdempotencyKey,
  createShopRecord,
} from "@/services/shopService"
import {
  computeShopProfitSummary,
  formatINR,
  getShopLocalDate,
  roundINR,
} from "@/lib/shopAccounting"
import type { ShopRecord, ShopRecordType } from "@/types/shop"
import { downloadCSV } from "@/lib/utils"
import { ShopSubNav } from "./components/ShopSubNav"
import { ProfitBreakdownModal } from "./components/ProfitBreakdownModal"
import { ShopDeleteConfirmDialog, ShopInlineActionError } from "./components/ShopDeleteConfirmDialog"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"

const RECORD_TYPE_OPTIONS: AppDropdownOption<ShopRecordType>[] = [
  { value: "CAPITAL_IN", label: "Capital Inflow" },
  { value: "CAPITAL_OUT", label: "Capital Withdrawal" },
  { value: "PROFIT_PAYOUT", label: "Profit Payout" },
  { value: "NOTE", label: "Simple Note / Record" },
]

const INVESTOR_PAYMENT_METHOD_OPTIONS: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "BANK" },
  { value: "OTHER", label: "OTHER" },
]

const RECORD_FILTER_TYPE_OPTIONS: AppDropdownOption<string>[] = [
  { value: "ALL", label: "All Record Types" },
  { value: "CAPITAL_IN", label: "Capital Inflow" },
  { value: "CAPITAL_OUT", label: "Capital Withdrawal" },
  { value: "PROFIT_PAYOUT", label: "Profit Payout" },
  { value: "CUSTOMER_PAYMENT", label: "Customer Payments" },
  { value: "SUPPLIER_PAYMENT", label: "Supplier Payments" },
  { value: "NOTE", label: "Notes" },
]

const PARTNER_NAMES = ["Aaqib", "Umar Hameed"] as const

export default function ShopInvestorsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { data: bundle, workspaceId, isLoading, isError, error, canRetry, canWriteShop, refetch, invalidateShop } =
    useShopWorkspaceBundle()
  const deleteRecordMutation = useDeleteShopRecord(workspaceId)

  const [recordType, setRecordType] = useState<ShopRecordType>("CAPITAL_IN")
  const [recordDate, setRecordDate] = useState(() => getShopLocalDate())
  const [partyLabel, setPartyLabel] = useState<string>("Aaqib")
  const [amount, setAmount] = useState("")
  const [paymentMethod, setPaymentMethod] = useState("CASH")
  const [notes, setNotes] = useState("")
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [typeFilter, setTypeFilter] = useState<string>("ALL")
  const [searchQuery, setSearchQuery] = useState("")
  const [showBreakdown, setShowBreakdown] = useState(false)
  const [recordToCancel, setRecordToCancel] = useState<ShopRecord | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [recordToDelete, setRecordToDelete] = useState<ShopRecord | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const recordSubmitKeyRef = useRef(createShopIdempotencyKey())

  const profitSummary = useMemo(() => {
    if (!bundle) return null
    return computeShopProfitSummary({
      sales: bundle.sales,
      expenses: bundle.expenses,
      records: bundle.records,
      saleTypeFilter: "ALL",
    })
  }, [bundle])

  const partnerCards = useMemo(() => {
    if (!bundle || !profitSummary) return []
    const active = bundle.records.filter((r) => r.status === "ACTIVE")
    return PARTNER_NAMES.map((name) => {
      const lower = name.toLowerCase()
      const matches = (r: ShopRecord) => {
        const lbl = (r.party_label || "").toLowerCase()
        return lower.includes("umar") ? lbl.includes("umar") : lbl.includes("aaqib") || !lbl
      }
      const capIn = active
        .filter((r) => r.record_type === "CAPITAL_IN" && matches(r))
        .reduce((s, r) => roundINR(s + Number(r.amount || 0)), 0)
      const capOut = active
        .filter((r) => r.record_type === "CAPITAL_OUT" && matches(r))
        .reduce((s, r) => roundINR(s + Number(r.amount || 0)), 0)
      const isUmar = lower.includes("umar")
      return {
        name,
        pct: isUmar ? 30 : 70,
        netCapital: roundINR(capIn - capOut),
        capReturned: capOut,
        shareEntitled: isUmar ? profitSummary.umarShare : profitSummary.aaqibShare,
        paidOut: isUmar ? profitSummary.umarPaidOut : profitSummary.aaqibPaidOut,
        remainingPayable: isUmar ? profitSummary.umarRemaining : profitSummary.aaqibRemaining,
      }
    })
  }, [bundle, profitSummary])

  const filteredRecords = useMemo(() => {
    if (!bundle) return []
    const q = searchQuery.trim().toLowerCase()
    return bundle.records.filter((r) => {
      if (typeFilter !== "ALL" && r.record_type !== typeFilter) return false
      if (q) {
        const hay = `${r.record_type} ${r.party_label || ""} ${r.customer?.name || ""} ${r.dealer?.name || ""} ${r.notes || ""}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [bundle, typeFilter, searchQuery])

  const recordsPagination = useShopPagination(filteredRecords, 25)

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setFormError(null)
    const amt = recordType === "NOTE" ? (amount.trim() === "" ? 0 : Number(amount)) : Number(amount)
    if (!Number.isFinite(amt) || (recordType === "NOTE" ? amt < 0 : amt <= 0)) {
      setFormError(
        recordType === "NOTE"
          ? "Amount must be zero or positive for notes."
          : "Amount must be greater than zero."
      )
      return
    }
    const effectivePartyLabel =
      recordType === "NOTE"
        ? partyLabel
        : PARTNER_NAMES.includes(partyLabel as (typeof PARTNER_NAMES)[number])
          ? partyLabel
          : "Aaqib"
    setSaving(true)
    try {
      await createShopRecord({
        workspace_id: workspaceId,
        record_type: recordType,
        record_date: recordDate,
        party_label: effectivePartyLabel,
        amount: amt,
        payment_method: recordType === "NOTE" ? null : paymentMethod,
        notes,
        idempotency_key: recordSubmitKeyRef.current,
      })
      recordSubmitKeyRef.current = createShopIdempotencyKey()
      setAmount("")
      setNotes("")
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmCancelRecord = async () => {
    if (!recordToCancel) return
    setCancelling(true)
    try {
      await cancelShopRecord(workspaceId, recordToCancel.id)
      setRecordToCancel(null)
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setCancelling(false)
    }
  }

  const handleConfirmDeleteRecord = async () => {
    if (!recordToDelete) return
    setDeleteError(null)
    try {
      await deleteRecordMutation.mutateAsync(recordToDelete.id)
      setRecordToDelete(null)
    } catch (err) {
      setDeleteError((err as Error).message)
      setRecordToDelete(null)
    }
  }

  if (isLoading) {
    return embedded ? (
      <LoadingState message="Loading Shop partner summary & records..." />
    ) : (
      <PageContainer>
        <LoadingState message="Loading Shop partner summary & records..." />
      </PageContainer>
    )
  }

  if (isError || !bundle || !profitSummary) {
    const errEl = (
      <ShopErrorState
        title="Unable to Load Partner & Records"
        error={error}
        capability="Shop 70/30 Profit Summary & Simple Financial Records"
        onRetry={canRetry ? () => refetch() : undefined}
      />
    )
    return embedded ? errEl : <PageContainer>{errEl}</PageContainer>
  }

  const content = (
    <div className="space-y-5">
      {embedded && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => downloadCSV("shop_profit_capital_report", buildShopReportCSV("SHOP_PROFIT_AND_CAPITAL", bundle), getShopLocalDate())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Profit & Capital CSV
          </button>
          <button
            type="button"
            onClick={() => setShowBreakdown(true)}
            className="px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            View Detailed Profit Breakdown
          </button>
        </div>
      )}

      {/* Partner Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {partnerCards.map((p) => (
          <SectionCard key={p.name} title={p.name} description={`Profit Share: ${p.pct}% (calculated from Net Shop Profit)`}>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[#66758A]">Net Capital</div>
                <div className="text-base font-bold font-mono mt-0.5">{formatINR(p.netCapital)}</div>
                <div className="text-[10px] text-[#66758A]">Withdrawn: {formatINR(p.capReturned)}</div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-emerald-800">{p.pct}% Profit Share</div>
                <div className="text-base font-bold font-mono text-emerald-900 mt-0.5">{formatINR(p.shareEntitled)}</div>
                <div className="text-[10px] text-emerald-700">Paid Out: {formatINR(p.paidOut)}</div>
              </div>
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                <div className="text-blue-800">Remaining Payable</div>
                <div className="text-base font-bold font-mono text-blue-900 mt-0.5">{formatINR(p.remainingPayable)}</div>
              </div>
            </div>
          </SectionCard>
        ))}
      </div>

      {/* Simple Shop Record Form */}
      <SectionCard
        title="Add Simple Record"
        description="Record partner capital inflows/withdrawals, 70/30 profit payouts, or simple operational notes"
      >
        <form onSubmit={handleSaveRecord} className="space-y-3 text-xs">
          {formError && (
            <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">{formError}</div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
            <div>
              <label htmlFor="sr-type" className="block font-semibold mb-1">Record Type</label>
              <AppDropdown<ShopRecordType>
                id="sr-type"
                variant="simple"
                ariaLabel="Record Type"
                options={RECORD_TYPE_OPTIONS}
                value={recordType}
                onValueChange={(nextType) => {
                  setRecordType(nextType)
                  if (nextType !== "NOTE" && partyLabel === "General") {
                    setPartyLabel("Aaqib")
                  }
                }}
              />
            </div>
            <div>
              <label htmlFor="sr-party" className="block font-semibold mb-1">Partner / Label</label>
              <AppDropdown<string>
                id="sr-party"
                variant="entity"
                searchable={false}
                ariaLabel="Partner / Label"
                options={[
                  { value: "Aaqib", label: "Aaqib", badges: [{ label: "70% Share", tone: "blue" }] },
                  { value: "Umar Hameed", label: "Umar Hameed", badges: [{ label: "30% Share", tone: "indigo" }] },
                  ...(recordType === "NOTE"
                    ? [{ value: "General", label: "General Shop", badges: [{ label: "Note", tone: "neutral" as const }] }]
                    : []),
                ]}
                value={partyLabel}
                onValueChange={(val) => setPartyLabel(val)}
                minMenuWidth={220}
              />
            </div>
            <div>
              <label htmlFor="sr-date" className="block font-semibold mb-1">Date</label>
              <input id="sr-date" type="date" value={recordDate} onChange={(e) => setRecordDate(e.target.value)} className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl" required />
            </div>
            <div>
              <label htmlFor="sr-amt" className="block font-semibold mb-1">Amount (₹)</label>
              <input
                id="sr-amt"
                type="number"
                step="0.01"
                min={recordType === "NOTE" ? "0" : "0.01"}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl font-mono"
                required={recordType !== "NOTE"}
              />
            </div>
            <div>
              <label htmlFor="sr-meth" className="block font-semibold mb-1">Method</label>
              <AppDropdown<string>
                id="sr-meth"
                variant="simple"
                density="compact"
                ariaLabel="Method"
                options={INVESTOR_PAYMENT_METHOD_OPTIONS}
                value={paymentMethod}
                onValueChange={(val) => setPaymentMethod(val)}
                minMenuWidth={160}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div className="md:col-span-3">
              <label htmlFor="sr-notes" className="block font-semibold mb-1">Description / Notes</label>
              <input id="sr-notes" type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Initial capital contribution or monthly profit payout" className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl" required={recordType === "NOTE"} />
            </div>
            <button type="submit" disabled={saving} className="py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold cursor-pointer disabled:opacity-50">
              {saving ? "Saving..." : "Save Record"}
            </button>
          </div>
        </form>
      </SectionCard>

      {/* Simple Records Ledger */}
      <SectionCard
        title="Shop Records Ledger"
        description="Unified audit trail of capital, profit payouts, customer/supplier settlements & notes"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search records"
              placeholder="Search partner, notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            <AppDropdown<string>
              variant="simple"
              density="compact"
              ariaLabel="Filter records by type"
              options={RECORD_FILTER_TYPE_OPTIONS}
              value={typeFilter}
              onValueChange={(val) => setTypeFilter(val)}
              clearable
              clearValue="ALL"
              onClear={() => setTypeFilter("ALL")}
              minMenuWidth={195}
              triggerClassName="w-auto min-w-[155px]"
            />
          </div>
        }
      >
        <ShopInlineActionError message={deleteError} onDismiss={() => setDeleteError(null)} />
        {filteredRecords.length === 0 ? (
          <p className="text-xs text-[#66758A]">No records found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-left px-3 py-2">Type</th>
                  <th className="text-left px-3 py-2">Party / Partner</th>
                  <th className="text-left px-3 py-2">Method / Notes</th>
                  <th className="text-right px-3 py-2">Amount</th>
                  <th className="text-center px-3 py-2">Status</th>
                  <th className="text-right px-3 py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recordsPagination.pageItems.map((r) => (
                  <tr key={r.id} className={r.status === "CANCELLED" ? "opacity-55 bg-slate-50" : ""}>
                    <td className="px-3 py-2 font-mono">{r.record_date}</td>
                    <td className="px-3 py-2">
                      <StatusBadge status="info" label={r.record_type} />
                    </td>
                    <td className="px-3 py-2 font-medium">
                      {r.customer?.name || r.dealer?.name || r.party_label || "—"}
                    </td>
                    <td className="px-3 py-2">{r.payment_method || "CASH"}{r.notes ? ` • ${r.notes}` : ""}</td>
                    <td className="px-3 py-2 text-right font-mono font-bold">{formatINR(r.amount)}</td>
                    <td className="px-3 py-2 text-center">
                      <StatusBadge status={r.status === "ACTIVE" ? "success" : "danger"} label={r.status} />
                    </td>
                    <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                      {canWriteShop ? (
                        <>
                          {r.status === "ACTIVE" && (
                            <button type="button" onClick={() => setRecordToCancel(r)} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                              Cancel
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null)
                              setRecordToDelete(r)
                            }}
                            className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-400">Read-only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ShopPaginationBar
              page={recordsPagination.page}
              totalPages={recordsPagination.totalPages}
              totalItems={recordsPagination.totalItems}
              onPageChange={recordsPagination.setPage}
            />
          </div>
        )}
      </SectionCard>

      <ProfitBreakdownModal open={showBreakdown} onClose={() => setShowBreakdown(false)} summary={profitSummary} salesCount={bundle.sales.filter((s) => s.status === "COMPLETED").length} />

      <ConfirmDialog
        open={Boolean(recordToCancel)}
        onOpenChange={(open) => !open && setRecordToCancel(null)}
        title="Cancel Shop Record"
        description="Cancel this record? Cancelled entries are preserved for audit history and excluded from capital, payment, and profit totals."
        confirmLabel="Cancel Record"
        onConfirm={handleConfirmCancelRecord}
        isLoading={cancelling}
      />

      <ShopDeleteConfirmDialog
        open={Boolean(recordToDelete)}
        onOpenChange={(open) => !open && setRecordToDelete(null)}
        title="Delete Shop Record"
        isCancelled={recordToDelete?.status === "CANCELLED"}
        onConfirm={handleConfirmDeleteRecord}
        isLoading={deleteRecordMutation.isPending}
      />
    </div>
  )

  if (embedded) return content

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title="Partner 70/30 Summary & Simple Records"
        badge="Aaqib 70% • Umar Hameed 30%"
        description="Lightweight capital inflows, profit payouts, customer/supplier settlements & operational notes stored cleanly in shop_records."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadCSV("shop_profit_capital_report", buildShopReportCSV("SHOP_PROFIT_AND_CAPITAL", bundle), getShopLocalDate())}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Profit & Capital CSV
            </button>
            <button
              type="button"
              onClick={() => setShowBreakdown(true)}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              View Detailed Profit Breakdown
            </button>
          </div>
        }
      />
      <ShopSubNav />
      {content}
    </PageContainer>
  )
}
