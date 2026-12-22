import { lazy, Suspense, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  AlertTriangle,
  IndianRupee,
  Package,
  PieChart,
  Receipt,
  ShoppingCart,
  Store,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react"
import {
  PageContainer,
  PageHeader,
  MetricCard,
  SectionCard,
  StatusBadge,
  LoadingState,
} from "@/components/shared"
import { ShopErrorState } from "./components/ShopErrorState"
import { useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopDashboardSummary,
  buildShopSalesBreakdownByDateAndMonth,
  formatShopMonthLabel,
} from "@/services/shopService"
import { buildShopBalanceStripSummary, formatINR, getShopLocalDate, roundINR } from "@/lib/shopAccounting"
import type { ShopDateRangePreset, ShopSaleTypeFilter } from "@/types/shop"
import { ShopSubNav } from "./components/ShopSubNav"
import { ShopBalanceSummaryCards } from "./components/ShopBalanceSummaryCards"
import { ShopSalesSummaryStrip } from "./components/ShopSalesSummaryStrip"
import { ShopSalesDateTable, ShopSalesMonthTable } from "./components/ShopSalesDateMonthTable"
import { ProfitBreakdownModal } from "./components/ProfitBreakdownModal"
import { AppDropdown } from "@/components/ui/AppDropdown"

const ShopChartsSection = lazy(() => import("./components/ShopChartsSection"))

const DATE_PRESETS: Array<{ value: ShopDateRangePreset; label: string }> = [
  { value: "TODAY", label: "Today" },
  { value: "YESTERDAY", label: "Yesterday" },
  { value: "THIS_WEEK", label: "This Week" },
  { value: "THIS_MONTH", label: "This Month" },
  { value: "PREVIOUS_MONTH", label: "Previous Month" },
  { value: "ALL", label: "All Time" },
  { value: "CUSTOM", label: "Custom" },
]

export default function ShopDashboardPage() {
  const navigate = useNavigate()
  const { data: bundle, isLoading, isError, error, canRetry, refetch } = useShopWorkspaceBundle()

  const [preset, setPreset] = useState<ShopDateRangePreset>("THIS_MONTH")
  const [selectedMonth, setSelectedMonth] = useState("")
  const [customStart, setCustomStart] = useState("")
  const [customEnd, setCustomEnd] = useState("")
  const [saleTypeFilter, setSaleTypeFilter] = useState<ShopSaleTypeFilter>("ALL")
  const [salesFeedMode, setSalesFeedMode] = useState<"FEED" | "BY_DATE" | "BY_MONTH">("FEED")
  const [showProfitModal, setShowProfitModal] = useState(false)

  const summary = useMemo(() => {
    if (!bundle) return null
    return buildShopDashboardSummary(bundle, {
      preset,
      customStart,
      customEnd,
      saleTypeFilter,
    })
  }, [bundle, preset, customStart, customEnd, saleTypeFilter])

  const salesBreakdown = useMemo(() => {
    if (!bundle) return null
    return buildShopSalesBreakdownByDateAndMonth(bundle, saleTypeFilter)
  }, [bundle, saleTypeFilter])

  const balanceStripSummary = useMemo(() => {
    if (!bundle) return null
    return buildShopBalanceStripSummary(bundle)
  }, [bundle])

  const applyMonthFilter = (monthKey: string) => {
    setSelectedMonth(monthKey)
    if (!monthKey) {
      setPreset("THIS_MONTH")
      setCustomStart("")
      setCustomEnd("")
      return
    }
    const [y, m] = monthKey.split("-").map(Number)
    const start = `${monthKey}-01`
    const end = getShopLocalDate(new Date(y, m, 0))
    setPreset("CUSTOM")
    setCustomStart(start)
    setCustomEnd(end)
  }

  if (isLoading) {
    return (
      <PageContainer>
        <LoadingState message="Loading Shop dashboard..." />
      </PageContainer>
    )
  }

  if (isError || !summary || !bundle) {
    return (
      <PageContainer>
        <ShopErrorState
          title="Unable to Load Shop Dashboard"
          error={error}
          capability="Shop Dashboard (Multi-Product Sales, Purchases, Inventory, Expenses & 70/30 Profit Summary)"
          onRetry={canRetry ? () => refetch() : undefined}
        />
      </PageContainer>
    )
  }

  const { kpis, profitSummary } = summary
  const isLoss = profitSummary.netProfit < 0

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title="Shop Management"
        badge="UNIFIED WORKFLOW"
        description="Lightweight multi-product Shop purchases, unified retail/wholesale sales, isolated Shop stock, expenses & 70/30 partner summary."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/shop/sales")}
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer shadow-xs"
            >
              + New Shop Sale
            </button>
            <button
              type="button"
              onClick={() => navigate("/shop/purchases")}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-[#172B4D] text-xs font-semibold cursor-pointer"
            >
              + Buy & Add Stock
            </button>
          </div>
        }
      />

      <ShopSubNav />

      {/* Date & Sale-Type Filters */}
      <div className="bg-white border border-[#D9E0E8] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Date range filter">
          {DATE_PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => {
                setSelectedMonth("")
                setPreset(p.value)
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                preset === p.value && !selectedMonth
                  ? "bg-[#172B4D] text-white border-[#172B4D]"
                  : "bg-slate-50 text-[#52627A] border-[#D9E0E8] hover:bg-slate-100"
              }`}
            >
              {p.label}
            </button>
          ))}
          <AppDropdown<string>
            variant="simple"
            density="compact"
            ariaLabel="Select month"
            placeholder="Pick Month..."
            options={[
              { value: "", label: "Pick Month..." },
              ...(salesBreakdown?.availableMonths || []).map((m) => ({
                value: m,
                label: formatShopMonthLabel(m),
              })),
            ]}
            value={selectedMonth}
            onValueChange={(val) => applyMonthFilter(val)}
            clearable
            clearValue=""
            onClear={() => applyMonthFilter("")}
            minMenuWidth={185}
            triggerClassName={`w-auto min-w-[135px] ${selectedMonth ? "border-[#172B4D] bg-slate-50" : "bg-slate-50"}`}
          />
          {preset === "CUSTOM" && (
            <div className="flex items-center gap-1.5 ml-1">
              <input
                type="date"
                aria-label="Start date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2 py-1 text-xs border border-[#D9E0E8] rounded-lg"
              />
              <span className="text-xs text-[#66758A]">to</span>
              <input
                type="date"
                aria-label="End date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2 py-1 text-xs border border-[#D9E0E8] rounded-lg"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5" role="group" aria-label="Sale type filter">
          {(["ALL", "RETAIL", "WHOLESALE"] as ShopSaleTypeFilter[]).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => setSaleTypeFilter(type)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                saleTypeFilter === type
                  ? "bg-[#2563EB] text-white border-[#2563EB]"
                  : "bg-white text-[#52627A] border-[#D9E0E8] hover:bg-slate-50"
              }`}
            >
              {type === "ALL" ? "All Sales" : type === "RETAIL" ? "Retail" : "Wholesale"}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Sales Reconciliation Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-[#66758A]">Retail Sales (Period)</div>
            <div className="text-base font-bold font-mono text-[#172B4D]">{formatINR(kpis.retailSales)}</div>
            <div className="text-[10px] text-[#66758A]">{kpis.retailSalesCount} sale(s)</div>
          </div>
          <StatusBadge status="neutral" label="RETAIL" />
        </div>
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-[#66758A]">Wholesale Sales (Period)</div>
            <div className="text-base font-bold font-mono text-[#172B4D]">{formatINR(kpis.wholesaleSales)}</div>
            <div className="text-[10px] text-[#66758A]">{kpis.wholesaleSalesCount} sale(s)</div>
          </div>
          <StatusBadge status="info" label="WHOLESALE" />
        </div>
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-[#66758A]">Combined Unfiltered (Retail + Wholesale)</div>
            <div className="text-base font-bold font-mono text-[#2563EB]">{formatINR(kpis.allSalesUnfilteredTotal)}</div>
            <div className="text-[10px] text-emerald-700 font-semibold">
              {kpis.allSalesEqualsRetailPlusWholesale ? "Reconciled: All = Retail + Wholesale" : "Check filter"}
            </div>
          </div>
          <StatusBadge status="success" label="UNIFIED" />
        </div>
      </div>

      {/* Month vs Overall Sales & Profit Summary */}
      <ShopSalesSummaryStrip
        snapshots={summary.salesSnapshots}
        saleTypeFilter={saleTypeFilter}
        onCardClick={() => navigate("/shop/sales")}
      />

      {/* Who Owes Whom Balance Summary Strip */}
      {balanceStripSummary && (
        <ShopBalanceSummaryCards
          summary={balanceStripSummary}
          context="OVERVIEW"
          onClickIOwe={() => navigate("/shop/buying-dealers?filter=owed")}
          onClickTheyOwe={() => navigate("/shop/resell-dealers?filter=owed")}
        />
      )}

      {/* Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <MetricCard
          title="Total Sales (Revenue)"
          value={formatINR(kpis.totalSales)}
          subtitle={`Paid at sale: ${formatINR(kpis.cashCollectedOnSales)}`}
          icon={ShoppingCart}
          variant="blue"
          onClick={() => navigate("/shop/sales")}
        />
        <MetricCard
          title="Total Purchases"
          value={formatINR(kpis.totalPurchases)}
          subtitle={`${summary.filteredPurchases.length} purchase(s) in period`}
          icon={Receipt}
          variant="indigo"
          onClick={() => navigate("/shop/purchases")}
        />
        <MetricCard
          title="Gross Profit"
          value={formatINR(kpis.grossProfit)}
          subtitle={`Cost of Goods: ${formatINR(profitSummary.totalCost)}`}
          icon={TrendingUp}
          variant="cyan"
          onClick={() => setShowProfitModal(true)}
        />
        <MetricCard
          title="Total Shop Expenses"
          value={formatINR(kpis.totalExpenses)}
          subtitle={`Unpaid accrued: ${formatINR(profitSummary.unpaidExpenses)}`}
          icon={Wallet}
          variant="amber"
          onClick={() => navigate("/shop/expenses")}
        />

        <MetricCard
          title="Net Distributable Profit"
          value={formatINR(kpis.netProfit)}
          subtitle={isLoss ? "Net Loss — Click breakdown" : "Gross Profit − Active Expenses"}
          icon={IndianRupee}
          variant={isLoss ? "red" : "green"}
          onClick={() => setShowProfitModal(true)}
        />
        <MetricCard
          title="Aaqib (70% Share)"
          value={formatINR(kpis.aaqibShare)}
          subtitle={`Paid Out: ${formatINR(profitSummary.aaqibPaidOut)} • Rem: ${formatINR(profitSummary.aaqibRemaining)}`}
          icon={PieChart}
          variant="green"
          onClick={() => setShowProfitModal(true)}
        />
        <MetricCard
          title="Umar Hameed (30% Share)"
          value={formatINR(kpis.umarShare)}
          subtitle={`Paid Out: ${formatINR(profitSummary.umarPaidOut)} • Rem: ${formatINR(profitSummary.umarRemaining)}`}
          icon={PieChart}
          variant="purple"
          onClick={() => setShowProfitModal(true)}
        />
        <MetricCard
          title="Net Partner Capital"
          value={formatINR(kpis.netCapital)}
          subtitle="Capital Inflow − Withdrawal (separate from profit)"
          icon={Store}
          variant="default"
          onClick={() => navigate("/shop/investors")}
        />

        <MetricCard
          title="Current Inventory Quantity"
          value={`${kpis.currentInventoryQuantity}`}
          subtitle={`${bundle.inventory.length} product(s) • ${summary.lowStockItems.length} low-stock alert(s)`}
          icon={Package}
          variant="default"
          onClick={() => navigate("/shop/inventory")}
        />
        <MetricCard
          title="Current Inventory Value"
          value={formatINR(kpis.currentInventoryValue)}
          subtitle="Isolated Shop cost valuation"
          icon={Package}
          variant="cyan"
          onClick={() => navigate("/shop/inventory")}
        />
        <MetricCard
          title="Supplier Payable"
          value={formatINR(kpis.supplierPayable)}
          subtitle="Outstanding owed on Shop purchases"
          icon={Receipt}
          variant={kpis.supplierPayable > 0 ? "amber" : "default"}
          onClick={() => navigate("/shop/buying-dealers")}
        />
        <MetricCard
          title="Customer Receivable"
          value={formatINR(kpis.customerReceivable)}
          subtitle="Unpaid Shop customer balances"
          icon={Users}
          variant={kpis.customerReceivable > 0 ? "red" : "default"}
          onClick={() => navigate("/shop/resell-dealers")}
        />
      </div>

      {/* Charts */}
      <Suspense
        fallback={
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="h-72 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
            <div className="h-72 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
          </div>
        }
      >
        <ShopChartsSection dailyTrends={summary.dailyTrends} monthlyTrends={summary.monthlyTrends} />
      </Suspense>

      {/* Best Sellers, Expense Breakdown & Low Stock */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <SectionCard title="Best-Selling Products" description="Product revenue, cost & margin">
          {summary.productBreakdown.length === 0 ? (
            <p className="text-xs text-[#66758A]">No product sales recorded in this period.</p>
          ) : (
            <div className="space-y-2">
              {summary.productBreakdown.slice(0, 6).map((p) => (
                <div key={p.productId} className="flex items-center justify-between text-xs border-b border-slate-100 pb-1.5">
                  <div>
                    <div className="font-semibold text-[#172B4D]">{p.productName}</div>
                    <div className="text-[11px] text-[#66758A]">
                      {p.quantitySold} {p.unit} • Cost {formatINR(p.cost)}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold text-[#172B4D]">{formatINR(p.revenue)}</div>
                    <div className="text-[11px] text-emerald-700">GP {formatINR(p.profit)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Expense Breakdown" description="Active expenses by category">
          {summary.expenseBreakdown.length === 0 ? (
            <p className="text-xs text-[#66758A]">No operating expenses in this period.</p>
          ) : (
            <div className="space-y-2">
              {summary.expenseBreakdown.map((item) => (
                <div key={item.category} className="flex items-center justify-between text-xs border-b border-slate-100 pb-1.5">
                  <span className="font-medium text-[#172B4D]">{item.category}</span>
                  <span className="font-mono font-bold text-[#172B4D]">{formatINR(item.total)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Stock Overview & Low-Stock Alerts" description="Shop stock levels & unit costs">
          {bundle.inventory.length === 0 ? (
            <p className="text-xs text-[#66758A]">No Shop inventory yet. Record a Purchase or set Stock in Inventory.</p>
          ) : (
            <div className="space-y-2">
              {summary.lowStockItems.length > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>{summary.lowStockItems.length} product(s) at or below reorder threshold.</span>
                </div>
              )}
              {bundle.inventory.slice(0, 6).map((inv) => {
                const isLow = inv.quantity_on_hand <= (inv.low_stock_threshold ?? 2)
                return (
                  <div key={inv.id} className="flex items-center justify-between text-xs border-b border-slate-100 pb-1.5">
                    <div>
                      <div className="font-semibold text-[#172B4D]">{inv.product?.name || "Product"}</div>
                      <div className="text-[11px] text-[#66758A]">Unit Cost {formatINR(inv.cost_price)}</div>
                    </div>
                    <div className="text-right">
                      <StatusBadge
                        status={inv.quantity_on_hand <= 0 ? "danger" : isLow ? "warning" : "success"}
                        label={`${inv.quantity_on_hand} ${inv.product?.unit || "pcs"}`}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </SectionCard>
      </div>

      {/* Recent Sales Feed & Date / Month Breakdown */}
      <SectionCard
        title={
          salesFeedMode === "BY_DATE"
            ? "Sales by Date"
            : salesFeedMode === "BY_MONTH"
            ? "Sales by Month"
            : "Recent Shop Sales"
        }
        description={
          salesFeedMode === "BY_DATE"
            ? "Daily sales count, revenue, cost, profit & balance due"
            : salesFeedMode === "BY_MONTH"
            ? "Month-by-month sales, gross profit, expenses & net profit"
            : "Latest unified Retail and Wholesale transactions"
        }
        action={
          <div className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-100 p-0.5" role="tablist" aria-label="Overview sales view">
            {(
              [
                { id: "FEED", label: "Recent Sales" },
                { id: "BY_DATE", label: "By Date" },
                { id: "BY_MONTH", label: "By Month" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={salesFeedMode === tab.id}
                onClick={() => setSalesFeedMode(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  salesFeedMode === tab.id ? "bg-white text-[#2563EB] shadow-2xs" : "text-[#52627A] hover:text-[#172B4D]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        }
      >
        {salesFeedMode === "BY_DATE" && salesBreakdown ? (
          <ShopSalesDateTable
            rows={salesBreakdown.byDate}
            onSelectDate={(date) => {
              setSelectedMonth("")
              setPreset("CUSTOM")
              setCustomStart(date)
              setCustomEnd(date)
              setSalesFeedMode("FEED")
            }}
          />
        ) : salesFeedMode === "BY_MONTH" && salesBreakdown ? (
          <ShopSalesMonthTable
            rows={salesBreakdown.byMonth}
            onSelectMonth={(month) => {
              applyMonthFilter(month)
              setSalesFeedMode("FEED")
            }}
          />
        ) : summary.filteredSales.length === 0 ? (
          <p className="text-xs text-[#66758A]">No sales found for this date/type filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-left px-3 py-2">Type</th>
                  <th className="text-left px-3 py-2">Customer</th>
                  <th className="text-left px-3 py-2">Items</th>
                  <th className="text-right px-3 py-2">Revenue</th>
                  <th className="text-right px-3 py-2">Cost</th>
                  <th className="text-right px-3 py-2">Profit</th>
                  <th className="text-center px-3 py-2">Payment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.filteredSales.slice(0, 8).map((s) => {
                  const profit = roundINR(Number(s.total_amount || 0) - Number(s.total_cost || 0))
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono">{s.sale_date}</td>
                      <td className="px-3 py-2">
                        <StatusBadge status={s.sale_type === "WHOLESALE" ? "info" : "neutral"} label={s.sale_type} />
                      </td>
                      <td className="px-3 py-2">{s.customer?.name || "Walk-in Customer"}</td>
                      <td className="px-3 py-2 text-[#52627A]">
                        {(s.items || []).map((i) => `${i.product?.name || "Item"} (${i.quantity})`).join(", ") || "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{formatINR(s.total_amount)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatINR(s.total_cost)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">{formatINR(profit)}</td>
                      <td className="px-3 py-2 text-center">
                        <StatusBadge
                          status={s.payment_status === "PAID" ? "success" : s.payment_status === "PARTIAL" ? "warning" : "danger"}
                          label={s.payment_status}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <ProfitBreakdownModal
        open={showProfitModal}
        onClose={() => setShowProfitModal(false)}
        summary={profitSummary}
        saleTypeFilter={saleTypeFilter}
        salesCount={summary.filteredSales.length}
        periodStart={summary.range.startDate}
        periodEnd={summary.range.endDate}
      />
    </PageContainer>
  )
}
