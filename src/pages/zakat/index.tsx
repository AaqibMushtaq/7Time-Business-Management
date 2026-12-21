import { lazy, Suspense, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/components/auth/useAuth"
import {
  fetchWealthEntries,
  fetchUserSettings,
  fetchDailyMetalRates,
  fetchDailyMetalRatesMetadata,
  fetchIndianBullionRates,
  fetchSrinagarLocalRates,
  fetchHawlRecords,
  getValuationSourcePreference,
  setValuationSourcePreference,
  getActiveSrinagarLocalRate,
  getActiveSrinagarQuotesByMetal,
  getManualMetalRateOverride,
  clearManualMetalRateOverride,
  resolveActiveValuationRates,
  triggerRemoteRatesRefresh,
  evaluateLiveUserZakat,
  deleteOrdinaryEntry,
  deletePairedConversion,
} from "@/services/zakatService"
import { getEntryCurrentValuation } from "@/lib/zakatFiqh"
import { toWealthEntry, type ZakatWealthEntryRow, type ValuationSourceMode } from "@/types/zakat"
import {
  PageContainer,
  PageHeader,
  MetricCard,
  EmptyState,
  LoadingState,
  ErrorState,
  ConfirmDialog,
  StatusBadge,
  CurrencyDisplay,
} from "@/components/shared"
import { Button } from "@/components/ui/button"
import { AddEntryModal } from "./AddEntryModal"
import { TransferModal } from "./TransferModal"
import { SettingsModal } from "./SettingsModal"
import { ManualIbjaModal } from "./ManualIbjaModal"

const HistoricalRatesChart = lazy(() =>
  import("./HistoricalRatesChart").then((m) => ({ default: m.HistoricalRatesChart }))
)
import { SrinagarResaleModal } from "./SrinagarResaleModal"
import { ZakatFinancialSummary } from "./ZakatFinancialSummary"
import {
  Coins,
  Plus,
  ArrowRightLeft,
  Settings,
  RefreshCw,
  Scale,
  Calendar,
  CheckCircle2,
  Clock,
  Sparkles,
  Pencil,
  Trash2,
  AlertTriangle,
  MapPin,
} from "lucide-react"

export default function ZakatPage() {
  const { user } = useAuth()
  const userId = user?.id || ""
  const queryClient = useQueryClient()

  // Tab State
  const [activeTab, setActiveTab] = useState<"ledger" | "breakdown" | "hawl">("ledger")
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL")

  // Valuation Source State
  const [valuationMode, setValuationMode] = useState<ValuationSourceMode>(() => getValuationSourcePreference())
  const [activeSrinagarRateId, setActiveSrinagarRateId] = useState<string | null>(() => getActiveSrinagarLocalRate()?.id || null)

  // Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [entryToEdit, setEntryToEdit] = useState<ZakatWealthEntryRow | null>(null)
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false)
  const [conversionToEdit, setConversionToEdit] = useState<ZakatWealthEntryRow | null>(null)
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false)
  const [isManualIbjaModalOpen, setIsManualIbjaModalOpen] = useState(false)
  const [isSrinagarModalOpen, setIsSrinagarModalOpen] = useState(false)
  const [manualRateRevision, setManualRateRevision] = useState(0)

  // Deletion & Error States
  const [entryToDelete, setEntryToDelete] = useState<ZakatWealthEntryRow | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [rateRefreshError, setRateRefreshError] = useState<string | null>(null)

  // Queries
  const {
    data: entries = [],
    isLoading: entriesLoading,
    isError: entriesError,
    refetch: refetchEntries,
  } = useQuery({
    queryKey: ["zakat-entries", userId],
    queryFn: () => fetchWealthEntries(userId),
    enabled: Boolean(userId),
  })

  const { data: settings = null } = useQuery({
    queryKey: ["zakat-settings", userId],
    queryFn: () => fetchUserSettings(userId),
    enabled: Boolean(userId),
  })

  const {
    data: rates,
    isLoading: ratesLoading,
    refetch: refetchRates,
  } = useQuery({
    queryKey: ["zakat-rates"],
    queryFn: () => fetchDailyMetalRates(),
  })

  const { data: ratesMetadata = null } = useQuery({
    queryKey: ["zakat-rates-metadata"],
    queryFn: async () => {
      try {
        return typeof fetchDailyMetalRatesMetadata === "function"
          ? await fetchDailyMetalRatesMetadata()
          : null
      } catch {
        return null
      }
    },
  })

  const {
    data: indianRates,
  } = useQuery({
    queryKey: ["zakat-indian-rates"],
    queryFn: () => fetchIndianBullionRates(),
    staleTime: 5 * 60 * 1000,
  })

  const {
    data: srinagarQuotes = [],
  } = useQuery({
    queryKey: ["srinagar-rates"],
    queryFn: () => fetchSrinagarLocalRates(),
  })

  const {
    data: hawlRecords = [],
  } = useQuery({
    queryKey: ["zakat-hawl-records", userId],
    queryFn: async () => {
      try {
        return await fetchHawlRecords(userId)
      } catch {
        return []
      }
    },
    enabled: Boolean(userId),
  })

  const {
    data: evaluation,
    isLoading: evalLoading,
    isError: evalError,
    refetch: refetchEval,
  } = useQuery({
    queryKey: [
      "zakat-evaluation",
      userId,
      valuationMode,
      activeSrinagarRateId,
      manualRateRevision,
      entries.length,
      settings?.updated_at ?? null,
      rates?.goldRate ?? null,
      rates?.silverRate ?? null,
      indianRates?.retrieved_at ?? null,
    ],
    queryFn: () =>
      evaluateLiveUserZakat(userId, undefined, valuationMode, activeSrinagarRateId || undefined, {
        entries,
        settings,
        dailyRates: rates,
        dailyMetadata: ratesMetadata,
        indianRates,
      }),
    enabled: Boolean(userId) && !entriesLoading && !ratesLoading,
    placeholderData: (prev) => prev,
  })

  const handleValuationModeChange = (mode: ValuationSourceMode) => {
    setValuationMode(mode)
    setValuationSourcePreference(mode)
    queryClient.invalidateQueries({ queryKey: ["zakat-evaluation"] })
  }

  // Delete Mutations
  const deleteMutation = useMutation({
    mutationFn: async (entry: ZakatWealthEntryRow) => {
      if (entry.entry_type === "CONVERSION") {
        await deletePairedConversion(entry.id)
      } else {
        await deleteOrdinaryEntry(entry.id)
      }
    },
    onSuccess: () => {
      setDeleteError(null)
      queryClient.invalidateQueries({ queryKey: ["zakat-entries"] })
      queryClient.invalidateQueries({ queryKey: ["zakat-evaluation"] })
      setEntryToDelete(null)
    },
    onError: (err: Error) => {
      setDeleteError(err.message || "Failed to delete wealth entry.")
    },
  })

  // Refresh Spot Rates Mutation (triggers Edge Function, then updates query cache)
  const refreshRatesMutation = useMutation({
    mutationFn: async () => {
      setRateRefreshError(null)
      const ok = await triggerRemoteRatesRefresh()
      const [stdRates, ibjaData] = await Promise.all([
        fetchDailyMetalRates(),
        fetchIndianBullionRates(),
      ])
      if (!ok && !ibjaData) {
        throw new Error("Benchmark rate service unavailable. You can use Manual IBJA or Local Resale quotes.")
      }
      return { stdRates, ibjaData }
    },
    onSuccess: ({ stdRates, ibjaData }) => {
      setRateRefreshError(null)
      queryClient.setQueryData(["zakat-rates"], stdRates)
      queryClient.setQueryData(["zakat-indian-rates"], ibjaData)
      queryClient.invalidateQueries({ queryKey: ["zakat-rates-metadata"] })
      queryClient.invalidateQueries({ queryKey: ["zakat-evaluation"] })
      queryClient.invalidateQueries({ queryKey: ["zakat-historical-rates"] })
    },
    onError: (err: Error) => {
      setRateRefreshError(err.message || "Failed to refresh benchmark rates.")
    },
  })

  // Filter entries
  const filteredEntries = entries.filter((e) => {
    if (categoryFilter === "ALL") return true
    return e.category === categoryFilter
  })

  if (entriesLoading || evalLoading) {
    return (
      <PageContainer>
        <LoadingState message="Loading Zakat ledger and live calculations..." />
      </PageContainer>
    )
  }

  if (entriesError || evalError) {
    return (
      <PageContainer>
        <ErrorState
          title="Failed to Load Zakat Tracker"
          message="Could not load your wealth ledger or precious metal rates from the database."
          onRetry={() => {
            refetchEntries()
            refetchRates()
            refetchEval()
          }}
        />
      </PageContainer>
    )
  }

  const balances = evaluation?.balances
  const isNisabMet = evaluation?.isNisabMet ?? false
  const hawlStatus = evaluation?.hawlStatus ?? "BELOW_NISAB"
  const rateStatus = evaluation?.rateSourceStatus ?? "UNAVAILABLE"

  const manualOverride =
    valuationMode === "IBJA_MANUAL" ? getManualMetalRateOverride() : null
  const activeSrinagarByMetal =
    valuationMode === "SRINAGAR_LOCAL"
      ? getActiveSrinagarQuotesByMetal(activeSrinagarRateId)
      : { gold: null, silver: null }

  const activeRates = resolveActiveValuationRates({
    valuationSource: valuationMode,
    dailyRates: rates,
    dailyMetadata: ratesMetadata,
    indianRates,
    manualOverride,
    srinagarGoldQuote: activeSrinagarByMetal.gold,
    srinagarSilverQuote: activeSrinagarByMetal.silver,
  })

  const entryBalanceRates = {
    goldRateInrPerGram: activeRates.gold24k,
    silverRateInrPerGram: activeRates.silver999,
    goldPurityRates: activeRates.gold24k
      ? {
          rate24k: activeRates.gold24k,
          rate22k: activeRates.gold22k,
          rate18k: activeRates.gold18k,
          rate14k: activeRates.gold14k,
        }
      : null,
  }

  const entryIdsWithCorrections = new Set(
    entries
      .map((e) => e.correction_of_entry_id)
      .filter((id): id is string => Boolean(id))
  )

  const linkedConversionRow =
    conversionToEdit?.linked_entry_id
      ? entries.find((e) => e.id === conversionToEdit.linked_entry_id) ?? null
      : null

  const handleOpenEditEntry = (row: ZakatWealthEntryRow) => {
    if (row.entry_type === "CONVERSION") {
      setConversionToEdit(row)
      setIsTransferModalOpen(true)
    } else {
      setEntryToEdit(row)
      setIsAddModalOpen(true)
    }
  }

  return (
    <PageContainer>
      {/* 1. Page Header */}
      <PageHeader
        title="Zakat Tracker"
        description="Classical Hanafi wealth ledger, automatic precious metal revaluation, and lunar Hawl anniversary tracking."
        badge={{ label: "Hanafi Fiqh Engine", variant: "brand" }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsSettingsModalOpen(true)}
              className="text-xs h-9 cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5 mr-1.5 text-slate-500" />
              Settings
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setConversionToEdit(null)
                setIsTransferModalOpen(true)
              }}
              className="text-xs h-9 cursor-pointer"
            >
              <ArrowRightLeft className="h-3.5 w-3.5 mr-1.5 text-purple-600" />
              Transfer / Convert
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEntryToEdit(null)
                setIsAddModalOpen(true)
              }}
              className="text-xs h-9 bg-blue-600 hover:bg-blue-700 text-white cursor-pointer shadow-xs"
            >
              <Plus className="h-3.5 w-3.5 mr-1.5" />
              Add Wealth Entry
            </Button>
          </div>
        }
      />

      {/* 2. Precious Metals Benchmark & Valuation Source Selector */}
      <div className="space-y-3">
        {/* Top Controls: Valuation Mode Selector and Refresh */}
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 px-1">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700">Valuation Source:</span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => handleValuationModeChange("IBJA_BENCHMARK")}
                  className={`px-2.5 py-1 font-semibold rounded-md transition-all cursor-pointer ${
                    valuationMode === "IBJA_BENCHMARK"
                      ? "bg-white text-blue-700 shadow-2xs font-bold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  data-testid="val-source-ibja-benchmark"
                >
                  🇮🇳 IBJA National Benchmark
                </button>
                <button
                  type="button"
                  onClick={() => handleValuationModeChange("SRINAGAR_LOCAL")}
                  className={`px-2.5 py-1 font-semibold rounded-md transition-all cursor-pointer ${
                    valuationMode === "SRINAGAR_LOCAL"
                      ? "bg-white text-purple-700 shadow-2xs font-bold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  data-testid="val-source-srinagar-local"
                >
                  📍 Srinagar Local Resale
                </button>
                <button
                  type="button"
                  onClick={() => handleValuationModeChange("IBJA_MANUAL")}
                  className={`px-2.5 py-1 font-semibold rounded-md transition-all cursor-pointer ${
                    valuationMode === "IBJA_MANUAL"
                      ? "bg-white text-amber-700 shadow-2xs font-bold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  data-testid="val-source-ibja-manual"
                >
                  ✍ Manual IBJA Entry
                </button>
              </div>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  rateStatus === "LIVE"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : rateStatus === "MANUAL"
                    ? "bg-amber-50 text-amber-800 border-amber-200"
                    : rateStatus === "STALE"
                    ? "bg-amber-50 text-amber-700 border-amber-200"
                    : "bg-rose-50 text-rose-700 border-rose-200"
                }`}
              >
                {rateStatus === "LIVE"
                  ? "● LIVE RATES"
                  : rateStatus === "MANUAL"
                  ? "✍ MANUAL RATES"
                  : rateStatus === "STALE"
                  ? "⚠ STALE RATES"
                  : "✕ RATES UNAVAILABLE"}
              </span>
              {activeRates.effectiveDate && (
                <span className="text-[10px] text-slate-500 font-medium">
                  INR • Effective {activeRates.effectiveDate}
                  {activeRates.updatedAt ? ` (${new Date(activeRates.updatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })})` : ""}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              {valuationMode === "IBJA_BENCHMARK"
                ? "Official India Bullion and Jewellers Association (IBJA) domestic benchmarks via TrackLivePrice • Standardized in INR per gram"
                : valuationMode === "SRINAGAR_LOCAL"
                ? "Local Kashmir Sarafa buy-back/scrap quotes (excluding making charges and jewel markup)"
                : "Manually recorded INR market/resale rates (clearly separated from automated benchmark feeds)"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {valuationMode === "SRINAGAR_LOCAL" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsSrinagarModalOpen(true)}
                className="text-xs h-8 cursor-pointer text-purple-700 border-purple-200 hover:bg-purple-50"
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Srinagar Quote
              </Button>
            )}
            {valuationMode === "IBJA_MANUAL" && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsManualIbjaModalOpen(true)}
                  className="text-xs h-8 cursor-pointer text-amber-800 border-amber-200 hover:bg-amber-50"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Enter IBJA Rate
                </Button>
                {manualOverride && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      clearManualMetalRateOverride()
                      setManualRateRevision((r) => r + 1)
                      handleValuationModeChange("IBJA_BENCHMARK")
                    }}
                    className="text-xs h-8 cursor-pointer text-slate-600"
                  >
                    Use Benchmark
                  </Button>
                )}
              </>
            )}
            {valuationMode === "IBJA_BENCHMARK" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsManualIbjaModalOpen(true)}
                className="text-xs h-8 cursor-pointer text-slate-700"
              >
                <Pencil className="h-3 w-3 mr-1" />
                Edit Manual Rates
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => refreshRatesMutation.mutate()}
              disabled={ratesLoading || refreshRatesMutation.isPending}
              className="text-xs h-8 cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 mr-1.5 ${
                  ratesLoading || refreshRatesMutation.isPending ? "animate-spin" : ""
                }`}
              />
              {refreshRatesMutation.isPending ? "Fetching..." : "Refresh Benchmark Rates"}
            </Button>
          </div>
        </div>

        {/* Stale Rate Banner */}
        {rateStatus === "STALE" && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                <strong>Domestic Benchmark Rates are Stale:</strong> Market feed has not published today&apos;s session yet. Using most recent recorded close.
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsManualIbjaModalOpen(true)}
              className="text-xs h-7 border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer shrink-0"
            >
              Verify & Enter from ibjarates.com
            </Button>
          </div>
        )}

        {rateRefreshError && (
          <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3 text-xs text-rose-800">
            <span>{rateRefreshError}</span>
            <button
              type="button"
              onClick={() => setRateRefreshError(null)}
              className="font-semibold hover:underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Srinagar Quote Banner when active */}
        {valuationMode === "SRINAGAR_LOCAL" && (activeSrinagarByMetal.gold || activeSrinagarByMetal.silver) && (
          <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-purple-900">
            <div className="flex items-start gap-2">
              <MapPin className="h-4 w-4 text-purple-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {activeSrinagarByMetal.gold && (
                  <div>
                    Active Gold Quote: <strong>{activeSrinagarByMetal.gold.jewellerName}</strong> ({activeSrinagarByMetal.gold.purity}) @{" "}
                    <strong>₹{activeSrinagarByMetal.gold.buyBackRate.toLocaleString("en-IN")}/g</strong> • Verified: {activeSrinagarByMetal.gold.verifiedAt}
                  </div>
                )}
                {activeSrinagarByMetal.silver && (
                  <div>
                    Active Silver Quote: <strong>{activeSrinagarByMetal.silver.jewellerName}</strong> ({activeSrinagarByMetal.silver.purity}) @{" "}
                    <strong>₹{activeSrinagarByMetal.silver.buyBackRate.toLocaleString("en-IN")}/g</strong> • Verified: {activeSrinagarByMetal.silver.verifiedAt}
                  </div>
                )}
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsSrinagarModalOpen(true)}
              className="text-xs h-7 border-purple-300 text-purple-900 hover:bg-purple-100 cursor-pointer shrink-0"
            >
              Change Quote{srinagarQuotes.length > 0 ? ` (${srinagarQuotes.length})` : ""}
            </Button>
          </div>
        )}

        {/* Live Metal Price Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Gold 24k Active Rate Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs flex flex-col justify-between relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" />
                <span className="text-xs font-bold text-slate-800">Gold Bullion (24k)</span>
                <span className="text-[10px] font-bold text-slate-500 uppercase">
                  · {activeRates.goldStatus}
                </span>
              </div>
              <span className="text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full truncate max-w-[190px]">
                {activeRates.goldStatus === "MANUAL"
                  ? activeRates.goldSourceLabel
                  : indianRates?.gold?.session
                  ? `IBJA ${indianRates.gold.session} Session`
                  : "Pure 999"}
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 tracking-tight" data-testid="active-gold-rate">
                {activeRates.gold24k ? `₹${activeRates.gold24k.toLocaleString("en-IN")}/g` : "Pending fetch"}
              </span>
              <span className="text-xs text-slate-500 font-medium">
                Gold 24k (₹{(activeRates.gold24k ? activeRates.gold24k * 10 : 0).toLocaleString("en-IN")}/10g)
              </span>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 flex-wrap gap-2">
              <span>
                22k (916):{" "}
                <strong className="text-slate-700 font-semibold">
                  {activeRates.gold22k ? `₹${Math.round(activeRates.gold22k).toLocaleString("en-IN")}/g` : "—"}
                </strong>
                {" • "}
                18k (750):{" "}
                <strong className="text-slate-700 font-semibold">
                  {activeRates.gold18k ? `₹${Math.round(activeRates.gold18k).toLocaleString("en-IN")}/g` : "—"}
                </strong>
              </span>
              <span className="text-slate-400 text-[10px]">
                Nisab (87.48g):{" "}
                <strong className="text-slate-600">
                  {activeRates.gold24k ? `₹${Math.round(activeRates.gold24k * 87.48).toLocaleString("en-IN")}` : "—"}
                </strong>
              </span>
            </div>
          </div>

          {/* Silver Active Rate Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs flex flex-col justify-between relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
                <span className="text-xs font-bold text-slate-800">Silver Bullion (Pure)</span>
                <span className="text-[10px] font-bold text-slate-500 uppercase">
                  · {activeRates.silverStatus}
                </span>
              </div>
              <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full truncate max-w-[190px]">
                {activeRates.silverStatus === "MANUAL"
                  ? activeRates.silverSourceLabel
                  : indianRates?.silver?.session
                  ? `IBJA ${indianRates.silver.session} Session`
                  : "Fine 999"}
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 tracking-tight" data-testid="active-silver-rate">
                {activeRates.silver999 ? `₹${activeRates.silver999.toLocaleString("en-IN")}/g` : "Pending fetch"}
              </span>
              <span className="text-xs text-slate-500 font-medium">
                Pure Silver (₹{(activeRates.silver999 ? activeRates.silver999 * 1000 : 0).toLocaleString("en-IN")}/kg)
              </span>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 flex-wrap gap-2">
              <span>
                Standard: <strong className="text-slate-700 font-semibold">Primary Hanafi Nisab Standard</strong>
              </span>
              <span className="text-slate-400 text-[10px]">
                Nisab (612.36g):{" "}
                <strong className="text-slate-600">
                  {activeRates.silver999 ? `₹${Math.round(activeRates.silver999 * 612.36).toLocaleString("en-IN")}` : "—"}
                </strong>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 2b. Precious Metal Rate History Chart */}
      <Suspense fallback={<div className="h-[340px] rounded-xl border border-slate-200 bg-white animate-pulse" />}>
        <HistoricalRatesChart />
      </Suspense>

      {/* 3. Core Metric Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          title="Net Eligible Wealth"
          value={<CurrencyDisplay amount={balances?.netEligibleWealth ?? 0} />}
          subtitle={`Total Assets: ₹${(balances?.totalEligibleAssets ?? 0).toLocaleString("en-IN")} | Debts: ₹${(balances?.deductibleLiabilities ?? 0).toLocaleString("en-IN")}`}
          icon={Coins}
          variant="blue"
        />

        <MetricCard
          title={`Nisab Threshold (${evaluation?.nisabStandardUsed || "SILVER"})`}
          value={
            evaluation?.nisabValueInr
              ? `₹${Math.round(evaluation.nisabValueInr).toLocaleString("en-IN")}`
              : "Awaiting Rates"
          }
          subtitle={
            <div className="space-y-0.5">
              {isNisabMet ? (
                <span className="text-emerald-700 font-semibold flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 inline" /> Nisab threshold satisfied
                </span>
              ) : (
                <span className="text-slate-500 font-medium">
                  ₹{Math.abs(Math.round(evaluation?.amountAboveOrBelowNisab ?? 0)).toLocaleString("en-IN")} below threshold
                </span>
              )}
              {evaluation?.valuationSourceDescription && (
                <span className="text-[10px] text-slate-400 block truncate">
                  Basis: {evaluation.valuationSourceDescription}
                </span>
              )}
            </div>
          }
          icon={Scale}
          variant={isNisabMet ? "green" : "default"}
        />

        <MetricCard
          title="Hawl Status"
          value={
            hawlStatus === "HAWL_COMPLETED_DUE"
              ? "ANNIVERSARY REACHED"
              : hawlStatus === "HAWL_COMPLETED_EXEMPT"
              ? "EXEMPT (BELOW NISAB)"
              : hawlStatus === "HAWL_IN_PROGRESS" || hawlStatus === "PROVISIONAL_TRACKING"
              ? `${evaluation?.daysRemainingInHawl ?? 0} Days Left`
              : hawlStatus === "ZERO_RESET"
              ? "ZERO RESET"
              : hawlStatus === "INSUFFICIENT_DATA"
              ? "AWAITING HAWL DATA"
              : "BELOW NISAB"
          }
          subtitle={
            evaluation?.hawlAnniversaryDate
              ? `Anniversary: ${evaluation.hawlAnniversaryDate} (${evaluation.hijriAnniversaryDate?.formatted || ""})${hawlStatus === "PROVISIONAL_TRACKING" ? " · Provisional" : ""}`
              : "No active lunar year established"
          }
          icon={Calendar}
          variant={
            hawlStatus === "HAWL_COMPLETED_DUE"
              ? "green"
              : hawlStatus === "HAWL_IN_PROGRESS" || hawlStatus === "PROVISIONAL_TRACKING"
              ? "cyan"
              : "default"
          }
        />

        <MetricCard
          title="Estimated Zakat Due (2.5%)"
          value={<CurrencyDisplay amount={evaluation?.estimatedZakatDue ?? 0} />}
          subtitle={
            hawlStatus === "HAWL_COMPLETED_DUE"
              ? "Zakat is obligatory now (Hawl completed)"
              : isNisabMet
              ? "Estimated payable upon Hawl anniversary"
              : "No Zakat due (wealth below Nisab)"
          }
          icon={Sparkles}
          variant={evaluation?.estimatedZakatDue && evaluation.estimatedZakatDue > 0 ? "indigo" : "default"}
        />
      </div>

      {/* 3b. Category-Wise Asset Summary & Overall Financial Summary */}
      <ZakatFinancialSummary evaluation={evaluation} entries={entries} />

      {/* 4. Tab Navigation */}
      <div className="flex border-b border-slate-200">
        <button
          onClick={() => setActiveTab("ledger")}
          className={`px-4 py-2 text-xs font-bold border-b-2 cursor-pointer transition-colors ${
            activeTab === "ledger"
              ? "border-blue-600 text-blue-600"
              : "border-transparent text-slate-500 hover:text-slate-900"
          }`}
        >
          Ledger Entries ({entries.length})
        </button>
        <button
          onClick={() => setActiveTab("breakdown")}
          className={`px-4 py-2 text-xs font-bold border-b-2 cursor-pointer transition-colors ${
            activeTab === "breakdown"
              ? "border-blue-600 text-blue-600"
              : "border-transparent text-slate-500 hover:text-slate-900"
          }`}
        >
          Asset Breakdown
        </button>
        <button
          onClick={() => setActiveTab("hawl")}
          className={`px-4 py-2 text-xs font-bold border-b-2 cursor-pointer transition-colors ${
            activeTab === "hawl"
              ? "border-blue-600 text-blue-600"
              : "border-transparent text-slate-500 hover:text-slate-900"
          }`}
        >
          Hawl & Fiqh Rulings
        </button>
      </div>

      {/* 5. Tab Content: Ledger Entries */}
      {activeTab === "ledger" && (
        <div className="space-y-4">
          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
            {[
              "ALL",
              "BANK",
              "CASH",
              "DIGITAL_WALLET",
              "GOLD",
              "SILVER",
              "BUSINESS_INVENTORY",
              "INVESTMENTS",
              "RECEIVABLES_STRONG",
              "RECEIVABLES_DOUBTFUL",
              "OTHER_ASSET",
              "LIABILITIES_IMMEDIATE",
              "LIABILITIES_LONG_TERM",
              "PERSONAL_EXPENSE",
            ].map((cat) => (
              <button
                key={cat}
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap cursor-pointer transition-all ${
                  categoryFilter === cat
                    ? "bg-blue-600 text-white font-bold"
                    : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {cat.replace(/_/g, " ")}
              </button>
            ))}
          </div>

          {filteredEntries.length === 0 ? (
            entries.length > 0 && categoryFilter !== "ALL" ? (
              <EmptyState
                icon={Coins}
                title={`No Entries in ${categoryFilter.replace(/_/g, " ")}`}
                description="No ledger records match the active category filter."
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCategoryFilter("ALL")}
                    className="cursor-pointer"
                  >
                    Show All Entries ({entries.length})
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={Coins}
                title="No Wealth Entries Recorded"
                description="Start recording your cash, bank balances, gold, silver, inventory, or eligible debts to calculate your Zakat accurately."
                action={
                  <Button
                    size="sm"
                    onClick={() => {
                      setEntryToEdit(null)
                      setIsAddModalOpen(true)
                    }}
                    className="bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5 mr-1.5" />
                    Add First Asset
                  </Button>
                }
              />
            )
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Description</th>
                      <th className="py-3 px-4">Metal Weight</th>
                      <th className="py-3 px-4 text-right">Amount (₹)</th>
                      <th className="py-3 px-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEntries.map((row) => {
                      const valuation = getEntryCurrentValuation(toWealthEntry(row), entryBalanceRates)
                      const displayAmount = valuation.isMarketValued
                        ? valuation.currentValueInr
                        : Number(row.amount_inr)
                      const showHistoricalRef =
                        valuation.isMarketValued &&
                        Math.abs(Math.abs(Number(row.amount_inr)) - Math.abs(displayAmount)) >= 1
                      return (
                        <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                            {row.entry_date}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <StatusBadge
                              status={
                                row.entry_type === "CONVERSION"
                                  ? "info"
                                  : row.entry_type === "ACQUIRED"
                                  ? "success"
                                  : row.entry_type.includes("LIABILITY")
                                  ? "warning"
                                  : "neutral"
                              }
                              label={row.entry_type}
                            />
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                            {row.category.replace(/_/g, " ")}
                          </td>
                          <td className="py-3 px-4 text-slate-600 max-w-xs truncate" title={row.description}>
                            {row.description}
                            {row.notes && <span className="block text-[11px] text-slate-400">{row.notes}</span>}
                          </td>
                          <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                            {row.quantity ? `${row.quantity}g (${row.purity_carat || 24}k)` : "—"}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-bold whitespace-nowrap ${
                              displayAmount < 0 ? "text-rose-600" : "text-slate-900"
                            }`}
                          >
                            <div>
                              {displayAmount < 0 ? "-" : ""}₹{Math.abs(displayAmount).toLocaleString("en-IN")}
                            </div>
                            {valuation.isMarketValued && valuation.appliedRatePerGram !== null && (
                              <span className="block text-[10px] font-medium text-amber-700">
                                @ ₹{valuation.appliedRatePerGram.toLocaleString("en-IN")}/g
                                {showHistoricalRef
                                  ? ` • Cost: ₹${Math.abs(Number(row.amount_inr)).toLocaleString("en-IN")}`
                                  : ""}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleOpenEditEntry(row)}
                                className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
                                aria-label="Edit entry"
                                title={
                                  row.entry_type === "CONVERSION"
                                    ? "Edit paired conversion"
                                    : "Edit entry"
                                }
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEntryToDelete(row)}
                                className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                aria-label="Delete entry"
                                title={
                                  row.entry_type === "CONVERSION"
                                    ? "Delete paired conversion"
                                    : "Delete entry"
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. Tab Content: Asset Breakdown */}
      {activeTab === "breakdown" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Cash & Bank Balances</span>
            <div className="text-xl font-black text-slate-900">
              ₹{(balances?.cashAndBank ?? 0).toLocaleString("en-IN")}
            </div>
            {(balances?.bankBalance !== undefined || balances?.cashBalance !== undefined || balances?.digitalWalletBalance !== undefined) && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600 pt-1">
                <span>Bank: <strong>₹{(balances?.bankBalance ?? 0).toLocaleString("en-IN")}</strong></span>
                <span>Cash: <strong>₹{(balances?.cashBalance ?? 0).toLocaleString("en-IN")}</strong></span>
                <span>Wallet: <strong>₹{(balances?.digitalWalletBalance ?? 0).toLocaleString("en-IN")}</strong></span>
              </div>
            )}
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Immediate currency holdings on hand, in bank accounts, and digital wallets.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Gold Assets Valuation</span>
            <div className="text-xl font-black text-slate-900">
              ₹{(balances?.goldValuation ?? 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Pure fine weight: <strong>{(balances?.totalPureGoldGrams ?? 0).toFixed(2)}g</strong> normalized at live 24k spot price. Making charges excluded.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Silver Assets Valuation</span>
            <div className="text-xl font-black text-slate-900">
              ₹{(balances?.silverValuation ?? 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Pure weight: <strong>{(balances?.totalPureSilverGrams ?? 0).toFixed(2)}g</strong> evaluated at current market price.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Trade / Business Inventory</span>
            <div className="text-xl font-black text-slate-900">
              ₹{(balances?.businessInventory ?? 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Goods purchased or manufactured for trade and resale.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Investments & Shares</span>
            <div className="text-xl font-black text-slate-900">
              ₹{(balances?.investments ?? 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Zakatable investment funds, shares, and liquid capital holdings.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Strong Receivables</span>
            <div className="text-xl font-black text-slate-900">
              ₹{(balances?.strongReceivables ?? 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Money lent or goods sold on credit expected to be recovered.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Other Eligible Assets</span>
            <div className="text-xl font-black text-slate-900">
              ₹{(balances?.otherEligibleAssets ?? 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Other zakatable assets recorded in your ledger.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white border border-rose-200 bg-rose-50/20 space-y-2">
            <span className="text-xs font-bold text-rose-700 uppercase tracking-wide">Deductible Immediate Liabilities</span>
            <div className="text-xl font-black text-rose-700">
              -₹{(balances?.deductibleLiabilities ?? 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-rose-600/80 leading-relaxed">
              Immediate due supplier bills and personal debts currently due (deducted from total assets).
            </p>
          </div>
        </div>
      )}

      {/* 7. Tab Content: Hawl & Fiqh Rulings */}
      {activeTab === "hawl" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-6">
          <div>
            <h3 className="text-base font-bold text-slate-900">Hanafi Fiqh Hawl Methodology</h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Zakat is obligatory only when net qualifying wealth meets or exceeds the Nisab at the start and end of one complete lunar year (Hawl).
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <span className="text-xs font-bold text-slate-800 block">Active Hawl Start Date</span>
              <span className="text-sm font-black text-blue-600 block">
                {evaluation?.hawlStartDate || "Not established"}
              </span>
              <span className="text-xs text-slate-500 block">
                Hijri: {evaluation?.hijriStartDate?.formatted || "Awaiting qualifying balance"}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <span className="text-xs font-bold text-slate-800 block">Hawl Anniversary (Due Date)</span>
              <span className="text-sm font-black text-blue-600 block">
                {evaluation?.hawlAnniversaryDate || "Not established"}
              </span>
              <span className="text-xs text-slate-500 block">
                Hijri: {evaluation?.hijriAnniversaryDate?.formatted || "1 complete lunar year"}
              </span>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200/80 space-y-2 text-xs text-amber-900">
            <div className="flex items-center gap-2 font-bold">
              <Clock className="h-4 w-4 text-amber-700" />
              <span>Mid-Year Inflow & Zero Depletion Rules</span>
            </div>
            <p className="leading-relaxed text-[11px] text-amber-800">
              • <strong>Annexation (Al-Durr al-Mukhtar):</strong> Any wealth acquired mid-year (salary, profits, gifts) is annexed to your existing Hawl and does not require starting a separate countdown.
            </p>
            <p className="leading-relaxed text-[11px] text-amber-800">
              • <strong>Zero Reset:</strong> If your total net wealth drops to zero or below at any point during the year, the current Hawl terminates immediately. A new Hawl begins when you re-acquire the Nisab threshold.
            </p>
          </div>

          {hawlRecords.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-800">
                  Archived &amp; Historical Hawl Snapshots (Protected)
                </h4>
                <span className="text-[10px] font-medium text-slate-500">
                  Preserved independently of live rate updates
                </span>
              </div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                {hawlRecords.map((rec) => (
                  <div
                    key={rec.id}
                    className="p-3 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-800">
                        {rec.hawl_start_date} → {rec.hawl_anniversary_date}
                      </span>
                      <span className="block text-[11px] text-slate-500">
                        Status: {rec.status} • Start Wealth: ₹
                        {Number(rec.net_wealth_at_start).toLocaleString("en-IN")}
                        {rec.net_wealth_at_anniversary !== null
                          ? ` • Anniversary Wealth: ₹${Number(rec.net_wealth_at_anniversary).toLocaleString("en-IN")}`
                          : ""}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-emerald-700 block">
                        Zakat Due: ₹{Number(rec.zakat_due_inr ?? 0).toLocaleString("en-IN")}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        Paid: ₹{Number(rec.zakat_paid_inr ?? 0).toLocaleString("en-IN")}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <AddEntryModal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false)
          setEntryToEdit(null)
        }}
        userId={userId}
        entryToEdit={entryToEdit}
        activeRates={activeRates}
        hasDependentCorrections={
          entryToEdit ? entryIdsWithCorrections.has(entryToEdit.id) : false
        }
      />

      <TransferModal
        isOpen={isTransferModalOpen}
        onClose={() => {
          setIsTransferModalOpen(false)
          setConversionToEdit(null)
        }}
        entryToEdit={conversionToEdit}
        linkedEntry={linkedConversionRow}
        activeRates={activeRates}
      />

      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        userId={userId}
        currentSettings={settings}
      />

      <ManualIbjaModal
        isOpen={isManualIbjaModalOpen}
        onClose={() => setIsManualIbjaModalOpen(false)}
        activeRates={activeRates}
        onSuccess={() => {
          setValuationMode("IBJA_MANUAL")
          setManualRateRevision((r) => r + 1)
          queryClient.invalidateQueries({ queryKey: ["zakat-evaluation"] })
        }}
      />

      <SrinagarResaleModal
        isOpen={isSrinagarModalOpen}
        onClose={() => setIsSrinagarModalOpen(false)}
        onSuccess={() => {
          setValuationMode("SRINAGAR_LOCAL")
          const active = getActiveSrinagarLocalRate()
          setActiveSrinagarRateId(active?.id || null)
          setManualRateRevision((r) => r + 1)
          queryClient.invalidateQueries({ queryKey: ["zakat-evaluation"] })
        }}
      />

      {deleteError && !entryToDelete && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-50 max-w-sm p-3 rounded-xl bg-rose-50 border border-rose-300 shadow-lg text-xs text-rose-800 flex items-center justify-between gap-2"
        >
          <span>{deleteError}</span>
          <button
            type="button"
            onClick={() => setDeleteError(null)}
            className="font-bold hover:underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(entryToDelete)}
        onOpenChange={(open) => {
          if (!open) {
            setEntryToDelete(null)
            setDeleteError(null)
          }
        }}
        title={entryToDelete?.entry_type === "CONVERSION" ? "Delete Paired Conversion" : "Delete Wealth Entry"}
        description={
          deleteError
            ? `Error: ${deleteError}`
            : entryToDelete?.entry_type === "CONVERSION"
            ? "This is an atomic paired conversion. Deleting it will delete BOTH reciprocal conversion records from your ledger."
            : "Are you sure you want to delete this wealth entry? This action will immediately recalculate your Zakat status."
        }
        confirmLabel="Confirm Delete"
        variant="danger"
        onConfirm={() => entryToDelete && deleteMutation.mutate(entryToDelete)}
        isLoading={deleteMutation.isPending}
      />
    </PageContainer>
  )
}

