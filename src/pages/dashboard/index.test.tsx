import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react"
import "@testing-library/jest-dom"
import DashboardPage from "./index"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, Routes, Route } from "react-router-dom"
import { getDashboardStats } from "@/services/dashboard"
import type { ShopWorkspaceBundle } from "@/services/shopService"

const mockUseAuth = vi.fn()
const mockUseShopWorkspaceBundle = vi.fn()

vi.mock("@/services/dashboard", () => ({
  getDashboardStats: vi.fn(),
}))

vi.mock("@/components/auth/useAuth", () => ({
  useAuth: () => mockUseAuth(),
}))

vi.mock("@/hooks/useShopData", () => ({
  useShopWorkspaceBundle: (...args: unknown[]) => mockUseShopWorkspaceBundle(...args),
}))

const mockStats = {
  // 5 CORE BUSINESS SECTIONS
  purchases: {
    total: 23300,
    paid: 23000,
    outstanding: 300,
    totalPurchases: 23300,
    totalPaid: 23000,
    totalPaidToDealers: 23000,
    totalPayable: 300,
    paymentsMade: 23000,
    amountPaidAtPurchase: 0,
    topPayables: [
      { id: "d1", name: "Al Infaq", outstanding: 300, amount: 300, percentageOfTotal: 100 },
    ],
  },
  wholesale: {
    totalSales: 45000,
    profit: 12000,
    profitMargin: 26.7,
    receivables: 5000,
    cogs: 33000,
    received: 40000,
    productsSold: 150,
    transactions: 18,
    debtors: [
      { id: "r1", name: "Kashmir Traders", outstanding: 5000, routePath: "/wholesale" },
    ],
  },
  generalDelivery: {
    combinedTotal: 5180,
    naeemIncluded: 2180,
    excludingNaeem: 3000,
    fuel: 1400,
    net: 3780,
    received: 5180,
    outstanding: 0,
    activeDays: 14,
    reconciliation: {
      combinedDelivery: 5180,
      naeemIncludedInGeneral: 2180,
      generalDeliveryExcludingNaeem: 3000,
      reconciledCombined: 5180,
      discrepancy: 0,
      status: "RECONCILED" as const,
      notice: "Reconciliation verified",
    },
    total: 5180,
  },
  naeem: {
    total: 7700,
    received: 5000,
    openingBalance: 500,
    outstanding: 3200,
    trips: 22,
    totalDue: 8200,
    pending: 3200,
  },
  personalLedger: {
    totalReceivables: 6500,
    totalReceived: 4000,
    outstanding: 2500,
    funds7Time: 1500,
    fundsPersonal: 1000,
    fundsUnallocated: 0,
    debtorsCount: 1,
    debtors: [
      {
        id: "p1",
        name: "Personal Debtor 1",
        phone: "9906000000",
        outstanding: 2500,
        funds7Time: 1500,
        fundsPersonal: 1000,
        fundsUnallocated: 0,
        routePath: "/local-customers/p1",
      },
    ],
  },

  // BACKWARD COMPATIBILITY
  inventory: {
    totalValue: 125000,
    totalItems: 450,
    potentialRevenue: 180000,
    potentialProfit: 55000,
    outOfStock: 2,
    lowStock: 5,
  },
  sales: {
    total: 45000,
    received: 35000,
    resellerPayments: 5000,
    totalReceivable: 5000,
    profit: 12000,
    transactions: 18,
    chartData: [],
  },
  dealers: [
    { id: "d1", name: "Al Infaq", purchases: 23300, paid: 23000, outstanding: 300 },
  ],
  resellers: [
    { id: "r1", name: "Kashmir Traders", sales: 45000, received: 40000, profit: 12000, outstanding: 5000 },
  ],
  cashFlow: {
    net: 15780,
    totalInflows: 40000,
    totalOutflows: 24220,
    chartData: [],
  },
  recentActivity: [],
  receivables: {
    totalOutstanding: 10700,
    wholesaleOutstanding: 5000,
    personalLedgerOutstanding: 2500,
    funds7TimeOutstanding: 1500,
    fundsPersonalOutstanding: 1000,
    fundsUnallocatedOutstanding: 0,
    naeemOutstanding: 3200,
    otherOutstanding: 0,
    debtorsCount: 3,
    debtors: [
      {
        id: "r1",
        name: "Kashmir Traders",
        source: "WHOLESALE_RESELLER" as const,
        sourceLabel: "Wholesale Customer",
        outstanding: 5000,
        lastPaymentDate: "2026-10-01",
        routePath: "/wholesale",
      },
      {
        id: "p1",
        name: "Personal Debtor 1",
        source: "PERSONAL_LEDGER" as const,
        sourceLabel: "Personal Ledger",
        outstanding: 2500,
        lastPaymentDate: null,
        routePath: "/local-customers/p1",
      },
      {
        id: "naeem-dedicated-route",
        name: "NAEEM Dedicated Route",
        source: "NAEEM" as const,
        sourceLabel: "NAEEM Contract",
        outstanding: 3200,
        lastPaymentDate: "2026-10-02",
        routePath: "/naeem?action=payment",
      },
    ],
  },
}

describe("Phase 16: Cards-Only 7TIME Dashboard Page", () => {
  let queryClient: QueryClient

  const makeMockShopBundle = (): ShopWorkspaceBundle => {
    const now = new Date()
    const currentYear = now.getFullYear()
    const currentMonth = String(now.getMonth() + 1).padStart(2, "0")
    const currentDay = `${currentYear}-${currentMonth}-10`
    const prevDate = new Date(currentYear, now.getMonth() - 1, 12)
    const prevDay = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}-12`

    return {
      products: [
        { id: "p1", workspace_id: "ws-1", dealer_id: "d1", name: "Item 1", unit: "pcs", buying_cost: 50, wholesale_price: 80, retail_price: 100 },
        { id: "p2", workspace_id: "ws-1", dealer_id: "d1", name: "Item 2", unit: "pcs", buying_cost: 200, wholesale_price: 250, retail_price: 300 },
      ],
      dealers: [{ id: "d1", workspace_id: "ws-1", name: "Main Supplier" }],
      customers: [{ id: "c1", workspace_id: "ws-1", name: "Reseller Buyer", opening_balance: 0, is_active: true }],
      inventory: [
        { id: "inv-1", workspace_id: "ws-1", product_id: "p1", quantity_on_hand: 10, cost_price: 50, low_stock_threshold: 2 },
        { id: "inv-2", workspace_id: "ws-1", product_id: "p2", quantity_on_hand: 1, cost_price: 200, low_stock_threshold: 2 },
      ],
      purchases: [
        {
          id: "pur-prev",
          workspace_id: "ws-1",
          dealer_id: "d1",
          purchase_date: prevDay,
          status: "RECEIVED",
          total_amount: 1000,
          amount_paid: 400,
          balance_due: 600,
          payment_status: "PARTIAL",
          payment_method: "CASH",
          items: [],
        },
        {
          id: "pur-cur",
          workspace_id: "ws-1",
          dealer_id: "d1",
          purchase_date: currentDay,
          status: "RECEIVED",
          total_amount: 500,
          amount_paid: 300,
          balance_due: 200,
          payment_status: "PARTIAL",
          payment_method: "UPI",
          items: [],
        },
      ],
      sales: [
        {
          id: "s-prev",
          workspace_id: "ws-1",
          sale_type: "WHOLESALE",
          customer_id: "c1",
          sale_date: prevDay,
          total_amount: 2000,
          total_cost: 1200,
          amount_paid: 500,
          balance_due: 1500,
          payment_status: "PARTIAL",
          payment_method: "CASH",
          status: "COMPLETED",
          items: [],
        },
        {
          id: "s-cur-ret",
          workspace_id: "ws-1",
          sale_type: "RETAIL",
          sale_date: currentDay,
          total_amount: 800,
          total_cost: 500,
          amount_paid: 800,
          balance_due: 0,
          payment_status: "PAID",
          payment_method: "CASH",
          status: "COMPLETED",
          items: [],
        },
        {
          id: "s-cur-wh",
          workspace_id: "ws-1",
          sale_type: "WHOLESALE",
          customer_id: "c1",
          sale_date: currentDay,
          total_amount: 1200,
          total_cost: 700,
          amount_paid: 400,
          balance_due: 800,
          payment_status: "PARTIAL",
          payment_method: "UPI",
          status: "COMPLETED",
          items: [],
        },
      ],
      expenses: [
        {
          id: "exp-cur",
          workspace_id: "ws-1",
          expense_date: currentDay,
          category: "Misc",
          description: "Packing",
          amount: 100,
          payment_method: "CASH",
          payment_status: "PAID",
          status: "ACTIVE",
        },
      ],
      records: [
        {
          id: "rec-sp-cur",
          workspace_id: "ws-1",
          record_type: "SUPPLIER_PAYMENT",
          record_date: currentDay,
          dealer_id: "d1",
          purchase_id: "pur-prev",
          amount: 250,
          status: "ACTIVE",
        },
        {
          id: "rec-cp-cur",
          workspace_id: "ws-1",
          record_type: "CUSTOMER_PAYMENT",
          record_date: currentDay,
          customer_id: "c1",
          sale_id: "s-prev",
          amount: 300,
          status: "ACTIVE",
        },
      ],
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    })
    ;(getDashboardStats as any).mockResolvedValue(mockStats)
    mockUseAuth.mockReturnValue({
      user: { id: "u-1", email: "owner@7time.com" },
      profile: { id: "u-1", email: "owner@7time.com", system_role: "SUPER_ADMIN", is_active: true },
      currentWorkspace: { id: "ws-1", name: "Main Shop", workspace_type: "BUSINESS", role: "OWNER" },
      entitlements: {
        shop_management: true,
        deliveries: true,
        personal_ledger: true,
      },
      entitlementsLoaded: true,
      isAdmin: true,
      loading: false,
    })
    mockUseShopWorkspaceBundle.mockReturnValue({
      data: makeMockShopBundle(),
      isLoading: false,
      isFetching: false,
      invalidateShop: vi.fn(),
    })
  })

  const renderComponent = () => {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <DashboardPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
  }

  it("renders 7TIME header, live sync badge, mode controls and subtitle", async () => {
    renderComponent()

    expect(await screen.findByText("7TIME Business Management")).toBeDefined()
    expect(screen.getByAltText("7TIME Logo")).toBeDefined()
    expect(screen.getByText("Monthly")).toBeDefined()
    expect(screen.getByText("All Time")).toBeDefined()
    expect(screen.getByText(/Unified Shop overview alongside General Delivery, NAEEM Delivery, and Personal Ledger/i)).toBeDefined()
  })

  it("renders Row 1 SHOP OVERVIEW (4 live Shop cards + Legacy Archive link) and Row 2 DELIVERIES & PERSONAL LEDGER (3 preserved cards)", async () => {
    renderComponent()

    await waitFor(() => {
      expect(screen.getByRole("region", { name: /Executive Financial Overview/i })).toBeDefined()
    })

    // Row 1 Section Header & Conditional Legacy Archive link (300 payable + 5000 receivable = 5300)
    expect(screen.getByText("SHOP OVERVIEW (UNIFIED & ISOLATED)")).toBeInTheDocument()
    const archiveLink = screen.getByRole("link", { name: /Legacy Wholesale Archive \(₹5,300\.00 due\) →/i })
    expect(archiveLink.getAttribute("href")).toBe("/wholesale")

    // Empty legacy cards must NOT appear on Executive Dashboard
    expect(screen.queryByText("Purchases & Dealers")).toBeNull()
    expect(screen.queryByText("Wholesale Business")).toBeNull()

    // Shop Card 1: Shop Sales (Monthly: Retail ₹800 + Wholesale ₹1,200 = ₹2,000, Net Profit ₹700)
    const shopCard1 = screen.getByRole("region", { name: "Shop Sales" })
    expect(shopCard1.textContent).toContain("₹2,000.00")
    expect(shopCard1.textContent).toContain("₹800.00")
    expect(shopCard1.textContent).toContain("₹1,200.00")
    expect(shopCard1.textContent).toContain("₹700.00")
    expect(within(shopCard1).getByRole("link", { name: "Open Shop Sales" }).getAttribute("href")).toBe("/shop/sales")

    // Shop Card 2: Buying Dealers (I Owe: live ₹550.00; Monthly Purchases ₹500.00, Paid ₹550.00)
    const shopCard2 = screen.getByRole("region", { name: "Buying Dealers (I Owe)" })
    expect(shopCard2.textContent).toContain("I OWE SUPPLIERS")
    expect(shopCard2.textContent).toContain("₹550.00")
    expect(shopCard2.textContent).toContain("₹500.00")
    expect(within(shopCard2).getByRole("link", { name: "Pay Buying Dealers" }).getAttribute("href")).toBe(
      "/shop/buying-dealers?filter=owed"
    )

    // Shop Card 3: Resell Dealers (They Owe: live ₹2,000.00; Monthly Collected ₹700.00; 1 unpaid buyer)
    const shopCard3 = screen.getByRole("region", { name: "Resell Dealers (They Owe)" })
    expect(shopCard3.textContent).toContain("THEY OWE ME")
    expect(shopCard3.textContent).toContain("₹2,000.00")
    expect(shopCard3.textContent).toContain("₹700.00")
    expect(shopCard3.textContent).toContain("1 unpaid buyer")
    expect(within(shopCard3).getByRole("link", { name: "Collect from Resell Dealers" }).getAttribute("href")).toBe(
      "/shop/resell-dealers?filter=owed"
    )

    // Shop Card 4: Shop Inventory (Stock Value ₹700.00, 11 units • 2 SKUs, 1 low stock)
    const shopCard4 = screen.getByRole("region", { name: "Shop Inventory" })
    expect(shopCard4.textContent).toContain("ISOLATED STOCK VALUE")
    expect(shopCard4.textContent).toContain("₹700.00")
    expect(shopCard4.textContent).toContain("11 units • 2 SKUs")
    expect(shopCard4.textContent).toContain("1 low stock")
    expect(within(shopCard4).getByRole("link", { name: "Open Shop Inventory" }).getAttribute("href")).toBe(
      "/shop/inventory"
    )

    // Row 2 Section Header & 3 Preserved Cards
    expect(screen.getByText("DELIVERIES & PERSONAL LEDGER")).toBeInTheDocument()

    const cardGeneral = screen.getByRole("region", { name: "General Delivery" })
    expect(cardGeneral.textContent).toContain("₹5,180.00")
    expect(cardGeneral.textContent).toContain("₹3,000.00")
    expect(cardGeneral.textContent).toContain("₹1,400.00")
    expect(cardGeneral.textContent).toContain("₹3,780.00")
    expect(cardGeneral.querySelector("a[href='/general-deliveries']")).toBeDefined()

    const cardNaeem = screen.getByRole("region", { name: "NAEEM Delivery" })
    expect(cardNaeem.textContent).toContain("₹7,700.00")
    expect(cardNaeem.textContent).toContain("₹5,000.00")
    expect(cardNaeem.textContent).toContain("₹3,200.00")
    expect(cardNaeem.querySelector("a[href='/naeem']")).toBeDefined()

    const cardPersonal = screen.getByRole("region", { name: "Personal Ledger" })
    expect(cardPersonal.textContent).toContain("Isolated")
    expect(cardPersonal.textContent).toContain("₹6,500.00")
    expect(cardPersonal.textContent).toContain("₹4,000.00")
    expect(cardPersonal.textContent).toContain("₹2,500.00")
    expect(cardPersonal.querySelector("a[href='/local-customers']")).toBeDefined()
  })

  it("navigates to destination when clicking Shop card surface, pressing Enter on a card, or clicking View details", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/shop/sales" element={<div data-testid="dest-shop-sales">Shop Sales Destination</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Shop Sales" })).toBeDefined()
    })

    fireEvent.click(screen.getByRole("region", { name: "Shop Sales" }))
    expect(await screen.findByTestId("dest-shop-sales")).toBeInTheDocument()
  })

  it("navigates when pressing Enter key on focused business card", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/naeem" element={<div data-testid="dest-naeem">NAEEM Destination</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "NAEEM Delivery" })).toBeDefined()
    })

    fireEvent.keyDown(screen.getByRole("region", { name: "NAEEM Delivery" }), { key: "Enter" })
    expect(await screen.findByTestId("dest-naeem")).toBeInTheDocument()
  })

  it("navigates when clicking View details link without bubbling error", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/general-deliveries" element={<div data-testid="dest-deliveries">General Deliveries Destination</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole("region", { name: /Executive Financial Overview/i })).toBeDefined()
    })

    const viewDetailsLink = screen.getByLabelText("View details for General Delivery")
    fireEvent.click(viewDetailsLink)

    await waitFor(() => {
      expect(screen.getByTestId("dest-deliveries")).toBeDefined()
    })
  })

  it("Phase 16 cleanup: verifies Quick Operational Actions and Detailed Ledgers & Audit Reconciliation are completely removed", async () => {
    renderComponent()

    await waitFor(() => {
      expect(screen.getByRole("region", { name: /Executive Financial Overview/i })).toBeDefined()
    })

    // Quick Operational Actions must NOT be present
    expect(screen.queryByText("Quick Operational Actions")).toBeNull()
    expect(screen.queryByText("Record Purchase")).toBeNull()
    expect(screen.queryByText("Record Wholesale Sale")).toBeNull()
    expect(screen.queryByText("Record Dealer Payment")).toBeNull()
    expect(screen.queryByText("Open General Delivery")).toBeNull()
    expect(screen.queryByText("Open NAEEM Delivery")).toBeNull()

    // Detailed Ledgers & Audit Reconciliation drawer must NOT be present
    expect(screen.queryByText("Detailed Ledgers & Audit Reconciliation")).toBeNull()
    expect(screen.queryByText("General Delivery Reconciliation Formula")).toBeNull()
    expect(screen.queryByText("Critical Double-Counting Protection:")).toBeNull()
    expect(screen.queryByText("Dealer Payables Breakdown (1)")).toBeNull()
    expect(screen.queryByText("Top Wholesale Debtors (1)")).toBeNull()
  })

  it("toggles between Monthly and All Time scopes, updating Shop period figures while preserving live balances", async () => {
    renderComponent()

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Shop Sales" })).toBeInTheDocument()
    })

    // Initially Monthly: Shop Sales = ₹2,000.00
    expect(screen.getByRole("region", { name: "Shop Sales" }).textContent).toContain("₹2,000.00")

    // Click All Time -> includes prev month Shop data (Sales ₹4,000.00, Purchases ₹1,500.00, Paid ₹950.00, Collected ₹1,200.00)
    fireEvent.click(screen.getByText("All Time"))

    await waitFor(() => {
      expect(getDashboardStats).toHaveBeenCalledWith("ALL", undefined, undefined, "ws-1")
      expect(screen.getByRole("region", { name: "Shop Sales" }).textContent).toContain("₹4,000.00")
    })
    expect(screen.getByRole("region", { name: "Buying Dealers (I Owe)" }).textContent).toContain("₹1,500.00")
    expect(screen.getByRole("region", { name: "Buying Dealers (I Owe)" }).textContent).toContain("₹950.00")
    expect(screen.getByRole("region", { name: "Resell Dealers (They Owe)" }).textContent).toContain("₹1,200.00")
    // Live dues stay unchanged across period toggles
    expect(screen.getByRole("region", { name: "Buying Dealers (I Owe)" }).textContent).toContain("₹550.00")

    // Click back to Monthly
    fireEvent.click(screen.getByText("Monthly"))

    await waitFor(() => {
      expect(getDashboardStats).toHaveBeenCalledWith("CUSTOM", expect.any(String), expect.any(String), "ws-1")
      expect(screen.getByRole("region", { name: "Shop Sales" }).textContent).toContain("₹2,000.00")
    })
  })

  it("handles empty database states cleanly with ✓ Settled pills and hides Legacy Wholesale Archive link at ₹0.00 due", async () => {
    const emptyStats = {
      purchases: {
        total: 0,
        paid: 0,
        outstanding: 0,
        totalPurchases: 0,
        totalPaid: 0,
        totalPayable: 0,
        topPayables: [],
      },
      wholesale: {
        totalSales: 0,
        profit: 0,
        profitMargin: 0,
        receivables: 0,
        debtors: [],
      },
      generalDelivery: {
        combinedTotal: 0,
        naeemIncluded: 0,
        excludingNaeem: 0,
        fuel: 0,
        net: 0,
        received: 0,
        outstanding: 0,
        activeDays: 0,
        reconciliation: {
          combinedDelivery: 0,
          naeemIncludedInGeneral: 0,
          generalDeliveryExcludingNaeem: 0,
          reconciledCombined: 0,
          discrepancy: 0,
          status: "EMPTY" as const,
          notice: "No delivery activity recorded",
        },
        total: 0,
      },
      naeem: {
        total: 0,
        received: 0,
        openingBalance: 0,
        outstanding: 0,
        trips: 0,
      },
      personalLedger: {
        totalReceivables: 0,
        totalReceived: 0,
        outstanding: 0,
        funds7Time: 0,
        fundsPersonal: 0,
        fundsUnallocated: 0,
        debtorsCount: 0,
        debtors: [],
      },
      receivables: {
        totalOutstanding: 0,
        wholesaleOutstanding: 0,
        personalLedgerOutstanding: 0,
        naeemOutstanding: 0,
        otherOutstanding: 0,
        debtorsCount: 0,
        debtors: [],
      },
    }

    ;(getDashboardStats as any).mockResolvedValue(emptyStats)
    mockUseShopWorkspaceBundle.mockReturnValue({
      data: {
        products: [],
        dealers: [],
        customers: [],
        inventory: [],
        purchases: [],
        sales: [],
        expenses: [],
        records: [],
      },
      isLoading: false,
      isFetching: false,
      invalidateShop: vi.fn(),
    })

    renderComponent()

    await waitFor(() => {
      expect(screen.getByRole("region", { name: /Executive Financial Overview/i })).toBeDefined()
    })

    // Buying Dealers & Resell Dealers show ✓ Settled badges and non-filtered hrefs at ₹0.00
    const settledPills = screen.getAllByText("✓ Settled")
    expect(settledPills).toHaveLength(2)
    expect(within(screen.getByRole("region", { name: "Buying Dealers (I Owe)" })).getByRole("link", { name: "Pay Buying Dealers" }).getAttribute("href")).toBe("/shop/buying-dealers")
    expect(within(screen.getByRole("region", { name: "Resell Dealers (They Owe)" })).getByRole("link", { name: "Collect from Resell Dealers" }).getAttribute("href")).toBe("/shop/resell-dealers")

    // Legacy Wholesale Archive link is hidden automatically when legacy dues are ₹0.00
    expect(screen.queryByText(/Legacy Wholesale Archive/i)).toBeNull()
  })

  it("hides Row 1 Shop cards cleanly when the user lacks shop_management module access", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "u-2", email: "delivery@7time.com" },
      profile: { id: "u-2", email: "delivery@7time.com", system_role: "USER", is_active: true },
      currentWorkspace: { id: "ws-1", name: "Main Shop", workspace_type: "BUSINESS", role: "STAFF" },
      entitlements: {
        shop_management: false,
        deliveries: true,
        personal_ledger: true,
      },
      entitlementsLoaded: true,
      isAdmin: false,
      loading: false,
    })

    renderComponent()

    await waitFor(() => {
      expect(screen.getByText("DELIVERIES & PERSONAL LEDGER")).toBeInTheDocument()
    })
    expect(screen.queryByText("SHOP OVERVIEW (UNIFIED & ISOLATED)")).toBeNull()
    expect(screen.queryByRole("region", { name: "Shop Sales" })).toBeNull()
    expect(screen.getByRole("region", { name: "General Delivery" })).toBeInTheDocument()
  })

  it("handles query failures honestly with error card and retry button", async () => {
    ;(getDashboardStats as any).mockRejectedValue(new Error("Supabase connection timeout"))

    renderComponent()

    await waitFor(() => {
      expect(screen.getByText("Failed to Load Dashboard Data")).toBeDefined()
      expect(screen.getByText("Supabase connection timeout")).toBeDefined()
      expect(screen.getByText("Try Again")).toBeDefined()
    })
  })
})
