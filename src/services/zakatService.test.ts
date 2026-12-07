import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabase } from "../lib/supabase"
import {
  toWealthEntry,
  type ZakatWealthEntryRow,
  type ZakatDailyMetalRateRow,
  type ZakatUserSettingsRow,
  type ZakatHawlRecordRow,
  type HistoricalMetalRatePoint,
} from "../types/zakat"
import {
  fetchWealthEntries,
  insertOrdinaryEntry,
  updateOrdinaryEntryMetadata,
  updateOrdinaryEntry,
  deleteOrdinaryEntry,
  createPairedConversion,
  updatePairedConversion,
  deletePairedConversion,
  fetchDailyMetalRates,
  fetchHistoricalMetalRates,
  fetchIndianBullionRates,
  saveManualIbjaRates,
  applyManualMetalRates,
  getManualMetalRateOverride,
  clearManualMetalRateOverride,
  fetchSrinagarLocalRates,
  saveSrinagarLocalRate,
  updateSrinagarLocalRate,
  deleteSrinagarLocalRate,
  getActiveSrinagarLocalRate,
  getActiveSrinagarQuotesByMetal,
  resolveActiveValuationRates,
  fetchUserSettings,
  saveUserSettings,
  fetchHawlRecords,
  evaluateLiveUserZakat,
} from "./zakatService"

// Mock the Supabase client
vi.mock("../lib/supabase", () => {
  const mockFrom = vi.fn()
  const mockRpc = vi.fn()
  const mockFunctions = {
    invoke: vi.fn(),
  }
  return {
    supabase: {
      from: mockFrom,
      rpc: mockRpc,
      functions: mockFunctions,
    },
  }
})

describe("zakatService & Adapter Layer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe("toWealthEntry adapter", () => {
    it("correctly converts a full database row to pure WealthEntry", () => {
      const row: ZakatWealthEntryRow = {
        id: "entry-1",
        user_id: "user-1",
        entry_date: "2026-10-28",
        entry_type: "CONVERSION",
        category: "GOLD",
        source: "Asset Conversion",
        amount_inr: 50000,
        quantity: 6.25,
        purity_carat: 22,
        linked_entry_id: "entry-2",
        description: "Purchased gold ring",
        notes: "From local jeweler",
        correction_of_entry_id: null,
        created_at: "2026-10-28T12:00:00Z",
        updated_at: "2026-10-28T12:00:00Z",
      }

      const entry = toWealthEntry(row)

      expect(entry).toEqual({
        id: "entry-1",
        entryDate: "2026-10-28",
        entryType: "CONVERSION",
        category: "GOLD",
        source: "Asset Conversion",
        amountInr: 50000,
        quantity: 6.25,
        purityCarat: 22,
        linkedEntryId: "entry-2",
        description: "Purchased gold ring",
        notes: "From local jeweler",
      })
    })

    it("handles null quantity, purity, and notes correctly", () => {
      const row: ZakatWealthEntryRow = {
        id: "entry-2",
        user_id: "user-1",
        entry_date: "2026-10-28",
        entry_type: "ACQUIRED",
        category: "CASH",
        source: "Salary",
        amount_inr: 100000,
        quantity: null,
        purity_carat: null,
        linked_entry_id: null,
        description: "Monthly income",
        notes: null,
        correction_of_entry_id: null,
        created_at: "2026-10-28T12:00:00Z",
        updated_at: "2026-10-28T12:00:00Z",
      }

      const entry = toWealthEntry(row)

      expect(entry.quantity).toBeUndefined()
      expect(entry.purityCarat).toBeUndefined()
      expect(entry.linkedEntryId).toBeUndefined()
      expect(entry.notes).toBeUndefined()
      expect(entry.amountInr).toBe(100000)
    })
  })

  describe("fetchWealthEntries", () => {
    it("queries zakat_wealth_entries ordered by entry_date and created_at", async () => {
      const mockRows: ZakatWealthEntryRow[] = [
        {
          id: "row-1",
          user_id: "user-1",
          entry_date: "2026-10-01",
          entry_type: "ACQUIRED",
          category: "CASH",
          source: "Capital",
          amount_inr: 50000,
          quantity: null,
          purity_carat: null,
          linked_entry_id: null,
          description: "Initial cash",
          notes: null,
          correction_of_entry_id: null,
          created_at: "2026-10-01T00:00:00Z",
          updated_at: "2026-10-01T00:00:00Z",
        },
      ]

      const mockOrder2 = vi.fn().mockResolvedValue({ data: mockRows, error: null })
      const mockOrder1 = vi.fn().mockReturnValue({ order: mockOrder2 })
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder1 })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as any)

      const result = await fetchWealthEntries("user-1")

      expect(supabase.from).toHaveBeenCalledWith("zakat_wealth_entries")
      expect(mockEq).toHaveBeenCalledWith("user_id", "user-1")
      expect(mockOrder1).toHaveBeenCalledWith("entry_date", { ascending: true })
      expect(mockOrder2).toHaveBeenCalledWith("created_at", { ascending: true })
      expect(result).toEqual(mockRows)
    })
  })

  describe("insertOrdinaryEntry client guard", () => {
    it("rejects direct attempt to insert CONVERSION entry", async () => {
      const invalidEntry = {
        user_id: "user-1",
        entry_date: "2026-10-28",
        entry_type: "CONVERSION" as const,
        category: "CASH" as const,
        source: "Manual",
        amount_inr: -5000,
        quantity: null,
        purity_carat: null,
        linked_entry_id: null,
        description: "Bypassing RPC",
        notes: null,
        correction_of_entry_id: null,
      }

      await expect(insertOrdinaryEntry(invalidEntry)).rejects.toThrow(
        "Cannot create conversion entries directly. Use createPairedConversion()."
      )
    })

    it("successfully inserts an ACQUIRED entry via supabase client", async () => {
      const validEntry = {
        user_id: "user-1",
        entry_date: "2026-10-28",
        entry_type: "ACQUIRED" as const,
        category: "BANK" as const,
        source: "Client Payment",
        amount_inr: 75000,
        quantity: null,
        purity_carat: null,
        linked_entry_id: null,
        description: "Project fee",
        notes: null,
        correction_of_entry_id: null,
      }

      const returnedRow = { ...validEntry, id: "new-row-id", created_at: "...", updated_at: "..." }

      const mockSingle = vi.fn().mockResolvedValue({ data: returnedRow, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
      vi.mocked(supabase.from).mockReturnValue({ insert: mockInsert } as any)

      const result = await insertOrdinaryEntry(validEntry)
      expect(result).toEqual(returnedRow)
      expect(supabase.from).toHaveBeenCalledWith("zakat_wealth_entries")
      expect(mockInsert).toHaveBeenCalledWith([validEntry])
    })
  })

  describe("updateOrdinaryEntryMetadata", () => {
    it("updates safe metadata fields on an existing entry", async () => {
      const updatedRow = {
        id: "entry-1",
        user_id: "user-1",
        entry_date: "2026-10-28",
        entry_type: "ACQUIRED" as const,
        category: "CASH" as const,
        source: "Updated Source",
        amount_inr: 10000,
        quantity: null,
        purity_carat: null,
        linked_entry_id: null,
        description: "Updated Description",
        notes: "Updated Notes",
        correction_of_entry_id: null,
        created_at: "2026-10-28T00:00:00Z",
        updated_at: "2026-10-28T01:00:00Z",
      }

      const mockSingle = vi.fn().mockResolvedValue({ data: updatedRow, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
      vi.mocked(supabase.from).mockReturnValue({ update: mockUpdate } as any)

      const result = await updateOrdinaryEntryMetadata("entry-1", {
        description: "Updated Description",
        notes: "Updated Notes",
        source: "Updated Source",
      })

      expect(supabase.from).toHaveBeenCalledWith("zakat_wealth_entries")
      expect(mockUpdate).toHaveBeenCalledWith({
        description: "Updated Description",
        notes: "Updated Notes",
        source: "Updated Source",
      })
      expect(mockEq).toHaveBeenCalledWith("id", "entry-1")
      expect(result).toEqual(updatedRow)
    })
  })

  describe("deleteOrdinaryEntry", () => {
    it("deletes an ordinary entry by ID", async () => {
      const mockEq = vi.fn().mockResolvedValue({ error: null })
      const mockDelete = vi.fn().mockReturnValue({ eq: mockEq })
      vi.mocked(supabase.from).mockReturnValue({ delete: mockDelete } as any)

      await expect(deleteOrdinaryEntry("entry-1")).resolves.toBeUndefined()
      expect(supabase.from).toHaveBeenCalledWith("zakat_wealth_entries")
      expect(mockDelete).toHaveBeenCalled()
      expect(mockEq).toHaveBeenCalledWith("id", "entry-1")
    })
  })

  describe("createPairedConversion RPC caller", () => {
    it("calls create_zakat_paired_conversion RPC with exact parameters", async () => {
      const rpcResult = {
        source_entry_id: "leg-out",
        dest_entry_id: "leg-in",
        amount_inr: 50000,
        entry_date: "2026-10-28",
      }

      vi.mocked(supabase.rpc).mockResolvedValue({ data: rpcResult, error: null } as any)

      const result = await createPairedConversion({
        date: "2026-10-28",
        sourceCategory: "CASH",
        destCategory: "GOLD",
        amountInr: 50000,
        source: "Gold Shop",
        description: "Gold Ring",
        destQuantity: 6.5,
        destPurityCarat: 22,
      })

      expect(supabase.rpc).toHaveBeenCalledWith("create_zakat_paired_conversion", {
        p_date: "2026-10-28",
        p_source_category: "CASH",
        p_dest_category: "GOLD",
        p_amount_inr: 50000,
        p_source: "Gold Shop",
        p_description: "Gold Ring",
        p_source_quantity: null,
        p_source_purity_carat: null,
        p_dest_quantity: 6.5,
        p_dest_purity_carat: 22,
      })
      expect(result).toEqual(rpcResult)
    })
  })

  describe("deletePairedConversion RPC caller", () => {
    it("calls delete_zakat_paired_conversion RPC with entry ID", async () => {
      const rpcResult = {
        deleted_entry_id: "leg-out",
        deleted_linked_id: "leg-in",
        status: "DELETED",
      }

      vi.mocked(supabase.rpc).mockResolvedValue({ data: rpcResult, error: null } as any)

      const result = await deletePairedConversion("leg-out")
      expect(supabase.rpc).toHaveBeenCalledWith("delete_zakat_paired_conversion", {
        p_entry_id: "leg-out",
      })
      expect(result).toEqual(rpcResult)
    })
  })

  describe("fetchDailyMetalRates", () => {
    it("maps gold and silver rates with their source statuses", async () => {
      const mockRates: ZakatDailyMetalRateRow[] = [
        {
          id: "rate-1",
          rate_date: "2026-10-28",
          metal: "GOLD",
          currency: "INR",
          rate_per_gram_24k: 7850.5,
          rate_per_gram_22k: 7196.2,
          rate_per_gram_18k: 5887.8,
          source_status: "LIVE",
          fetched_at: "2026-10-28T04:00:00Z",
          provider: "GoldAPI.io",
        },
        {
          id: "rate-2",
          rate_date: "2026-10-28",
          metal: "SILVER",
          currency: "INR",
          rate_per_gram_24k: 92.4,
          rate_per_gram_22k: null,
          rate_per_gram_18k: null,
          source_status: "LIVE",
          fetched_at: "2026-10-28T04:00:00Z",
          provider: "GoldAPI.io",
        },
      ]

      const mockLimit = vi.fn().mockResolvedValue({ data: mockRates, error: null })
      const mockOrder = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockSelect = vi.fn().mockReturnValue({ order: mockOrder })
      vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as any)

      const rates = await fetchDailyMetalRates()
      expect(rates).toEqual({
        goldRate: 7850.5,
        silverRate: 92.4,
        goldStatus: "LIVE",
        silverStatus: "LIVE",
      })
    })

    it("returns UNAVAILABLE fallback when database fetch fails", async () => {
      const mockLimit = vi.fn().mockResolvedValue({ data: null, error: new Error("Network error") })
      const mockOrder = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockSelect = vi.fn().mockReturnValue({ order: mockOrder })
      vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as any)

      const rates = await fetchDailyMetalRates()
      expect(rates).toEqual({
        goldRate: null,
        silverRate: null,
        goldStatus: "UNAVAILABLE",
        silverStatus: "UNAVAILABLE",
      })
    })
  })

  describe("fetchHistoricalMetalRates", () => {
    it("invokes fetch-metal-rates Edge Function with action: 'history' and requested days", async () => {
      const mockPoints: HistoricalMetalRatePoint[] = [
        {
          date: "2026-10-25",
          goldRate: 11900.5,
          silverRate: 149.5,
          gold22k: 10900.0,
          gold18k: 8900.0,
          source: "GoldAPI.io (LBMA Close)",
          status: "MARKET_CLOSE",
          isLive: false,
        },
        {
          date: "2026-10-30",
          goldRate: 11943.5651,
          silverRate: 150.4976,
          gold22k: 10948.268,
          gold18k: 8957.6738,
          source: "GoldAPI.io (Live Spot)",
          status: "LIVE_SPOT",
          isLive: true,
        },
      ]

      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: {
          success: true,
          mode: "history",
          data: {
            fromDate: "2026-10-01",
            toDate: "2026-10-30",
            observationCount: 2,
            points: mockPoints,
          },
        },
        error: null,
      })

      const result = await fetchHistoricalMetalRates(30)

      expect(supabase.functions.invoke).toHaveBeenCalledWith("fetch-metal-rates", {
        body: { action: "ibja_history", days: 30, sessionMode: "close" },
      })
      expect(result).toHaveLength(2)
      expect(result[0].goldRate).toBe(11900.5)
      expect(result[1].isLive).toBe(true)
    })

    it("supports 7-day timeframe", async () => {
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: {
          success: true,
          mode: "history",
          data: {
            fromDate: "2026-10-24",
            toDate: "2026-10-30",
            observationCount: 0,
            points: [],
          },
        },
        error: null,
      })

      const result = await fetchHistoricalMetalRates(7)

      expect(supabase.functions.invoke).toHaveBeenCalledWith("fetch-metal-rates", {
        body: { action: "ibja_history", days: 7, sessionMode: "close" },
      })
      expect(result).toEqual([])
    })

    it("throws error when edge function invocation returns an error", async () => {
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: null,
        error: new Error("Network timeout"),
      })

      await expect(fetchHistoricalMetalRates(30)).rejects.toThrow("Network timeout")
    })

    it("throws error when response payload indicates success: false", async () => {
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: { success: false, error: "Upstream rate limit exceeded" },
        error: null,
      })

      await expect(fetchHistoricalMetalRates(30)).rejects.toThrow("Upstream rate limit exceeded")
    })
  })

  describe("fetchUserSettings and saveUserSettings", () => {
    it("fetches settings for user", async () => {
      const mockSettings: ZakatUserSettingsRow = {
        user_id: "user-1",
        preferred_nisab_standard: "SILVER",
        silver_nisab_grams: 612.36,
        gold_nisab_grams: 87.48,
        hijri_day_offset: 0,
        custom_hawl_start_date: null,
        is_hawl_start_date_confirmed: false,
        created_at: "2026-10-28T00:00:00Z",
        updated_at: "2026-10-28T00:00:00Z",
      }

      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: mockSettings, error: null })
      const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as any)

      const result = await fetchUserSettings("user-1")
      expect(supabase.from).toHaveBeenCalledWith("zakat_user_settings")
      expect(mockEq).toHaveBeenCalledWith("user_id", "user-1")
      expect(result).toEqual(mockSettings)
    })

    it("saves/upserts settings for user", async () => {
      const settingsPayload = {
        user_id: "user-1",
        preferred_nisab_standard: "GOLD" as const,
        hijri_day_offset: 1,
      }

      const returnedSettings = {
        ...settingsPayload,
        silver_nisab_grams: 612.36,
        gold_nisab_grams: 87.48,
        custom_hawl_start_date: null,
        is_hawl_start_date_confirmed: false,
        created_at: "2026-10-28T00:00:00Z",
        updated_at: "2026-10-28T00:00:00Z",
      }

      const mockSingle = vi.fn().mockResolvedValue({ data: returnedSettings, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockUpsert = vi.fn().mockReturnValue({ select: mockSelect })
      vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as any)

      const result = await saveUserSettings(settingsPayload)
      expect(supabase.from).toHaveBeenCalledWith("zakat_user_settings")
      expect(mockUpsert).toHaveBeenCalledWith(settingsPayload)
      expect(result).toEqual(returnedSettings)
    })
  })

  describe("fetchHawlRecords", () => {
    it("fetches hawl records for user ordered by hawl_start_date descending", async () => {
      const mockRecords: ZakatHawlRecordRow[] = [
        {
          id: "hawl-1",
          user_id: "user-1",
          hawl_start_date: "2025-10-01",
          hawl_anniversary_date: "2026-09-20",
          hijri_start_year: 1447,
          hijri_start_month: 4,
          hijri_start_day: 8,
          status: "HAWL_COMPLETED_DUE",
          is_confirmed: true,
          net_wealth_at_start: 100000,
          net_wealth_at_anniversary: 150000,
          zakat_due_inr: 3750,
          zakat_paid_inr: 3750,
          created_at: "2025-10-01T00:00:00Z",
          updated_at: "2026-09-20T00:00:00Z",
        },
      ]

      const mockOrder = vi.fn().mockResolvedValue({ data: mockRecords, error: null })
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as any)

      const result = await fetchHawlRecords("user-1")
      expect(supabase.from).toHaveBeenCalledWith("zakat_hawl_records")
      expect(mockEq).toHaveBeenCalledWith("user_id", "user-1")
      expect(mockOrder).toHaveBeenCalledWith("hawl_start_date", { ascending: false })
      expect(result).toEqual(mockRecords)
    })
  })

  describe("evaluateLiveUserZakat integration", () => {
    it("orchestrates entries, settings, rates, and evaluates live Zakat status correctly", async () => {
      const mockEntries: ZakatWealthEntryRow[] = [
        {
          id: "e1",
          user_id: "user-1",
          entry_date: "2025-10-01",
          entry_type: "ACQUIRED",
          category: "CASH",
          source: "Capital",
          amount_inr: 200000,
          quantity: null,
          purity_carat: null,
          linked_entry_id: null,
          description: "Initial cash",
          notes: null,
          correction_of_entry_id: null,
          created_at: "2025-10-01T00:00:00Z",
          updated_at: "2025-10-01T00:00:00Z",
        },
        {
          id: "e2",
          user_id: "user-1",
          entry_date: "2025-11-01",
          entry_type: "LIABILITY_INCURRED",
          category: "LIABILITIES_IMMEDIATE",
          source: "Supplier Debt",
          amount_inr: 50000,
          quantity: null,
          purity_carat: null,
          linked_entry_id: null,
          description: "Due immediately",
          notes: null,
          correction_of_entry_id: null,
          created_at: "2025-11-01T00:00:00Z",
          updated_at: "2025-11-01T00:00:00Z",
        },
      ]

      const mockSettings: ZakatUserSettingsRow = {
        user_id: "user-1",
        preferred_nisab_standard: "SILVER",
        silver_nisab_grams: 612.36,
        gold_nisab_grams: 87.48,
        hijri_day_offset: 0,
        custom_hawl_start_date: "2025-10-01",
        is_hawl_start_date_confirmed: true,
        created_at: "2025-10-01T00:00:00Z",
        updated_at: "2025-10-01T00:00:00Z",
      }

      const mockRates: ZakatDailyMetalRateRow[] = [
        {
          id: "r1",
          rate_date: "2026-10-28",
          metal: "SILVER",
          currency: "INR",
          rate_per_gram_24k: 90.0,
          rate_per_gram_22k: null,
          rate_per_gram_18k: null,
          source_status: "LIVE",
          fetched_at: "2026-10-28T00:00:00Z",
          provider: "GoldAPI",
        },
      ]

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === "zakat_wealth_entries") {
          const mockOrder2 = vi.fn().mockResolvedValue({ data: mockEntries, error: null })
          const mockOrder1 = vi.fn().mockReturnValue({ order: mockOrder2 })
          const mockEq = vi.fn().mockReturnValue({ order: mockOrder1 })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        if (table === "zakat_user_settings") {
          const mockSingle = vi.fn().mockResolvedValue({ data: mockSettings, error: null })
          const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        if (table === "zakat_daily_metal_rates") {
          const mockEq = vi.fn().mockResolvedValue({ data: mockRates, error: null })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        return {} as any
      })

      const evaluation = await evaluateLiveUserZakat("user-1", "2026-10-28")

      // Net wealth = 200,000 (cash) - 50,000 (debt) = 150,000
      expect(evaluation.balances.netEligibleWealth).toBe(150000)
      // Nisab = 612.36 * 90 = 55,112.40
      expect(evaluation.nisabValueInr).toBe(55112.4)
      expect(evaluation.isNisabMet).toBe(true)
      expect(evaluation.hawlStatus).toBe("HAWL_COMPLETED_DUE")
      // Zakat due = 150,000 * 0.025 = 3,750
      expect(evaluation.estimatedZakatDue).toBe(3750)
      expect(evaluation.rateSourceStatus).toBe("LIVE")
    })

    it("correctly handles STALE metal rates and propagates STALE status to output", async () => {
      const mockEntries: ZakatWealthEntryRow[] = [
        {
          id: "e1",
          user_id: "user-1",
          entry_date: "2025-10-01",
          entry_type: "ACQUIRED",
          category: "CASH",
          source: "Capital",
          amount_inr: 100000,
          quantity: null,
          purity_carat: null,
          linked_entry_id: null,
          description: "Initial cash",
          notes: null,
          correction_of_entry_id: null,
          created_at: "2025-10-01T00:00:00Z",
          updated_at: "2025-10-01T00:00:00Z",
        },
      ]

      const mockRates: ZakatDailyMetalRateRow[] = [
        {
          id: "r1",
          rate_date: "2026-10-25",
          metal: "SILVER",
          currency: "INR",
          rate_per_gram_24k: 88.0,
          rate_per_gram_22k: null,
          rate_per_gram_18k: null,
          source_status: "STALE",
          fetched_at: "2026-10-25T00:00:00Z",
          provider: "GoldAPI",
        },
      ]

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === "zakat_wealth_entries") {
          const mockOrder2 = vi.fn().mockResolvedValue({ data: mockEntries, error: null })
          const mockOrder1 = vi.fn().mockReturnValue({ order: mockOrder2 })
          const mockEq = vi.fn().mockReturnValue({ order: mockOrder1 })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        if (table === "zakat_user_settings") {
          const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null })
          const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        if (table === "zakat_daily_metal_rates") {
          const mockEq = vi.fn().mockResolvedValue({ data: mockRates, error: null })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        return {} as any
      })

      const evaluation = await evaluateLiveUserZakat("user-1", "2026-10-28")
      expect(evaluation.rateSourceStatus).toBe("STALE")
      expect(evaluation.isNisabMet).toBe(true)
    })

    it("correctly handles UNAVAILABLE metal rates gracefully without crashing", async () => {
      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === "zakat_wealth_entries") {
          const mockOrder2 = vi.fn().mockResolvedValue({ data: [], error: null })
          const mockOrder1 = vi.fn().mockReturnValue({ order: mockOrder2 })
          const mockEq = vi.fn().mockReturnValue({ order: mockOrder1 })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        if (table === "zakat_user_settings") {
          const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null })
          const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        if (table === "zakat_daily_metal_rates") {
          const mockEq = vi.fn().mockResolvedValue({ data: [], error: null })
          return { select: vi.fn().mockReturnValue({ eq: mockEq }) } as any
        }
        return {} as any
      })

      const evaluation = await evaluateLiveUserZakat("user-1", "2026-10-28")
      expect(evaluation.rateSourceStatus).toBe("UNAVAILABLE")
      expect(evaluation.nisabValueInr).toBeNull()
      expect(evaluation.isNisabMet).toBe(false)
      expect(evaluation.estimatedZakatDue).toBe(0)
    })
  })

  describe("Security & Validation edge cases", () => {
    it("strictly isolates queries by user_id across all entry fetches", async () => {
      const mockEq = vi.fn().mockReturnValue({
        order: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
      })
      vi.mocked(supabase.from).mockReturnValue({
        select: vi.fn().mockReturnValue({ eq: mockEq }),
      } as any)

      await fetchWealthEntries("target-user-uuid-123")
      expect(mockEq).toHaveBeenCalledWith("user_id", "target-user-uuid-123")
    })

    it("prevents direct entry creation when entry_type is CONVERSION", async () => {
      await expect(
        insertOrdinaryEntry({
          user_id: "user-1",
          entry_date: "2026-10-28",
          entry_type: "CONVERSION",
          category: "CASH",
          source: "Illegal Direct Conversion",
          amount_inr: 5000,
          quantity: null,
          purity_carat: null,
          linked_entry_id: null,
          description: "Direct conversion",
          notes: null,
          correction_of_entry_id: null,
        })
      ).rejects.toThrow("Cannot create conversion entries directly. Use createPairedConversion().")
    })
  })

  describe("Indian Bullion & Valuation Workflows", () => {
    it("fetchIndianBullionRates calls edge function with action: 'ibja_rates' and returns all 5 gold purities and silver", async () => {
      const mockPayload = {
        provider: "TrackLivePrice",
        original_benchmark: "IBJA",
        currency: "INR",
        unit: "g",
        source_status: "LIVE",
        effective_date: "2026-10-30",
        published_at: "2026-10-30 PM Closing",
        retrieved_at: "2026-10-30T17:00:00Z",
        attribution: "TrackLivePrice (https://trackliveprice.com) - Original Benchmark: IBJA",
        gold: {
          purity_999: 14005.4,
          purity_995: 13949.3,
          purity_916: 12828.9,
          purity_750: 10504.1,
          purity_585: 8193.2,
          am: 14089.1,
          pm: 14005.4,
          session: "PM",
        },
        silver: {
          purity_999: 181.34,
          am: 183.8,
          pm: 181.34,
          session: "PM",
        },
      }

      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: { success: true, mode: "ibja_rates", data: mockPayload },
        error: null,
      })

      const rates = await fetchIndianBullionRates()
      expect(supabase.functions.invoke).toHaveBeenCalledWith("fetch-metal-rates", {
        body: { action: "ibja_rates" },
      })
      expect(rates).not.toBeNull()
      expect(rates?.gold.purity_999).toBe(14005.4)
      expect(rates?.gold.purity_995).toBe(13949.3)
      expect(rates?.gold.purity_916).toBe(12828.9)
      expect(rates?.gold.purity_750).toBe(10504.1)
      expect(rates?.gold.purity_585).toBe(8193.2)
      expect(rates?.silver.purity_999).toBe(181.34)
      expect(rates?.gold.session).toBe("PM")
    })

    it("saveManualIbjaRates invokes edge function with action: 'save_manual_ibja'", async () => {
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: { success: true, mode: "save_manual_ibja" },
        error: null,
      })

      const ok = await saveManualIbjaRates({
        rateDate: "2026-10-30",
        session: "PM",
        gold999: 14005.4,
        gold916: 12828.9,
        silver999: 181.34,
        enteredBy: "Test Auditor",
        notes: "Verified against ibjarates.com",
      })

      expect(supabase.functions.invoke).toHaveBeenCalledWith("fetch-metal-rates", {
        body: {
          action: "save_manual_ibja",
          rateDate: "2026-10-30",
          session: "PM",
          gold999: 14005.4,
          gold916: 12828.9,
          silver999: 181.34,
          enteredBy: "Test Auditor",
          notes: "Verified against ibjarates.com",
        },
      })
      expect(ok).toBe(true)
    })

    it("fetchIndianBullionRates retries with anon Authorization header when initial invocation encounters 401", async () => {
      // First invoke fails with 401
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: null,
        error: { context: { status: 401 }, message: "FunctionsHttpError: Edge Function returned a non-2xx status code" } as any,
      })

      // Retry invoke succeeds with anon key
      const mockPayload = {
        provider: "TrackLivePrice",
        original_benchmark: "IBJA",
        currency: "INR",
        unit: "g",
        source_status: "LIVE",
        effective_date: "2026-10-30",
        published_at: "2026-10-30 PM Closing",
        retrieved_at: "2026-10-30T17:00:00Z",
        gold: { purity_999: 14005.4, session: "PM" },
        silver: { purity_999: 181.34, session: "PM" },
      }
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: { success: true, mode: "ibja_rates", data: mockPayload },
        error: null,
      })

      const rates = await fetchIndianBullionRates()

      expect(supabase.functions.invoke).toHaveBeenCalledTimes(2)
      expect(rates).not.toBeNull()
      expect(rates?.gold.purity_999).toBe(14005.4)
    })

    it("fetchHistoricalMetalRates retries with anon Authorization header when initial invocation encounters 401", async () => {
      // First invoke fails with 401
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: null,
        error: { status: 401, message: "Unauthorized: Invalid or expired caller token" } as any,
      })

      // Retry invoke succeeds with anon key
      const mockPoints = [
        {
          date: "2026-10-30",
          goldRate: 14005.4,
          silverRate: 181.34,
          source: "TrackLivePrice",
          status: "MARKET_CLOSE",
          isLive: false,
        },
      ]
      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: {
          success: true,
          mode: "ibja_history",
          data: { points: mockPoints },
        },
        error: null,
      })

      const points = await fetchHistoricalMetalRates(30)

      expect(supabase.functions.invoke).toHaveBeenCalledTimes(2)
      expect(points).toHaveLength(1)
      expect(points[0].goldRate).toBe(14005.4)
    })

    it("manages Srinagar local resale rates in localStorage", () => {
      localStorage.clear()
      expect(fetchSrinagarLocalRates()).toEqual([])

      const created = saveSrinagarLocalRate({
        jewellerName: "Sarafa Jeweller Lal Chowk",
        metal: "GOLD",
        purity: "916",
        buyBackRate: 12400.0,
        verifiedAt: "2026-10-30",
        enteredBy: "Aaqib",
        verificationNote: "Verified resale rate for hallmarked 22k jewellery",
      })

      expect(created.id).toBeDefined()
      expect(created.currency).toBe("INR")
      expect(created.unit).toBe("g")

      const list = fetchSrinagarLocalRates()
      expect(list).toHaveLength(1)
      expect(list[0].jewellerName).toBe("Sarafa Jeweller Lal Chowk")

      const active = getActiveSrinagarLocalRate()
      expect(active?.id).toBe(created.id)

      deleteSrinagarLocalRate(created.id)
      expect(fetchSrinagarLocalRates()).toEqual([])
    })

    it("evaluates live Zakat using Srinagar local resale quote when selected", async () => {
      localStorage.clear()
      const srinagarQuote = saveSrinagarLocalRate({
        jewellerName: "Zaina Kadal Jewellers",
        metal: "GOLD",
        purity: "999",
        buyBackRate: 13500.0,
        verifiedAt: "2026-10-30",
        enteredBy: "Aaqib",
      })

      const mockEntries: ZakatWealthEntryRow[] = [
        {
          id: "entry-1",
          user_id: "user-1",
          entry_date: "2026-10-01",
          entry_type: "ACQUIRED",
          category: "GOLD",
          source: "Gold Bar",
          amount_inr: 0,
          quantity: 100, // 100g 24k gold
          purity_carat: 24,
          linked_entry_id: null,
          description: "100g Gold",
          notes: null,
          correction_of_entry_id: null,
          created_at: "2026-10-01T00:00:00Z",
          updated_at: "2026-10-01T00:00:00Z",
        },
      ]

      const mockSelectEntries = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: mockEntries, error: null }),
          }),
        }),
      })

      const mockSelectSettings = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              user_id: "user-1",
              preferred_nisab_standard: "GOLD",
              silver_nisab_grams: 612.36,
              gold_nisab_grams: 87.48,
              hijri_day_offset: 0,
              custom_hawl_start_date: null,
              is_hawl_start_date_confirmed: false,
            },
            error: null,
          }),
        }),
      })

      const mockSelectRates = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue({
              data: [
                {
                  rate_date: "2026-10-30",
                  metal: "GOLD",
                  rate_per_gram_24k: 14000.0,
                  source_status: "LIVE",
                },
                {
                  rate_date: "2026-10-30",
                  metal: "SILVER",
                  rate_per_gram_24k: 180.0,
                  source_status: "LIVE",
                },
              ],
              error: null,
            }),
          }),
        }),
        order: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                rate_date: "2026-10-30",
                metal: "GOLD",
                rate_per_gram_24k: 14000.0,
                source_status: "LIVE",
              },
              {
                rate_date: "2026-10-30",
                metal: "SILVER",
                rate_per_gram_24k: 180.0,
                source_status: "LIVE",
              },
            ],
            error: null,
          }),
        }),
      })

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === "zakat_wealth_entries") return { select: mockSelectEntries } as any
        if (table === "zakat_user_settings") return { select: mockSelectSettings } as any
        if (table === "zakat_daily_metal_rates") return { select: mockSelectRates } as any
        return {} as any
      })

      const result = await evaluateLiveUserZakat("user-1", "2026-10-30", "SRINAGAR_LOCAL", srinagarQuote.id)

      // Gold revalued at 100g * 13500 (Srinagar quote) = 1,350,000 INR (instead of 14000 national benchmark)
      expect(result.balances.goldValuation).toBe(1350000)
      expect(result.valuationSourceDescription).toContain("Srinagar Local Resale Quote")
      expect(result.valuationSourceDescription).toContain("Zaina Kadal Jewellers")
    })

    it("supports dual independent Srinagar local Gold (916) and Silver (999) quotes with purity-matched valuation", async () => {
      localStorage.clear()
      const goldQuote = saveSrinagarLocalRate({
        jewellerName: "Lal Chowk Gold House",
        metal: "GOLD",
        purity: "916",
        buyBackRate: 12400.0,
        verifiedAt: "2026-10-30",
        enteredBy: "Aaqib",
      })
      const silverQuote = saveSrinagarLocalRate({
        jewellerName: "Sarafa Silver Works",
        metal: "SILVER",
        purity: "999",
        buyBackRate: 195.0,
        verifiedAt: "2026-10-30",
        enteredBy: "Aaqib",
      })

      const activeQuotes = getActiveSrinagarQuotesByMetal()
      expect(activeQuotes.gold?.id).toBe(goldQuote.id)
      expect(activeQuotes.silver?.id).toBe(silverQuote.id)

      const updatedSilver = updateSrinagarLocalRate(silverQuote.id, { buyBackRate: 205 })
      expect(updatedSilver?.buyBackRate).toBe(205)

      const resolved = resolveActiveValuationRates({
        valuationSource: "SRINAGAR_LOCAL",
        srinagarGoldQuote: activeQuotes.gold,
        srinagarSilverQuote: updatedSilver,
      })

      expect(resolved.gold22k).toBe(12400)
      expect(resolved.gold24k).toBe(13527.27)
      expect(resolved.silver999).toBe(205)
      expect(resolved.goldStatus).toBe("MANUAL")
      expect(resolved.silverStatus).toBe("MANUAL")
    })

    it("persists manual metal rate override offline when edge function is unreachable and preserves timestamp", async () => {
      clearManualMetalRateOverride()
      localStorage.clear()

      vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
        data: null,
        error: new Error("Network offline"),
      })

      const result = await applyManualMetalRates({
        rateDate: "2026-11-01",
        session: "PM",
        gold999: 14100,
        gold916: 12915,
        gold750: 10575,
        silver999: 190,
        enteredBy: "Auditor",
        notes: "Offline override",
      })

      expect(result.syncedToCloud).toBe(false)
      expect(result.saved.gold999).toBe(14100)
      expect(result.saved.silver999).toBe(190)

      const persisted = getManualMetalRateOverride()
      expect(persisted?.gold916).toBe(12915)
      expect(persisted?.currency).toBe("INR")
      expect(persisted?.updatedAt).toBeDefined()
    })
  })

  describe("Editable Ledger Operations & Rollback Guards", () => {
    const baseEntry: ZakatWealthEntryRow = {
      id: "orig-1",
      user_id: "user-1",
      entry_date: "2026-10-01",
      entry_type: "ACQUIRED",
      category: "CASH",
      source: "Salary",
      amount_inr: 50000,
      quantity: null,
      purity_carat: null,
      linked_entry_id: null,
      description: "Monthly savings",
      notes: null,
      correction_of_entry_id: null,
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    }

    it("updates metadata in place when no financial fields changed", async () => {
      const updatedRow = { ...baseEntry, description: "Updated memo", notes: "Verified" }
      const mockSingle = vi.fn().mockResolvedValue({ data: updatedRow, error: null })
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
      const mockEq = vi.fn().mockReturnValue({ select: mockSelect })
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })

      vi.mocked(supabase.from).mockReturnValue({ update: mockUpdate } as any)

      const res = await updateOrdinaryEntry({
        existingEntry: baseEntry,
        updates: {
          entry_date: baseEntry.entry_date,
          entry_type: baseEntry.entry_type,
          category: baseEntry.category,
          source: baseEntry.source,
          amount_inr: baseEntry.amount_inr,
          quantity: null,
          purity_carat: null,
          linked_entry_id: null,
          description: "Updated memo",
          notes: "Verified",
          correction_of_entry_id: null,
        },
      })

      expect(mockUpdate).toHaveBeenCalledWith({
        description: "Updated memo",
        notes: "Verified",
        source: "Salary",
      })
      expect(res.id).toBe("orig-1")
    })

    it("inserts replacement row first and deletes original on financial edit (and rolls back on delete error)", async () => {
      const newRow = { ...baseEntry, id: "new-2", amount_inr: 65000 }
      const mockInsertSingle = vi.fn().mockResolvedValue({ data: newRow, error: null })
      const mockInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ single: mockInsertSingle }),
      })
      const mockDeleteEq = vi
        .fn()
        // First delete (old entry orig-1) fails
        .mockResolvedValueOnce({ error: new Error("RESTRICT violation") })
        // Second delete (rollback new-2) succeeds
        .mockResolvedValueOnce({ error: null })

      vi.mocked(supabase.from).mockReturnValue({
        insert: mockInsert,
        delete: vi.fn().mockReturnValue({ eq: mockDeleteEq }),
      } as any)

      await expect(
        updateOrdinaryEntry({
          existingEntry: baseEntry,
          updates: {
            entry_date: baseEntry.entry_date,
            entry_type: baseEntry.entry_type,
            category: baseEntry.category,
            source: baseEntry.source,
            amount_inr: 65000,
            quantity: null,
            purity_carat: null,
            linked_entry_id: null,
            description: baseEntry.description,
            notes: null,
            correction_of_entry_id: null,
          },
        })
      ).rejects.toThrow("RESTRICT violation")

      // Verified rollback cleaned up newly inserted row
      expect(mockDeleteEq).toHaveBeenNthCalledWith(1, "id", "orig-1")
      expect(mockDeleteEq).toHaveBeenNthCalledWith(2, "id", "new-2")
    })

    it("rejects financial edits when dependent audit corrections exist", async () => {
      await expect(
        updateOrdinaryEntry({
          existingEntry: baseEntry,
          hasDependentCorrections: true,
          updates: {
            entry_date: baseEntry.entry_date,
            entry_type: baseEntry.entry_type,
            category: baseEntry.category,
            source: baseEntry.source,
            amount_inr: 70000,
            quantity: null,
            purity_carat: null,
            linked_entry_id: null,
            description: baseEntry.description,
            notes: null,
            correction_of_entry_id: null,
          },
        })
      ).rejects.toThrow(/dependent audit corrections/i)
    })

    it("updatePairedConversion creates replacement pair first and deletes old pair", async () => {
      vi.mocked(supabase.rpc)
        .mockResolvedValueOnce({
          data: {
            source_entry_id: "new-out",
            dest_entry_id: "new-in",
            amount_inr: 30000,
            entry_date: "2026-10-30",
          },
          error: null,
        } as any)
        .mockResolvedValueOnce({
          data: { deleted_entry_id: "old-out", deleted_linked_id: "old-in", status: "DELETED" },
          error: null,
        } as any)

      const res = await updatePairedConversion("old-out", {
        date: "2026-10-30",
        sourceCategory: "CASH",
        destCategory: "GOLD",
        amountInr: 30000,
        destQuantity: 2.5,
        destPurityCarat: 24,
      })

      expect(res.source_entry_id).toBe("new-out")
      expect(supabase.rpc).toHaveBeenNthCalledWith(1, "create_zakat_paired_conversion", expect.any(Object))
      expect(supabase.rpc).toHaveBeenNthCalledWith(2, "delete_zakat_paired_conversion", {
        p_entry_id: "old-out",
      })
    })

    it("live evaluation without explicit date queries latest DB rates instead of strictly failing when today's row is absent", async () => {
      const mockLimit = vi.fn().mockResolvedValue({
        data: [
          {
            id: "r-gold",
            rate_date: "2026-12-05",
            metal: "GOLD",
            currency: "INR",
            rate_per_gram_24k: 13500,
            rate_per_gram_22k: 12375,
            rate_per_gram_18k: 10125,
            source_status: "LIVE",
            fetched_at: "2026-12-05T12:00:00Z",
            provider: "IBJA",
          },
          {
            id: "r-silver",
            rate_date: "2026-12-05",
            metal: "SILVER",
            currency: "INR",
            rate_per_gram_24k: 175,
            rate_per_gram_22k: null,
            rate_per_gram_18k: null,
            source_status: "LIVE",
            fetched_at: "2026-12-05T12:00:00Z",
            provider: "IBJA",
          },
        ],
        error: null,
      })

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === "zakat_wealth_entries") {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                order: vi.fn().mockReturnValue({
                  order: vi.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            }),
          } as any
        }
        if (table === "zakat_user_settings") {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          } as any
        }
        if (table === "zakat_daily_metal_rates") {
          return {
            select: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({ limit: mockLimit }),
            }),
          } as any
        }
        return {} as any
      })

      const evaluation = await evaluateLiveUserZakat("user-1", undefined, "IBJA_BENCHMARK")
      expect(mockLimit).toHaveBeenCalledWith(4)
      expect(evaluation.ratePerGramUsed).toBe(175)
      expect(evaluation.nisabValueInr).not.toBeNull()
    })

    it("resolveActiveValuationRates prefers Srinagar silver quote date over stale benchmark date and reads DB metadata fallback", () => {
      const resolvedSrinagarSilverOnly = resolveActiveValuationRates({
        valuationSource: "SRINAGAR_LOCAL",
        dailyRates: {
          goldRate: 14000,
          silverRate: 180,
          goldStatus: "LIVE",
          silverStatus: "LIVE",
        },
        indianRates: {
          provider: "TrackLivePrice",
          original_benchmark: "IBJA",
          currency: "INR",
          unit: "g",
          source_status: "LIVE",
          effective_date: "2026-11-01",
          published_at: "2026-11-01 PM",
          retrieved_at: "2026-11-01T12:00:00Z",
          attribution: "TrackLivePrice",
          gold: { purity_999: 14000, purity_995: null, purity_916: 12824, purity_750: 10500, purity_585: null, am: null, pm: 14000, session: "PM" },
          silver: { purity_999: 180, am: null, pm: 180, session: "PM" },
        },
        srinagarSilverQuote: {
          id: "srn-silver-1",
          jewellerName: "Kashmir Silver House",
          metal: "SILVER",
          purity: "999",
          buyBackRate: 192,
          currency: "INR",
          unit: "g",
          verifiedAt: "2026-12-07",
          enteredBy: "Aaqib",
        },
      })

      expect(resolvedSrinagarSilverOnly.effectiveDate).toBe("2026-12-07")
      expect(resolvedSrinagarSilverOnly.gold24k).toBe(14000)
      expect(resolvedSrinagarSilverOnly.silver999).toBe(192)
      expect(resolvedSrinagarSilverOnly.sourceDescription).toContain("Gold: IBJA Benchmark")

      const resolvedDbFallback = resolveActiveValuationRates({
        valuationSource: "IBJA_BENCHMARK",
        dailyRates: {
          goldRate: 13800,
          silverRate: 170,
          goldStatus: "STALE",
          silverStatus: "STALE",
        },
        dailyMetadata: {
          effectiveDate: "2026-12-04",
          updatedAt: "2026-12-04T15:00:00Z",
          gold22kRate: 12640,
          gold18kRate: 10350,
          goldProvider: "IBJA",
          silverProvider: "IBJA",
        },
      })

      expect(resolvedDbFallback.effectiveDate).toBe("2026-12-04")
      expect(resolvedDbFallback.updatedAt).toBe("2026-12-04T15:00:00Z")
      expect(resolvedDbFallback.gold22k).toBe(12640)
      expect(resolvedDbFallback.gold18k).toBe(10350)
    })

    it("evaluateLiveUserZakat skips redundant fetches when preloaded data is supplied", async () => {
      vi.clearAllMocks()

      const evalOut = await evaluateLiveUserZakat(
        "user-1",
        "2026-12-07",
        "IBJA_BENCHMARK",
        undefined,
        {
          entries: [
            {
              id: "g-22k",
              user_id: "user-1",
              entry_date: "2025-01-01",
              entry_type: "ACQUIRED",
              category: "GOLD",
              source: "Jewelry",
              amount_inr: 50000,
              quantity: 10,
              purity_carat: 22,
              linked_entry_id: null,
              description: "10g 22k chain",
              notes: null,
              correction_of_entry_id: null,
              created_at: "2025-01-01T00:00:00Z",
              updated_at: "2025-01-01T00:00:00Z",
            },
          ],
          settings: null,
          dailyRates: {
            goldRate: 14000,
            silverRate: 180,
            goldStatus: "LIVE",
            silverStatus: "LIVE",
          },
          dailyMetadata: {
            effectiveDate: "2026-12-07",
            updatedAt: "2026-12-07T10:00:00Z",
            gold22kRate: 12824,
            gold18kRate: 10500,
            goldProvider: "IBJA",
            silverProvider: "IBJA",
          },
        }
      )

      expect(supabase.from).not.toHaveBeenCalled()
      expect(evalOut.balances.goldValuation).toBe(128240)
    })
  })
})
