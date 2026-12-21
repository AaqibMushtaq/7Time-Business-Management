import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Scale } from "lucide-react"
import { formatINR, type ShopBalanceStripSummary } from "@/lib/shopAccounting"

export type ShopBalanceStripContext = "BUYING_DEALERS" | "RESELL_DEALERS" | "OVERVIEW"
export type ShopBalancePartyFilter = "ALL" | "OWED" | "SETTLED"

interface ShopBalanceSummaryCardsProps {
  summary: ShopBalanceStripSummary
  context: ShopBalanceStripContext
  activeFilter?: ShopBalancePartyFilter
  onClickIOwe?: () => void
  onClickTheyOwe?: () => void
  onClickContextCard?: () => void
}

/**
 * Reusable 4-card "Who Owes Whom" balance summary strip rendered across Buying Dealers,
 * Resell Dealers, and Shop Overview. Computed purely from Shop-isolated ledger state.
 */
export function ShopBalanceSummaryCards({
  summary,
  context,
  activeFilter,
  onClickIOwe,
  onClickTheyOwe,
  onClickContextCard,
}: ShopBalanceSummaryCardsProps) {
  const iOweActive = context === "BUYING_DEALERS" && activeFilter === "OWED"
  const theyOweActive = context === "RESELL_DEALERS" && activeFilter === "OWED"
  const settledActive =
    (context === "BUYING_DEALERS" || context === "RESELL_DEALERS") && activeFilter === "SETTLED"

  const netBadgeClass =
    summary.netStatus === "IN_YOUR_FAVOR"
      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : summary.netStatus === "YOU_OWE_NET"
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : "bg-slate-100 text-slate-700 border-slate-200"

  const netAmountClass =
    summary.netStatus === "IN_YOUR_FAVOR"
      ? "text-emerald-700"
      : summary.netStatus === "YOU_OWE_NET"
        ? "text-amber-800"
        : "text-[#172B4D]"

  return (
    <section aria-label="Who Owes Whom Balance Summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
      {/* 1. I OWE SUPPLIERS (Amber) */}
      <button
        type="button"
        onClick={onClickIOwe}
        aria-pressed={context === "BUYING_DEALERS" ? iOweActive : undefined}
        className={`text-left rounded-2xl border p-4 shadow-2xs transition-all cursor-pointer bg-gradient-to-br from-white to-amber-50/55 ${
          iOweActive
            ? "border-amber-500 ring-2 ring-amber-400/35"
            : "border-amber-200/90 hover:border-amber-400"
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900">
            I OWE SUPPLIERS
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-100/80 text-amber-900 border-amber-200">
            <ArrowUpRight className="w-3 h-3" />
            {summary.unpaidSuppliersCount} unpaid
          </span>
        </div>
        <div className="text-xl font-black font-mono text-amber-800 tracking-tight">
          {formatINR(summary.iOweTotal)}
        </div>
        <div className="mt-1.5 text-[11px] font-medium text-amber-900/80">
          {summary.unpaidSuppliersCount === 1
            ? "1 supplier with pending due"
            : `${summary.unpaidSuppliersCount} suppliers with pending due`}
          {" • "}
          <span className="underline">
            {context === "BUYING_DEALERS"
              ? iOweActive
                ? "Showing unpaid only"
                : "Filter I Owe"
              : "View suppliers"}
          </span>
        </div>
      </button>

      {/* 2. THEY OWE ME (Green) */}
      <button
        type="button"
        onClick={onClickTheyOwe}
        aria-pressed={context === "RESELL_DEALERS" ? theyOweActive : undefined}
        className={`text-left rounded-2xl border p-4 shadow-2xs transition-all cursor-pointer bg-gradient-to-br from-white to-emerald-50/55 ${
          theyOweActive
            ? "border-emerald-600 ring-2 ring-emerald-500/30"
            : "border-emerald-200/90 hover:border-emerald-400"
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
            THEY OWE ME
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-emerald-100/80 text-emerald-900 border-emerald-200">
            <ArrowDownLeft className="w-3 h-3" />
            {summary.unpaidBuyersCount} unpaid
          </span>
        </div>
        <div className="text-xl font-black font-mono text-emerald-700 tracking-tight">
          {formatINR(summary.theyOweTotal)}
        </div>
        <div className="mt-1.5 text-[11px] font-medium text-emerald-900/80">
          {summary.unpaidBuyersCount === 1
            ? "1 buyer with pending balance"
            : `${summary.unpaidBuyersCount} buyers with pending balance`}
          {" • "}
          <span className="underline">
            {context === "RESELL_DEALERS"
              ? theyOweActive
                ? "Showing unpaid only"
                : "Filter Owes Me"
              : "View buyers"}
          </span>
        </div>
      </button>

      {/* 3. NET POSITION (Blue) */}
      <div className="rounded-2xl border border-blue-200/90 bg-gradient-to-br from-white to-blue-50/55 p-4 shadow-2xs">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-[#172B4D]">
            <Scale className="w-3.5 h-3.5 text-[#2563EB]" />
            NET POSITION
          </span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${netBadgeClass}`}>
            {summary.netLabel}
          </span>
        </div>
        <div className={`text-xl font-black font-mono tracking-tight ${netAmountClass}`}>
          {formatINR(summary.netPosition)}
        </div>
        <div className="mt-1.5 text-[11px] font-medium text-[#52627A]">
          They owe {formatINR(summary.theyOweTotal)} − I owe {formatINR(summary.iOweTotal)}
        </div>
      </div>

      {/* 4. Contextual Card */}
      {context === "BUYING_DEALERS" && (
        <button
          type="button"
          onClick={onClickContextCard}
          aria-pressed={settledActive}
          className={`text-left rounded-2xl border p-4 shadow-2xs transition-all bg-gradient-to-br from-white to-slate-50/80 ${
            onClickContextCard ? "cursor-pointer hover:border-slate-400" : ""
          } ${settledActive ? "border-emerald-500 ring-2 ring-emerald-500/25" : "border-[#D9E0E8]"}`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#52627A]">
              PAID TO SUPPLIERS
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-xl font-black font-mono text-[#172B4D] tracking-tight">
            {formatINR(summary.paidToSuppliersTotal)}
          </div>
          <div className="mt-1.5 text-[11px] font-medium text-[#52627A]">
            {summary.activePurchaseBillsCount} {summary.activePurchaseBillsCount === 1 ? "bill" : "bills"}
            {" • "}
            {summary.settledSuppliersCount} settled
          </div>
        </button>
      )}

      {context === "RESELL_DEALERS" && (
        <button
          type="button"
          onClick={onClickContextCard}
          aria-pressed={settledActive}
          className={`text-left rounded-2xl border p-4 shadow-2xs transition-all bg-gradient-to-br from-white to-slate-50/80 ${
            onClickContextCard ? "cursor-pointer hover:border-slate-400" : ""
          } ${settledActive ? "border-emerald-500 ring-2 ring-emerald-500/25" : "border-[#D9E0E8]"}`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#52627A]">
              COLLECTED FROM BUYERS
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-xl font-black font-mono text-[#172B4D] tracking-tight">
            {formatINR(summary.collectedFromBuyersTotal)}
          </div>
          <div className="mt-1.5 text-[11px] font-medium text-[#52627A]">
            {summary.activeBuyerSalesCount} {summary.activeBuyerSalesCount === 1 ? "sale" : "sales"}
            {" • "}
            {summary.settledBuyersCount} settled
          </div>
        </button>
      )}

      {context === "OVERVIEW" && (
        <div className="rounded-2xl border border-[#D9E0E8] bg-gradient-to-br from-white to-slate-50/80 p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#52627A]">
              PAID &amp; COLLECTED
            </span>
            <CheckCircle2 className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="space-y-0.5">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-[#52627A] font-medium">Collected:</span>
              <span className="font-mono font-bold text-emerald-700">
                {formatINR(summary.collectedFromBuyersTotal)}
              </span>
            </div>
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-[#52627A] font-medium">Paid:</span>
              <span className="font-mono font-bold text-[#172B4D]">
                {formatINR(summary.paidToSuppliersTotal)}
              </span>
            </div>
          </div>
          <div className="mt-1.5 text-[11px] font-medium text-[#52627A]">
            {summary.settledSuppliersCount}/{summary.suppliersCount} suppliers • {summary.settledBuyersCount}/{summary.buyersCount} buyers settled
          </div>
        </div>
      )}
    </section>
  )
}
