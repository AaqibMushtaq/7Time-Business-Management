import { Calendar, TrendingUp, Users, Wallet } from "lucide-react"
import { formatINR } from "@/lib/shopAccounting"
import type { ShopSalesPeriodSnapshot } from "@/services/shopService"
import type { ShopSaleTypeFilter } from "@/types/shop"

interface ShopSalesSummaryStripProps {
  snapshots: {
    thisMonth: ShopSalesPeriodSnapshot
    overall: ShopSalesPeriodSnapshot
  }
  saleTypeFilter?: ShopSaleTypeFilter
  onCardClick?: () => void
  customerOutstanding?: number
  unpaidBuyersCount?: number
  onClickOutstanding?: () => void
  hideProfit?: boolean
}

function getFilterBadgeSuffix(saleTypeFilter: ShopSaleTypeFilter): string {
  if (saleTypeFilter === "RETAIL") return " • Retail"
  if (saleTypeFilter === "WHOLESALE") return " • Wholesale"
  return ""
}

export function ShopSalesSummaryStrip({
  snapshots,
  saleTypeFilter = "ALL",
  onCardClick,
  customerOutstanding,
  unpaidBuyersCount = 0,
  onClickOutstanding,
  hideProfit = false,
}: ShopSalesSummaryStripProps) {
  const { thisMonth, overall } = snapshots
  const filterSuffix = getFilterBadgeSuffix(saleTypeFilter)
  const isMonthLoss = thisMonth.grossProfit < 0
  const isOverallLoss = overall.grossProfit < 0
  const showOutstandingCard = customerOutstanding !== undefined

  return (
    <div
      className={`grid gap-2.5 sm:gap-3 ${
        hideProfit ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 lg:grid-cols-4"
      }`}
    >
      {/* Card 1: Monthly Sales */}
      <div
        onClick={onCardClick}
        className={`rounded-2xl border border-blue-200/80 bg-gradient-to-br from-white to-blue-50/40 p-3 sm:p-3.5 shadow-2xs min-w-0 ${
          onCardClick ? "cursor-pointer hover:border-[#2563EB]/50 transition-colors" : ""
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] font-bold text-[#52627A] truncate">Total Sales of the Month</span>
          <Calendar className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
        </div>
        <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#2563EB] truncate mt-1">
          {formatINR(thisMonth.totalSales)}
        </div>
        <div className="text-[10px] sm:text-[11px] text-[#66758A] truncate mt-0.5 tabular-nums">
          {saleTypeFilter === "ALL"
            ? `Retail ${formatINR(thisMonth.retailSales)} • Wholesale ${formatINR(thisMonth.wholesaleSales)}`
            : `${thisMonth.salesCount} sale(s)${filterSuffix}`}
        </div>
      </div>

      {/* Card 2: Monthly Profit (hidden on counter billing screen) */}
      {!hideProfit && (
        <div
          onClick={onCardClick}
          className={`rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-white to-emerald-50/35 p-3 sm:p-3.5 shadow-2xs min-w-0 ${
            onCardClick ? "cursor-pointer hover:border-emerald-400 transition-colors" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-[#52627A] truncate">Monthly Profit</span>
            <Wallet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          </div>
          <div
            className={`text-lg sm:text-xl font-black font-mono tabular-nums truncate mt-1 ${
              isMonthLoss ? "text-rose-600" : "text-emerald-700"
            }`}
          >
            {formatINR(thisMonth.grossProfit)}
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#52627A] truncate mt-0.5">
            {thisMonth.marginPercent}% margin • Net {formatINR(thisMonth.netProfit)}
          </div>
        </div>
      )}

      {/* Card 3: Overall Sales */}
      <div
        onClick={onCardClick}
        className={`rounded-2xl border border-slate-200 bg-white p-3 sm:p-3.5 shadow-2xs min-w-0 ${
          onCardClick ? "cursor-pointer hover:border-[#2563EB]/50 transition-colors" : ""
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] font-bold text-[#52627A] truncate">Overall Sales</span>
          <TrendingUp className="w-3.5 h-3.5 text-[#172B4D] shrink-0" />
        </div>
        <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#172B4D] truncate mt-1">
          {formatINR(overall.totalSales)}
        </div>
        <div className="text-[10px] sm:text-[11px] text-[#52627A] truncate mt-0.5 tabular-nums">
          {hideProfit ? (
            saleTypeFilter === "ALL"
              ? `Retail ${formatINR(overall.retailSales)} • Wholesale ${formatINR(overall.wholesaleSales)}`
              : `${overall.salesCount} total sale(s)${filterSuffix}`
          ) : (
            <>
              {saleTypeFilter === "ALL"
                ? `Retail ${formatINR(overall.retailSales)} • Wholesale ${formatINR(overall.wholesaleSales)} • Profit `
                : `${overall.salesCount} total • Profit `}
              <span className={`font-mono font-bold ${isOverallLoss ? "text-rose-600" : "text-emerald-700"}`}>
                {formatINR(overall.grossProfit)}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Card 4: Customer Outstanding (on Sales) OR Overall Net Profit (on Overview) */}
      {showOutstandingCard ? (
        <div
          onClick={onClickOutstanding}
          className={`rounded-2xl border p-3 sm:p-3.5 shadow-2xs min-w-0 ${
            customerOutstanding > 0
              ? "border-amber-200 bg-gradient-to-br from-white to-amber-50/45"
              : "border-emerald-200 bg-gradient-to-br from-white to-emerald-50/30"
          } ${onClickOutstanding ? "cursor-pointer hover:border-amber-400 transition-colors" : ""}`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-[#52627A] truncate">Customer Outstanding</span>
            <Users className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          </div>
          <div
            className={`text-lg sm:text-xl font-black font-mono tabular-nums truncate mt-1 ${
              customerOutstanding > 0 ? "text-amber-700" : "text-emerald-700"
            }`}
          >
            {formatINR(customerOutstanding)}
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#52627A] truncate mt-0.5">
            {customerOutstanding > 0 ? `${unpaidBuyersCount} buyer(s) owe me` : "✓ All buyers settled"}
          </div>
        </div>
      ) : (
        <div
          onClick={onCardClick}
          className={`rounded-2xl border border-slate-200 bg-white p-3 sm:p-3.5 shadow-2xs min-w-0 ${
            onCardClick ? "cursor-pointer hover:border-emerald-400 transition-colors" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-[#52627A] truncate">Overall Profit</span>
            <Wallet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          </div>
          <div
            className={`text-lg sm:text-xl font-black font-mono tabular-nums truncate mt-1 ${
              isOverallLoss ? "text-rose-600" : "text-emerald-700"
            }`}
          >
            {formatINR(overall.grossProfit)}
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#52627A] truncate mt-0.5">
            {overall.marginPercent}% margin • Net {formatINR(overall.netProfit)}
          </div>
        </div>
      )}
    </div>
  )
}
