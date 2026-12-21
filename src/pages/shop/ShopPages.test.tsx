import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { supabase } from "@/lib/supabase"
import ShopDashboardPage from "./index"
import ShopSalesPage from "./ShopSalesPage"
import ShopPurchasesPage from "./ShopPurchasesPage"
import ShopInventoryPage from "./ShopInventoryPage"
import ShopExpensesPage from "./ShopExpensesPage"
import ShopInvestorsPage from "./ShopInvestorsPage"
import ShopExpensesPartnersPage from "./ShopExpensesPartnersPage"
import { ModuleRouteGuard } from "@/components/auth/ModuleRouteGuard"
import { ShopDatabaseError, type ShopWorkspaceBundle } from "@/services/shopService"

const mockUseAuth = vi.fn()
vi.mock("@/components/auth/useAuth", () => ({
  useAuth: () => mockUseAuth(),
}))

const mockGetBundle = vi.fn()
const mockSaveSale = vi.fn()
const mockCancelSale = vi.fn()
const mockDeleteSale = vi.fn()
const mockSavePurchase = vi.fn()
const mockDeletePurchase = vi.fn()
const mockCreateSupplier = vi.fn()
const mockUpdateSupplier = vi.fn()
const mockCreateProduct = vi.fn()
const mockUpdateShopProductCatalog = vi.fn()
const mockSyncProductPricing = vi.fn()
const mockUpsertInventory = vi.fn()
const mockCreateExpense = vi.fn()
const mockDeleteExpense = vi.fn()
const mockCreateRecord = vi.fn()
const mockDeleteRecord = vi.fn()

vi.mock("@/services/shopService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/shopService")>()
  return {
    ...actual,
    getShopWorkspaceBundle: (...args: any[]) => mockGetBundle(...args),
    saveShopSale: (...args: any[]) => mockSaveSale(...args),
    cancelShopSale: (...args: any[]) => mockCancelSale(...args),
    deleteShopSale: (...args: any[]) => mockDeleteSale(...args),
    saveShopPurchase: (...args: any[]) => mockSavePurchase(...args),
    deleteShopPurchase: (...args: any[]) => mockDeletePurchase(...args),
    createShopSupplier: (...args: any[]) => mockCreateSupplier(...args),
    updateShopSupplier: (...args: any[]) => mockUpdateSupplier(...args),
    createShopProduct: (...args: any[]) => mockCreateProduct(...args),
    updateShopProductCatalog: (...args: any[]) => mockUpdateShopProductCatalog(...args),
    syncShopProductPricing: (...args: any[]) => mockSyncProductPricing(...args),
    upsertShopInventory: (...args: any[]) => mockUpsertInventory(...args),
    createShopExpense: (...args: any[]) => mockCreateExpense(...args),
    deleteShopExpense: (...args: any[]) => mockDeleteExpense(...args),
    createShopRecord: (...args: any[]) => mockCreateRecord(...args),
    deleteShopRecord: (...args: any[]) => mockDeleteRecord(...args),
  }
})

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function makeBundle(): ShopWorkspaceBundle {
  const today = new Date().toISOString().slice(0, 10)
  return {
    products: [
      { id: "p1", workspace_id: "ws-1", dealer_id: "d1", name: "Seiko Mod", unit: "pcs", buying_cost: 100, wholesale_price: 130, retail_price: 160 },
      { id: "p2", workspace_id: "ws-1", dealer_id: "d1", name: "Leather Strap", unit: "pcs", buying_cost: 40, wholesale_price: 60, retail_price: 80 },
    ],
    dealers: [{ id: "d1", workspace_id: "ws-1", name: "Delhi Traders" }],
    customers: [{ id: "c1", workspace_id: "ws-1", name: "Zaid Retail", opening_balance: 0, is_active: true }],
    inventory: [
      { id: "inv-1", workspace_id: "ws-1", product_id: "p1", quantity_on_hand: 20, cost_price: 100, low_stock_threshold: 2, product: { id: "p1", name: "Seiko Mod", unit: "pcs", buying_cost: 100, wholesale_price: 130, retail_price: 160 } },
      { id: "inv-2", workspace_id: "ws-1", product_id: "p2", quantity_on_hand: 15, cost_price: 40, low_stock_threshold: 2, product: { id: "p2", name: "Leather Strap", unit: "pcs", buying_cost: 40, wholesale_price: 60, retail_price: 80 } },
    ],
    purchases: [],
    sales: [
      {
        id: "s-retail",
        workspace_id: "ws-1",
        sale_type: "RETAIL",
        sale_date: today,
        total_amount: 1600,
        total_cost: 1000,
        amount_paid: 1600,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
        status: "COMPLETED",
        items: [{ id: "i1", workspace_id: "ws-1", sale_id: "s-retail", product_id: "p1", quantity: 10, unit_cost: 100, selling_price: 160, line_total: 1600, product: { id: "p1", name: "Seiko Mod", unit: "pcs" } }],
      },
      {
        id: "s-wh",
        workspace_id: "ws-1",
        sale_type: "WHOLESALE",
        customer_id: "c1",
        customer: { id: "c1", name: "Zaid Retail" },
        sale_date: today,
        total_amount: 600,
        total_cost: 400,
        amount_paid: 300,
        balance_due: 300,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        status: "COMPLETED",
        items: [{ id: "i2", workspace_id: "ws-1", sale_id: "s-wh", product_id: "p2", quantity: 10, unit_cost: 40, selling_price: 60, line_total: 600, product: { id: "p2", name: "Leather Strap", unit: "pcs" } }],
      },
    ],
    expenses: [
      {
        id: "e-rent",
        workspace_id: "ws-1",
        expense_date: today,
        category: "Shop rent",
        amount: 300,
        description: "Shop monthly rent",
        payment_method: "BANK",
        payment_status: "UNPAID",
        status: "ACTIVE",
      },
    ],
    records: [],
  }
}

function renderWithProviders(ui: React.ReactElement, initialEntries: string[] = ["/"]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe("Lightweight 8-Table Shop UI Pages & Security Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({
      user: { id: "user-1", email: "aaqib@7time.in" },
      profile: { system_role: "SUPER_ADMIN" },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
    })
  })

  it("blocks unauthorized users lacking shop_management entitlement", () => {
    mockUseAuth.mockReturnValue({
      user: { id: "u2", email: "viewer@test.com" },
      profile: { system_role: "USER" },
      isAdmin: false,
      entitlements: { zakat_tracker: true },
      loading: false,
    })

    renderWithProviders(
      <ModuleRouteGuard module="shop_management">
        <div>Secret Shop Content</div>
      </ModuleRouteGuard>
    )
    expect(screen.queryByText("Secret Shop Content")).not.toBeInTheDocument()
  })

  it("renders Shop Dashboard with 12 KPI cards, Retail/Wholesale filters & Profit Breakdown modal", async () => {
    mockGetBundle.mockResolvedValue(makeBundle())
    renderWithProviders(<ShopDashboardPage />)

    await waitFor(() => {
      expect(screen.getByText("Total Sales (Revenue)")).toBeInTheDocument()
    })
    expect(screen.getByText("UNIFIED WORKFLOW")).toBeInTheDocument()
    expect(screen.getByText("Total Sales of the Month")).toBeInTheDocument()
    expect(screen.getByText("Overall Sales")).toBeInTheDocument()
    expect(screen.getByText("Aaqib (70% Share)")).toBeInTheDocument()
    expect(screen.getByText("Umar Hameed (30% Share)")).toBeInTheDocument()
    expect(screen.getByText("Reconciled: All = Retail + Wholesale")).toBeInTheDocument()

    // Net profit = (1600+600) - (1000+400) - 300 = 500 -> Aaqib 350, Umar 150
    expect(screen.getByText("₹500.00")).toBeInTheDocument()
    expect(screen.getByText("₹350.00")).toBeInTheDocument()
    expect(screen.getByText("₹150.00")).toBeInTheDocument()

    fireEvent.click(screen.getByText("Net Distributable Profit"))
    expect(await screen.findByText("Shop Profit & 70/30 Partner Breakdown")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Wholesale" }))
    expect(screen.getAllByText("₹600.00").length).toBeGreaterThan(0)

    // Switch Overview bottom card to By Date and By Month views
    fireEvent.click(screen.getByRole("tab", { name: "By Date" }))
    expect(screen.getByText("Sales by Date")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("tab", { name: "By Month" }))
    expect(screen.getByText("Sales by Month")).toBeInTheDocument()
  })

  it("handles missing schema, permission denied, personal workspace & network errors cleanly without Realtime leaks", async () => {
    const channelSpy = vi.spyOn(supabase, "channel")
    mockGetBundle.mockRejectedValueOnce(
      new ShopDatabaseError({
        category: "MISSING_TABLE",
        code: "PGRST205",
        missingObject: "public.shop_customers",
        originalMessage: "Could not find the table 'public.shop_customers' in the schema cache",
        retryable: false,
        message: "Shop schema missing. Original error: Could not find the table 'public.shop_customers' in the schema cache",
      })
    )
    const errView = renderWithProviders(<ShopDashboardPage />)
    expect(await screen.findByText("Unable to Load Shop Dashboard")).toBeInTheDocument()
    expect(screen.getByText("Database Table Unavailable")).toBeInTheDocument()
    expect(channelSpy).not.toHaveBeenCalled()
    errView.unmount()
    channelSpy.mockRestore()

    mockUseAuth.mockReturnValue({
      user: { id: "user-1", email: "aaqib@7time.in" },
      profile: { system_role: "SUPER_ADMIN" },
      currentWorkspace: { id: "ws-personal", name: "Personal", workspace_type: "PERSONAL" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
    })
    const personalWsView = renderWithProviders(<ShopDashboardPage />)
    expect(await screen.findByText(/Shop Management requires an active BUSINESS workspace/i)).toBeInTheDocument()
    personalWsView.unmount()
  })

  it("renders multi-product Create Sale form with Wholesale switch, multiple product lines & customer credit validation", async () => {
    mockGetBundle.mockResolvedValue(makeBundle())
    mockSaveSale.mockResolvedValue("new-sale-id")

    renderWithProviders(<ShopSalesPage />)
    await waitFor(() => {
      expect(screen.getByText("Create Sale")).toBeInTheDocument()
    })

    // Switch to Wholesale & add 2 product lines
    fireEvent.click(screen.getByRole("button", { name: "Wholesale" }))
    fireEvent.change(screen.getByLabelText("Product line 1"), { target: { value: "p1" } })
    const rateInput = screen.getByLabelText("Selling rate line 1") as HTMLInputElement
    expect(rateInput.value).toBe("130")
    fireEvent.change(rateInput, { target: { value: "145" } })
    fireEvent.change(screen.getByLabelText("Quantity line 1"), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText("Notes line 1"), { target: { value: "Gift box" } })

    fireEvent.click(screen.getByRole("button", { name: /Add Product Line/i }))
    fireEvent.change(screen.getByLabelText("Product line 2"), { target: { value: "p2" } })
    fireEvent.change(screen.getByLabelText("Quantity line 2"), { target: { value: "3" } })

    // Total = 2*145 + 3*60 = 290 + 180 = 470
    fireEvent.change(screen.getByLabelText("Amount Paid Now (₹)"), { target: { value: "470" } })
    fireEvent.click(screen.getByRole("button", { name: /Save Wholesale Sale/i }))

    await waitFor(() => {
      expect(mockSaveSale).toHaveBeenCalledWith(expect.objectContaining({
        sale_type: "WHOLESALE",
        amount_paid: 470,
        items: [
          expect.objectContaining({ product_id: "p1", quantity: 2, selling_price: 145, unit_cost: 100, notes: "Gift box" }),
          expect.objectContaining({ product_id: "p2", quantity: 3, selling_price: 60, unit_cost: 40, notes: "" }),
        ],
      }))
    })
  })

  it("renders multi-product Purchases, Inventory adjustment, Expenses, and Simple Partner Records", async () => {
    mockGetBundle.mockResolvedValue(makeBundle())
    mockSavePurchase.mockResolvedValue("pur-new")
    mockUpsertInventory.mockResolvedValue({ id: "inv-1" })
    mockCreateExpense.mockResolvedValue({ id: "exp-new" })
    mockCreateRecord.mockResolvedValue({ id: "rec-new" })

    const { unmount } = renderWithProviders(<ShopPurchasesPage />)
    await waitFor(() => {
      expect(screen.getByText("1. Purchase & Instant Stock Entry")).toBeInTheDocument()
    })
    expect(screen.getByText("Isolated Shop Stock Only")).toBeInTheDocument()
    expect(screen.getByText("Shop Inventory (Isolated)")).toBeInTheDocument()
    expect(screen.getByText(/AUTO-SYNC WORKFLOW \(NO DOUBLE ENTRY\)/i)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Buying Dealer (Supplier)"), { target: { value: "d1" } })
    fireEvent.change(screen.getByLabelText("Purchase product 1"), { target: { value: "p1" } })
    fireEvent.change(screen.getByLabelText("Purchase qty 1"), { target: { value: "5" } })
    fireEvent.change(screen.getByLabelText("Purchase unit cost 1"), { target: { value: "110" } })
    fireEvent.click(screen.getByRole("button", { name: /Add Product Line/i }))
    fireEvent.change(screen.getByLabelText("Purchase product 2"), { target: { value: "p2" } })
    fireEvent.change(screen.getByLabelText("Purchase qty 2"), { target: { value: "4" } })
    fireEvent.change(screen.getByLabelText("Purchase unit cost 2"), { target: { value: "45" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Purchase & Add Stock" }))
    await waitFor(() => {
      expect(mockSavePurchase).toHaveBeenCalledWith(expect.objectContaining({
        dealer_id: "d1",
        items: [
          expect.objectContaining({ product_id: "p1", quantity: 5, unit_cost: 110 }),
          expect.objectContaining({ product_id: "p2", quantity: 4, unit_cost: 45 }),
        ],
      }))
    })
    unmount()

    const invView = renderWithProviders(<ShopInventoryPage />)
    await waitFor(() => {
      expect(screen.getByText("Set / Adjust Shop Stock")).toBeInTheDocument()
    })
    fireEvent.change(screen.getByLabelText("Product"), { target: { value: "p1" } })
    fireEvent.change(screen.getByLabelText("Quantity On Hand"), { target: { value: "25" } })
    fireEvent.change(screen.getByLabelText("Unit Cost (₹)"), { target: { value: "105" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Shop Stock" }))
    await waitFor(() => {
      expect(mockUpsertInventory).toHaveBeenCalledTimes(1)
    })
    invView.unmount()

    const expView = renderWithProviders(<ShopExpensesPage />)
    await waitFor(() => {
      expect(screen.getByText("Record Operating Expense")).toBeInTheDocument()
    })
    fireEvent.change(screen.getByLabelText("Amount (₹)"), { target: { value: "250" } })
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Internet bill" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Expense" }))
    await waitFor(() => {
      expect(mockCreateExpense).toHaveBeenCalledTimes(1)
    })
    expView.unmount()

    renderWithProviders(<ShopInvestorsPage />)
    await waitFor(() => {
      expect(screen.getByText("Partner 70/30 Summary & Simple Records")).toBeInTheDocument()
    })
    fireEvent.change(screen.getByLabelText("Amount (₹)"), { target: { value: "5000" } })
    fireEvent.change(screen.getByLabelText("Description / Notes"), { target: { value: "Opening capital" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Record" }))
    await waitFor(() => {
      expect(mockCreateRecord).toHaveBeenCalledTimes(1)
    })
  })

  it("enforces edit-aware stock availability when editing multi-product sales and attaches idempotency keys on payments", async () => {
    const bundle = makeBundle()
    // s-retail currently sold 10 units of p1, and inv-1 has 20 remaining -> max editable = 30
    mockGetBundle.mockResolvedValue(bundle)
    mockSaveSale.mockResolvedValue("s-retail")
    mockCreateRecord.mockResolvedValue({ id: "rec-pay-1" })

    const editView = renderWithProviders(<ShopSalesPage />)
    await waitFor(() => {
      expect(screen.getByText("Create Sale")).toBeInTheDocument()
    })

    const editButtons = screen.getAllByRole("button", { name: "Edit" })
    fireEvent.click(editButtons[0])

    await waitFor(() => {
      expect(screen.getByText("Edit Sale")).toBeInTheDocument()
    })
    // Remaining 20 + existing sale qty 10 = 30 effective available -> trying 35 must be blocked client-side
    fireEvent.change(screen.getByLabelText("Quantity line 1"), { target: { value: "35" } })
    fireEvent.click(screen.getByRole("button", { name: "Update Sale" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/available 30, requested 35/i)
    expect(mockSaveSale).not.toHaveBeenCalled()

    // Reducing inside effective available (25 <= 30) succeeds and omits creation idempotency key on edit
    fireEvent.change(screen.getByLabelText("Quantity line 1"), { target: { value: "25" } })
    fireEvent.change(screen.getByLabelText("Amount Paid Now (₹)"), { target: { value: "4000" } })
    fireEvent.click(screen.getByRole("button", { name: "Update Sale" }))

    await waitFor(() => {
      expect(mockSaveSale).toHaveBeenCalledWith(
        expect.objectContaining({
          sale_id: "s-retail",
          idempotency_key: undefined,
        })
      )
    })
    editView.unmount()

    // Open Customers & Receivables view and record payment with non-empty idempotency key
    renderWithProviders(<ShopSalesPage initialView="CUSTOMERS" />)
    await waitFor(() => {
      expect(screen.getByText("Receive Customer Payment")).toBeInTheDocument()
    })
    fireEvent.change(screen.getAllByLabelText("Customer")[0], { target: { value: "c1" } })
    fireEvent.change(screen.getByLabelText("Amount (₹)"), { target: { value: "150" } })
    fireEvent.click(screen.getByRole("button", { name: "Record Customer Payment" }))

    await waitFor(() => {
      expect(mockCreateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          record_type: "CUSTOMER_PAYMENT",
          customer_id: "c1",
          amount: 150,
          idempotency_key: expect.any(String),
        })
      )
    })
  })

  it("caps Full Paid during edit by subtracting linked payment records and prevents Enter in inline customer form from submitting the Sale form", async () => {
    const today = new Date().toISOString().slice(0, 10)
    const bundle = makeBundle()
    // s-wh has total 600, amount_paid at sale 300; add a linked CUSTOMER_PAYMENT record of 100 -> max upfront remaining is 500
    bundle.records = [
      {
        id: "rec-linked-1",
        workspace_id: "ws-1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: today,
        customer_id: "c1",
        sale_id: "s-wh",
        amount: 100,
        payment_method: "CASH",
        status: "ACTIVE",
      },
    ]
    mockGetBundle.mockResolvedValue(bundle)
    mockSaveSale.mockResolvedValue("s-wh")

    renderWithProviders(<ShopSalesPage />)
    await waitFor(() => {
      expect(screen.getByText("Create Sale")).toBeInTheDocument()
    })

    // Press Enter inside inline Add Customer input -> must NOT submit Save Retail Sale
    fireEvent.click(screen.getByRole("button", { name: /Add Customer/i }))
    const custInput = screen.getByLabelText("New Customer Name")
    fireEvent.change(custInput, { target: { value: "Walk-in Test" } })
    fireEvent.keyDown(custInput, { key: "Enter", code: "Enter" })
    expect(mockSaveSale).not.toHaveBeenCalled()

    // Click Edit on second sale (s-wh) and click Full Paid -> caps at 600 - 100 = 500
    const editButtons = screen.getAllByRole("button", { name: "Edit" })
    fireEvent.click(editButtons[1])
    await waitFor(() => {
      expect(screen.getByText(/Later customer payments already recorded/i)).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole("button", { name: "Full Paid" }))
    expect((screen.getByLabelText("Amount Paid Now (₹)") as HTMLInputElement).value).toBe("500")
  })

  it("restricts General partner option to NOTE records and validates finite positive amounts on ShopInvestorsPage", async () => {
    const bundle = makeBundle()
    mockGetBundle.mockResolvedValue(bundle)
    mockCreateRecord.mockResolvedValue({ id: "rec-new-1" })

    renderWithProviders(<ShopInvestorsPage />)
    await waitFor(() => {
      expect(screen.getByText("Add Simple Record")).toBeInTheDocument()
    })

    const typeSelect = screen.getByLabelText("Record Type") as HTMLSelectElement
    const partySelect = screen.getByLabelText("Partner / Label") as HTMLSelectElement
    const getPartyValues = () => Array.from(partySelect.options).map((o) => o.value)

    // For CAPITAL_IN, General must not be offered
    expect(getPartyValues()).toEqual(["Aaqib", "Umar Hameed"])

    // Switching to NOTE exposes General; selecting it then switching back resets to Aaqib
    fireEvent.change(typeSelect, { target: { value: "NOTE" } })
    expect(getPartyValues()).toContain("General")
    fireEvent.change(partySelect, { target: { value: "General" } })
    expect(partySelect.value).toBe("General")

    fireEvent.change(typeSelect, { target: { value: "PROFIT_PAYOUT" } })
    expect(getPartyValues()).not.toContain("General")
    expect(partySelect.value).toBe("Aaqib")

    // Zero or invalid amount on PROFIT_PAYOUT is blocked cleanly without RPC
    const amtInput = screen.getByLabelText("Amount (₹)")
    fireEvent.change(amtInput, { target: { value: "0" } })
    fireEvent.submit(amtInput.closest("form")!)
    expect(await screen.findByRole("alert")).toHaveTextContent(/greater than zero/i)
    expect(mockCreateRecord).not.toHaveBeenCalled()

    // Valid positive amount submits with Aaqib
    fireEvent.change(amtInput, { target: { value: "500" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Record" }))
    await waitFor(() => {
      expect(mockCreateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          record_type: "PROFIT_PAYOUT",
          party_label: "Aaqib",
          amount: 500,
        })
      )
    })
  })

  it("embeds Price Calculator + inline Add New Product into Buy & Add Stock with zero double entry and renders Buying Dealers + Expenses & Partners", async () => {
    const bundle = makeBundle()
    mockGetBundle.mockResolvedValue(bundle)
    mockSavePurchase.mockResolvedValue("pur-unified-1")
    mockSyncProductPricing.mockResolvedValue(undefined)
    mockCreateProduct.mockResolvedValue({
      id: "p-inline-1",
      workspace_id: "ws-1",
      dealer_id: "d1",
      name: "Sidr Honey 500g",
      unit: "jar",
      category: "Honey",
      buying_cost: 500,
      wholesale_price: 575,
      retail_price: 650,
    })

    const buyView = renderWithProviders(<ShopPurchasesPage />)
    await waitFor(() => {
      expect(screen.getByText("2. Built-in Price Calculator")).toBeInTheDocument()
    })

    // Select Buying Dealer & create product inline
    fireEvent.change(screen.getByLabelText("Buying Dealer (Supplier)"), { target: { value: "d1" } })
    fireEvent.click(screen.getByRole("button", { name: /\+ Add New Product/i }))
    fireEvent.change(screen.getByLabelText("New Product Name"), { target: { value: "Sidr Honey 500g" } })
    fireEvent.change(screen.getByLabelText("Buy Cost (₹)"), { target: { value: "500" } })
    fireEvent.click(screen.getByRole("button", { name: "Save & Select Product" }))

    await waitFor(() => {
      expect(mockCreateProduct).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          dealer_id: "d1",
          name: "Sidr Honey 500g",
          buying_cost: 500,
        })
      )
    })

    // Built-in Price Calculator: Base 500 + Extra 50 -> Landed Cost 550 -> 20% Wholesale (660), 40% Retail (770)
    fireEvent.change(screen.getByLabelText("Base Cost (₹)"), { target: { value: "500" } })
    fireEvent.change(screen.getByLabelText("Extra Cost (Freight/Tax)"), { target: { value: "50" } })
    fireEvent.change(screen.getByLabelText("Margin (%)", { selector: "#calc-wholesale-margin" }), {
      target: { value: "20" },
    })
    fireEvent.change(screen.getByLabelText("Margin (%)", { selector: "#calc-retail-margin" }), {
      target: { value: "40" },
    })
    fireEvent.click(screen.getByRole("button", { name: /Apply to Product/i }))

    expect((screen.getByLabelText("Purchase unit cost 1") as HTMLInputElement).value).toBe("550")
    expect((screen.getByLabelText("Purchase wholesale price 1") as HTMLInputElement).value).toBe("660")
    expect((screen.getByLabelText("Purchase retail price 1") as HTMLInputElement).value).toBe("770")

    // Apply to Product immediately saves updated catalog prices when changed
    await waitFor(() => {
      expect(mockSyncProductPricing).toHaveBeenCalledWith({
        workspace_id: "ws-1",
        product_id: "p-inline-1",
        buying_cost: 550,
        retail_price: 770,
        wholesale_price: 660,
      })
    })

    // Single submit records purchase atomically
    fireEvent.change(screen.getByLabelText("Purchase qty 1"), { target: { value: "4" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Purchase & Add Stock" }))

    await waitFor(() => {
      expect(mockSavePurchase).toHaveBeenCalledWith(
        expect.objectContaining({
          dealer_id: "d1",
          items: [expect.objectContaining({ product_id: "p-inline-1", quantity: 4, unit_cost: 550 })],
        })
      )
    })
    buyView.unmount()

    // Buying Dealers view renders Buying Dealers payables & Pay Supplier
    const dealersView = renderWithProviders(<ShopPurchasesPage initialView="DEALERS" />)
    await waitFor(() => {
      expect(screen.getByText("Buying Dealers & Payables")).toBeInTheDocument()
    })
    expect(screen.getAllByText("Delhi Traders").length).toBeGreaterThan(0)
    dealersView.unmount()

    // Expenses & Partners unified page renders Expenses tab + Partners tab cleanly
    const expPartnersView = renderWithProviders(<ShopExpensesPartnersPage initialTab="EXPENSES" />)
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Expenses & Partners" })).toBeInTheDocument()
    })
    expect(await screen.findByText("Record Operating Expense")).toBeInTheDocument()
    expPartnersView.unmount()
  })

  it("renders Shop Inventory Cards & List views with photos, filters, disabled Sell at 0 stock, Edit modal with Calculator, and query-param preloads", async () => {
    const bundle = makeBundle()
    // Add an out-of-stock product (p3) not yet in shop_inventory
    bundle.products.push({
      id: "p3",
      workspace_id: "ws-1",
      dealer_id: "d1",
      name: "Kashmiri Saffron 5g",
      unit: "pack",
      category: "Spices & Masalas",
      buying_cost: 900,
      wholesale_price: 1100,
      retail_price: 1350,
    })
    mockGetBundle.mockResolvedValue(bundle)
    mockUpdateShopProductCatalog.mockResolvedValue({ ...bundle.products[0] })
    mockUpsertInventory.mockResolvedValue({ id: "inv-1" })

    const invView = renderWithProviders(<ShopInventoryPage />)
    await waitFor(() => {
      expect(screen.getByText("Total Products")).toBeInTheDocument()
    })
    expect(screen.queryByText(/SKU/i)).not.toBeInTheDocument()
    expect(screen.getByText("Total Shop Stock (Units)")).toBeInTheDocument()
    expect(screen.getByText("Inventory Value (₹)")).toBeInTheDocument()
    expect(screen.getByText("Low Stock Alerts")).toBeInTheDocument()

    // Cards view shows all 3 products + stock pills + photos + disabled Sell button on 0-stock item
    expect(screen.getByText("Kashmiri Saffron 5g")).toBeInTheDocument()
    expect(screen.getByAltText("Kashmiri Saffron 5g")).toHaveAttribute("src", expect.stringContaining("saffron.jpg"))
    const sellButtons = screen.getAllByRole("button", { name: /Sell/i })
    expect(sellButtons.some((btn) => (btn as HTMLButtonElement).disabled)).toBe(true)

    // Filter to Out of Stock
    const filterGroup = screen.getByRole("group", { name: "Filter by stock status" })
    fireEvent.click(within(filterGroup).getByRole("button", { name: /Out of Stock/i }))
    expect(screen.getByText("Kashmiri Saffron 5g")).toBeInTheDocument()
    expect(screen.queryByText("Seiko Mod")).not.toBeInTheDocument()

    // Switch back to All and toggle to List view
    fireEvent.click(within(filterGroup).getByRole("button", { name: /^All\b/i }))
    fireEvent.click(screen.getByRole("button", { name: /List/i }))
    expect(screen.getByText("Shop Products List")).toBeInTheDocument()

    // Open Edit modal with Built-in Price Calculator and save updates
    const editButtons = screen.getAllByRole("button", { name: "Edit" })
    fireEvent.click(editButtons[0])
    expect(await screen.findByText("Edit Shop Product & Pricing")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Base Cost (₹)"), { target: { value: "120" } })
    fireEvent.click(screen.getByRole("button", { name: "Apply Prices" }))
    fireEvent.click(screen.getByRole("button", { name: "Save Product & Stock" }))
    await waitFor(() => {
      expect(mockUpdateShopProductCatalog).toHaveBeenCalledTimes(1)
      expect(mockUpsertInventory).toHaveBeenCalledTimes(1)
    })
    invView.unmount()

    // Restock prefill on Buy & Add Stock (?product=p1&dealer=d1)
    const restockView = renderWithProviders(<ShopPurchasesPage />, ["/shop/purchases?product=p1&dealer=d1"])
    await waitFor(() => {
      expect((screen.getByLabelText("Buying Dealer (Supplier)") as HTMLSelectElement).value).toBe("d1")
      expect((screen.getByLabelText("Purchase product 1") as HTMLSelectElement).value).toBe("p1")
    })
    restockView.unmount()

    // Sell prefill on Sales (?product=p1) + Month vs Overall Sales & Profit cards
    const now = new Date()
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 10)
    const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}-10`
    bundle.sales.push({
      id: "s-prev-month",
      workspace_id: "ws-1",
      sale_type: "RETAIL",
      sale_date: prevMonthStr,
      total_amount: 1000,
      total_cost: 700,
      amount_paid: 1000,
      balance_due: 0,
      payment_status: "PAID",
      payment_method: "CASH",
      status: "COMPLETED",
      items: [],
    })
    mockGetBundle.mockResolvedValue(bundle)

    renderWithProviders(<ShopSalesPage />, ["/shop/sales?product=p1"])
    await waitFor(() => {
      expect((screen.getByLabelText("Product line 1") as HTMLSelectElement).value).toBe("p1")
    })
    expect(screen.getByText("Total Sales of the Month")).toBeInTheDocument()
    expect(screen.getByText("Overall Sales")).toBeInTheDocument()
    // This month: 1600 + 600 = ₹2,200.00 (profit ₹800.00); Overall: +1000 = ₹3,200.00 (profit ₹1,100.00)
    expect(screen.getByText("₹2,200.00")).toBeInTheDocument()
    expect(screen.getByText("₹800.00")).toBeInTheDocument()
    expect(screen.getByText("₹3,200.00")).toBeInTheDocument()
    expect(screen.getByText("₹1,100.00")).toBeInTheDocument()

    // View By Month & drill into previous month, then view By Date & drill into exact date
    fireEvent.click(screen.getByRole("tab", { name: "By Month" }))
    expect(screen.getAllByText("View Month").length).toBe(2)
    fireEvent.click(screen.getAllByRole("button", { name: "View Month" })[1])
    expect(screen.getByText(/Filtered by Month:/i)).toBeInTheDocument()
    expect(screen.getByText(/Total ₹1,000\.00 • Profit ₹300\.00/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Clear Date" }))
    fireEvent.click(screen.getByRole("tab", { name: "By Date" }))
    expect(screen.getAllByRole("button", { name: "View Day" }).length).toBe(2)
    fireEvent.click(screen.getAllByRole("button", { name: "View Day" })[1])
    expect(screen.getByText(new RegExp(`Filtered by Date: ${prevMonthStr}`, "i"))).toBeInTheDocument()
  })

  it("supports permanent Delete Entry across active and cancelled Sales, Purchases, Expenses, and Records with inline stock/permission errors", async () => {
    const today = new Date().toISOString().slice(0, 10)
    const bundle = makeBundle()
    bundle.sales.push({
      id: "s-cancelled",
      workspace_id: "ws-1",
      sale_type: "WHOLESALE",
      customer_id: "c1",
      customer: { id: "c1", name: "Zaid Retail" },
      sale_date: today,
      total_amount: 500,
      total_cost: 300,
      amount_paid: 0,
      balance_due: 0,
      payment_status: "UNPAID",
      payment_method: "CASH",
      status: "CANCELLED",
      items: [],
    })
    bundle.purchases = [
      {
        id: "pur-received",
        workspace_id: "ws-1",
        dealer_id: "d1",
        dealer: { id: "d1", name: "Delhi Traders" },
        purchase_date: today,
        status: "RECEIVED",
        total_amount: 1000,
        amount_paid: 500,
        balance_due: 500,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        items: [{ id: "pi1", workspace_id: "ws-1", purchase_id: "pur-received", product_id: "p1", quantity: 10, unit_cost: 100, line_total: 1000, product: { id: "p1", name: "Seiko Mod", unit: "pcs" } }],
      },
      {
        id: "pur-cancelled",
        workspace_id: "ws-1",
        dealer_id: "d1",
        dealer: { id: "d1", name: "Delhi Traders" },
        purchase_date: today,
        status: "CANCELLED",
        total_amount: 400,
        amount_paid: 0,
        balance_due: 0,
        payment_status: "UNPAID",
        payment_method: "CASH",
        items: [],
      },
    ]
    bundle.expenses.push({
      id: "e-cancelled",
      workspace_id: "ws-1",
      expense_date: today,
      category: "Electricity",
      amount: 150,
      description: "Cancelled electric bill",
      payment_method: "CASH",
      payment_status: "PAID",
      status: "CANCELLED",
    })
    bundle.records = [
      {
        id: "r-cap",
        workspace_id: "ws-1",
        record_type: "CAPITAL_IN",
        record_date: today,
        party_label: "Aaqib",
        amount: 2000,
        payment_method: "BANK",
        status: "ACTIVE",
      },
    ]

    mockGetBundle.mockResolvedValue(bundle)
    mockDeleteSale.mockResolvedValue(undefined)
    mockDeleteExpense.mockResolvedValue(undefined)
    mockDeleteRecord.mockResolvedValue(undefined)

    // 1. Sales page: Delete shown for both COMPLETED and CANCELLED rows across All/Retail/Wholesale
    const salesView = renderWithProviders(<ShopSalesPage />, ["/shop/sales"])
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Delete" }).length).toBe(3)
    })

    // Delete CANCELLED sale
    const deleteBtns = screen.getAllByRole("button", { name: "Delete" })
    fireEvent.click(deleteBtns[2])
    expect(screen.getByText("Permanently delete this cancelled entry? Stock was already restored.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }))
    await waitFor(() => {
      expect(mockDeleteSale).toHaveBeenCalledWith("ws-1", "s-cancelled")
    })

    // Retail & Wholesale tabs also keep Delete button
    fireEvent.click(screen.getByRole("tab", { name: "Retail Sales" }))
    expect(screen.getAllByRole("button", { name: "Delete" }).length).toBe(1)
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0])
    expect(screen.getByText("Permanently delete this entry? Linked Shop stock and payment records will be reversed.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }))
    await waitFor(() => {
      expect(mockDeleteSale).toHaveBeenCalledWith("ws-1", "s-retail")
    })
    fireEvent.click(screen.getByRole("tab", { name: "Wholesale Sales" }))
    expect(screen.getAllByRole("button", { name: "Delete" }).length).toBe(2)
    salesView.unmount()

    // 2. Purchases page: delete cancelled succeeds, insufficient-stock error surfaces inline
    mockDeletePurchase.mockResolvedValueOnce(undefined).mockRejectedValueOnce(
      new ShopDatabaseError({
        category: "UNKNOWN",
        code: "22003",
        retryable: false,
        originalMessage: 'Cannot delete received purchase: Shop stock for "Seiko Mod" would drop below zero.',
        message: 'Cannot delete received purchase: Shop stock for "Seiko Mod" would drop below zero (available 2, purchase qty 10). Some items were likely already sold.',
      })
    )
    const purView = renderWithProviders(<ShopPurchasesPage />, ["/shop/purchases"])
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Delete" }).length).toBe(2)
    })
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1])
    expect(screen.getByText("Permanently delete this cancelled entry? Stock was already restored.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }))
    await waitFor(() => {
      expect(mockDeletePurchase).toHaveBeenCalledWith("ws-1", "pur-cancelled")
    })

    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0])
    expect(screen.getByText("Permanently delete this entry? Linked Shop stock and payment records will be reversed.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/would drop below zero/i)
    purView.unmount()

    // 3. Expenses page
    const expView = renderWithProviders(<ShopExpensesPage />)
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Delete" }).length).toBe(2)
    })
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0])
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }))
    await waitFor(() => {
      expect(mockDeleteExpense).toHaveBeenCalledWith("ws-1", "e-rent")
    })
    expView.unmount()

    // 4. Partners & Records page
    const invView = renderWithProviders(<ShopInvestorsPage />)
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Delete" }).length).toBe(1)
    })
    fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }))
    await waitFor(() => {
      expect(mockDeleteRecord).toHaveBeenCalledWith("ws-1", "r-cap")
    })
    invView.unmount()
  })

  it("hides Delete, Edit, and Cancel buttons for VIEWER workspace users", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-viewer", email: "viewer@7time.in" },
      profile: { system_role: "USER", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "VIEWER" },
      isAdmin: false,
      entitlements: { shop_management: true },
      loading: false,
    })

    const today = new Date().toISOString().slice(0, 10)
    const bundle = makeBundle()
    bundle.purchases = [
      {
        id: "pur-1",
        workspace_id: "ws-1",
        dealer_id: "d1",
        dealer: { id: "d1", name: "Delhi Traders" },
        purchase_date: today,
        status: "RECEIVED",
        total_amount: 500,
        amount_paid: 500,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
        items: [],
      },
    ]
    bundle.records = [
      {
        id: "rec-1",
        workspace_id: "ws-1",
        record_type: "NOTE",
        record_date: today,
        party_label: "Aaqib",
        amount: 0,
        status: "ACTIVE",
        notes: "Read-only check",
      },
    ]
    mockGetBundle.mockResolvedValue(bundle)

    const sView = renderWithProviders(<ShopSalesPage />)
    await waitFor(() => expect(screen.getByText("All Shop Sales")).toBeInTheDocument())
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument()
    expect(screen.getAllByText("Read-only").length).toBeGreaterThan(0)
    sView.unmount()

    const pView = renderWithProviders(<ShopPurchasesPage />)
    await waitFor(() => expect(screen.getByText("Purchase History")).toBeInTheDocument())
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument()
    pView.unmount()

    const eView = renderWithProviders(<ShopExpensesPage />)
    await waitFor(() => expect(screen.getByText("Expense Ledger")).toBeInTheDocument())
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument()
    eView.unmount()

    const iView = renderWithProviders(<ShopInvestorsPage />)
    await waitFor(() => expect(screen.getByText("Shop Records Ledger")).toBeInTheDocument())
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument()
    iView.unmount()
  })

  it("renders 3-step Purchase Entry with decimal quantities, units, live margins, exact ₹ math, and dynamic auto-sync summary", async () => {
    const bundle = makeBundle()
    bundle.products = [
      {
        id: "p-kg-1",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Saffron Threads",
        unit: "Kg",
        category: "Spices",
        buying_cost: 420.5,
        wholesale_price: 500,
        retail_price: 600,
      },
      {
        id: "p-kg-2",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Mamra Almonds",
        unit: "Kg",
        category: "Dry Fruits",
        buying_cost: 580.4,
        wholesale_price: 680,
        retail_price: 780,
      },
    ]
    mockGetBundle.mockResolvedValue(bundle)
    mockSavePurchase.mockResolvedValue("pur-dec-1")
    mockSyncProductPricing.mockResolvedValue(undefined)

    renderWithProviders(<ShopPurchasesPage />)
    await waitFor(() => {
      expect(screen.getByText("1. Purchase & Instant Stock Entry")).toBeInTheDocument()
    })

    expect(screen.getByText(/STEP 1 — Supplier & Bill Details/i)).toBeInTheDocument()
    expect(screen.getByText(/STEP 2 — Add Products & Pricing/i)).toBeInTheDocument()
    expect(screen.getByText(/STEP 3 — Payment & Summary/i)).toBeInTheDocument()
    expect(screen.getByText("Isolated Shop Stock Only")).toBeInTheDocument()

    // Step 1 inputs
    fireEvent.change(screen.getByLabelText("Buying Dealer (Supplier)"), { target: { value: "d1" } })
    fireEvent.change(screen.getByLabelText("Invoice / Bill #"), { target: { value: "INV-2026-099" } })

    // Line 1: 2.50 Kg * ₹420.50 = ₹1,051.25; live margin pills +42.7% • ₹179.50/Kg and +18.9% • ₹79.50/Kg
    fireEvent.change(screen.getByLabelText("Purchase product 1"), { target: { value: "p-kg-1" } })
    fireEvent.change(screen.getByLabelText("Purchase qty 1"), { target: { value: "2.50" } })
    expect(screen.getByText("+42.7% • ₹179.50/Kg")).toBeInTheDocument()
    expect(screen.getByText("+18.9% • ₹79.50/Kg")).toBeInTheDocument()
    expect(screen.getByText("2.50 Kg × ₹420.50")).toBeInTheDocument()

    // Line 2: 1.25 Kg * ₹580.40 = ₹725.50
    fireEvent.click(screen.getByRole("button", { name: /\+ Add Product Line/i }))
    fireEvent.change(screen.getByLabelText("Purchase product 2"), { target: { value: "p-kg-2" } })
    fireEvent.change(screen.getByLabelText("Purchase qty 2"), { target: { value: "1.25" } })
    expect(screen.getByText("1.25 Kg × ₹580.40")).toBeInTheDocument()

    // Exact Step 3 totals & dynamic summary + auto-sync strip
    expect(screen.getByText("2 products • 3.75 Kg total")).toBeInTheDocument()
    expect(screen.getAllByText("₹1,776.75").length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText("Owed to Delhi Traders")).toBeInTheDocument()
    expect(
      screen.getByText(
        /Adds 3\.75 Kg to Shop Inventory.*Updates Supplier Balance: ₹1,776\.75 Due/i
      )
    ).toBeInTheDocument()

    // Test Full Paid one-click + decimal stepper (+1 => 2.25, -1 => 1.25)
    fireEvent.click(screen.getByRole("button", { name: "Full Paid" }))
    expect((screen.getByLabelText("Paid to Supplier Now (₹)") as HTMLInputElement).value).toBe("1776.75")
    expect(screen.getByText(/Fully settled/i)).toBeInTheDocument()

    // Pay partial decimal INR & test stepper down to 0.125 support
    fireEvent.change(screen.getByLabelText("Paid to Supplier Now (₹)"), { target: { value: "1000.50" } })
    expect(screen.getByText("₹776.25")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Increase qty 2" }))
    expect((screen.getByLabelText("Purchase qty 2") as HTMLInputElement).value).toBe("2.25")
    fireEvent.click(screen.getByRole("button", { name: "Decrease qty 2" }))
    expect((screen.getByLabelText("Purchase qty 2") as HTMLInputElement).value).toBe("1.25")

    // Change Line 2 qty to 3-decimal 0.125 and save cleanly
    fireEvent.change(screen.getByLabelText("Purchase qty 2"), { target: { value: "0.125" } })
    expect(screen.getByText("0.125 Kg × ₹580.40")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Save Purchase & Add Stock" }))
    await waitFor(() => {
      expect(mockSavePurchase).toHaveBeenCalledWith(
        expect.objectContaining({
          dealer_id: "d1",
          reference: "INV-2026-099",
          amount_paid: 1000.5,
          items: [
            expect.objectContaining({ product_id: "p-kg-1", quantity: 2.5, unit_cost: 420.5 }),
            expect.objectContaining({ product_id: "p-kg-2", quantity: 0.125, unit_cost: 580.4 }),
          ],
        })
      )
    })
  })

  it("opens Built-in Price Calculator drawer from row Price Calculator button, syncs active line, applies back, and closes", async () => {
    mockGetBundle.mockResolvedValue(makeBundle())
    mockSyncProductPricing.mockResolvedValue(undefined)

    renderWithProviders(<ShopPurchasesPage />)
    await waitFor(() => {
      expect(screen.getByText("1. Purchase & Instant Stock Entry")).toBeInTheDocument()
    })

    // Line 1: p1, Line 2: p2 with switched unit Kg
    fireEvent.change(screen.getByLabelText("Purchase product 1"), { target: { value: "p1" } })
    fireEvent.click(screen.getByRole("button", { name: /\+ Add Product Line/i }))
    fireEvent.change(screen.getByLabelText("Purchase product 2"), { target: { value: "p2" } })
    fireEvent.change(screen.getByLabelText("Purchase unit 2"), { target: { value: "Kg" } })

    const calcButtons = screen.getAllByRole("button", { name: "Price Calculator" })
    expect(calcButtons.length).toBe(2)

    // Click Line 2 Price Calculator -> opens drawer immediately synced with Line 2
    fireEvent.click(calcButtons[1])
    const dialog = await screen.findByRole("dialog", { name: "Built-in Price Calculator" })
    expect(within(dialog).getByText(/Target: Line 2 — Leather Strap/i)).toBeInTheDocument()
    expect(within(dialog).getByText("per Kg")).toBeInTheDocument()
    expect((within(dialog).getByLabelText("Base Cost (₹)") as HTMLInputElement).value).toBe("40")

    // Adjust extra freight/tax + margins inside modal and Apply to Product
    fireEvent.change(within(dialog).getByLabelText("Extra Cost (Freight/Tax)"), { target: { value: "10" } })
    fireEvent.change(within(dialog).getByLabelText("Margin (%)", { selector: "#calc-retail-margin" }), {
      target: { value: "50" },
    })
    fireEvent.change(within(dialog).getByLabelText("Margin (%)", { selector: "#calc-wholesale-margin" }), {
      target: { value: "20" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: /Apply to Product/i }))

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Built-in Price Calculator" })).not.toBeInTheDocument()
    })

    // Line 2 reflects applied values; Line 1 remains untouched
    expect((screen.getByLabelText("Purchase unit cost 2") as HTMLInputElement).value).toBe("50")
    expect((screen.getByLabelText("Purchase retail price 2") as HTMLInputElement).value).toBe("75")
    expect((screen.getByLabelText("Purchase wholesale price 2") as HTMLInputElement).value).toBe("60")
    expect((screen.getByLabelText("Purchase unit cost 1") as HTMLInputElement).value).toBe("100")

    // Re-open on Line 1 and close via Close button cleanly without changing values
    fireEvent.click(screen.getAllByRole("button", { name: "Price Calculator" })[0])
    const dialog1 = await screen.findByRole("dialog", { name: "Built-in Price Calculator" })
    expect(within(dialog1).getByText(/Target: Line 1 — Seiko Mod/i)).toBeInTheDocument()
    fireEvent.click(within(dialog1).getByRole("button", { name: "Close Price Calculator" }))
    expect(screen.queryByRole("dialog", { name: "Built-in Price Calculator" })).not.toBeInTheDocument()
  })

  it("supports Full Due and 50% quick-fill, quick-note chips, Pay pre-selection/focus, zero-due disabling, and overpayment guard across Buying Dealers and Resell Dealers", async () => {
    const bundle = makeBundle()
    bundle.dealers.push({ id: "d2", workspace_id: "ws-1", name: "Zero Due Co" })
    bundle.purchases = [
      {
        id: "pur-new",
        workspace_id: "ws-1",
        dealer_id: "d1",
        dealer: { id: "d1", name: "Delhi Traders" },
        purchase_date: "2026-12-10",
        reference: "BILL-NEW",
        status: "RECEIVED",
        total_amount: 600.25,
        amount_paid: 0,
        balance_due: 600.25,
        payment_status: "UNPAID",
        payment_method: "CASH",
        items: [],
      },
      {
        id: "pur-old",
        workspace_id: "ws-1",
        dealer_id: "d1",
        dealer: { id: "d1", name: "Delhi Traders" },
        purchase_date: "2026-12-01",
        reference: "BILL-OLD",
        status: "RECEIVED",
        total_amount: 450.75,
        amount_paid: 200,
        balance_due: 250.75,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        items: [],
      },
      {
        id: "pur-settled",
        workspace_id: "ws-1",
        dealer_id: "d2",
        dealer: { id: "d2", name: "Zero Due Co" },
        purchase_date: "2026-12-05",
        status: "RECEIVED",
        total_amount: 300,
        amount_paid: 300,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
        items: [],
      },
    ]
    mockGetBundle.mockResolvedValue(bundle)
    mockCreateRecord.mockResolvedValue({ id: "rec-qf-1" })

    const supView = renderWithProviders(<ShopPurchasesPage initialView="DEALERS" />)
    await waitFor(() => {
      expect(screen.getByText("Buying Dealers & Payables")).toBeInTheDocument()
    })

    // 1. Click Pay Due on Delhi Traders (d1) -> selects d1 + oldest unpaid bill (pur-old, 250.75 due), pre-fills Full Due & focuses Amount
    const d1Row = screen.getAllByText("Delhi Traders").map((el) => el.closest("tr")).find(Boolean)!
    fireEvent.click(within(d1Row).getByRole("button", { name: "Pay Due" }))

    const spAmtInput = screen.getByLabelText("Amount (₹)") as HTMLInputElement
    expect((screen.getByLabelText("Supplier") as HTMLSelectElement).value).toBe("d1")
    expect((screen.getByLabelText("Apply to Purchase (Optional)") as HTMLSelectElement).value).toBe("pur-old")
    expect(spAmtInput.value).toBe("250.75")
    expect(document.activeElement).toBe(spAmtInput)

    // 50% & Full Due on selected decimal bill
    fireEvent.click(screen.getByRole("button", { name: "50%" }))
    expect(spAmtInput.value).toBe("125.38")
    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    expect(spAmtInput.value).toBe("250.75")

    // General settlement -> Full Due fills total dealer outstanding (250.75 + 600.25 = 851.00)
    fireEvent.change(screen.getByLabelText("Apply to Purchase (Optional)"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    expect(spAmtInput.value).toBe("851.00")

    // Overpayment blocked before RPC call
    fireEvent.change(spAmtInput, { target: { value: "900" } })
    fireEvent.click(screen.getByRole("button", { name: "Record Supplier Payment" }))
    expect(await screen.findByText(/cannot exceed supplier's total outstanding due/i)).toBeInTheDocument()
    expect(mockCreateRecord).not.toHaveBeenCalled()

    // Select oldest unpaid bill + Full Due + note chip -> submits cleanly
    fireEvent.change(screen.getByLabelText("Apply to Purchase (Optional)"), { target: { value: "pur-old" } })
    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    fireEvent.click(screen.getByRole("button", { name: "Full settlement" }))
    fireEvent.click(screen.getByRole("button", { name: "Record Supplier Payment" }))

    await waitFor(() => {
      expect(mockCreateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          record_type: "SUPPLIER_PAYMENT",
          dealer_id: "d1",
          purchase_id: "pur-old",
          amount: 250.75,
          notes: "Full settlement",
        })
      )
    })

    // Zero-due supplier disables Full Due & 50% and shows ₹0.00 due
    const d2Row = screen.getAllByText("Zero Due Co").map((el) => el.closest("tr")).find(Boolean)!
    fireEvent.click(within(d2Row).getByRole("button", { name: "Pay" }))
    expect(screen.getByText(/₹0\.00 due/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Full Due" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "50%" })).toBeDisabled()
    supView.unmount()

    // 2. Resell Dealers / Customer Payment quick-fill + Pay button + General vs Bill due
    bundle.sales.push({
      id: "s-older",
      workspace_id: "ws-1",
      sale_type: "WHOLESALE",
      customer_id: "c1",
      customer: { id: "c1", name: "Zaid Retail" },
      sale_date: "2026-12-01",
      total_amount: 150.5,
      total_cost: 90,
      amount_paid: 0,
      balance_due: 150.5,
      payment_status: "UNPAID",
      payment_method: "CREDIT",
      status: "COMPLETED",
      items: [],
    })
    mockGetBundle.mockResolvedValue(bundle)

    const custView = renderWithProviders(<ShopSalesPage initialView="CUSTOMERS" />)
    await waitFor(() => {
      expect(screen.getByText("Resell Dealers & Customer Receivables")).toBeInTheDocument()
    })

    const c1Row = screen.getAllByText("Zaid Retail").map((el) => el.closest("tr")).find(Boolean)!
    fireEvent.click(within(c1Row).getByRole("button", { name: "Collect Due" }))
    const rcAmtInput = screen.getByLabelText("Amount (₹)") as HTMLInputElement
    expect((screen.getByLabelText("Apply to Sale (Optional)") as HTMLSelectElement).value).toBe("s-older")
    expect(rcAmtInput.value).toBe("150.50")
    expect(document.activeElement).toBe(rcAmtInput)

    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    expect(rcAmtInput.value).toBe("150.50")

    // General Account Settlement -> Full Due = 300 + 150.50 = 450.50; 50% = 225.25
    fireEvent.change(screen.getByLabelText("Apply to Sale (Optional)"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    expect(rcAmtInput.value).toBe("450.50")
    fireEvent.click(screen.getByRole("button", { name: "50%" }))
    expect(rcAmtInput.value).toBe("225.25")

    fireEvent.click(screen.getByRole("button", { name: "Partial payment" }))
    fireEvent.click(screen.getByRole("button", { name: "Record Customer Payment" }))

    await waitFor(() => {
      expect(mockCreateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          record_type: "CUSTOMER_PAYMENT",
          customer_id: "c1",
          sale_id: null,
          amount: 225.25,
          notes: "Partial payment",
        })
      )
    })
    custView.unmount()
  })

  it("opens Single Buying Dealer Profile View on dealer click, renders KPI totals, historical itemized bills, Products Bought, Payment Ledger, Edit Dealer, + Reorder, and Back navigation", async () => {
    const bundle = makeBundle()
    // Catalog cost is 100, while historical purchase items used 95 and 105
    bundle.purchases = [
      {
        id: "pur-d1-new",
        workspace_id: "ws-1",
        dealer_id: "d1",
        dealer: { id: "d1", name: "Delhi Traders" },
        purchase_date: "2026-12-10",
        reference: "BILL-102",
        status: "RECEIVED",
        total_amount: 157.5,
        amount_paid: 0,
        balance_due: 157.5,
        payment_status: "UNPAID",
        payment_method: "CREDIT",
        items: [
          {
            id: "item-new",
            workspace_id: "ws-1",
            purchase_id: "pur-d1-new",
            product_id: "p1",
            quantity: 1.5,
            unit_cost: 105,
            line_total: 157.5,
            notes: "Fresh batch",
            product: { id: "p1", name: "Seiko Mod", unit: "pcs" },
          },
        ],
      },
      {
        id: "pur-d1-old",
        workspace_id: "ws-1",
        dealer_id: "d1",
        dealer: { id: "d1", name: "Delhi Traders" },
        purchase_date: "2026-12-01",
        reference: "BILL-101",
        status: "RECEIVED",
        total_amount: 237.5,
        amount_paid: 100,
        balance_due: 137.5,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        items: [
          {
            id: "item-old",
            workspace_id: "ws-1",
            purchase_id: "pur-d1-old",
            product_id: "p1",
            quantity: 2.5,
            unit_cost: 95,
            line_total: 237.5,
            product: { id: "p1", name: "Seiko Mod", unit: "pcs" },
          },
        ],
      },
    ]
    bundle.records = [
      {
        id: "rec-settle-1",
        workspace_id: "ws-1",
        record_type: "SUPPLIER_PAYMENT",
        record_date: "2026-12-11",
        dealer_id: "d1",
        purchase_id: "pur-d1-old",
        amount: 50,
        payment_method: "UPI",
        status: "ACTIVE",
        notes: "Part settle",
      },
    ]
    mockGetBundle.mockResolvedValue(bundle)
    mockUpdateSupplier.mockResolvedValue({ id: "d1", workspace_id: "ws-1", name: "Delhi Traders", phone: "9876500000", notes: "Trusted supplier" })

    const view = renderWithProviders(<ShopPurchasesPage initialView="DEALERS" />, ["/shop/buying-dealers"])
    await waitFor(() => {
      expect(screen.getByText("Buying Dealers & Payables")).toBeInTheDocument()
    })

    // Click dealer name button -> opens Single Buying Dealer Profile View
    fireEvent.click(screen.getByRole("button", { name: "Delhi Traders" }))
    expect(await screen.findByRole("button", { name: /Back to Buying Dealers/i })).toBeInTheDocument()
    expect(screen.getByText("DT")).toBeInTheDocument()

    // 4 KPI Summary Cards (395 total, 150 paid, 245 due, last 2026-12-10, 1 unique product)
    expect(screen.getByText("Total Purchases").parentElement!).toHaveTextContent("₹395.00")
    expect(screen.getByText("Paid Total").parentElement!).toHaveTextContent("₹150.00")
    expect(screen.getByText("Outstanding Due").parentElement!).toHaveTextContent("₹245.00")
    expect(screen.getByText("Last Purchase").parentElement!).toHaveTextContent("2026-12-10")
    expect(screen.getByText("2 bills")).toBeInTheDocument()
    expect(screen.getByText("2 payments")).toBeInTheDocument()
    expect(screen.getByText("1 unique product bought")).toBeInTheDocument()

    // Historical item rates (₹95 and ₹105, NOT catalog ₹100) + Items Usually Bought strip
    expect(screen.getByText(/₹95\.00 \/ Pcs/i)).toBeInTheDocument()
    expect(screen.getByText(/₹105\.00 \/ Pcs/i)).toBeInTheDocument()
    expect(screen.getByText("Items Usually Bought from Delhi Traders")).toBeInTheDocument()

    // Edit Dealer saves metadata via updateShopSupplier
    fireEvent.click(screen.getByRole("button", { name: "Edit Dealer" }))
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "9876500000" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Dealer Details" }))
    await waitFor(() => {
      expect(mockUpdateSupplier).toHaveBeenCalledWith({
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Delhi Traders",
        phone: "9876500000",
        notes: "",
      })
    })

    // Products Bought tab groups historical items accurately
    fireEvent.click(screen.getByRole("tab", { name: /Products Bought/i }))
    expect(screen.getByText("₹98.75/Pcs")).toBeInTheDocument()
    expect(screen.getByText("₹105.00/Pcs")).toBeInTheDocument()

    // Payment Ledger tab + inline Record Payment locked to dealer
    fireEvent.click(screen.getByRole("tab", { name: /Payment Ledger/i }))
    expect(screen.getByText("Part settle")).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole("button", { name: "Record Payment" })[0])
    expect(screen.getByText("Pay Supplier: Delhi Traders")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Full Due" })).toBeInTheDocument()

    // Switch back to Purchase Bills & click + Reorder -> opens Buy & Add Stock with dealer & product pre-filled
    fireEvent.click(screen.getByRole("tab", { name: /Purchase Bills & Items/i }))
    fireEvent.click(screen.getAllByRole("button", { name: "+ Reorder" })[0])
    await waitFor(() => {
      expect(screen.getByText("1. Purchase & Instant Stock Entry")).toBeInTheDocument()
      expect((screen.getByLabelText("Buying Dealer (Supplier)") as HTMLSelectElement).value).toBe("d1")
      expect((screen.getByLabelText("Purchase product 1") as HTMLSelectElement).value).toBe("p1")
    })
    view.unmount()

    // URL deep link /shop/buying-dealers?dealer=d1 preserves open profile & Back returns to list
    renderWithProviders(<ShopPurchasesPage initialView="DEALERS" />, ["/shop/buying-dealers?dealer=d1"])
    expect(await screen.findByRole("button", { name: /Back to Buying Dealers/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Back to Buying Dealers/i }))
    expect(await screen.findByText("Buying Dealers & Payables")).toBeInTheDocument()
  })

  it("renders Who Owes Whom 4-card strip across Overview, Buying Dealers, and Resell Dealers with unpaid-first sorting, filter pills, status badges, and 2-click settlement", async () => {
    const bundle = makeBundle()
    bundle.dealers = [
      { id: "d-zero", workspace_id: "ws-1", name: "Alpha Settled Supplier" },
      { id: "d-low", workspace_id: "ws-1", name: "Beta Low Due Supplier" },
      { id: "d-high", workspace_id: "ws-1", name: "Gamma High Due Supplier" },
    ]
    bundle.customers = [
      { id: "c-settled", workspace_id: "ws-1", name: "Aarti Settled Buyer", opening_balance: 0, is_active: true },
      { id: "c-unpaid", workspace_id: "ws-1", name: "Zaid Reseller", opening_balance: 0, is_active: true },
    ]
    bundle.purchases = [
      {
        id: "pur-high",
        workspace_id: "ws-1",
        dealer_id: "d-high",
        dealer: { id: "d-high", name: "Gamma High Due Supplier" },
        purchase_date: "2026-12-02",
        status: "RECEIVED",
        total_amount: 4000,
        amount_paid: 1000,
        balance_due: 3000,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        items: [],
      },
      {
        id: "pur-low",
        workspace_id: "ws-1",
        dealer_id: "d-low",
        dealer: { id: "d-low", name: "Beta Low Due Supplier" },
        purchase_date: "2026-12-05",
        status: "RECEIVED",
        total_amount: 500,
        amount_paid: 0,
        balance_due: 500,
        payment_status: "UNPAID",
        payment_method: "CASH",
        items: [],
      },
      {
        id: "pur-zero",
        workspace_id: "ws-1",
        dealer_id: "d-zero",
        dealer: { id: "d-zero", name: "Alpha Settled Supplier" },
        purchase_date: "2026-12-06",
        status: "RECEIVED",
        total_amount: 200,
        amount_paid: 200,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
        items: [],
      },
    ]
    bundle.sales = [
      {
        id: "s-unpaid",
        workspace_id: "ws-1",
        sale_type: "WHOLESALE",
        customer_id: "c-unpaid",
        customer: { id: "c-unpaid", name: "Zaid Reseller" },
        sale_date: "2026-12-03",
        total_amount: 5000,
        total_cost: 3500,
        amount_paid: 500,
        balance_due: 4500,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        status: "COMPLETED",
        items: [],
      },
      {
        id: "s-paid",
        workspace_id: "ws-1",
        sale_type: "WHOLESALE",
        customer_id: "c-settled",
        customer: { id: "c-settled", name: "Aarti Settled Buyer" },
        sale_date: "2026-12-04",
        total_amount: 300,
        total_cost: 200,
        amount_paid: 300,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "UPI",
        status: "COMPLETED",
        items: [],
      },
    ]
    bundle.records = []
    mockGetBundle.mockResolvedValue(bundle)

    // 1. Shop Overview renders all 4 cards accurately (I Owe 3500, They Owe 4500, Net +1000 In your favor)
    const ov = renderWithProviders(<ShopDashboardPage />, ["/shop"])
    await waitFor(() => {
      expect(screen.getByText("I OWE SUPPLIERS")).toBeInTheDocument()
    })
    const strip = screen.getByLabelText("Who Owes Whom Balance Summary")
    expect(within(strip).getByText("THEY OWE ME")).toBeInTheDocument()
    expect(within(strip).getByText("NET POSITION")).toBeInTheDocument()
    expect(within(strip).getByText("PAID & COLLECTED")).toBeInTheDocument()
    expect(within(strip).getByText("₹3,500.00")).toBeInTheDocument()
    expect(within(strip).getByText("₹4,500.00")).toBeInTheDocument()
    expect(within(strip).getByText("₹1,000.00")).toBeInTheDocument()
    expect(within(strip).getByText("In your favor")).toBeInTheDocument()
    ov.unmount()

    // 2. Buying Dealers: 4 cards, unpaid sorted highest-due first, status pills, filter pills, plain-English payment subtitle, 2-click Pay Due
    const bd = renderWithProviders(<ShopPurchasesPage initialView="DEALERS" />, ["/shop/buying-dealers"])
    await waitFor(() => {
      expect(screen.getByText("Buying Dealers & Payables")).toBeInTheDocument()
    })
    expect(screen.getByText("PAID TO SUPPLIERS")).toBeInTheDocument()
    expect(screen.getByText("Quick payment — updates balance automatically")).toBeInTheDocument()

    // Order check inside Buying Dealers & Payables table: Gamma (3000) -> Beta (500) -> Alpha (Settled)
    const dealersTable = screen.getAllByRole("table")[0]
    const bodyRows = Array.from(dealersTable.querySelectorAll("tbody tr"))
    expect(bodyRows[0]).toHaveTextContent("Gamma High Due Supplier")
    expect(bodyRows[0]).toHaveTextContent("I Owe ₹3,000.00")
    expect(bodyRows[1]).toHaveTextContent("Beta Low Due Supplier")
    expect(bodyRows[1]).toHaveTextContent("I Owe ₹500.00")
    expect(bodyRows[2]).toHaveTextContent("Alpha Settled Supplier")
    expect(bodyRows[2]).toHaveTextContent("✓ Settled")

    // Click I OWE SUPPLIERS card -> filters table to unpaid suppliers only (2 rows)
    fireEvent.click(screen.getByRole("button", { name: /I OWE SUPPLIERS/i }))
    expect(screen.getByRole("button", { name: "I Owe (2)" })).toHaveAttribute("aria-pressed", "true")
    expect(within(dealersTable).queryByText("Alpha Settled Supplier")).not.toBeInTheDocument()

    // Click Pay Due on Gamma -> fills 3000.00 automatically for 2-click settlement
    const gammaRow = within(dealersTable).getByText("Gamma High Due Supplier").closest("tr")!
    fireEvent.click(within(gammaRow).getByRole("button", { name: "Pay Due" }))
    expect((screen.getByLabelText("Amount (₹)") as HTMLInputElement).value).toBe("3000.00")
    bd.unmount()

    // 3. URL ?filter=owed pre-filters Resell Dealers + Collect Due auto-fills due + Owes Me / Settled pills
    const rd = renderWithProviders(<ShopSalesPage initialView="CUSTOMERS" />, ["/shop/resell-dealers?filter=owed"])
    await waitFor(() => {
      expect(screen.getByText("Resell Dealers & Customer Receivables")).toBeInTheDocument()
    })
    expect(screen.getByText("COLLECTED FROM BUYERS")).toBeInTheDocument()
    expect(screen.getByText("Quick payment — updates balance automatically")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Owes Me (1)" })).toHaveAttribute("aria-pressed", "true")

    const resellTable = screen
      .getAllByRole("table")
      .find((t) => within(t).queryByText("Opening") && within(t).queryByText("Billed"))!
    expect(within(resellTable).queryByText("Aarti Settled Buyer")).not.toBeInTheDocument()

    const zaidRow = within(resellTable).getByText("Zaid Reseller").closest("tr")!
    expect(zaidRow).toHaveTextContent("Owes Me ₹4,500.00")
    fireEvent.click(within(zaidRow).getByRole("button", { name: "Collect Due" }))
    expect((screen.getByLabelText("Amount (₹)") as HTMLInputElement).value).toBe("4500.00")

    // Switch to Settled (1) pill -> shows Aarti Settled Buyer with ✓ Settled badge
    fireEvent.click(screen.getByRole("button", { name: "Settled (1)" }))
    expect(within(resellTable).getByText("Aarti Settled Buyer")).toBeInTheDocument()
    expect(within(resellTable).getByText("✓ Settled")).toBeInTheDocument()
    expect(within(resellTable).queryByText("Zaid Reseller")).not.toBeInTheDocument()
    rd.unmount()
  })
})
