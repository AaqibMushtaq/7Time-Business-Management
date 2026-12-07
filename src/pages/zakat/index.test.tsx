import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import ZakatPage from "./index"
import * as zakatService from "@/services/zakatService"
import type { ZakatWealthEntryRow, ZakatUserSettingsRow, ZakatEvaluationOutput } from "@/types/zakat"

// Mock useAuth hook
vi.mock("@/components/auth/useAuth", () => ({
  useAuth: () => ({
    user: { id: "test-user-123", email: "user@7time.com" },
    signOut: vi.fn(),
  }),
}))

// Mock zakatService
vi.mock("@/services/zakatService", async (importOriginal) => {
  const actual = await importOriginal<typeof zakatService>()
  return {
    ...actual,
    fetchWealthEntries: vi.fn(),
    fetchUserSettings: vi.fn(),
    fetchDailyMetalRates: vi.fn(),
    fetchDailyMetalRatesMetadata: vi.fn().mockResolvedValue(null),
    fetchIndianBullionRates: vi.fn().mockResolvedValue({
      gold999: { purity: "24k", purity_carat: 24, rate: 8000.0, session: "PM", unit: "INR_PER_GRAM", effective_date: "2026-10-30" },
      gold916: { purity: "22k", purity_carat: 22, rate: 7333.3, session: "PM", unit: "INR_PER_GRAM", effective_date: "2026-10-30" },
      gold750: { purity: "18k", purity_carat: 18, rate: 6000.0, session: "PM", unit: "INR_PER_GRAM", effective_date: "2026-10-30" },
      gold585: { purity: "14k", purity_carat: 14, rate: 4680.0, session: "PM", unit: "INR_PER_GRAM", effective_date: "2026-10-30" },
      silver999: { purity: "999", purity_carat: null, rate: 90.0, session: "PM", unit: "INR_PER_GRAM", effective_date: "2026-10-30" },
      currency: "INR",
      effective_date: "2026-10-30",
      source_status: "LIVE",
      provider: "IBJA via TrackLivePrice",
      retrieved_at: "2026-10-30T17:00:00Z",
    }),
    fetchSrinagarLocalRates: vi.fn().mockReturnValue([]),
    getActiveSrinagarLocalRate: vi.fn().mockReturnValue(null),
    getValuationSourcePreference: vi.fn().mockReturnValue("IBJA_BENCHMARK"),
    setValuationSourcePreference: vi.fn(),
    evaluateLiveUserZakat: vi.fn(),
    fetchHawlRecords: vi.fn().mockResolvedValue([]),
    deleteOrdinaryEntry: vi.fn(),
    deletePairedConversion: vi.fn(),
    insertOrdinaryEntry: vi.fn(),
    updateOrdinaryEntry: vi.fn(),
    createPairedConversion: vi.fn(),
    updatePairedConversion: vi.fn(),
    saveUserSettings: vi.fn(),
    saveManualIbjaRates: vi.fn(),
    applyManualMetalRates: vi.fn(),
    saveSrinagarLocalRate: vi.fn(),
    deleteSrinagarLocalRate: vi.fn(),
  }
})

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
}

describe("ZakatPage Component", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const mockEvaluation: ZakatEvaluationOutput = {
    evaluationDate: "2026-10-30",
    balances: {
      cashAndBank: 150000,
      goldValuation: 75000,
      silverValuation: 10000,
      businessInventory: 50000,
      strongReceivables: 20000,
      investments: 0,
      otherEligibleAssets: 0,
      totalEligibleAssets: 305000,
      deductibleLiabilities: 30000,
      netEligibleWealth: 275000,
      nonDeductibleLiabilities: 0,
      excludedDoubtfulReceivables: 0,
      totalPureGoldGrams: 9.375,
      totalPureSilverGrams: 111.11,
    },
    nisabStandardUsed: "SILVER",
    nisabGramsUsed: 612.36,
    ratePerGramUsed: 90.0,
    nisabValueInr: 55112.4,
    isNisabMet: true,
    amountAboveOrBelowNisab: 219887.6,
    nisabProgressPercent: 498.98,
    hawlStatus: "HAWL_COMPLETED_DUE",
    hawlStartDate: "2025-10-01",
    hawlAnniversaryDate: "2026-09-20",
    hijriStartDate: { day: 9, month: 4, year: 1447, monthName: "Rabi' al-Thani", formatted: "9 Rabi' al-Thani 1447 AH" },
    hijriAnniversaryDate: { day: 9, month: 4, year: 1448, monthName: "Rabi' al-Thani", formatted: "9 Rabi' al-Thani 1448 AH" },
    daysRemainingInHawl: 0,
    estimatedZakatDue: 6875,
    rateSourceStatus: "LIVE",
    isProvisionalRate: false,
    hasHistoricalRateGaps: false,
    notesAndDisclaimers: [],
  }

  const mockRates = {
    silverRate: 90.0,
    goldRate: 8000.0,
    silverStatus: "LIVE" as const,
    goldStatus: "LIVE" as const,
  }

  const mockSettings: ZakatUserSettingsRow = {
    user_id: "test-user-123",
    preferred_nisab_standard: "SILVER",
    silver_nisab_grams: 612.36,
    gold_nisab_grams: 87.48,
    hijri_day_offset: 0,
    custom_hawl_start_date: "2025-10-01",
    is_hawl_start_date_confirmed: true,
    created_at: "2025-10-01T00:00:00Z",
    updated_at: "2025-10-01T00:00:00Z",
  }

  const mockEntries: ZakatWealthEntryRow[] = [
    {
      id: "entry-1",
      user_id: "test-user-123",
      entry_date: "2026-10-01",
      entry_type: "ACQUIRED",
      category: "CASH",
      source: "Salary",
      amount_inr: 150000,
      quantity: null,
      purity_carat: null,
      linked_entry_id: null,
      description: "October Salary Savings",
      notes: null,
      correction_of_entry_id: null,
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    },
    {
      id: "entry-2",
      user_id: "test-user-123",
      entry_date: "2026-10-15",
      entry_type: "CONVERSION",
      category: "GOLD",
      source: "Jewelry Purchase",
      amount_inr: 75000,
      quantity: 9.375,
      purity_carat: 24,
      linked_entry_id: "entry-3",
      description: "[Conversion In] Gold Bullion",
      notes: null,
      correction_of_entry_id: null,
      created_at: "2026-10-15T00:00:00Z",
      updated_at: "2026-10-15T00:00:00Z",
    },
  ]

  it("renders page title, Hanafi badge, and core metric summary cards", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    // Wait for content to render
    await waitFor(() => {
      expect(screen.getByText("Zakat Tracker")).toBeDefined()
    })

    // Check Hanafi badge
    expect(screen.getByText("Hanafi Fiqh Engine")).toBeDefined()

    // Check Metrics
    expect(screen.getByText("Net Eligible Wealth")).toBeDefined()
    expect(screen.getByText("Nisab Threshold (SILVER)")).toBeDefined()
    expect(screen.getByText("Hawl Status")).toBeDefined()
    expect(screen.getByText("Estimated Zakat Due (2.5%)")).toBeDefined()

    // Check Values
    expect(screen.getByText("ANNIVERSARY REACHED")).toBeDefined()
    expect(screen.getByText(/Nisab threshold satisfied/i)).toBeDefined()
  })

  it("displays metal spot rates with LIVE status tag", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("● LIVE RATES")).toBeDefined()
      expect(screen.getByText("₹8,000/g")).toBeDefined()
      expect(screen.getByText("₹90/g")).toBeDefined()
    })
  })

  it("renders ledger entries table with rows, types, and amounts", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("October Salary Savings")).toBeDefined()
      expect(screen.getByText("[Conversion In] Gold Bullion")).toBeDefined()
      expect(screen.getByText("9.375g (24k)")).toBeDefined()
    })
  })

  it("switches to Asset Breakdown tab and displays category cards", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("Asset Breakdown")).toBeDefined()
    })

    // Click Asset Breakdown Tab
    fireEvent.click(screen.getByText("Asset Breakdown"))

    expect(screen.getByText("Cash & Bank Balances")).toBeDefined()
    expect(screen.getByText("Gold Assets Valuation")).toBeDefined()
    expect(screen.getByText("Silver Assets Valuation")).toBeDefined()
    expect(screen.getByText("Trade / Business Inventory")).toBeDefined()
    expect(screen.getByText("Deductible Immediate Liabilities")).toBeDefined()
  })

  it("switches to Hawl & Fiqh Rulings tab and displays lunar dates and rules", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("Hawl & Fiqh Rulings")).toBeDefined()
    })

    // Click Hawl Tab
    fireEvent.click(screen.getByText("Hawl & Fiqh Rulings"))

    expect(screen.getByText("Hanafi Fiqh Hawl Methodology")).toBeDefined()
    expect(screen.getByText("Active Hawl Start Date")).toBeDefined()
    expect(screen.getByText("Hawl Anniversary (Due Date)")).toBeDefined()
    expect(screen.getByText(/Mid-Year Inflow & Zero Depletion Rules/i)).toBeDefined()
  })

  it("opens AddEntryModal when Add Wealth Entry button is clicked", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("Add Wealth Entry")).toBeDefined()
    })

    fireEvent.click(screen.getByText("Add Wealth Entry"))

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeDefined()
      expect(screen.getByText("Asset / Debt Category")).toBeDefined()
    })
  })

  it("opens TransferModal when Transfer / Convert button is clicked", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("Transfer / Convert")).toBeDefined()
    })

    fireEvent.click(screen.getByText("Transfer / Convert"))

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeDefined()
      expect(screen.getByText(/Asset Transfer \/ Conversion/i)).toBeDefined()
      expect(screen.getByText(/Double-Entry Ledger Guarantee/i)).toBeDefined()
    })
  })

  it("renders EmptyState when entries array is empty", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue([])
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(null)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue({
      ...mockEvaluation,
      balances: {
        ...mockEvaluation.balances,
        netEligibleWealth: 0,
        totalEligibleAssets: 0,
      },
      isNisabMet: false,
      hawlStatus: "BELOW_NISAB",
      estimatedZakatDue: 0,
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("No Wealth Entries Recorded")).toBeDefined()
      expect(screen.getByText("Add First Asset")).toBeDefined()
    })
  })

  it("renders ErrorState with retry button when query fails", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockRejectedValue(new Error("Database disconnected"))
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(null)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockRejectedValue(new Error("Database disconnected"))

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("Failed to Load Zakat Tracker")).toBeDefined()
      expect(screen.getByRole("button", { name: /retry/i })).toBeDefined()
    })
  })

  it("renders valuation source selector pills and switches between modes", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId("val-source-ibja-benchmark")).toBeDefined()
      expect(screen.getByTestId("val-source-srinagar-local")).toBeDefined()
      expect(screen.getByTestId("val-source-ibja-manual")).toBeDefined()
    })

    // Click Srinagar Local Resale
    fireEvent.click(screen.getByTestId("val-source-srinagar-local"))
    expect(zakatService.setValuationSourcePreference).toHaveBeenCalledWith("SRINAGAR_LOCAL")
    await waitFor(() => {
      expect(screen.getByText("Add Srinagar Quote")).toBeDefined()
    })

    // Click Manual IBJA Entry
    fireEvent.click(screen.getByTestId("val-source-ibja-manual"))
    expect(zakatService.setValuationSourcePreference).toHaveBeenCalledWith("IBJA_MANUAL")
    await waitFor(() => {
      expect(screen.getByText("Enter IBJA Rate")).toBeDefined()
    })
  })

  it("opens SrinagarResaleModal when Add Srinagar Quote is clicked", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId("val-source-srinagar-local")).toBeDefined()
    })

    fireEvent.click(screen.getByTestId("val-source-srinagar-local"))
    const addQuoteBtn = await screen.findByText("Add Srinagar Quote")
    fireEvent.click(addQuoteBtn)

    await waitFor(() => {
      expect(screen.getByText("Record Srinagar Local Jeweller Resale Quote")).toBeDefined()
      expect(screen.getByLabelText(/Jeweller \/ Sarafa Shop Name/i)).toBeDefined()
    })
  })

  it("opens ManualIbjaModal when Enter IBJA Rate is clicked", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId("val-source-ibja-manual")).toBeDefined()
    })

    fireEvent.click(screen.getByTestId("val-source-ibja-manual"))
    const enterRateBtn = await screen.findByText("Enter IBJA Rate")
    fireEvent.click(enterRateBtn)

    await waitFor(() => {
      expect(screen.getByText("Record Verified IBJA Benchmark Rates")).toBeDefined()
      expect(screen.getByText(/Official Benchmark Source:/i)).toBeDefined()
    })
  })

  it("displays stale warning banner when rate status is STALE", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue({
      ...mockRates,
      goldStatus: "STALE",
      silverStatus: "STALE",
    })
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue({
      ...mockEvaluation,
      rateSourceStatus: "STALE",
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("⚠ STALE RATES")).toBeDefined()
      expect(screen.getByText(/Domestic Benchmark Rates are Stale/i)).toBeDefined()
      expect(screen.getByText("Verify & Enter from ibjarates.com")).toBeDefined()
    })
  })

  it("displays category-wise Asset Summary and Overall Financial Summary totals accurately", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue({
      ...mockEvaluation,
      balances: {
        ...mockEvaluation.balances,
        bankBalance: 100000,
        cashBalance: 40000,
        digitalWalletBalance: 10000,
        investments: 25000,
        otherEligibleAssets: 5000,
        totalEligibleAssets: 335000,
        deductibleLiabilities: 30000,
        netEligibleWealth: 305000,
      },
      estimatedZakatDue: 7625,
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId("zakat-financial-summary")).toBeDefined()
    })

    expect(screen.getByTestId("zakat-category-bank").textContent).toContain("₹1,00,000.00")
    expect(screen.getByTestId("zakat-category-cash").textContent).toContain("₹40,000.00")
    expect(screen.getByTestId("zakat-category-digital_wallet").textContent).toContain("₹10,000.00")
    expect(screen.getByTestId("zakat-category-gold").textContent).toContain("₹75,000.00")
    expect(screen.getByTestId("zakat-category-silver").textContent).toContain("₹10,000.00")
    expect(screen.getByTestId("zakat-category-business").textContent).toContain("₹50,000.00")
    expect(screen.getByTestId("zakat-category-investments").textContent).toContain("₹25,000.00")
    expect(screen.getByTestId("zakat-category-receivables").textContent).toContain("₹20,000.00")
    expect(screen.getByTestId("zakat-category-other").textContent).toContain("₹5,000.00")

    expect(screen.getByTestId("zakat-assets-subtotal").textContent).toContain("₹3,35,000.00")
    expect(screen.getByTestId("zakat-summary-total-assets").textContent).toContain("₹3,35,000.00")
    expect(screen.getByTestId("zakat-summary-liabilities").textContent).toContain("-₹30,000.00")
    expect(screen.getByTestId("zakat-summary-net-wealth").textContent).toContain("₹3,05,000.00")
    expect(screen.getByTestId("zakat-summary-nisab").textContent).toContain("₹55,112.40")
    expect(screen.getByTestId("zakat-summary-payable").textContent).toContain("₹7,625.00")
  })

  it("opens pre-populated edit dialog for ordinary entries and persists updated amount cleanly", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)
    vi.mocked(zakatService.updateOrdinaryEntry).mockResolvedValue({
      ...mockEntries[0],
      amount_inr: 175000,
      description: "Revised October Savings",
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    const editButtons = await screen.findAllByRole("button", { name: "Edit entry" })
    fireEvent.click(editButtons[0])

    expect(await screen.findByText("Edit Wealth Entry")).toBeDefined()
    const amountInput = screen.getByLabelText(/Amount \/ Value/i) as HTMLInputElement
    expect(amountInput.value).toBe("150000")

    fireEvent.change(amountInput, { target: { value: "175000" } })
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: "Revised October Savings" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }))

    await waitFor(() => {
      expect(zakatService.updateOrdinaryEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          existingEntry: expect.objectContaining({ id: "entry-1" }),
          updates: expect.objectContaining({
            amount_inr: 175000,
            description: "Revised October Savings",
          }),
        })
      )
    })
  })

  it("cancels edit cleanly without calling update mutation", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    const editButtons = await screen.findAllByRole("button", { name: "Edit entry" })
    fireEvent.click(editButtons[0])

    expect(await screen.findByText("Edit Wealth Entry")).toBeDefined()
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: "Should Be Discarded" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
    expect(zakatService.updateOrdinaryEntry).not.toHaveBeenCalled()
  })

  it("opens paired conversion edit modal for CONVERSION entries and saves via updatePairedConversion", async () => {
    const pairedCashOut: ZakatWealthEntryRow = {
      id: "entry-3",
      user_id: "test-user-123",
      entry_date: "2026-10-15",
      entry_type: "CONVERSION",
      category: "CASH",
      source: "Asset Conversion",
      amount_inr: -75000,
      quantity: null,
      purity_carat: null,
      linked_entry_id: "entry-2",
      description: "[Conversion Out] Gold Bullion",
      notes: null,
      correction_of_entry_id: null,
      created_at: "2026-10-15T00:00:00Z",
      updated_at: "2026-10-15T00:00:00Z",
    }

    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue([mockEntries[1], pairedCashOut])
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)
    vi.mocked(zakatService.updatePairedConversion).mockResolvedValue({
      source_entry_id: "new-3",
      dest_entry_id: "new-2",
      amount_inr: 80000,
      entry_date: "2026-10-15",
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    const editButtons = await screen.findAllByRole("button", { name: "Edit entry" })
    fireEvent.click(editButtons[0])

    expect(await screen.findByText("Edit Asset Transfer / Conversion")).toBeDefined()
    const amountInput = screen.getByLabelText(/Transfer Amount/i) as HTMLInputElement
    fireEvent.change(amountInput, { target: { value: "80000" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }))

    await waitFor(() => {
      expect(zakatService.updatePairedConversion).toHaveBeenCalledWith(
        "entry-2",
        expect.objectContaining({
          sourceCategory: "CASH",
          destCategory: "GOLD",
          amountInr: 80000,
          destQuantity: 9.375,
          destPurityCarat: 24,
        })
      )
    })
  })

  it("derives gold valuation automatically from weight x purity market rate in AddEntryModal and recalculates immediately", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    const addBtn = await screen.findByText("Add Wealth Entry")
    fireEvent.click(addBtn)

    fireEvent.change(screen.getByLabelText(/Asset \/ Debt Category/i), {
      target: { value: "GOLD" },
    })

    // 10g * 22K rate (8000 * 22 / 24 = 7333.33/g) = 73,333.30
    const weightInput = screen.getByLabelText(/Weight \(Grams\)/i)
    const puritySelect = screen.getByLabelText(/Gold Purity/i)
    fireEvent.change(weightInput, { target: { value: "10" } })
    fireEvent.change(puritySelect, { target: { value: "22" } })

    expect(screen.getByTestId("applicable-metal-rate").textContent).toContain("₹7,333.33/g")
    expect(screen.getByTestId("derived-metal-valuation").textContent).toContain("₹73,333.30")

    // Switching to 18K (6000/g) & 15g updates valuation immediately -> 90,000.00
    fireEvent.change(puritySelect, { target: { value: "18" } })
    fireEvent.change(weightInput, { target: { value: "15" } })

    expect(screen.getByTestId("applicable-metal-rate").textContent).toContain("₹6,000.00/g")
    expect(screen.getByTestId("derived-metal-valuation").textContent).toContain("₹90,000.00")
  })

  it("displays dynamic market value (weight x current rate) in ledger rows rather than stale purchase price", async () => {
    const entriesWithHistoricalCost: ZakatWealthEntryRow[] = [
      {
        ...mockEntries[0], // 150000 CASH
      },
      {
        ...mockEntries[1], // 9.375g 24k GOLD with historical purchase cost 50,000 (current value = 9.375 * 8000 = 75,000)
        entry_type: "ACQUIRED",
        linked_entry_id: null,
        amount_inr: 50000,
      },
    ]

    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(entriesWithHistoricalCost)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText("₹75,000")).toBeDefined()
      expect(screen.getByText(/Cost: ₹50,000/)).toBeDefined()
    })
  })

  it("applies manual Gold and Silver rate overrides via ManualIbjaModal and labels them clearly", async () => {
    localStorage.clear()
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue({
      ...mockEvaluation,
      rateSourceStatus: "MANUAL",
    })
    vi.mocked(zakatService.applyManualMetalRates).mockResolvedValue({
      saved: {
        gold999: 9500,
        gold916: 8708.33,
        gold750: 7125,
        gold585: 5541.67,
        silver999: 120,
        currency: "INR",
        effectiveDate: "2026-10-30",
        updatedAt: "2026-10-30T10:00:00Z",
        enteredBy: "User",
      },
      syncedToCloud: true,
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    const editRatesBtn = await screen.findByText("Edit Manual Rates")
    fireEvent.click(editRatesBtn)

    const goldInput = await screen.findByLabelText(/Gold 24K/i)
    const silverInput = screen.getByLabelText(/Silver 999/i)
    fireEvent.change(goldInput, { target: { value: "9500" } })
    fireEvent.change(silverInput, { target: { value: "120" } })

    fireEvent.click(screen.getByRole("button", { name: /Apply Manual Rates/i }))

    await waitFor(() => {
      expect(zakatService.applyManualMetalRates).toHaveBeenCalledWith(
        expect.objectContaining({
          gold999: 9500,
          silver999: 120,
        })
      )
      expect(screen.getByText("✍ MANUAL RATES")).toBeDefined()
    })
  })

  it("displays protected archived Hawl snapshots on Hawl & Fiqh Rulings tab", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)
    vi.mocked(zakatService.fetchHawlRecords).mockResolvedValue([
      {
        id: "hawl-2025",
        user_id: "test-user-123",
        hawl_start_date: "2024-09-15",
        hawl_anniversary_date: "2025-09-04",
        hijri_start_year: 1446,
        hijri_start_month: 3,
        hijri_start_day: 12,
        status: "HAWL_COMPLETED_DUE",
        is_confirmed: true,
        net_wealth_at_start: 120000,
        net_wealth_at_anniversary: 220000,
        zakat_due_inr: 5500,
        zakat_paid_inr: 5500,
        created_at: "2025-09-04T00:00:00Z",
        updated_at: "2025-09-04T00:00:00Z",
      },
    ])

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText("Hawl & Fiqh Rulings"))

    expect(
      await screen.findByText(/Archived & Historical Hawl Snapshots \(Protected\)/i)
    ).toBeDefined()
    expect(screen.getByText(/2024-09-15 → 2025-09-04/)).toBeDefined()
    expect(screen.getByText(/Zakat Due: ₹5,500/)).toBeDefined()
  })

  it("auto-switches entryType to LIABILITY_INCURRED when Immediate Debt category is chosen so debts are never ignored", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByText("Add Wealth Entry"))

    const categorySelect = screen.getByLabelText(/Asset \/ Debt Category/i) as HTMLSelectElement
    const entryTypeSelect = screen.getByLabelText(/Entry Type/i) as HTMLSelectElement
    expect(entryTypeSelect.value).toBe("ACQUIRED")

    fireEvent.change(categorySelect, { target: { value: "LIABILITIES_IMMEDIATE" } })
    expect(entryTypeSelect.value).toBe("LIABILITY_INCURRED")

    fireEvent.change(categorySelect, { target: { value: "CASH" } })
    expect(entryTypeSelect.value).toBe("ACQUIRED")
  })

  it("preserves original amount_inr during metadata-only edits on GOLD entries so live rate drift does not force financial replacement", async () => {
    const goldEntry: ZakatWealthEntryRow = {
      ...mockEntries[1],
      id: "gold-meta-1",
      entry_type: "ACQUIRED",
      linked_entry_id: null,
      amount_inr: 50000, // original recorded cost when gold was lower
      quantity: 9.375,
      purity_carat: 24,
      description: "Old gold coin description",
    }

    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue([goldEntry])
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)
    vi.mocked(zakatService.updateOrdinaryEntry).mockResolvedValue({
      ...goldEntry,
      description: "Updated coin description",
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    const editBtn = await screen.findByRole("button", { name: "Edit entry" })
    fireEvent.click(editBtn)

    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: "Updated coin description" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }))

    await waitFor(() => {
      expect(zakatService.updateOrdinaryEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          updates: expect.objectContaining({
            amount_inr: 50000,
            description: "Updated coin description",
          }),
        })
      )
    })
  })

  it("renders accurate Hawl status labels for PROVISIONAL_TRACKING and HAWL_COMPLETED_EXEMPT and handles empty filter recovery", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue({
      ...mockEvaluation,
      hawlStatus: "PROVISIONAL_TRACKING",
      daysRemainingInHawl: 42,
      estimatedZakatDue: 0,
    })

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    expect(await screen.findByText("42 Days Left")).toBeDefined()
    expect(screen.getByText(/· Provisional/)).toBeDefined()

    // Filter to a category without entries -> renders filter-specific empty state with reset button
    fireEvent.click(screen.getByText("LIABILITIES LONG TERM"))
    expect(await screen.findByText("No Entries in LIABILITIES LONG TERM")).toBeDefined()
    fireEvent.click(screen.getByText(/Show All Entries/i))
    expect(await screen.findByText("October Salary Savings")).toBeDefined()
  })

  it("displays deletion errors inside ConfirmDialog when database delete is rejected", async () => {
    vi.mocked(zakatService.fetchWealthEntries).mockResolvedValue(mockEntries)
    vi.mocked(zakatService.fetchUserSettings).mockResolvedValue(mockSettings)
    vi.mocked(zakatService.fetchDailyMetalRates).mockResolvedValue(mockRates)
    vi.mocked(zakatService.evaluateLiveUserZakat).mockResolvedValue(mockEvaluation)
    vi.mocked(zakatService.deleteOrdinaryEntry).mockRejectedValue(
      new Error("Referenced by dependent audit correction")
    )

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ZakatPage />
      </QueryClientProvider>
    )

    const deleteButtons = await screen.findAllByRole("button", { name: "Delete entry" })
    fireEvent.click(deleteButtons[0])

    fireEvent.click(await screen.findByRole("button", { name: "Confirm Delete" }))

    expect(
      await screen.findByText(/Referenced by dependent audit correction/i)
    ).toBeDefined()
  })
})

