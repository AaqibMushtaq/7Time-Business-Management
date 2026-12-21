import { X } from "lucide-react"
import { formatINR, type ShopProfitSummary } from "@/lib/shopAccounting"
import { StatusBadge } from "@/components/shared"
import type { ShopSaleTypeFilter } from "@/types/shop"

interface ProfitBreakdownModalProps {
  open: boolean
  onClose: () => void
  summary: ShopProfitSummary | null
  saleTypeFilter?: ShopSaleTypeFilter
  salesCount?: number
  periodStart?: string | null
  periodEnd?: string | null
}

export function ProfitBreakdownModal({
  open,
  onClose,
  summary,
  saleTypeFilter = "ALL",
  salesCount = 0,
  periodStart = null,
  periodEnd = null,
}: ProfitBreakdownModalProps) {
  if (!open || !summary) return null

  const isLoss = summary.netProfit < 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Shop Profit Breakdown"
        className="bg-white border border-[#D9E0E8] rounded-2xl shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#D9E0E8] bg-slate-50/70">
          <div>
            <h2 className="text-lg font-bold text-[#172B4D]">Shop Profit & 70/30 Partner Breakdown</h2>
            <p className="text-xs text-[#66758A]">
              View Filter: {saleTypeFilter} Sales
              {periodStart || periodEnd
                ? ` • Period ${periodStart || "..."} to ${periodEnd || "..."}`
                : " • All Dates"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Profit Breakdown"
            className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-600 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl border border-[#D9E0E8] bg-slate-50/50">
              <div className="text-[11px] font-semibold text-[#66758A]">Gross Sales Revenue</div>
              <div className="text-base font-bold text-[#172B4D] font-mono mt-0.5">
                {formatINR(summary.grossSalesRevenue)}
              </div>
              <div className="text-[10px] text-[#66758A] mt-0.5">{salesCount} completed sale(s)</div>
            </div>
            <div className="p-3 rounded-xl border border-[#D9E0E8] bg-slate-50/50">
              <div className="text-[11px] font-semibold text-[#66758A]">Cost of Goods Sold</div>
              <div className="text-base font-bold text-[#172B4D] font-mono mt-0.5">
                {formatINR(summary.totalCost)}
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[#D9E0E8] bg-blue-50/50">
              <div className="text-[11px] font-semibold text-blue-700">Gross Profit</div>
              <div className="text-base font-bold text-blue-900 font-mono mt-0.5">
                {formatINR(summary.grossProfit)}
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[#D9E0E8] bg-amber-50/50">
              <div className="text-[11px] font-semibold text-amber-800">Active Expenses</div>
              <div className="text-base font-bold text-amber-900 font-mono mt-0.5">
                {formatINR(summary.recognizedExpenses)}
              </div>
              <div className="text-[10px] text-amber-700 mt-0.5">
                Paid {formatINR(summary.paidExpenses)} • Unpaid {formatINR(summary.unpaidExpenses)}
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl border border-[#D9E0E8] bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[#66758A]">Net Profit (Gross Profit − Active Expenses)</div>
                <div className={`text-xl font-black font-mono ${isLoss ? "text-rose-600" : "text-emerald-700"}`}>
                  {formatINR(summary.netProfit)}
                </div>
              </div>
              {isLoss && (
                <StatusBadge status="danger" label={`Net Loss ${formatINR(Math.abs(summary.netProfit))} — No Payout`} />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
                <div className="text-xs font-bold text-emerald-900">Aaqib (70% Share)</div>
                <div className="text-lg font-bold font-mono text-emerald-800 mt-0.5">
                  {formatINR(summary.aaqibShare)}
                </div>
                <div className="text-xs text-emerald-700 mt-1 flex justify-between">
                  <span>Paid Out: {formatINR(summary.aaqibPaidOut)}</span>
                  <span className="font-semibold">Remaining: {formatINR(summary.aaqibRemaining)}</span>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-purple-50/60 border border-purple-200">
                <div className="text-xs font-bold text-purple-900">Umar Hameed (30% Share)</div>
                <div className="text-lg font-bold font-mono text-purple-800 mt-0.5">
                  {formatINR(summary.umarShare)}
                </div>
                <div className="text-xs text-purple-700 mt-1 flex justify-between">
                  <span>Paid Out: {formatINR(summary.umarPaidOut)}</span>
                  <span className="font-semibold">Remaining: {formatINR(summary.umarRemaining)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
