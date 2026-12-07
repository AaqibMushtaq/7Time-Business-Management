/**
 * Zakat Tracker Client Service Layer
 *
 * Connects the UI to Supabase database tables, privileged RPCs,
 * and the pure Hanafi calculation engine in `zakatFiqh.ts`.
 */

import { supabase } from "../lib/supabase"
import {
  evaluateHanafiZakat,
  METAL_PURITY_CODE_CARAT_MAP,
  normalizeBuyBackRateTo24k,
  roundCurrency,
  type MetalPurityRates,
  type ZakatEvaluationOutput,
  type RateSourceStatus,
} from "../lib/zakatFiqh"
import {
  toWealthEntry,
  type ZakatWealthEntryRow,
  type ZakatHawlRecordRow,
  type ZakatUserSettingsRow,
  type ZakatDailyMetalRateRow,
  type CreatePairedConversionParams,
  type CreatePairedConversionResult,
  type DeletePairedConversionResult,
  type HistoricalMetalRatePoint,
  type IndianBullionRatesResponse,
  type SrinagarLocalRate,
  type ManualIbjaRateEntry,
  type ManualMetalRateOverride,
  type ActiveMetalValuationRates,
  type ValuationSourceMode,
} from "../types/zakat"

// ----------------------------------------------------------------------------
// 1. Wealth Entries (Ledger Operations)
// ----------------------------------------------------------------------------

export async function fetchWealthEntries(userId: string): Promise<ZakatWealthEntryRow[]> {
  const { data, error } = await supabase
    .from("zakat_wealth_entries")
    .select("*")
    .eq("user_id", userId)
    .order("entry_date", { ascending: true })
    .order("created_at", { ascending: true })

  if (error) {
    console.error("fetchWealthEntries error:", error)
    throw error
  }
  return data ?? []
}

export async function insertOrdinaryEntry(
  entry: Omit<ZakatWealthEntryRow, "id" | "created_at" | "updated_at">
): Promise<ZakatWealthEntryRow> {
  if (entry.entry_type === "CONVERSION") {
    throw new Error("Cannot create conversion entries directly. Use createPairedConversion().")
  }

  const { data, error } = await supabase
    .from("zakat_wealth_entries")
    .insert([entry])
    .select()
    .single()

  if (error) {
    console.error("insertOrdinaryEntry error:", error)
    throw error
  }
  return data
}

export async function updateOrdinaryEntryMetadata(
  id: string,
  updates: Partial<Pick<ZakatWealthEntryRow, "description" | "notes" | "source">>
): Promise<ZakatWealthEntryRow> {
  const { data, error } = await supabase
    .from("zakat_wealth_entries")
    .update(updates)
    .eq("id", id)
    .select()
    .single()

  if (error) {
    console.error("updateOrdinaryEntryMetadata error:", error)
    throw error
  }
  return data
}

export interface UpdateOrdinaryEntryParams {
  existingEntry: ZakatWealthEntryRow
  updates: Omit<ZakatWealthEntryRow, "id" | "user_id" | "created_at" | "updated_at">
  hasDependentCorrections?: boolean
}

/**
 * Updates an ordinary (non-CONVERSION) wealth entry cleanly.
 * - If only metadata (`description`, `notes`, `source`) changed, updates in place via SQL UPDATE.
 * - If financial columns (`entry_date`, `entry_type`, `category`, `amount_inr`, `quantity`, `purity_carat`)
 *   changed, inserts the validated replacement row first and deletes the superseded row so the
 *   database immutability trigger is respected without risking data loss.
 */
export async function updateOrdinaryEntry({
  existingEntry,
  updates,
  hasDependentCorrections = false,
}: UpdateOrdinaryEntryParams): Promise<ZakatWealthEntryRow> {
  if (existingEntry.entry_type === "CONVERSION" || updates.entry_type === "CONVERSION") {
    throw new Error("Conversion entries must be updated using updatePairedConversion().")
  }

  const sameQuantity =
    (existingEntry.quantity ?? null) === (updates.quantity ?? null)
  const samePurity =
    (existingEntry.purity_carat ?? null) === (updates.purity_carat ?? null)
  const financialChanged =
    existingEntry.entry_date !== updates.entry_date ||
    existingEntry.entry_type !== updates.entry_type ||
    existingEntry.category !== updates.category ||
    Number(existingEntry.amount_inr) !== Number(updates.amount_inr) ||
    !sameQuantity ||
    !samePurity

  if (!financialChanged) {
    return updateOrdinaryEntryMetadata(existingEntry.id, {
      description: updates.description,
      notes: updates.notes,
      source: updates.source,
    })
  }

  if (hasDependentCorrections) {
    throw new Error(
      "This entry has dependent audit corrections locked by the ledger integrity constraint. Metadata can still be updated, or record a new adjustment."
    )
  }

  const inserted = await insertOrdinaryEntry({
    user_id: existingEntry.user_id,
    ...updates,
  })

  try {
    await deleteOrdinaryEntry(existingEntry.id)
    return inserted
  } catch (err) {
    // Roll back replacement insert so duplicate balances never occur if old delete fails
    try {
      await deleteOrdinaryEntry(inserted.id)
    } catch (rollbackErr) {
      console.error("Rollback of replacement entry failed:", rollbackErr)
    }
    throw err
  }
}

export async function deleteOrdinaryEntry(id: string): Promise<void> {
  const { error } = await supabase
    .from("zakat_wealth_entries")
    .delete()
    .eq("id", id)

  if (error) {
    console.error("deleteOrdinaryEntry error:", error)
    throw error
  }
}

// ----------------------------------------------------------------------------
// 2. Paired Conversion RPCs
// ----------------------------------------------------------------------------

export async function createPairedConversion(
  params: CreatePairedConversionParams
): Promise<CreatePairedConversionResult> {
  const { data, error } = await supabase.rpc("create_zakat_paired_conversion", {
    p_date: params.date,
    p_source_category: params.sourceCategory,
    p_dest_category: params.destCategory,
    p_amount_inr: params.amountInr,
    p_source: params.source ?? "Asset Conversion",
    p_description: params.description ?? "Asset Conversion",
    p_source_quantity: params.sourceQuantity ?? null,
    p_source_purity_carat: params.sourcePurityCarat ?? null,
    p_dest_quantity: params.destQuantity ?? null,
    p_dest_purity_carat: params.destPurityCarat ?? null,
  })

  if (error) {
    console.error("createPairedConversion RPC error:", error)
    throw error
  }
  return data as CreatePairedConversionResult
}

export async function deletePairedConversion(
  entryId: string
): Promise<DeletePairedConversionResult> {
  const { data, error } = await supabase.rpc("delete_zakat_paired_conversion", {
    p_entry_id: entryId,
  })

  if (error) {
    console.error("deletePairedConversion RPC error:", error)
    throw error
  }
  return data as DeletePairedConversionResult
}

/**
 * Safely updates a paired conversion by creating the replacement balanced pair first,
 * then atomically deleting the previous pair (with rollback if deletion fails).
 */
export async function updatePairedConversion(
  oldEntryId: string,
  params: CreatePairedConversionParams
): Promise<CreatePairedConversionResult> {
  const created = await createPairedConversion(params)
  try {
    await deletePairedConversion(oldEntryId)
    return created
  } catch (err) {
    try {
      await deletePairedConversion(created.source_entry_id)
    } catch (rollbackErr) {
      console.error("Rollback of updated paired conversion failed:", rollbackErr)
    }
    throw err
  }
}

// ----------------------------------------------------------------------------
// 3. Indian Precious Metal Rates (IBJA Domestic Benchmarks via TrackLivePrice)
// ----------------------------------------------------------------------------

export interface DailyMetalRatesResult {
  silverRate: number | null
  goldRate: number | null
  silverStatus: RateSourceStatus
  goldStatus: RateSourceStatus
}

export interface DailyMetalRatesMetadata {
  effectiveDate: string | null
  updatedAt: string | null
  gold22kRate: number | null
  gold18kRate: number | null
  goldProvider: string | null
  silverProvider: string | null
}

/**
 * Invokes the fetch-metal-rates Edge Function with proactive session handling
 * and transparent 401 retry for public market benchmarks.
 */
async function invokeMetalRatesAction<T = any>(
  body: Record<string, unknown>,
  isPublicRead: boolean = false
): Promise<{ data: T | null; error: any }> {
  // 1. Initial invocation using the standard client session
  let result = await supabase.functions.invoke("fetch-metal-rates", { body })

  // 2. If 401 Unauthorized occurs on a public read operation (e.g. expired user token in browser),
  //    refresh session or retry with anon authorization so users are never blocked from viewing market rates.
  const is401 =
    result.error &&
    (String(result.error).includes("401") ||
      (result.error as any)?.context?.status === 401 ||
      (result.error as any)?.status === 401)

  if (is401 && isPublicRead) {
    if (typeof supabase.auth?.getSession === "function") {
      await supabase.auth.getSession().catch(() => null)
    }

    const anonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY
    if (anonKey) {
      const retryResult = await supabase.functions.invoke("fetch-metal-rates", {
        body,
        headers: { Authorization: `Bearer ${anonKey}` },
      })
      if (!retryResult.error && (retryResult.data as any)?.success) {
        result = retryResult
      }
    }
  }

  return result as { data: T | null; error: any }
}

export async function fetchIndianBullionRates(): Promise<IndianBullionRatesResponse | null> {
  try {
    const { data, error } = await invokeMetalRatesAction<any>({ action: "ibja_rates" }, true)
    if (error || !data?.success || !data?.data) {
      console.warn("fetchIndianBullionRates invoke error:", error || data?.error)
      return null
    }
    return data.data as IndianBullionRatesResponse
  } catch (err) {
    console.warn("fetchIndianBullionRates error:", err)
    return null
  }
}

export async function fetchDailyMetalRates(date?: string): Promise<DailyMetalRatesResult> {
  let query = supabase.from("zakat_daily_metal_rates").select("*")

  if (date) {
    query = query.eq("rate_date", date)
  } else {
    query = query.order("rate_date", { ascending: false }).limit(4)
  }

  const { data, error } = await query

  if (error) {
    console.error("fetchDailyMetalRates error:", error)
    return {
      silverRate: null,
      goldRate: null,
      silverStatus: "UNAVAILABLE",
      goldStatus: "UNAVAILABLE",
    }
  }

  const rates = data as ZakatDailyMetalRateRow[]
  const silverRow = rates?.find((r) => r.metal === "SILVER")
  const goldRow = rates?.find((r) => r.metal === "GOLD")

  return {
    silverRate: silverRow ? Number(silverRow.rate_per_gram_24k) : null,
    goldRate: goldRow ? Number(goldRow.rate_per_gram_24k) : null,
    silverStatus: (silverRow?.source_status as RateSourceStatus) ?? "UNAVAILABLE",
    goldStatus: (goldRow?.source_status as RateSourceStatus) ?? "UNAVAILABLE",
  }
}

export async function fetchDailyMetalRatesMetadata(date?: string): Promise<DailyMetalRatesMetadata> {
  let query = supabase.from("zakat_daily_metal_rates").select("*")
  if (date) {
    query = query.eq("rate_date", date)
  } else {
    query = query.order("rate_date", { ascending: false }).limit(4)
  }

  const { data, error } = await query
  if (error || !data) {
    return {
      effectiveDate: null,
      updatedAt: null,
      gold22kRate: null,
      gold18kRate: null,
      goldProvider: null,
      silverProvider: null,
    }
  }

  const rows = data as ZakatDailyMetalRateRow[]
  const goldRow = rows.find((r) => r.metal === "GOLD")
  const silverRow = rows.find((r) => r.metal === "SILVER")
  return {
    effectiveDate: goldRow?.rate_date ?? silverRow?.rate_date ?? null,
    updatedAt: goldRow?.fetched_at ?? silverRow?.fetched_at ?? null,
    gold22kRate: goldRow?.rate_per_gram_22k ? Number(goldRow.rate_per_gram_22k) : null,
    gold18kRate: goldRow?.rate_per_gram_18k ? Number(goldRow.rate_per_gram_18k) : null,
    goldProvider: goldRow?.provider ?? null,
    silverProvider: silverRow?.provider ?? null,
  }
}

export async function triggerRemoteRatesRefresh(): Promise<boolean> {
  try {
    const { data, error } = await invokeMetalRatesAction<any>({ action: "ibja_rates" }, true)
    if (error) {
      console.warn("fetch-metal-rates Edge Function error:", error)
      return false
    }
    return Boolean(data?.success)
  } catch (err) {
    console.warn("triggerRemoteRatesRefresh error:", err)
    return false
  }
}

export async function fetchHistoricalMetalRates(
  days: 7 | 30 = 30,
  sessionMode: "both" | "close" = "close"
): Promise<HistoricalMetalRatePoint[]> {
  const { data, error } = await invokeMetalRatesAction<any>(
    { action: "ibja_history", days, sessionMode },
    true
  )

  if (error) {
    console.error("fetchHistoricalMetalRates Edge Function error:", error)
    throw error
  }

  if (!data?.success || !data?.data?.points) {
    throw new Error(data?.error || "Failed to retrieve historical precious metal rates.")
  }

  return data.data.points as HistoricalMetalRatePoint[]
}

export async function saveManualIbjaRates(entry: ManualIbjaRateEntry): Promise<boolean> {
  const { data, error } = await invokeMetalRatesAction<any>(
    {
      action: "save_manual_ibja",
      ...entry,
    },
    false
  )

  if (error || !data?.success) {
    console.error("saveManualIbjaRates error:", error || data?.error)
    throw new Error(data?.error || "Failed to record manual IBJA rates.")
  }

  return true
}

// ----------------------------------------------------------------------------
// 3b. Srinagar Local Jeweller Resale Valuation Workflow (Client-Side Storage)
// ----------------------------------------------------------------------------

const SRINAGAR_RATES_STORAGE_KEY = "7time_zakat_srinagar_rates"
const VALUATION_SOURCE_KEY = "7time_zakat_valuation_source"
const ACTIVE_SRINAGAR_ID_KEY = "7time_zakat_active_srinagar_id"
const ACTIVE_SRINAGAR_GOLD_ID_KEY = "7time_zakat_active_srinagar_gold_id"
const ACTIVE_SRINAGAR_SILVER_ID_KEY = "7time_zakat_active_srinagar_silver_id"
const MANUAL_RATES_STORAGE_KEY = "7time_zakat_manual_rate_override"

export function fetchSrinagarLocalRates(): SrinagarLocalRate[] {
  try {
    const raw = localStorage.getItem(SRINAGAR_RATES_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch (err) {
    console.warn("fetchSrinagarLocalRates error reading localStorage:", err)
    return []
  }
}

export function saveSrinagarLocalRate(
  entry: Omit<SrinagarLocalRate, "id" | "currency" | "unit">
): SrinagarLocalRate {
  const current = fetchSrinagarLocalRates()
  const newRate: SrinagarLocalRate = {
    ...entry,
    id: `srn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    currency: "INR",
    unit: "g",
  }
  const updated = [newRate, ...current]
  localStorage.setItem(SRINAGAR_RATES_STORAGE_KEY, JSON.stringify(updated))
  // Automatically select this rate as the active local quote (globally & per metal)
  localStorage.setItem(ACTIVE_SRINAGAR_ID_KEY, newRate.id)
  localStorage.setItem(
    newRate.metal === "GOLD" ? ACTIVE_SRINAGAR_GOLD_ID_KEY : ACTIVE_SRINAGAR_SILVER_ID_KEY,
    newRate.id
  )
  return newRate
}

export function updateSrinagarLocalRate(
  id: string,
  updates: Partial<Omit<SrinagarLocalRate, "id" | "currency" | "unit">>
): SrinagarLocalRate | null {
  const current = fetchSrinagarLocalRates()
  let updatedItem: SrinagarLocalRate | null = null
  const next = current.map((item) => {
    if (item.id !== id) return item
    updatedItem = { ...item, ...updates, currency: "INR", unit: "g" }
    return updatedItem
  })
  localStorage.setItem(SRINAGAR_RATES_STORAGE_KEY, JSON.stringify(next))
  if (updatedItem) {
    localStorage.setItem(ACTIVE_SRINAGAR_ID_KEY, id)
    localStorage.setItem(
      (updatedItem as SrinagarLocalRate).metal === "GOLD"
        ? ACTIVE_SRINAGAR_GOLD_ID_KEY
        : ACTIVE_SRINAGAR_SILVER_ID_KEY,
      id
    )
  }
  return updatedItem
}

export function setActiveSrinagarLocalRate(id: string): SrinagarLocalRate | null {
  const rates = fetchSrinagarLocalRates()
  const matched = rates.find((r) => r.id === id) ?? null
  if (!matched) return null
  localStorage.setItem(ACTIVE_SRINAGAR_ID_KEY, matched.id)
  localStorage.setItem(
    matched.metal === "GOLD" ? ACTIVE_SRINAGAR_GOLD_ID_KEY : ACTIVE_SRINAGAR_SILVER_ID_KEY,
    matched.id
  )
  return matched
}

export function deleteSrinagarLocalRate(id: string): void {
  const current = fetchSrinagarLocalRates()
  const filtered = current.filter((r) => r.id !== id)
  localStorage.setItem(SRINAGAR_RATES_STORAGE_KEY, JSON.stringify(filtered))
  if (localStorage.getItem(ACTIVE_SRINAGAR_ID_KEY) === id) {
    localStorage.removeItem(ACTIVE_SRINAGAR_ID_KEY)
  }
  if (localStorage.getItem(ACTIVE_SRINAGAR_GOLD_ID_KEY) === id) {
    localStorage.removeItem(ACTIVE_SRINAGAR_GOLD_ID_KEY)
  }
  if (localStorage.getItem(ACTIVE_SRINAGAR_SILVER_ID_KEY) === id) {
    localStorage.removeItem(ACTIVE_SRINAGAR_SILVER_ID_KEY)
  }
}

export function getActiveSrinagarLocalRate(): SrinagarLocalRate | null {
  const rates = fetchSrinagarLocalRates()
  if (rates.length === 0) return null
  const activeId = localStorage.getItem(ACTIVE_SRINAGAR_ID_KEY)
  if (activeId) {
    const matched = rates.find((r) => r.id === activeId)
    if (matched) return matched
  }
  return rates[0] // Default to the most recent entry
}

export function getActiveSrinagarQuotesByMetal(selectedId?: string | null): {
  gold: SrinagarLocalRate | null
  silver: SrinagarLocalRate | null
} {
  const rates = fetchSrinagarLocalRates()
  if (rates.length === 0) return { gold: null, silver: null }

  const explicit = selectedId ? rates.find((r) => r.id === selectedId) ?? null : null
  let activeGoldId: string | null = null
  let activeSilverId: string | null = null
  try {
    activeGoldId = localStorage.getItem(ACTIVE_SRINAGAR_GOLD_ID_KEY)
    activeSilverId = localStorage.getItem(ACTIVE_SRINAGAR_SILVER_ID_KEY)
  } catch {
    // ignore storage errors
  }

  const gold =
    (explicit?.metal === "GOLD" ? explicit : null) ||
    (activeGoldId ? rates.find((r) => r.id === activeGoldId && r.metal === "GOLD") ?? null : null) ||
    rates.find((r) => r.metal === "GOLD") ||
    null

  const silver =
    (explicit?.metal === "SILVER" ? explicit : null) ||
    (activeSilverId ? rates.find((r) => r.id === activeSilverId && r.metal === "SILVER") ?? null : null) ||
    rates.find((r) => r.metal === "SILVER") ||
    null

  return { gold, silver }
}

export function getManualMetalRateOverride(): ManualMetalRateOverride | null {
  try {
    const raw = localStorage.getItem(MANUAL_RATES_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed.gold999 === "number" &&
      parsed.gold999 > 0 &&
      typeof parsed.silver999 === "number" &&
      parsed.silver999 > 0
    ) {
      return parsed as ManualMetalRateOverride
    }
    return null
  } catch {
    return null
  }
}

export function saveManualMetalRateOverride(
  entry: ManualIbjaRateEntry
): ManualMetalRateOverride {
  const g999 = roundCurrency(entry.gold999)
  const g916 = roundCurrency(entry.gold916 && entry.gold916 > 0 ? entry.gold916 : g999 * (22 / 24))
  const g750 = roundCurrency(entry.gold750 && entry.gold750 > 0 ? entry.gold750 : g999 * (18 / 24))
  const g585 = roundCurrency(entry.gold585 && entry.gold585 > 0 ? entry.gold585 : g999 * (14 / 24))
  const s999 = roundCurrency(entry.silver999)

  const record: ManualMetalRateOverride = {
    gold999: g999,
    gold916: g916,
    gold750: g750,
    gold585: g585,
    silver999: s999,
    currency: "INR",
    effectiveDate: entry.rateDate,
    updatedAt: new Date().toISOString(),
    enteredBy: entry.enteredBy || "Manual User Entry",
    notes: entry.notes,
  }
  localStorage.setItem(MANUAL_RATES_STORAGE_KEY, JSON.stringify(record))
  return record
}

export function clearManualMetalRateOverride(): void {
  try {
    localStorage.removeItem(MANUAL_RATES_STORAGE_KEY)
  } catch {
    // ignore storage errors
  }
}

/**
 * Records manual Gold & Silver rates in local persistent storage immediately and attempts
 * to persist to the Supabase daily metal rates table as `MANUAL` when online.
 */
export async function applyManualMetalRates(
  entry: ManualIbjaRateEntry
): Promise<{ saved: ManualMetalRateOverride; syncedToCloud: boolean }> {
  const saved = saveManualMetalRateOverride(entry)
  setValuationSourcePreference("IBJA_MANUAL")
  try {
    await saveManualIbjaRates(entry)
    return { saved, syncedToCloud: true }
  } catch {
    return { saved, syncedToCloud: false }
  }
}

/**
 * Resolves the single authoritative set of active rates shown in the UI cards,
 * add/edit modals, ledger row values, and Hanafi Zakat evaluation engine.
 */
export function resolveActiveValuationRates(options: {
  valuationSource: ValuationSourceMode
  dailyRates?: DailyMetalRatesResult | null
  dailyMetadata?: DailyMetalRatesMetadata | null
  indianRates?: IndianBullionRatesResponse | null
  manualOverride?: ManualMetalRateOverride | null
  srinagarGoldQuote?: SrinagarLocalRate | null
  srinagarSilverQuote?: SrinagarLocalRate | null
}): ActiveMetalValuationRates {
  const {
    valuationSource,
    dailyRates,
    dailyMetadata,
    indianRates,
    manualOverride,
    srinagarGoldQuote,
    srinagarSilverQuote,
  } = options

  let gold24k = dailyRates?.goldRate ?? indianRates?.gold?.purity_999 ?? null
  let gold22k =
    indianRates?.gold?.purity_916 ??
    dailyMetadata?.gold22kRate ??
    (gold24k ? roundCurrency(gold24k * (22 / 24)) : null)
  let gold18k =
    indianRates?.gold?.purity_750 ??
    dailyMetadata?.gold18kRate ??
    (gold24k ? roundCurrency(gold24k * (18 / 24)) : null)
  let gold14k =
    indianRates?.gold?.purity_585 ?? (gold24k ? roundCurrency(gold24k * (14 / 24)) : null)
  let silver999 = dailyRates?.silverRate ?? indianRates?.silver?.purity_999 ?? null

  let goldStatus: RateSourceStatus = dailyRates?.goldStatus ?? (gold24k ? "LIVE" : "UNAVAILABLE")
  let silverStatus: RateSourceStatus =
    dailyRates?.silverStatus ?? (silver999 ? "LIVE" : "UNAVAILABLE")
  let goldSourceLabel = "IBJA National Benchmark"
  let silverSourceLabel = "IBJA National Benchmark"
  let sourceDescription = "IBJA National Benchmark (TrackLivePrice)"
  let effectiveDate = indianRates?.effective_date ?? dailyMetadata?.effectiveDate ?? null
  let updatedAt = indianRates?.retrieved_at ?? dailyMetadata?.updatedAt ?? null

  if (valuationSource === "IBJA_MANUAL") {
    if (manualOverride) {
      gold24k = manualOverride.gold999
      gold22k = manualOverride.gold916
      gold18k = manualOverride.gold750
      gold14k = manualOverride.gold585
      silver999 = manualOverride.silver999
      goldStatus = "MANUAL"
      silverStatus = "MANUAL"
      effectiveDate = manualOverride.effectiveDate
      updatedAt = manualOverride.updatedAt
      goldSourceLabel = "Manual Override"
      silverSourceLabel = "Manual Override"
      sourceDescription = `Manual Rate Entry (${manualOverride.effectiveDate})`
    } else {
      goldStatus = gold24k ? "MANUAL" : "UNAVAILABLE"
      silverStatus = silver999 ? "MANUAL" : "UNAVAILABLE"
      goldSourceLabel = "Manual IBJA Entry"
      silverSourceLabel = "Manual IBJA Entry"
      sourceDescription = "Manual IBJA Entry (ibjarates.com verified)"
    }
  } else if (valuationSource === "SRINAGAR_LOCAL") {
    const descParts: string[] = []
    let srinagarEffectiveDate: string | null = null
    if (srinagarGoldQuote) {
      const carat = METAL_PURITY_CODE_CARAT_MAP[srinagarGoldQuote.purity] ?? 24
      gold24k = normalizeBuyBackRateTo24k(srinagarGoldQuote.buyBackRate, srinagarGoldQuote.purity)
      gold22k =
        carat === 22
          ? roundCurrency(srinagarGoldQuote.buyBackRate)
          : roundCurrency(gold24k * (22 / 24))
      gold18k =
        carat === 18
          ? roundCurrency(srinagarGoldQuote.buyBackRate)
          : roundCurrency(gold24k * (18 / 24))
      gold14k =
        carat === 14
          ? roundCurrency(srinagarGoldQuote.buyBackRate)
          : roundCurrency(gold24k * (14 / 24))
      goldStatus = "MANUAL"
      goldSourceLabel = `Local Resale · ${srinagarGoldQuote.jewellerName}`
      srinagarEffectiveDate = srinagarGoldQuote.verifiedAt
      descParts.push(
        `Srinagar Local Resale Quote (${srinagarGoldQuote.jewellerName} • ₹${srinagarGoldQuote.buyBackRate.toLocaleString("en-IN")}/g • Verified ${srinagarGoldQuote.verifiedAt})`
      )
    }
    if (srinagarSilverQuote) {
      silver999 = normalizeBuyBackRateTo24k(
        srinagarSilverQuote.buyBackRate,
        srinagarSilverQuote.purity
      )
      silverStatus = "MANUAL"
      silverSourceLabel = `Local Resale · ${srinagarSilverQuote.jewellerName}`
      if (!srinagarEffectiveDate) {
        srinagarEffectiveDate = srinagarSilverQuote.verifiedAt
      }
      descParts.push(
        `Silver (${srinagarSilverQuote.jewellerName} • ₹${srinagarSilverQuote.buyBackRate.toLocaleString("en-IN")}/g • Verified ${srinagarSilverQuote.verifiedAt})`
      )
    }
    if (srinagarEffectiveDate) {
      effectiveDate = srinagarEffectiveDate
      updatedAt = null
    }
    if (descParts.length > 0) {
      if (srinagarGoldQuote && !srinagarSilverQuote) {
        descParts.push("Silver: IBJA Benchmark")
      } else if (!srinagarGoldQuote && srinagarSilverQuote) {
        descParts.push("Gold: IBJA Benchmark")
      }
      sourceDescription = descParts.join(" | ")
    }
  }

  return {
    gold24k,
    gold22k,
    gold18k,
    gold14k,
    silver999,
    goldStatus,
    silverStatus,
    goldSourceLabel,
    silverSourceLabel,
    sourceDescription,
    effectiveDate,
    updatedAt,
    currency: "INR",
  }
}

export function getValuationSourcePreference(): ValuationSourceMode {
  try {
    const saved = localStorage.getItem(VALUATION_SOURCE_KEY)
    if (saved === "SRINAGAR_LOCAL" || saved === "IBJA_MANUAL" || saved === "IBJA_BENCHMARK") {
      return saved
    }
  } catch {
    // ignore localStorage errors
  }
  return "IBJA_BENCHMARK" // Default to automated Indian domestic benchmark
}

export function setValuationSourcePreference(
  mode: ValuationSourceMode,
  srinagarRateId?: string
): void {
  localStorage.setItem(VALUATION_SOURCE_KEY, mode)
  if (srinagarRateId) {
    localStorage.setItem(ACTIVE_SRINAGAR_ID_KEY, srinagarRateId)
  }
}

// ----------------------------------------------------------------------------
// 4. User Settings
// ----------------------------------------------------------------------------

export async function fetchUserSettings(userId: string): Promise<ZakatUserSettingsRow | null> {
  const { data, error } = await supabase
    .from("zakat_user_settings")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle()

  if (error) {
    console.error("fetchUserSettings error:", error)
    throw error
  }
  return data
}

export async function saveUserSettings(
  settings: Partial<ZakatUserSettingsRow> & { user_id: string }
): Promise<ZakatUserSettingsRow> {
  const { data, error } = await supabase
    .from("zakat_user_settings")
    .upsert(settings)
    .select()
    .single()

  if (error) {
    console.error("saveUserSettings error:", error)
    throw error
  }
  return data
}

// ----------------------------------------------------------------------------
// 5. Hawl Records
// ----------------------------------------------------------------------------

export async function fetchHawlRecords(userId: string): Promise<ZakatHawlRecordRow[]> {
  const { data, error } = await supabase
    .from("zakat_hawl_records")
    .select("*")
    .eq("user_id", userId)
    .order("hawl_start_date", { ascending: false })

  if (error) {
    console.error("fetchHawlRecords error:", error)
    throw error
  }
  return data ?? []
}

// ----------------------------------------------------------------------------
// 6. Live Zakat Engine Evaluation Orchestrator (With Valuation Source Transparency)
// ----------------------------------------------------------------------------

export interface EvaluateLiveZakatPreloadedData {
  entries?: ZakatWealthEntryRow[]
  settings?: ZakatUserSettingsRow | null
  dailyRates?: DailyMetalRatesResult
  dailyMetadata?: DailyMetalRatesMetadata | null
  indianRates?: IndianBullionRatesResponse | null
}

export async function evaluateLiveUserZakat(
  userId: string,
  evaluationDate?: string,
  valuationSource?: ValuationSourceMode,
  activeSrinagarRateId?: string,
  preloaded?: EvaluateLiveZakatPreloadedData
): Promise<ZakatEvaluationOutput> {
  const evalDate = evaluationDate ?? new Date().toISOString().split("T")[0]
  const chosenSource = valuationSource ?? getValuationSourcePreference()

  // When evaluationDate is omitted (live dashboard mode), query latest rates without restricting strictly to today's date
  // so morning/weekend/holiday sessions fall back to the most recent cached benchmark instead of returning UNAVAILABLE.
  const [entriesRows, settingsRow, rates] = await Promise.all([
    preloaded?.entries ? Promise.resolve(preloaded.entries) : fetchWealthEntries(userId),
    preloaded && preloaded.settings !== undefined
      ? Promise.resolve(preloaded.settings)
      : fetchUserSettings(userId),
    preloaded?.dailyRates
      ? Promise.resolve(preloaded.dailyRates)
      : fetchDailyMetalRates(evaluationDate),
  ])

  const manualOverride =
    chosenSource === "IBJA_MANUAL" ? getManualMetalRateOverride() : null
  const srinagarQuotes =
    chosenSource === "SRINAGAR_LOCAL"
      ? getActiveSrinagarQuotesByMetal(activeSrinagarRateId)
      : { gold: null, silver: null }

  const activeRates = resolveActiveValuationRates({
    valuationSource: chosenSource,
    dailyRates: rates,
    dailyMetadata: preloaded?.dailyMetadata,
    indianRates: preloaded?.indianRates,
    manualOverride,
    srinagarGoldQuote: srinagarQuotes.gold,
    srinagarSilverQuote: srinagarQuotes.silver,
  })

  const hasExplicitBenchmarkPurities = Boolean(
    chosenSource === "IBJA_BENCHMARK" &&
      (preloaded?.indianRates?.gold?.purity_916 ||
        preloaded?.indianRates?.gold?.purity_750 ||
        preloaded?.indianRates?.gold?.purity_585 ||
        preloaded?.dailyMetadata?.gold22kRate ||
        preloaded?.dailyMetadata?.gold18kRate)
  )

  // Pass explicit purity schedules when manual/local overrides exist OR explicit IBJA hallmark rates are present
  const goldPurityRates: MetalPurityRates | null =
    activeRates.gold24k &&
    (chosenSource === "IBJA_MANUAL" ||
      chosenSource === "SRINAGAR_LOCAL" ||
      hasExplicitBenchmarkPurities)
      ? {
          rate24k: activeRates.gold24k,
          rate22k: activeRates.gold22k,
          rate18k: activeRates.gold18k,
          rate14k: activeRates.gold14k,
        }
      : null

  const pureEntries = entriesRows.map(toWealthEntry)

  return evaluateHanafiZakat({
    entries: pureEntries,
    evaluationDate: evalDate,
    silverRateInrPerGram: activeRates.silver999,
    silverRateStatus: activeRates.silverStatus,
    goldRateInrPerGram: activeRates.gold24k,
    goldRateStatus: activeRates.goldStatus,
    goldPurityRates,
    valuationSourceDescription: activeRates.sourceDescription,
    config: settingsRow
      ? {
          preferredNisabStandard: settingsRow.preferred_nisab_standard,
          silverNisabGrams: Number(settingsRow.silver_nisab_grams),
          goldNisabGrams: Number(settingsRow.gold_nisab_grams),
          hijriDayOffset: settingsRow.hijri_day_offset,
          customHawlStartDate: settingsRow.custom_hawl_start_date,
          isHawlStartDateConfirmed: settingsRow.is_hawl_start_date_confirmed,
        }
      : undefined,
  })
}

