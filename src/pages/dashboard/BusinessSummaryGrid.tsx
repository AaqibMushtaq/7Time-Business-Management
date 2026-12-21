import { memo, useMemo, type ReactNode } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  ChevronRight,
  FileText,
  Lock,
  Package,
  Receipt,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
} from "lucide-react"
import type { DashboardStatsResult } from "@/services/dashboard"
import type { ShopWorkspaceBundle } from "@/services/shopService"
import {
  buildExecutiveDashboardShopCardsSummary,
  formatINR,
  formatQuantityDisplay,
  roundINR,
} from "@/lib/shopAccounting"
import type { BusinessSummaryCardModel } from "./types"
import { BusinessSummaryCard } from "./BusinessSummaryCard"

interface BusinessSummaryGridProps {
  data: DashboardStatsResult
  shopBundle?: ShopWorkspaceBundle | null
  shopPeriodRange?: { startDate: string | null; endDate: string | null }
  showShopOverview?: boolean
  isShopLoading?: boolean
}

interface ShopCardShellProps {
  id: string
  ariaLabel: string
  href: string
  className?: string
  children: ReactNode
}

function ShopOverviewCardShell({
  id,
  ariaLabel,
  href,
  className = "",
  children,
}: ShopCardShellProps) {
  const navigate = useNavigate()

  const handleCardClick = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("a, button")) {
      return
    }
    navigate(href)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("a, button") && e.target !== e.currentTarget) {
      return
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      navigate(href)
    }
  }

  return (
    <section
      id={id}
      role="region"
      aria-label={ariaLabel}
      tabIndex={0}
      onClick={handleCardClick}
      onKeyDown={handleKeyDown}
      className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-card hover:shadow-card-hover transition-all duration-200 flex flex-col justify-between group min-w-0 cursor-pointer focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:outline-hidden motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.99] ${className}`}
    >
      {children}
    </section>
  )
}

export const BusinessSummaryGrid = memo(function BusinessSummaryGrid({
  data,
  shopBundle,
  shopPeriodRange = { startDate: null, endDate: null },
  showShopOverview = true,
  isShopLoading = false,
}: BusinessSummaryGridProps) {
  const shopSummary = useMemo(
    () => buildExecutiveDashboardShopCardsSummary(shopBundle, shopPeriodRange),
    [shopBundle, shopPeriodRange]
  )

  const legacyTotalDue = useMemo(() => {
    const legacyPayables = Math.max(
      0,
      Number(data.purchases?.totalPayable ?? data.purchases?.outstanding ?? 0)
    )
    const legacyReceivables = Math.max(
      0,
      Number(
        data.wholesale?.receivables ??
          (data.wholesale as { totalReceivable?: number })?.totalReceivable ??
          0
      )
    )
    return roundINR(legacyReceivables + legacyPayables)
  }, [data.purchases, data.wholesale])

  const deliveryAndPersonalCards: BusinessSummaryCardModel[] = useMemo(() => {
    // 1. General Delivery
    const deliveryCombined = data.generalDelivery?.combinedTotal ?? 0
    const deliveryExclNaeem = data.generalDelivery?.excludingNaeem ?? 0
    const deliveryFuel = data.generalDelivery?.fuel ?? 0
    const deliveryNet = data.generalDelivery?.net ?? 0

    // 2. NAEEM Delivery
    const naeemTotal = data.naeem?.total ?? 0
    const naeemReceived = data.naeem?.received ?? 0
    const naeemOutstanding = data.naeem?.outstanding ?? 0

    // 3. Personal Ledger
    const personalReceivables = data.personalLedger?.totalReceivables ?? 0
    const personalReceived = data.personalLedger?.totalReceived ?? 0
    const personalOutstanding = data.personalLedger?.outstanding ?? 0

    return [
      {
        id: "compact-card-general-delivery",
        ariaLabel: "General Delivery",
        title: "General Delivery",
        icon: Truck,
        iconColor: "text-sky-600",
        iconBg: "bg-sky-50",
        iconBorder: "border-sky-100",
        href: "/general-deliveries",
        viewDetailsTitle: "View delivery operations",
        primaryLabel: "Combined Delivery",
        primaryAmount: deliveryCombined,
        secondaryFigures: [
          {
            label: "Excl. NAEEM",
            amount: deliveryExclNaeem,
            variant: "neutral",
          },
          {
            label: "Fuel Expenses",
            amount: deliveryFuel,
            variant: "danger",
          },
        ],
        footerFigure: {
          label: "Net Contribution",
          amount: deliveryNet,
          variant: "positive",
        },
      },
      {
        id: "compact-card-naeem",
        ariaLabel: "NAEEM Delivery",
        title: "NAEEM Delivery",
        icon: FileText,
        iconColor: "text-indigo-600",
        iconBg: "bg-indigo-50",
        iconBorder: "border-indigo-100",
        href: "/naeem",
        viewDetailsTitle: "View NAEEM contract ledger",
        primaryLabel: "Total Delivery Amount",
        primaryAmount: naeemTotal,
        secondaryFigures: [
          {
            label: "Total Received",
            amount: naeemReceived,
            variant: "positive",
          },
          {
            label: "Outstanding Balance",
            amount: naeemOutstanding,
            variant: naeemOutstanding > 0 ? "warning" : "positive",
          },
        ],
      },
      {
        id: "compact-card-personal-ledger",
        ariaLabel: "Personal Ledger",
        title: "Personal Ledger",
        badge: {
          text: "Isolated",
          icon: Lock,
        },
        icon: Wallet,
        iconColor: "text-purple-700",
        iconBg: "bg-purple-50",
        iconBorder: "border-purple-100",
        href: "/local-customers",
        viewDetailsTitle: "View personal credit accounts",
        primaryLabel: "Personal Receivables",
        primaryAmount: personalReceivables,
        secondaryFigures: [
          {
            label: "Amount Received",
            amount: personalReceived,
            variant: "positive",
          },
          {
            label: "Outstanding Balances",
            amount: personalOutstanding,
            variant: personalOutstanding > 0 ? "warning" : "positive",
          },
        ],
      },
    ]
  }, [data])

  return (
    <div className="space-y-5">
      {/* Row 1: SHOP OVERVIEW (UNIFIED & ISOLATED) */}
      {showShopOverview && (
        <section aria-label="Shop Overview (Unified & Isolated)" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
              SHOP OVERVIEW (UNIFIED &amp; ISOLATED)
            </h2>
            {legacyTotalDue > 0 && (
              <Link
                to="/wholesale"
                className="text-xs font-semibold text-amber-700 hover:text-amber-800 hover:underline transition-colors"
              >
                Legacy Wholesale Archive ({formatINR(legacyTotalDue)} due) →
              </Link>
            )}
          </div>

          {isShopLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {[0, 1, 2, 3].map((slot) => (
                <div
                  key={slot}
                  className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-3 animate-pulse"
                >
                  <div className="h-4 w-28 bg-slate-100 rounded" />
                  <div className="h-7 w-36 bg-slate-200 rounded" />
                  <div className="h-3 w-full bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {/* 1. Shop Sales */}
              <ShopOverviewCardShell
                id="compact-card-shop-sales"
                ariaLabel="Shop Sales"
                href="/shop/sales"
                className="border-slate-200/90 hover:border-blue-200/90"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0 shadow-2xs group-hover:scale-105 transition-transform duration-200">
                        <ShoppingCart className="w-4 h-4" />
                      </div>
                      <h3 className="text-sm font-bold text-slate-800 group-hover:text-blue-600 tracking-tight truncate transition-colors">
                        Shop Sales
                      </h3>
                    </div>
                    <Link
                      to="/shop/sales"
                      onClick={(e) => e.stopPropagation()}
                      aria-label="Open Shop Sales"
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-0.5 shrink-0 py-1 px-1.5 -mr-1 rounded-lg hover:bg-blue-50/70"
                    >
                      <span>Open</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>

                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block leading-tight">
                    Total Shop Sales
                  </span>
                  <div className="text-xl sm:text-2xl font-bold font-mono tracking-tight text-slate-900 mt-1 tabular-nums truncate">
                    {formatINR(shopSummary.sales.totalSales)}
                  </div>
                </div>

                <div className="space-y-1.5 pt-3 mt-3 border-t border-slate-100 text-xs">
                  <div className="text-[11px] font-medium text-slate-600 truncate">
                    Retail: <span className="font-mono font-semibold text-slate-800">{formatINR(shopSummary.sales.retailSales)}</span>
                    {" • "}
                    Wholesale: <span className="font-mono font-semibold text-slate-800">{formatINR(shopSummary.sales.wholesaleSales)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-500">Net Profit</span>
                    <span
                      className={`font-bold font-mono tabular-nums ${
                        shopSummary.sales.netProfit < 0 ? "text-rose-700" : "text-emerald-700"
                      }`}
                    >
                      {formatINR(shopSummary.sales.netProfit)}
                    </span>
                  </div>
                </div>
              </ShopOverviewCardShell>

              {/* 2. Buying Dealers (I Owe) */}
              <ShopOverviewCardShell
                id="compact-card-shop-buying-dealers"
                ariaLabel="Buying Dealers (I Owe)"
                href={shopSummary.buyingDealers.href}
                className={
                  shopSummary.buyingDealers.iOweTotal > 0
                    ? "border-amber-200/90 hover:border-amber-400"
                    : "border-slate-200/90 hover:border-blue-200/90"
                }
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0 shadow-2xs group-hover:scale-105 transition-transform duration-200">
                        <Receipt className="w-4 h-4" />
                      </div>
                      <h3 className="text-sm font-bold text-slate-800 group-hover:text-blue-600 tracking-tight truncate transition-colors">
                        Buying Dealers (I Owe)
                      </h3>
                    </div>
                    <Link
                      to={shopSummary.buyingDealers.href}
                      onClick={(e) => e.stopPropagation()}
                      aria-label="Pay Buying Dealers"
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-0.5 shrink-0 py-1 px-1.5 -mr-1 rounded-lg hover:bg-blue-50/70"
                    >
                      <span>Pay</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>

                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block leading-tight">
                    I OWE SUPPLIERS
                  </span>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <div
                      className={`text-xl sm:text-2xl font-bold font-mono tracking-tight tabular-nums truncate ${
                        shopSummary.buyingDealers.iOweTotal > 0 ? "text-amber-800" : "text-slate-900"
                      }`}
                    >
                      {formatINR(shopSummary.buyingDealers.iOweTotal)}
                    </div>
                    {shopSummary.buyingDealers.iOweTotal === 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold shrink-0">
                        ✓ Settled
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 pt-3 mt-3 border-t border-slate-100 text-xs">
                  <div className="grid grid-cols-2 gap-x-3">
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-slate-500 block truncate">
                        Purchases
                      </span>
                      <div className="font-semibold font-mono text-slate-800 truncate tabular-nums">
                        {formatINR(shopSummary.buyingDealers.periodPurchases)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-slate-500 block truncate">
                        Paid
                      </span>
                      <div className="font-semibold font-mono text-emerald-700 truncate tabular-nums">
                        {formatINR(shopSummary.buyingDealers.periodPaid)}
                      </div>
                    </div>
                  </div>
                </div>
              </ShopOverviewCardShell>

              {/* 3. Resell Dealers (They Owe) */}
              <ShopOverviewCardShell
                id="compact-card-shop-resell-dealers"
                ariaLabel="Resell Dealers (They Owe)"
                href={shopSummary.resellDealers.href}
                className={
                  shopSummary.resellDealers.theyOweTotal > 0
                    ? "border-emerald-200/90 hover:border-emerald-400"
                    : "border-slate-200/90 hover:border-blue-200/90"
                }
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0 shadow-2xs group-hover:scale-105 transition-transform duration-200">
                        <Users className="w-4 h-4" />
                      </div>
                      <h3 className="text-sm font-bold text-slate-800 group-hover:text-blue-600 tracking-tight truncate transition-colors">
                        Resell Dealers (They Owe)
                      </h3>
                    </div>
                    <Link
                      to={shopSummary.resellDealers.href}
                      onClick={(e) => e.stopPropagation()}
                      aria-label="Collect from Resell Dealers"
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-0.5 shrink-0 py-1 px-1.5 -mr-1 rounded-lg hover:bg-blue-50/70"
                    >
                      <span>Collect</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>

                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block leading-tight">
                    THEY OWE ME
                  </span>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <div
                      className={`text-xl sm:text-2xl font-bold font-mono tracking-tight tabular-nums truncate ${
                        shopSummary.resellDealers.theyOweTotal > 0 ? "text-emerald-700" : "text-slate-900"
                      }`}
                    >
                      {formatINR(shopSummary.resellDealers.theyOweTotal)}
                    </div>
                    {shopSummary.resellDealers.theyOweTotal === 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold shrink-0">
                        ✓ Settled
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 pt-3 mt-3 border-t border-slate-100 text-xs">
                  <div className="grid grid-cols-2 gap-x-3">
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-slate-500 block truncate">
                        Collected
                      </span>
                      <div className="font-semibold font-mono text-emerald-700 truncate tabular-nums">
                        {formatINR(shopSummary.resellDealers.periodCollected)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-slate-500 block truncate">
                        Pending Buyers
                      </span>
                      <div className="font-semibold text-slate-800 truncate">
                        {shopSummary.resellDealers.unpaidBuyersCount}{" "}
                        {shopSummary.resellDealers.unpaidBuyersCount === 1
                          ? "unpaid buyer"
                          : "unpaid buyers"}
                      </div>
                    </div>
                  </div>
                </div>
              </ShopOverviewCardShell>

              {/* 4. Shop Inventory */}
              <ShopOverviewCardShell
                id="compact-card-shop-inventory"
                ariaLabel="Shop Inventory"
                href="/shop/inventory"
                className="border-slate-200/90 hover:border-blue-200/90"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0 shadow-2xs group-hover:scale-105 transition-transform duration-200">
                        <Package className="w-4 h-4" />
                      </div>
                      <h3 className="text-sm font-bold text-slate-800 group-hover:text-blue-600 tracking-tight truncate transition-colors">
                        Shop Inventory
                      </h3>
                    </div>
                    <Link
                      to="/shop/inventory"
                      onClick={(e) => e.stopPropagation()}
                      aria-label="Open Shop Inventory"
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-0.5 shrink-0 py-1 px-1.5 -mr-1 rounded-lg hover:bg-blue-50/70"
                    >
                      <span>Stock</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>

                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block leading-tight">
                    ISOLATED STOCK VALUE
                  </span>
                  <div className="text-xl sm:text-2xl font-bold font-mono tracking-tight text-slate-900 mt-1 tabular-nums truncate">
                    {formatINR(shopSummary.inventory.stockValue)}
                  </div>
                </div>

                <div className="space-y-1.5 pt-3 mt-3 border-t border-slate-100 text-xs">
                  <div className="text-[11px] font-medium text-slate-600 truncate">
                    <span className="font-mono font-semibold text-slate-800">
                      {formatQuantityDisplay(shopSummary.inventory.totalUnits)}
                    </span>{" "}
                    units •{" "}
                    <span className="font-mono font-semibold text-slate-800">
                      {shopSummary.inventory.skuCount}
                    </span>{" "}
                    SKUs
                  </div>
                  <div>
                    <span
                      className={
                        shopSummary.inventory.lowStockCount > 0
                          ? "inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold"
                          : "text-[11px] font-medium text-emerald-700"
                      }
                    >
                      {shopSummary.inventory.lowStockCount} low stock
                    </span>
                  </div>
                </div>
              </ShopOverviewCardShell>
            </div>
          )}
        </section>
      )}

      {/* Row 2: DELIVERIES & PERSONAL LEDGER (3 Equal Cards — Preserved As-Is) */}
      <section aria-label="Deliveries & Personal Ledger" className="space-y-2.5">
        <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
          DELIVERIES &amp; PERSONAL LEDGER
        </h2>
        <div
          className="dashboard-kpi-grid"
          role="region"
          aria-label="Deliveries and Personal Ledger Summary"
        >
          {deliveryAndPersonalCards.map((card) => (
            <BusinessSummaryCard key={card.id} card={card} />
          ))}
        </div>
      </section>
    </div>
  )
})
