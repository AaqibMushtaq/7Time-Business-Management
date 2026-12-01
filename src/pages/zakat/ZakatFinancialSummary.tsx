import { useMemo } from "react"
import { calculateAssetBalances } from "@/lib/zakatFiqh"
import { toWealthEntry, type ZakatEvaluationOutput, type ZakatWealthEntryRow } from "@/types/zakat"
import { CurrencyDisplay, StatusBadge } from "@/components/shared"
import {
  Landmark,
  Banknote,
  Smartphone,
  Coins,
  Briefcase,
  TrendingUp,
  HandCoins,
  Layers,
  ShieldCheck,
  Receipt,
} from "lucide-react"

interface ZakatFinancialSummaryProps {
  evaluation?: ZakatEvaluationOutput | null
  entries?: ZakatWealthEntryRow[]
}

function getEligibilityBadge(evaluation?: ZakatEvaluationOutput | null): {
  status: "success" | "info" | "warning" | "neutral"
  label: string
} {
  if (!evaluation || evaluation.rateSourceStatus === "UNAVAILABLE" || evaluation.nisabValueInr === null) {
    return { status: "warning", label: "Rates Unavailable" }
  }
  if (evaluation.hawlStatus === "ZERO_RESET") {
    return { status: "warning", label: "Zero Reset (Exempt)" }
  }
  if (!evaluation.isNisabMet) {
    return { status: "neutral", label: "Below Nisab (Exempt)" }
  }
  if (evaluation.hawlStatus === "HAWL_COMPLETED_DUE") {
    return { status: "success", label: "Eligible · Hawl Completed" }
  }
  return { status: "info", label: "Meets Nisab · Hawl Active" }
}

export function ZakatFinancialSummary({ evaluation, entries = [] }: ZakatFinancialSummaryProps) {
  const balances = evaluation?.balances

  // Resolve liquid sub-category breakdown without double-counting:
  // Prefer authoritative engine sub-totals; if a partial test mock omits them, derive safely from entries.
  const liquidBreakdown = useMemo(() => {
    if (
      balances?.bankBalance !== undefined ||
      balances?.cashBalance !== undefined ||
      balances?.digitalWalletBalance !== undefined
    ) {
      return {
        bank: balances.bankBalance ?? 0,
        cash: balances.cashBalance ?? 0,
        digitalWallet: balances.digitalWalletBalance ?? 0,
      }
    }

    if (entries.length > 0) {
      try {
        const computed = calculateAssetBalances(entries.map(toWealthEntry))
        return {
          bank: computed.bankBalance ?? 0,
          cash: computed.cashBalance ?? 0,
          digitalWallet: computed.digitalWalletBalance ?? 0,
        }
      } catch {
        // Fallback below if malformed test entries exist
      }
    }

    return {
      bank: 0,
      cash: balances?.cashAndBank ?? 0,
      digitalWallet: 0,
    }
  }, [balances, entries])

  const assetRows = [
    {
      key: "bank",
      label: "Bank Balances",
      amount: liquidBreakdown.bank,
      icon: Landmark,
      iconClass: "text-blue-600 bg-blue-50",
    },
    {
      key: "cash",
      label: "Cash",
      amount: liquidBreakdown.cash,
      icon: Banknote,
      iconClass: "text-emerald-600 bg-emerald-50",
    },
    {
      key: "digital_wallet",
      label: "Digital Wallets",
      amount: liquidBreakdown.digitalWallet,
      icon: Smartphone,
      iconClass: "text-sky-600 bg-sky-50",
    },
    {
      key: "gold",
      label: "Gold",
      subtitle: `${(balances?.totalPureGoldGrams ?? 0).toFixed(2)}g pure (24k eq.)`,
      amount: balances?.goldValuation ?? 0,
      icon: Coins,
      iconClass: "text-amber-600 bg-amber-50",
    },
    {
      key: "silver",
      label: "Silver",
      subtitle: `${(balances?.totalPureSilverGrams ?? 0).toFixed(2)}g pure`,
      amount: balances?.silverValuation ?? 0,
      icon: Coins,
      iconClass: "text-slate-600 bg-slate-100",
    },
    {
      key: "business",
      label: "Business Inventory",
      amount: balances?.businessInventory ?? 0,
      icon: Briefcase,
      iconClass: "text-indigo-600 bg-indigo-50",
    },
    {
      key: "investments",
      label: "Investments",
      amount: balances?.investments ?? 0,
      icon: TrendingUp,
      iconClass: "text-violet-600 bg-violet-50",
    },
    {
      key: "receivables",
      label: "Strong Receivables",
      amount: balances?.strongReceivables ?? 0,
      icon: HandCoins,
      iconClass: "text-teal-600 bg-teal-50",
    },
    {
      key: "other",
      label: "Other Zakatable Assets",
      amount: balances?.otherEligibleAssets ?? 0,
      icon: Layers,
      iconClass: "text-slate-600 bg-slate-100",
    },
  ]

  const totalEligibleAssets = balances?.totalEligibleAssets ?? 0
  const deductibleLiabilities = balances?.deductibleLiabilities ?? 0
  const netEligibleWealth = balances?.netEligibleWealth ?? 0
  const nisabValueInr = evaluation?.nisabValueInr ?? null
  const estimatedZakatDue = evaluation?.estimatedZakatDue ?? 0
  const eligibility = getEligibilityBadge(evaluation)

  const excludedDoubtful = balances?.excludedDoubtfulReceivables ?? 0
  const nonDeductibleLiabilities = balances?.nonDeductibleLiabilities ?? 0

  return (
    <section
      aria-label="Zakat Financial Summary"
      data-testid="zakat-financial-summary"
      className="grid grid-cols-1 lg:grid-cols-12 gap-4"
    >
      {/* Left Panel: Category-wise Asset Summary */}
      <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Asset Summary</h2>
            <p className="text-[11px] text-slate-500">
              Aggregated category totals across your zakatable wealth entries
            </p>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
            9 Categories
          </span>
        </div>

        <div className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 flex-1">
          {assetRows.map((row) => {
            const Icon = row.icon
            return (
              <div
                key={row.key}
                data-testid={`zakat-category-${row.key}`}
                className="flex items-center justify-between sm:flex-col sm:items-start sm:justify-between gap-2 p-3 rounded-xl border border-slate-200/80 bg-slate-50/40"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${row.iconClass}`}>
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-700 truncate">{row.label}</div>
                    {row.subtitle && (
                      <div className="text-[10px] text-slate-400 truncate">{row.subtitle}</div>
                    )}
                  </div>
                </div>
                <div className="text-sm font-extrabold text-slate-900 shrink-0 sm:mt-1">
                  <CurrencyDisplay amount={row.amount} bold />
                </div>
              </div>
            )
          })}
        </div>

        <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between text-xs">
          <span className="font-bold text-slate-700">Subtotal (All Zakatable Assets)</span>
          <span className="text-sm font-black text-slate-900" data-testid="zakat-assets-subtotal">
            <CurrencyDisplay amount={totalEligibleAssets} bold />
          </span>
        </div>
      </div>

      {/* Right Panel: Overall Financial Summary */}
      <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden flex flex-col justify-between">
        <div>
          <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-blue-600 shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">Overall Summary</h2>
                <p className="text-[11px] text-slate-500">
                  Net zakatable position and obligation calculation
                </p>
              </div>
            </div>
          </div>

          <div className="p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-600 font-medium">Total Zakatable Assets</span>
              <span className="font-bold text-slate-900" data-testid="zakat-summary-total-assets">
                <CurrencyDisplay amount={totalEligibleAssets} bold />
              </span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-600 font-medium">Eligible Liabilities</span>
              <span className="font-bold text-rose-700" data-testid="zakat-summary-liabilities">
                {deductibleLiabilities > 0 ? "-" : ""}
                <CurrencyDisplay amount={deductibleLiabilities} variant={deductibleLiabilities > 0 ? "negative" : "default"} bold />
              </span>
            </div>

            <div className="flex items-center justify-between py-2 px-3 rounded-xl bg-blue-50/70 border border-blue-100">
              <span className="font-bold text-blue-950">Net Zakatable Wealth</span>
              <span className="text-sm font-black text-blue-700" data-testid="zakat-summary-net-wealth">
                <CurrencyDisplay amount={netEligibleWealth} variant="brand" bold />
              </span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <div>
                <span className="text-slate-600 font-medium block">Nisab Threshold</span>
                <span className="text-[10px] text-slate-400">
                  {evaluation?.nisabStandardUsed === "GOLD"
                    ? `Gold standard (${evaluation.nisabGramsUsed}g)`
                    : `Silver standard (${evaluation?.nisabGramsUsed ?? 612.36}g)`}
                </span>
              </div>
              <span className="font-bold text-slate-900" data-testid="zakat-summary-nisab">
                {nisabValueInr !== null ? <CurrencyDisplay amount={nisabValueInr} bold /> : "Awaiting Rates"}
              </span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 gap-2">
              <span className="text-slate-600 font-medium">Zakat Eligibility Status</span>
              <StatusBadge status={eligibility.status} label={eligibility.label} />
            </div>

            <div className="flex items-center justify-between py-2.5 px-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                <span className="font-bold text-emerald-950">Zakat Payable (2.5%)</span>
              </div>
              <span className="text-base font-black text-emerald-800" data-testid="zakat-summary-payable">
                <CurrencyDisplay amount={estimatedZakatDue} variant={estimatedZakatDue > 0 ? "positive" : "default"} bold />
              </span>
            </div>
          </div>
        </div>

        {(excludedDoubtful > 0 || nonDeductibleLiabilities > 0) && (
          <div className="px-5 py-2.5 border-t border-slate-100 bg-slate-50/60 text-[10px] text-slate-500">
            Excluded from Zakat base per Hanafi fiqh:{" "}
            {excludedDoubtful > 0 && (
              <span>
                Doubtful Receivables (<CurrencyDisplay amount={excludedDoubtful} variant="muted" />)
              </span>
            )}
            {excludedDoubtful > 0 && nonDeductibleLiabilities > 0 && " • "}
            {nonDeductibleLiabilities > 0 && (
              <span>
                Long-Term Debt (<CurrencyDisplay amount={nonDeductibleLiabilities} variant="muted" />)
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
