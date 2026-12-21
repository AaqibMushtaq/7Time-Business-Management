import { Calendar, TrendingUp } from "lucide-react"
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
}: ShopSalesSummaryStripProps) {
  const { thisMonth, overall } = snapshots
  const filterSuffix = getFilterBadgeSuffix(saleTypeFilter)

  const cards = [
    {
      key: "this-month",
      title: `Total Sales of the Month${filterSuffix}`,
      badge: "This Month",
      icon: Calendar,
      snapshot: thisMonth,
      accentClass: "border-blue-200/80 bg-gradient-to-br from-white to-blue-50/40",
      badgeClass: "bg-blue-50 text-[#2563EB] border-blue-200",
      salesColor: "text-[#2563EB]",
    },
    {
      key: "overall",
      title: `Overall Sales${filterSuffix}`,
      badge: "All Time",
      icon: TrendingUp,
      snapshot: overall,
      accentClass: "border-emerald-200/80 bg-gradient-to-br from-white to-emerald-50/35",
      badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
      salesColor: "text-[#172B4D]",
    },
  ]

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      {cards.map((card) => {
        const Icon = card.icon
        const snap = card.snapshot
        const isGrossLoss = snap.grossProfit < 0
        const isNetLoss = snap.netProfit < 0

        return (
          <div
            key={card.key}
            onClick={onCardClick}
            className={`rounded-2xl border p-4 shadow-2xs transition-colors ${card.accentClass} ${
              onCardClick ? "cursor-pointer hover:border-[#2563EB]/50" : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="p-1.5 rounded-lg bg-white border border-[#D9E0E8] text-[#2563EB] shrink-0">
                  <Icon className="w-4 h-4" />
                </span>
                <span className="text-xs font-bold text-[#172B4D] truncate">{card.title}</span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border shrink-0 ${card.badgeClass}`}>
                {card.badge}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 items-end">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#66758A]">Total Sales</div>
                <div className={`text-xl font-bold font-mono truncate mt-0.5 ${card.salesColor}`}>
                  {formatINR(snap.totalSales)}
                </div>
                <div className="text-[11px] text-[#66758A] mt-0.5">
                  {snap.salesCount} sale(s) • Cost {formatINR(snap.totalCost)}
                </div>
              </div>

              <div className="min-w-0 bg-white/90 border border-[#E2E8F0] rounded-xl px-3 py-2 text-right">
                <div className="text-[11px] font-semibold text-[#66758A]">Sales Profit</div>
                <div
                  className={`text-base font-bold font-mono truncate mt-0.5 ${
                    isGrossLoss ? "text-rose-600" : "text-emerald-700"
                  }`}
                >
                  {formatINR(snap.grossProfit)}
                </div>
                <div
                  className={`text-[10px] font-semibold truncate mt-0.5 ${
                    isNetLoss ? "text-rose-600" : "text-[#52627A]"
                  }`}
                >
                  {`${snap.marginPercent}% margin • Net: ${formatINR(snap.netProfit)}`}
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
