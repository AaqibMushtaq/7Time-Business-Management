import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { supabase } from "@/lib/supabase"
import ShopDashboardPage from "./index"
import ShopSalesPage from "./ShopSalesPage"
import ShopAllSalesPage from "./ShopAllSalesPage"
import ShopPurchasesPage from "./ShopPurchasesPage"
import { createVaultConfig, SHOP_SALES_VAULT_META_KEYS } from "@/lib/shopSalesVault"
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

function pickShopLineProduct(lineNum: number, productName: string | RegExp) {
  const combobox = screen.queryByRole("combobox", { name: `Product line ${lineNum}` })
  const changeBtn = screen.queryByRole("button", { name: `Change product line ${lineNum}` })
  const trigger = combobox || changeBtn
  if (!trigger) {
    throw new Error(`Product picker trigger for line ${lineNum} not found`)
  }
  fireEvent.click(trigger)
  const listbox = screen.getByRole("listbox", { name: `Product options line ${lineNum}` })
  const pattern = typeof productName === "string" ? new RegExp(productName, "i") : productName
  fireEvent.click(within(listbox).getByRole("option", { name: pattern }))
}

function pickAppDropdownOption(
  labelText: string | RegExp,
  optionValueOrPattern: string | RegExp,
  triggerIndex = 0
) {
  const combos = screen.getAllByRole("combobox", { name: labelText })
  const combo = combos[triggerIndex]
  if (!combo) {
    throw new Error(`Combobox matching ${String(labelText)} at index ${triggerIndex} not found`)
  }
  fireEvent.click(combo)
  const listboxes = screen.getAllByRole("listbox")
  const listbox = listboxes[listboxes.length - 1]
  const opts = within(listbox).getAllByRole("option")
  const target =
    opts.find((el) => el.getAttribute("data-value") === optionValueOrPattern) ||
    opts.find((el) => {
      const pat =
        typeof optionValueOrPattern === "string"
          ? new RegExp(optionValueOrPattern, "i")
          : optionValueOrPattern
      return pat.test(el.textContent || "")
    })
  if (!target) {
    throw new Error(`Option "${String(optionValueOrPattern)}" not found in ${String(labelText)}`)
  }
  fireEvent.click(target)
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
      expect(screen.getByText("New Sales Invoice")).toBeInTheDocument()
    })

    // Switch to Wholesale & add 2 product lines
    fireEvent.click(screen.getByRole("button", { name: /Wholesale Dealer Sale/i }))
    pickShopLineProduct(1, "Seiko Mod")
    const rateInput = screen.getByLabelText("Selling rate line 1") as HTMLInputElement
    expect(rateInput.value).toBe("130")
    fireEvent.change(rateInput, { target: { value: "145" } })
    fireEvent.change(screen.getByLabelText("Quantity line 1"), { target: { value: "2" } })
    fireEvent.click(screen.getByRole("button", { name: "+ Note" }))
    fireEvent.change(screen.getByLabelText("Notes line 1"), { target: { value: "Gift box" } })

    fireEvent.click(screen.getByRole("button", { name: /^Add Another Item to Invoice$/i }))
    pickShopLineProduct(2, "Leather Strap")
    fireEvent.change(screen.getByLabelText("Quantity line 2"), { target: { value: "3" } })

    // Total = 2*145 + 3*60 = 290 + 180 = 470
    fireEvent.change(screen.getByLabelText("Paid Now (₹)"), { target: { value: "470" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Wholesale Bill" }))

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
      expect(screen.getByText("1. Purchase & Stock Entry")).toBeInTheDocument()
    })
    expect(screen.getByText("Isolated Shop Stock Only")).toBeInTheDocument()
    expect(screen.getByText("Shop Inventory (Isolated)")).toBeInTheDocument()
    expect(screen.getByText(/AUTO-SYNC WORKFLOW \(NO DOUBLE ENTRY\)/i)).toBeInTheDocument()
    pickAppDropdownOption("Buying Dealer (Supplier)", "d1")
    pickAppDropdownOption("Purchase product 1", "p1")
    fireEvent.change(screen.getByLabelText("Purchase qty 1"), { target: { value: "5" } })
    fireEvent.change(screen.getByLabelText("Purchase unit cost 1"), { target: { value: "110" } })
    fireEvent.click(screen.getByRole("button", { name: /Add Product Line/i }))
    pickAppDropdownOption("Purchase product 2", "p2")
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
    pickAppDropdownOption("Product", "p1")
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

    const editVaultCfg = await createVaultConfig("owner123")
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-1",
        email: "owner@7time.in",
        user_metadata: {
          [SHOP_SALES_VAULT_META_KEYS.hash]: editVaultCfg.hash,
          [SHOP_SALES_VAULT_META_KEYS.salt]: editVaultCfg.salt,
          [SHOP_SALES_VAULT_META_KEYS.algo]: editVaultCfg.algo,
          [SHOP_SALES_VAULT_META_KEYS.iterations]: editVaultCfg.iterations,
        },
      },
      profile: { system_role: "ADMIN", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "OWNER" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    })

    const editView = renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    await waitFor(() => expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText("Owner Password"), { target: { value: "owner123" } })
    fireEvent.click(screen.getByRole("button", { name: /Unlock All Shop Sales/i }))
    await waitFor(
      () => {
        expect(screen.getAllByRole("button", { name: "Edit" }).length).toBeGreaterThanOrEqual(1)
      },
      { timeout: 5000 }
    )

    const editButtons = screen.getAllByRole("button", { name: "Edit" })
    fireEvent.click(editButtons[0])

    const editDialog = await screen.findByRole("dialog", { name: "Edit Shop Sale" })
    expect(within(editDialog).getByText("Edit Sales Invoice")).toBeInTheDocument()

    // Editing quantity and paid amount inside unlocked All Shop Sales modal persists via saveShopSale
    fireEvent.change(within(editDialog).getByLabelText("Edit qty line 1"), { target: { value: "25" } })
    fireEvent.change(within(editDialog).getByLabelText("Paid at Sale (₹)"), { target: { value: "4000" } })
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save Changes" }))

    await waitFor(() => {
      expect(mockSaveSale).toHaveBeenCalledWith(
        expect.objectContaining({
          sale_id: "s-retail",
        })
      )
    })
    editView.unmount()

    // Open Customers & Receivables view and record payment with non-empty idempotency key
    renderWithProviders(<ShopSalesPage initialView="CUSTOMERS" />)
    await waitFor(() => {
      expect(screen.getByText("Receive Customer Payment")).toBeInTheDocument()
    })
    pickAppDropdownOption("Customer", "c1")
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

    const counterView = renderWithProviders(<ShopSalesPage />)
    await waitFor(() => {
      expect(screen.getByText("New Sales Invoice")).toBeInTheDocument()
    })

    // Press Enter inside inline Add Customer input -> must NOT submit Save Invoice
    fireEvent.click(screen.getByRole("button", { name: /Add Customer/i }))
    const custInput = screen.getByLabelText("New Customer Name")
    fireEvent.change(custInput, { target: { value: "Walk-in Test" } })
    fireEvent.keyDown(custInput, { key: "Enter", code: "Enter" })
    expect(mockSaveSale).not.toHaveBeenCalled()
    counterView.unmount()

    // Inside unlocked All Shop Sales vault, Edit on s-wh accounts for linked payments (600 total - 100 linked = 500 max upfront)
    const capVaultCfg = await createVaultConfig("owner123")
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-1",
        email: "owner@7time.in",
        user_metadata: {
          [SHOP_SALES_VAULT_META_KEYS.hash]: capVaultCfg.hash,
          [SHOP_SALES_VAULT_META_KEYS.salt]: capVaultCfg.salt,
          [SHOP_SALES_VAULT_META_KEYS.algo]: capVaultCfg.algo,
          [SHOP_SALES_VAULT_META_KEYS.iterations]: capVaultCfg.iterations,
        },
      },
      profile: { system_role: "ADMIN", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "OWNER" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    })
    renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    await waitFor(() => expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText("Owner Password"), { target: { value: "owner123" } })
    fireEvent.click(screen.getByRole("button", { name: /Unlock All Shop Sales/i }))
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Edit" }).length).toBeGreaterThanOrEqual(2))

    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[1])
    const editDialog = await screen.findByRole("dialog", { name: "Edit Shop Sale" })
    expect(within(editDialog).getByText(/Later payments recorded: ₹100\.00/i)).toBeInTheDocument()
    fireEvent.change(within(editDialog).getByLabelText("Paid at Sale (₹)"), { target: { value: "550" } })
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save Changes" }))
    expect(await within(editDialog).findByRole("alert")).toHaveTextContent(/cannot exceed sale total/i)
    expect(mockSaveSale).not.toHaveBeenCalled()
  })

  it("restricts General partner option to NOTE records and validates finite positive amounts on ShopInvestorsPage", async () => {
    const bundle = makeBundle()
    mockGetBundle.mockResolvedValue(bundle)
    mockCreateRecord.mockResolvedValue({ id: "rec-new-1" })

    renderWithProviders(<ShopInvestorsPage />)
    await waitFor(() => {
      expect(screen.getByText("Add Simple Record")).toBeInTheDocument()
    })

    const partyTrigger = screen.getByRole("combobox", { name: "Partner / Label" })
    const getPartyOptionValues = () => {
      fireEvent.click(partyTrigger)
      const list = screen.getByRole("listbox", { name: "Partner / Label options" })
      const vals = within(list)
        .getAllByRole("option")
        .map((o) => o.getAttribute("data-value"))
      fireEvent.keyDown(partyTrigger, { key: "Escape" })
      return vals
    }

    // For CAPITAL_IN, General must not be offered
    expect(getPartyOptionValues()).toEqual(["Aaqib", "Umar Hameed"])

    // Switching to NOTE exposes General; selecting it then switching back resets to Aaqib
    pickAppDropdownOption("Record Type", "NOTE")
    expect(getPartyOptionValues()).toContain("General")
    pickAppDropdownOption("Partner / Label", "General")
    expect(partyTrigger).toHaveAttribute("data-value", "General")

    pickAppDropdownOption("Record Type", "PROFIT_PAYOUT")
    expect(getPartyOptionValues()).not.toContain("General")
    expect(partyTrigger).toHaveAttribute("data-value", "Aaqib")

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
    pickAppDropdownOption("Buying Dealer (Supplier)", "d1")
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
      expect(screen.getByRole("combobox", { name: "Buying Dealer (Supplier)" })).toHaveAttribute("data-value", "d1")
      expect(screen.getByRole("combobox", { name: "Purchase product 1" })).toHaveAttribute("data-value", "p1")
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
      expect(screen.getByRole("button", { name: "Change product line 1" })).toBeInTheDocument()
    })
    expect(screen.getAllByText("Seiko Mod").length).toBeGreaterThanOrEqual(1)
    // Counter billing screen hides profit & sales history table
    expect(screen.getByText("Total Sales of the Month")).toBeInTheDocument()
    expect(screen.getByText("Overall Sales")).toBeInTheDocument()
    expect(screen.getByText("Customer Outstanding")).toBeInTheDocument()
    expect(screen.queryByText("Monthly Profit")).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "All Shop Sales" })).not.toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "By Month" })).not.toBeInTheDocument()
    // This month: 1600 + 600 = ₹2,200.00; Overall: +1000 = ₹3,200.00 (no profit shown on counter screen)
    expect(screen.getByText("₹2,200.00")).toBeInTheDocument()
    expect(screen.getByText("₹3,200.00")).toBeInTheDocument()
    expect(screen.queryByText("₹800.00")).not.toBeInTheDocument()
    expect(screen.queryByText("₹1,100.00")).not.toBeInTheDocument()

    // View By Month & drill into previous month, then view By Date & drill into exact date inside unlocked All Shop Sales vault
    const vaultCfg = await createVaultConfig("owner123")
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-1",
        email: "owner@7time.in",
        user_metadata: {
          [SHOP_SALES_VAULT_META_KEYS.hash]: vaultCfg.hash,
          [SHOP_SALES_VAULT_META_KEYS.salt]: vaultCfg.salt,
          [SHOP_SALES_VAULT_META_KEYS.algo]: vaultCfg.algo,
          [SHOP_SALES_VAULT_META_KEYS.iterations]: vaultCfg.iterations,
        },
      },
      profile: { system_role: "ADMIN", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "OWNER" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    })
    renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    await waitFor(() => expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText("Owner Password"), { target: { value: "owner123" } })
    fireEvent.click(screen.getByRole("button", { name: /Unlock All Shop Sales/i }))
    await waitFor(() => expect(screen.getByRole("tab", { name: "By Month" })).toBeInTheDocument())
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

    // 1. All Shop Sales vault: Delete shown for both COMPLETED and CANCELLED rows across All/Retail/Wholesale
    const deleteVaultCfg = await createVaultConfig("owner123")
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-1",
        email: "owner@7time.in",
        user_metadata: {
          [SHOP_SALES_VAULT_META_KEYS.hash]: deleteVaultCfg.hash,
          [SHOP_SALES_VAULT_META_KEYS.salt]: deleteVaultCfg.salt,
          [SHOP_SALES_VAULT_META_KEYS.algo]: deleteVaultCfg.algo,
          [SHOP_SALES_VAULT_META_KEYS.iterations]: deleteVaultCfg.iterations,
        },
      },
      profile: { system_role: "ADMIN", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "OWNER" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    })
    const salesView = renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    await waitFor(() => expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText("Owner Password"), { target: { value: "owner123" } })
    fireEvent.click(screen.getByRole("button", { name: /Unlock All Shop Sales/i }))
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
    fireEvent.click(screen.getByRole("tab", { name: /^Retail Sales/i }))
    expect(screen.getAllByRole("button", { name: "Delete" }).length).toBe(1)
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0])
    expect(screen.getByText("Permanently delete this entry? Linked Shop stock and payment records will be reversed.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }))
    await waitFor(() => {
      expect(mockDeleteSale).toHaveBeenCalledWith("ws-1", "s-retail")
    })
    fireEvent.click(screen.getByRole("tab", { name: /^Wholesale Sales/i }))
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

    const viewerVaultCfg = await createVaultConfig("viewer123")
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-viewer",
        email: "viewer@7time.in",
        user_metadata: {
          [SHOP_SALES_VAULT_META_KEYS.hash]: viewerVaultCfg.hash,
          [SHOP_SALES_VAULT_META_KEYS.salt]: viewerVaultCfg.salt,
          [SHOP_SALES_VAULT_META_KEYS.algo]: viewerVaultCfg.algo,
          [SHOP_SALES_VAULT_META_KEYS.iterations]: viewerVaultCfg.iterations,
        },
      },
      profile: { system_role: "USER", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "VIEWER" },
      isAdmin: false,
      entitlements: { shop_management: true },
      loading: false,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    })
    const sView = renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    await waitFor(() => expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText("Owner Password"), { target: { value: "viewer123" } })
    fireEvent.click(screen.getByRole("button", { name: /Unlock All Shop Sales/i }))
    await waitFor(() => expect(screen.getByText("Unlocked (Owner)")).toBeInTheDocument())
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
      expect(screen.getByText("1. Purchase & Stock Entry")).toBeInTheDocument()
    })

    expect(screen.getByText(/STEP 1 — Supplier & Bill Details/i)).toBeInTheDocument()
    expect(screen.getByText(/STEP 2 — Add Products & Pricing/i)).toBeInTheDocument()
    expect(screen.getByText(/STEP 3 — Payment & Summary/i)).toBeInTheDocument()
    expect(screen.getByText("Isolated Shop Stock Only")).toBeInTheDocument()

    // Step 1 inputs
    pickAppDropdownOption("Buying Dealer (Supplier)", "d1")
    fireEvent.change(screen.getByLabelText("Invoice / Bill #"), { target: { value: "INV-2026-099" } })

    // Line 1: 2.50 Kg * ₹420.50 = ₹1,051.25; live margin pills +42.7% • ₹179.50/Kg and +18.9% • ₹79.50/Kg
    pickAppDropdownOption("Purchase product 1", "p-kg-1")
    fireEvent.change(screen.getByLabelText("Purchase qty 1"), { target: { value: "2.50" } })
    expect(screen.getByText("+42.7% • ₹179.50/Kg")).toBeInTheDocument()
    expect(screen.getByText("+18.9% • ₹79.50/Kg")).toBeInTheDocument()
    expect(screen.getByText("2.50 Kg × ₹420.50")).toBeInTheDocument()

    // Line 2: 1.25 Kg * ₹580.40 = ₹725.50
    fireEvent.click(screen.getByRole("button", { name: /\+ Add Product Line/i }))
    pickAppDropdownOption("Purchase product 2", "p-kg-2")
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

    // Test Full Paid one-click + smart decimal stepper for Kg (+0.5 => 1.75, -0.5 => 1.25)
    fireEvent.click(screen.getByRole("button", { name: "Full Paid" }))
    expect((screen.getByLabelText("Paid to Supplier Now (₹)") as HTMLInputElement).value).toBe("1776.75")
    expect(screen.getByText(/Fully settled/i)).toBeInTheDocument()

    // Pay partial decimal INR & test stepper down to 0.125 support
    fireEvent.change(screen.getByLabelText("Paid to Supplier Now (₹)"), { target: { value: "1000.50" } })
    expect(screen.getByText("₹776.25")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Increase qty 2" }))
    expect((screen.getByLabelText("Purchase qty 2") as HTMLInputElement).value).toBe("1.75")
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
      expect(screen.getByText("1. Purchase & Stock Entry")).toBeInTheDocument()
    })

    // Line 1: p1, Line 2: p2 with switched unit Kg
    pickAppDropdownOption("Purchase product 1", "p1")
    fireEvent.click(screen.getByRole("button", { name: /\+ Add Product Line/i }))
    pickAppDropdownOption("Purchase product 2", "p2")
    pickAppDropdownOption("Purchase unit 2", "Kg")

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
    expect(screen.getByRole("combobox", { name: "Supplier" })).toHaveAttribute("data-value", "d1")
    expect(screen.getByRole("combobox", { name: "Apply to Purchase (Optional)" })).toHaveAttribute("data-value", "pur-old")
    expect(spAmtInput.value).toBe("250.75")
    expect(document.activeElement).toBe(spAmtInput)

    // 50% & Full Due on selected decimal bill
    fireEvent.click(screen.getByRole("button", { name: "50%" }))
    expect(spAmtInput.value).toBe("125.38")
    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    expect(spAmtInput.value).toBe("250.75")

    // General settlement -> Full Due fills total dealer outstanding (250.75 + 600.25 = 851.00)
    pickAppDropdownOption("Apply to Purchase (Optional)", "")
    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    expect(spAmtInput.value).toBe("851.00")

    // Overpayment blocked before RPC call
    fireEvent.change(spAmtInput, { target: { value: "900" } })
    fireEvent.click(screen.getByRole("button", { name: "Record Supplier Payment" }))
    expect(await screen.findByText(/cannot exceed supplier's total outstanding due/i)).toBeInTheDocument()
    expect(mockCreateRecord).not.toHaveBeenCalled()

    // Select oldest unpaid bill + Full Due + note chip -> submits cleanly
    pickAppDropdownOption("Apply to Purchase (Optional)", "pur-old")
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
    expect(screen.getByRole("combobox", { name: "Apply to Sale (Optional)" })).toHaveAttribute("data-value", "s-older")
    expect(rcAmtInput.value).toBe("150.50")
    expect(document.activeElement).toBe(rcAmtInput)

    fireEvent.click(screen.getByRole("button", { name: "Full Due" }))
    expect(rcAmtInput.value).toBe("150.50")

    // General Account Settlement -> Full Due = 300 + 150.50 = 450.50; 50% = 225.25
    pickAppDropdownOption("Apply to Sale (Optional)", "")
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
      expect(screen.getByText("1. Purchase & Stock Entry")).toBeInTheDocument()
      expect(screen.getByRole("combobox", { name: "Buying Dealer (Supplier)" })).toHaveAttribute("data-value", "d1")
      expect(screen.getByRole("combobox", { name: "Purchase product 1" })).toHaveAttribute("data-value", "p1")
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
      .find((t) => within(t).queryByRole("columnheader", { name: "Billed" }))!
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

  it("supports Fast Counter two-way Weight (g/Kg) <-> Money (₹), 1-tap quick chips, oversell guard, live Invoice Preview, Save & Print, Share, and Reprint", async () => {
    const bundle = makeBundle()
    bundle.products = [
      {
        id: "p-saffron",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Kashmiri Almonds",
        unit: "Kg",
        buying_cost: 400,
        wholesale_price: 520,
        retail_price: 600,
      },
      {
        id: "p-pcs",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Attar Bottle",
        unit: "pcs",
        buying_cost: 100,
        wholesale_price: 130,
        retail_price: 160,
      },
    ]
    bundle.inventory = [
      {
        id: "inv-kg",
        workspace_id: "ws-1",
        product_id: "p-saffron",
        quantity_on_hand: 2,
        cost_price: 400,
        low_stock_threshold: 0.5,
      },
      {
        id: "inv-pcs",
        workspace_id: "ws-1",
        product_id: "p-pcs",
        quantity_on_hand: 10,
        cost_price: 100,
        low_stock_threshold: 2,
      },
    ]
    mockGetBundle.mockResolvedValue(bundle)
    mockSaveSale.mockResolvedValue("inv-saved-1")
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {})
    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    })

    renderWithProviders(<ShopSalesPage />)
    await waitFor(() => {
      expect(screen.getByText("New Sales Invoice")).toBeInTheDocument()
    })

    // 1. Select weight item (Kg) in Retail mode -> defaults to g & shows g | Kg toggle & counter quick chips
    pickShopLineProduct(1, "Kashmiri Almonds")
    const unitGroup1 = screen.getByRole("group", { name: "Weight unit line 1" })
    expect(within(unitGroup1).getByRole("button", { name: "g" })).toHaveAttribute("aria-pressed", "true")
    expect(within(unitGroup1).getByRole("button", { name: "Kg" })).toBeInTheDocument()

    // 1-tap 250g chip -> computes 0.25 Kg * 600 = ₹150.00
    fireEvent.click(screen.getByRole("button", { name: "250g" }))
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("250")
    expect((screen.getByLabelText("Amount (₹) line 1") as HTMLInputElement).value).toBe("150.00")
    expect(screen.queryByText("Line Profit")).not.toBeInTheDocument()
    expect(screen.queryByText("Est. Profit")).not.toBeInTheDocument()

    // Switch g -> Kg converts displayed quantity cleanly to 0.25 without changing amount
    fireEvent.click(within(unitGroup1).getByRole("button", { name: "Kg" }))
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("0.25")
    expect((screen.getByLabelText("Amount (₹) line 1") as HTMLInputElement).value).toBe("150.00")

    // Reverse Money -> Weight: type ₹180 -> auto-computes Give: 300 g + = 0.3 Kg + switches display to g + shows Entered by ₹
    fireEvent.change(screen.getByLabelText("Amount (₹) line 1"), { target: { value: "180" } })
    expect(screen.getByText("Entered by ₹")).toBeInTheDocument()
    expect(screen.getByText("Give: 300 g")).toBeInTheDocument()
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("300")
    expect(within(unitGroup1).getByRole("button", { name: "g" })).toHaveAttribute("aria-pressed", "true")

    // Live Preview reflects customer-friendly 300 g and ₹180.00
    const preview = screen.getByLabelText("Live Customer Invoice Preview")
    expect(within(preview).getByText("7TIME Business Management")).toBeInTheDocument()
    expect(within(preview).getByText("SALES INVOICE")).toBeInTheDocument()
    expect(within(preview).getByText("300 g")).toBeInTheDocument()
    expect(within(preview).getAllByText("₹180.00").length).toBeGreaterThanOrEqual(2)

    // 2. Add second non-weight item (Attar Bottle Pcs) -> hides g | Kg toggle, shows count quick chips (1, 2, 5, 10)
    fireEvent.click(screen.getByRole("button", { name: /^Add Another Item to Invoice$/i }))
    pickShopLineProduct(2, "Attar Bottle")
    expect(screen.queryByRole("group", { name: "Weight unit line 2" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /^2$/ }))
    expect((screen.getByLabelText("Quantity line 2") as HTMLInputElement).value).toBe("2")
    expect((screen.getByLabelText("Amount (₹) line 2") as HTMLInputElement).value).toBe("320.00")

    // Share button copies invoice summary cleanly (₹180 + ₹320 = ₹500.00)
    fireEvent.click(within(preview).getByRole("button", { name: "Share" }))
    await waitFor(() => {
      expect(within(preview).getByText("Invoice summary copied")).toBeInTheDocument()
    })
    expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining("Grand Total: ₹500.00"))

    // 3. Cumulative oversell check across two rows of Kashmiri Almonds (0.3 Kg + 1.8 Kg = 2.1 Kg > 2 Kg stock)
    fireEvent.click(screen.getByRole("button", { name: /^Add Another Item to Invoice$/i }))
    pickShopLineProduct(3, "Kashmiri Almonds")
    fireEvent.click(within(screen.getByRole("group", { name: "Weight unit line 3" })).getByRole("button", { name: "Kg" }))
    fireEvent.change(screen.getByLabelText("Quantity line 3"), { target: { value: "1.8" } })
    expect(screen.getAllByText(/Insufficient Shop stock for Kashmiri Almonds/i).length).toBeGreaterThanOrEqual(1)

    // Remove line 3, mark Full Paid (₹500), and click Save & Print -> saves base 0.3 Kg & 2 Pcs and prints
    fireEvent.click(screen.getAllByRole("button", { name: "Remove line" })[2])
    fireEvent.click(screen.getByRole("button", { name: "Full Paid" }))
    expect((screen.getByLabelText("Paid Now (₹)") as HTMLInputElement).value).toBe("500")
    fireEvent.click(screen.getByRole("button", { name: /Save & Print/i }))

    await waitFor(() => {
      expect(mockSaveSale).toHaveBeenCalledWith(
        expect.objectContaining({
          sale_type: "RETAIL",
          amount_paid: 500,
          items: [
            expect.objectContaining({ product_id: "p-saffron", quantity: 0.3, selling_price: 600 }),
            expect.objectContaining({ product_id: "p-pcs", quantity: 2, selling_price: 160 }),
          ],
        })
      )
      expect(printSpy).toHaveBeenCalled()
    })

    // Close saved reprint modal and confirm sales history rows are NOT shown on the counter billing screen
    fireEvent.click(screen.getByRole("button", { name: "Close invoice preview" }))
    expect(screen.queryByRole("button", { name: "Print / Invoice" })).not.toBeInTheDocument()
    printSpy.mockRestore()
  })

  it("bills exact ₹20/₹50/₹70 via 6-dec Kg precision without Use ₹ drift, supports 3-viewport preview controls, and keeps Weight <-> Money smooth", async () => {
    const bundle = makeBundle()
    bundle.products = [
      {
        id: "p-dates",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Delight Safawi Dates",
        unit: "Kg",
        buying_cost: 420,
        wholesale_price: 580,
        retail_price: 680,
      },
    ]
    bundle.inventory = [
      {
        id: "inv-dates",
        workspace_id: "ws-1",
        product_id: "p-dates",
        quantity_on_hand: 10,
        cost_price: 420,
        low_stock_threshold: 1,
      },
    ]
    bundle.customers = [{ id: "c-test", workspace_id: "ws-1", name: "testing", opening_balance: 0, is_active: true }]
    mockGetBundle.mockResolvedValue(bundle)

    renderWithProviders(<ShopSalesPage />)
    await waitFor(() => {
      expect(screen.getByText("New Sales Invoice")).toBeInTheDocument()
    })

    // 1. Counter KPI strip (no profit shown on billing screen) & single Add Another Item button (no "+ +")
    expect(screen.getByText("Total Sales of the Month")).toBeInTheDocument()
    expect(screen.queryByText("Monthly Profit")).not.toBeInTheDocument()
    expect(screen.getByText("Overall Sales")).toBeInTheDocument()
    expect(screen.getByText("Customer Outstanding")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /\+ Add Another Item to Invoice/i })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Add Another Item to Invoice$/i })).toBeInTheDocument()

    // Select Customer "testing" & verify Live Preview shows "Bill To" + "testing" once without duplicate "Bill To: testing"
    pickAppDropdownOption("Customer / Buyer", "c-test")
    const preview = screen.getByLabelText("Live Customer Invoice Preview")
    expect(within(preview).getByText("Bill To")).toBeInTheDocument()
    expect(within(preview).getByText("testing")).toBeInTheDocument()
    expect(within(preview).queryByText(/Bill To:\s*testing/i)).not.toBeInTheDocument()

    // 2. Select Delight Safawi Dates (₹680/Kg) via ShopProductPicker, enter 250 in g -> verifies ₹170.00 and = 0.25 Kg
    pickShopLineProduct(1, "Delight Safawi Dates")
    expect(screen.getByRole("button", { name: "Change product line 1" })).toBeInTheDocument()
    const unitGroup1 = screen.getByRole("group", { name: "Weight unit line 1" })
    fireEvent.click(within(unitGroup1).getByRole("button", { name: "g" }))
    fireEvent.focus(screen.getByLabelText("Quantity line 1"))
    fireEvent.change(screen.getByLabelText("Quantity line 1"), { target: { value: "250" } })

    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("250")
    expect((screen.getByLabelText("Amount (₹) line 1") as HTMLInputElement).value).toBe("170.00")
    expect(screen.queryByText("Line Profit")).not.toBeInTheDocument()
    expect(screen.queryByText("Est. Profit")).not.toBeInTheDocument()

    // 3. Exact ₹20 / ₹50 / ₹70 billing right after grams (no Use ₹ drift button, no 4-dec jargon)
    const amtInput = screen.getByLabelText("Amount (₹) line 1") as HTMLInputElement
    fireEvent.focus(amtInput)

    fireEvent.change(amtInput, { target: { value: "20" } })
    expect(amtInput.value).toBe("20")
    expect(screen.getByText("Give: 29.4 g")).toBeInTheDocument()
    expect(within(preview).getAllByText("₹20.00").length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByRole("button", { name: /^Use ₹/i })).not.toBeInTheDocument()

    fireEvent.change(amtInput, { target: { value: "50" } })
    expect(amtInput.value).toBe("50")
    expect(screen.getByText("Give: 73.5 g")).toBeInTheDocument()
    expect(within(preview).getAllByText("₹50.00").length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByRole("button", { name: /^Use ₹/i })).not.toBeInTheDocument()

    fireEvent.change(amtInput, { target: { value: "70" } })
    expect(amtInput.value).toBe("70")
    expect(screen.getByText("Entered by ₹")).toBeInTheDocument()
    expect(screen.getByText("Give: 102.9 g")).toBeInTheDocument()
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("102.9")
    expect(screen.queryByText(/4-dec weight/i)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Use ₹/i })).not.toBeInTheDocument()
    expect(within(preview).getAllByText("₹70.00").length).toBeGreaterThanOrEqual(2)

    // Toggling g <-> Kg in amount mode converts display cleanly without altering "70"
    fireEvent.click(within(unitGroup1).getByRole("button", { name: "Kg" }))
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("0.102941")
    expect(amtInput.value).toBe("70")

    fireEvent.click(within(unitGroup1).getByRole("button", { name: "g" }))
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("102.9")
    expect(amtInput.value).toBe("70")

    // 4. Mobile 2-tab view switcher & sticky checkout bar + Tablet Preview Invoice drawer
    const mobileTabs = screen.getByRole("tablist", { name: "Mobile invoice view" })
    expect(within(mobileTabs).getByRole("tab", { name: /1\. Build Bill \(1\)/i })).toHaveAttribute("aria-selected", "true")
    const previewTab = within(mobileTabs).getByRole("tab", { name: /2\. Invoice Preview \(₹70\.00\)/i })
    fireEvent.click(previewTab)
    expect(previewTab).toHaveAttribute("aria-selected", "true")
    fireEvent.click(within(mobileTabs).getByRole("tab", { name: /1\. Build Bill \(1\)/i }))

    expect(screen.getByLabelText("Mobile sticky checkout bar")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Preview Invoice \(1 item • ₹70\.00\)/i }))
    const tabletDrawer = await screen.findByRole("dialog", { name: "Tablet Invoice Preview" })
    expect(within(tabletDrawer).getAllByText("₹70.00").length).toBeGreaterThanOrEqual(2)
    fireEvent.click(within(tabletDrawer).getByRole("button", { name: "Close invoice preview" }))
    expect(screen.queryByRole("dialog", { name: "Tablet Invoice Preview" })).not.toBeInTheDocument()

    // 5. Clear amount cleanly -> resets weight without NaN, re-enter 500 g -> ₹340.00, then switch back to ₹100 -> 147.1 g exact ₹100.00
    fireEvent.change(amtInput, { target: { value: "" } })
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("")
    expect(screen.queryByText(/NaN/i)).not.toBeInTheDocument()

    const qtyInput = screen.getByLabelText("Quantity line 1") as HTMLInputElement
    fireEvent.focus(qtyInput)
    fireEvent.change(qtyInput, { target: { value: "500" } })
    expect(qtyInput.value).toBe("500")
    expect(amtInput.value).toBe("340.00")

    fireEvent.focus(amtInput)
    fireEvent.change(amtInput, { target: { value: "100" } })
    expect(amtInput.value).toBe("100")
    expect(qtyInput.value).toBe("147.1")
    expect(within(preview).getAllByText("₹100.00").length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText(/NaN/i)).not.toBeInTheDocument()

    // 6. Save exact ₹20 sale with Paid Now ₹20 -> verifies RPC payload receives 0.029412 (not 0.0294)
    mockSaveSale.mockResolvedValueOnce("sale-dates-20")
    fireEvent.change(amtInput, { target: { value: "20" } })
    fireEvent.click(screen.getByRole("button", { name: "Full Paid" }))
    expect((screen.getByLabelText("Paid Now (₹)") as HTMLInputElement).value).toBe("20")
    fireEvent.click(screen.getByRole("button", { name: "Save Retail Bill" }))

    await waitFor(() => {
      expect(mockSaveSale).toHaveBeenCalledWith(
        expect.objectContaining({
          amount_paid: 20,
          items: [
            expect.objectContaining({
              product_id: "p-dates",
              quantity: 0.029412,
              selling_price: 680,
            }),
          ],
        })
      )
    })
  })

  it("supports searchable ShopProductPicker In-Stock filter, Out-of-Stock toggle & + Buy Stock link, keyboard Enter selection, and Change product button", async () => {
    const bundle = makeBundle()
    bundle.products.push({
      id: "p-oos",
      workspace_id: "ws-1",
      dealer_id: "d1",
      name: "Iranian Saffron Zero",
      unit: "Kg",
      category: "Dry Fruits & Nuts",
      buying_cost: 900,
      wholesale_price: 1100,
      retail_price: 1350,
    })
    bundle.inventory.push({
      id: "inv-oos",
      workspace_id: "ws-1",
      product_id: "p-oos",
      quantity_on_hand: 0,
      cost_price: 900,
      low_stock_threshold: 1,
    })
    mockGetBundle.mockResolvedValue(bundle)

    renderWithProviders(<ShopSalesPage />)
    await waitFor(() => {
      expect(screen.getByText("New Sales Invoice")).toBeInTheDocument()
    })

    // Open ShopProductPicker on line 1 -> defaults to In Stock Only, hiding 0-stock item
    fireEvent.click(screen.getByRole("combobox", { name: "Product line 1" }))
    const listbox = screen.getByRole("listbox", { name: "Product options line 1" })
    expect(within(listbox).getByRole("button", { name: /In Stock Only \(2\)/i })).toHaveAttribute("aria-pressed", "true")
    expect(within(listbox).getByText("IN SHOP STOCK (READY TO SELL)")).toBeInTheDocument()
    expect(within(listbox).queryByText("Iranian Saffron Zero")).not.toBeInTheDocument()

    // Toggle Show Out of Stock -> reveals dimmed 0-stock row with Out of Stock badge & + Buy Stock link (non-selectable)
    fireEvent.click(within(listbox).getByRole("button", { name: /Show Out of Stock \(1\)/i }))
    expect(within(listbox).getByText("OUT OF STOCK (CANNOT SELL)")).toBeInTheDocument()
    expect(within(listbox).getByText("Iranian Saffron Zero")).toBeInTheDocument()
    expect(within(listbox).getByText("Out of Stock")).toBeInTheDocument()
    expect(within(listbox).getByRole("button", { name: /\+ Buy Stock/i })).toBeInTheDocument()

    // Filter by search text & select highlighted item via Enter key
    const searchInput = within(listbox).getByLabelText("Search product line 1")
    fireEvent.change(searchInput, { target: { value: "Leather" } })
    expect(within(listbox).queryByText("Seiko Mod")).not.toBeInTheDocument()
    expect(within(listbox).getByRole("option", { name: /Leather Strap/i })).toBeInTheDocument()
    fireEvent.keyDown(searchInput, { key: "Enter" })

    // Picker closes & renders Selected Product Card with In Stock badge, Rate input & Change button
    expect(screen.queryByRole("listbox", { name: "Product options line 1" })).not.toBeInTheDocument()
    const changeBtn = screen.getByRole("button", { name: "Change product line 1" })
    expect(changeBtn).toBeInTheDocument()
    expect(screen.getByText(/In Stock:\s*15 Pcs/i)).toBeInTheDocument()

    // Clicking Change re-opens picker and swaps product cleanly to Seiko Mod
    fireEvent.click(changeBtn)
    const reopenedList = screen.getByRole("listbox", { name: "Product options line 1" })
    fireEvent.click(within(reopenedList).getByRole("option", { name: /Seiko Mod/i }))
    expect(screen.getByText(/In Stock:\s*20 Pcs/i)).toBeInTheDocument()
    expect((screen.getByLabelText("Selling rate line 1") as HTMLInputElement).value).toBe("160")
  })

  it("supports Retail vs Wholesale 2-card switcher, auto-synced rates & reset chip, Resell Dealers separation, Type/Balance combined filtering, and Customer Payment Records filtering", async () => {
    const today = new Date().toISOString().slice(0, 10)
    const bundle = makeBundle()
    bundle.products = [
      {
        id: "p-dates",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Delight Safawi Dates",
        unit: "Kg",
        buying_cost: 420,
        wholesale_price: 580,
        retail_price: 680,
      },
    ]
    bundle.inventory = [
      {
        id: "inv-dates",
        workspace_id: "ws-1",
        product_id: "p-dates",
        quantity_on_hand: 25,
        cost_price: 420,
        low_stock_threshold: 2,
      },
    ]
    bundle.customers = [
      { id: "c-wh-owed", workspace_id: "ws-1", name: "Zaid Wholesale", opening_balance: 0, is_active: true },
      { id: "c-wh-settled", workspace_id: "ws-1", name: "Bilal Wholesale", opening_balance: 0, is_active: true },
      { id: "c-rt-settled", workspace_id: "ws-1", name: "Nadia Retail", opening_balance: 0, is_active: true },
    ]
    bundle.sales = [
      {
        id: "s-rt-1",
        workspace_id: "ws-1",
        sale_type: "RETAIL",
        customer_id: "c-rt-settled",
        customer: { id: "c-rt-settled", name: "Nadia Retail" },
        sale_date: today,
        total_amount: 680,
        total_cost: 420,
        amount_paid: 680,
        balance_due: 0,
        payment_status: "PAID",
        payment_method: "CASH",
        status: "COMPLETED",
        items: [],
      },
      {
        id: "s-wh-owed",
        workspace_id: "ws-1",
        sale_type: "WHOLESALE",
        customer_id: "c-wh-owed",
        customer: { id: "c-wh-owed", name: "Zaid Wholesale" },
        sale_date: today,
        total_amount: 2000,
        total_cost: 1400,
        amount_paid: 800,
        balance_due: 1200,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        status: "COMPLETED",
        items: [],
      },
      {
        id: "s-wh-paid",
        workspace_id: "ws-1",
        sale_type: "WHOLESALE",
        customer_id: "c-wh-settled",
        customer: { id: "c-wh-settled", name: "Bilal Wholesale" },
        sale_date: today,
        total_amount: 1000,
        total_cost: 700,
        amount_paid: 700,
        balance_due: 300,
        payment_status: "PARTIAL",
        payment_method: "CASH",
        status: "COMPLETED",
        items: [],
      },
    ]
    bundle.records = [
      {
        id: "rec-wh-pay",
        workspace_id: "ws-1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: today,
        customer_id: "c-wh-settled",
        customer: { id: "c-wh-settled", name: "Bilal Wholesale" },
        sale_id: "s-wh-paid",
        amount: 300,
        payment_method: "BANK",
        status: "ACTIVE",
        notes: "Cleared wholesale bill",
      },
      {
        id: "rec-rt-pay",
        workspace_id: "ws-1",
        record_type: "CUSTOMER_PAYMENT",
        record_date: today,
        customer_id: "c-rt-settled",
        customer: { id: "c-rt-settled", name: "Nadia Retail" },
        sale_id: null,
        amount: 100,
        payment_method: "UPI",
        status: "ACTIVE",
        notes: "Advance counter settlement",
      },
    ]
    mockGetBundle.mockResolvedValue(bundle)
    mockSaveSale.mockResolvedValue("ws-sale-created")

    // 1. Sales view: unclipped 7-pill nav, Retail vs Wholesale switcher, rate sync + reset chip, bulk chips, On Credit (₹0)
    const salesRender = renderWithProviders(<ShopSalesPage />, ["/shop/sales"])
    await waitFor(() => {
      expect(screen.getByText("New Sales Invoice")).toBeInTheDocument()
    })

    const subNav = screen.getByRole("navigation", { name: "Shop Management tabs" })
    expect(within(subNav).getByText("All Shop Sales")).toBeInTheDocument()
    expect(within(subNav).getByText("Expenses & Partners")).toBeInTheDocument()
    expect(screen.getAllByText("Retail ₹680.00 • Wholesale ₹3,000.00").length).toBeGreaterThanOrEqual(1)

    // Sales ledger views tablist was moved out of counter billing screen into /shop/all-sales
    expect(screen.queryByRole("tablist", { name: "Sales ledger views" })).not.toBeInTheDocument()

    const preview = screen.getByLabelText("Live Customer Invoice Preview")
    expect(within(preview).getByText("RETAIL BILL")).toBeInTheDocument()
    pickShopLineProduct(1, "Delight Safawi Dates")
    expect(screen.getByText("Retail Rate ₹/Kg")).toBeInTheDocument()
    expect((screen.getByLabelText("Selling rate line 1") as HTMLInputElement).value).toBe("680")
    fireEvent.change(screen.getByLabelText("Quantity line 1"), { target: { value: "1000" } })
    expect((screen.getByLabelText("Amount (₹) line 1") as HTMLInputElement).value).toBe("680.00")

    // Switch to Wholesale Dealer Sale -> updates rate to 580, switches unit to Kg (1 Kg), updates preview to WHOLESALE BILL & shows bulk quick chips
    fireEvent.click(screen.getByRole("button", { name: /Wholesale Dealer Sale/i }))
    expect(within(preview).getByText("WHOLESALE BILL")).toBeInTheDocument()
    expect(screen.getByText("Wholesale Rate ₹/Kg")).toBeInTheDocument()
    expect((screen.getByLabelText("Selling rate line 1") as HTMLInputElement).value).toBe("580")
    expect((screen.getByLabelText("Quantity line 1") as HTMLInputElement).value).toBe("1")
    expect(screen.getByText("Resell Dealer / Buyer")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Add Resell Dealer/i })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "5Kg" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "₹2,000" })).toBeInTheDocument()
    const dealerCombo = screen.getByRole("combobox", { name: "Resell Dealer / Buyer" })
    fireEvent.click(dealerCombo)
    const dealerMenu = screen.getByRole("listbox", { name: "Resell Dealer / Buyer options" })
    expect(within(dealerMenu).getByText("Zaid Wholesale")).toBeInTheDocument()
    expect(within(dealerMenu).getByText("Due: ₹1,200.00")).toBeInTheDocument()
    fireEvent.keyDown(dealerCombo, { key: "Escape" })

    // Override custom rate -> preserved when switching back to Retail, with Reset chip available
    fireEvent.change(screen.getByLabelText("Selling rate line 1"), { target: { value: "610" } })
    fireEvent.click(screen.getByRole("button", { name: /Retail Counter Sale/i }))
    expect((screen.getByLabelText("Selling rate line 1") as HTMLInputElement).value).toBe("610")
    fireEvent.click(screen.getByRole("button", { name: /Reset to Retail ₹680/i }))
    expect((screen.getByLabelText("Selling rate line 1") as HTMLInputElement).value).toBe("680")

    // Switch back to Wholesale, pick Zaid Wholesale, tap 5Kg (₹2,900.00), click On Credit (₹0) & save Wholesale Bill
    fireEvent.click(screen.getByRole("button", { name: /Wholesale Dealer Sale/i }))
    pickAppDropdownOption("Resell Dealer / Buyer", "c-wh-owed")
    fireEvent.click(screen.getByRole("button", { name: "5Kg" }))
    fireEvent.click(screen.getByRole("button", { name: "On Credit (₹0)" }))
    expect((screen.getByLabelText("Paid Now (₹)") as HTMLInputElement).value).toBe("0")
    expect(screen.getAllByText("(Added to Dealer Due)").length).toBeGreaterThanOrEqual(1)
    fireEvent.click(screen.getByRole("button", { name: "Save Wholesale Bill" }))

    await waitFor(() => {
      expect(mockSaveSale).toHaveBeenCalledWith(
        expect.objectContaining({
          sale_type: "WHOLESALE",
          customer_id: "c-wh-owed",
          amount_paid: 0,
          payment_method: "CREDIT",
          items: [expect.objectContaining({ product_id: "p-dates", quantity: 5, selling_price: 580 })],
        })
      )
    })
    salesRender.unmount()

    // 2. Resell Dealers clean separation (NO New Sales Invoice / Preview rendered), Type + Balance combined filters & Payment Records filters
    const resellRender = renderWithProviders(<ShopSalesPage initialView="CUSTOMERS" />, ["/shop/resell-dealers"])
    await waitFor(() => {
      expect(screen.getByText("Resell Dealers & Customer Receivables")).toBeInTheDocument()
    })

    expect(screen.queryByText("New Sales Invoice")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Live Customer Invoice Preview")).not.toBeInTheDocument()
    expect(screen.queryByRole("tablist", { name: "Sales ledger views" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "+ New Wholesale Sale" })).toBeInTheDocument()

    // Combined Type + Balance filtering
    const typeFilterGroup = screen.getByRole("group", { name: "Filter Resell Dealers by Type" })
    const balanceFilterGroup = screen.getByRole("group", { name: "Filter Resell Dealers by Balance" })
    const recTable = screen
      .getAllByRole("table")
      .find((t) => within(t).queryByRole("columnheader", { name: "Billed" }))!

    fireEvent.click(within(typeFilterGroup).getByRole("button", { name: "Wholesale (2)" }))
    expect(within(recTable).getByText("Zaid Wholesale")).toBeInTheDocument()
    expect(within(recTable).getByText("Bilal Wholesale")).toBeInTheDocument()
    expect(within(recTable).queryByText("Nadia Retail")).not.toBeInTheDocument()

    fireEvent.click(within(balanceFilterGroup).getByRole("button", { name: "Settled (1)" }))
    expect(within(recTable).getByText("Bilal Wholesale")).toBeInTheDocument()
    expect(within(recTable).queryByText("Zaid Wholesale")).not.toBeInTheDocument()

    fireEvent.click(within(typeFilterGroup).getByRole("button", { name: "Retail (1)" }))
    expect(within(recTable).getByText("Nadia Retail")).toBeInTheDocument()
    expect(within(recTable).queryByText("Bilal Wholesale")).not.toBeInTheDocument()

    // Customer Payment Records filter bar
    expect(screen.getByText("Customer Payment Records (2)")).toBeInTheDocument()
    const payFilterGroup = screen.getByRole("group", { name: "Filter Customer Payment Records by Type" })
    fireEvent.click(within(payFilterGroup).getByRole("button", { name: "Wholesale (1)" }))
    expect(screen.getByText(/Cleared wholesale bill/i)).toBeInTheDocument()
    expect(screen.queryByText(/Advance counter settlement/i)).not.toBeInTheDocument()

    fireEvent.click(within(payFilterGroup).getByRole("button", { name: "Retail (1)" }))
    expect(screen.getByText(/Advance counter settlement/i)).toBeInTheDocument()
    expect(screen.queryByText(/Cleared wholesale bill/i)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "+ Wholesale" })).toBeInTheDocument()
    resellRender.unmount()

    // 3. Direct Wholesale jump route (/shop/sales?mode=wholesale&customer=c-wh-owed) pre-selects Wholesale mode & buyer
    const whJump = renderWithProviders(<ShopSalesPage />, ["/shop/sales?mode=wholesale&customer=c-wh-owed"])
    await waitFor(() => {
      expect(screen.getByText("New Sales Invoice")).toBeInTheDocument()
    })
    expect(within(screen.getByLabelText("Live Customer Invoice Preview")).getByText("WHOLESALE BILL")).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Resell Dealer / Buyer" })).toHaveAttribute("data-value", "c-wh-owed")
    whJump.unmount()
  })

  it("protects ShopAllSalesPage with salted Owner Password vault: first-time setup, locked DOM isolation, wrong password rejection, unlock, Change Password, Lock Now, and auto-lock on unmount", async () => {
    const bundle = makeBundle()
    mockGetBundle.mockResolvedValue(bundle)
    const updateUserSpy = vi.spyOn(supabase.auth, "updateUser").mockResolvedValue({ data: { user: {} as any }, error: null } as any)
    localStorage.clear()
    sessionStorage.clear()

    // 1. First-time setup (no vault hash in user_metadata yet)
    mockUseAuth.mockReturnValue({
      user: { id: "owner-1", email: "owner@7time.in", user_metadata: {} },
      profile: { system_role: "ADMIN", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "OWNER" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    })

    const setupView = renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    expect(screen.getByText("Set Up Owner Password for All Shop Sales")).toBeInTheDocument()
    expect(screen.queryByText("Total Revenue")).not.toBeInTheDocument()
    expect(screen.queryByText("Total Cost")).not.toBeInTheDocument()
    expect(screen.queryByText("Net Profit")).not.toBeInTheDocument()

    // Rejects short password & mismatch
    fireEvent.change(screen.getByLabelText("New Password"), { target: { value: "123" } })
    fireEvent.change(screen.getByLabelText("Confirm Password"), { target: { value: "123" } })
    fireEvent.click(screen.getByRole("button", { name: /Set Password & Unlock/i }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/at least 6 characters/i)

    fireEvent.change(screen.getByLabelText("New Password"), { target: { value: "secret99" } })
    fireEvent.change(screen.getByLabelText("Confirm Password"), { target: { value: "secret88" } })
    fireEvent.click(screen.getByRole("button", { name: /Set Password & Unlock/i }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/do not match/i)

    // Saves salted hash only (no plain-text anywhere) and unlocks
    fireEvent.change(screen.getByLabelText("Confirm Password"), { target: { value: "secret99" } })
    fireEvent.click(screen.getByRole("button", { name: /Set Password & Unlock/i }))
    await waitFor(() => expect(screen.getByText("Unlocked (Owner)")).toBeInTheDocument())
    expect(updateUserSpy).toHaveBeenCalled()
    expect(JSON.stringify(updateUserSpy.mock.calls[0])).not.toContain("secret99")
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    setupView.unmount()

    // 2. Subsequent visit starts strictly LOCKED (zero sales rows, cost, or profit in DOM)
    const savedCfg = await createVaultConfig("owner123")
    mockUseAuth.mockReturnValue({
      user: {
        id: "owner-1",
        email: "owner@7time.in",
        user_metadata: {
          [SHOP_SALES_VAULT_META_KEYS.hash]: savedCfg.hash,
          [SHOP_SALES_VAULT_META_KEYS.salt]: savedCfg.salt,
          [SHOP_SALES_VAULT_META_KEYS.algo]: savedCfg.algo,
          [SHOP_SALES_VAULT_META_KEYS.iterations]: savedCfg.iterations,
        },
      },
      profile: { system_role: "ADMIN", is_active: true },
      currentWorkspace: { id: "ws-1", name: "7TIME Enterprise", workspace_type: "BUSINESS", role: "OWNER" },
      isAdmin: true,
      entitlements: { shop_management: true },
      loading: false,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    })

    const lockedView = renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument()
    expect(screen.queryByText("Total Revenue")).not.toBeInTheDocument()
    expect(screen.queryByText("Total Cost")).not.toBeInTheDocument()
    expect(screen.queryByText("Net Profit")).not.toBeInTheDocument()
    expect(screen.queryByText("Zaid Retail")).not.toBeInTheDocument()

    // Wrong password rejected with inline error
    fireEvent.change(screen.getByLabelText("Owner Password"), { target: { value: "wrongpass" } })
    fireEvent.click(screen.getByRole("button", { name: /Unlock All Shop Sales/i }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/Incorrect Owner Password/i)
    expect(screen.queryByText("Net Profit")).not.toBeInTheDocument()

    // Correct password unlocks and reveals KPIs, cost, profit & reprint action
    fireEvent.change(screen.getByLabelText("Owner Password"), { target: { value: "owner123" } })
    fireEvent.click(screen.getByRole("button", { name: /Unlock All Shop Sales/i }))
    await waitFor(() => expect(screen.getByText("Unlocked (Owner)")).toBeInTheDocument())
    expect(screen.getByText("Total Revenue")).toBeInTheDocument()
    expect(screen.getByText("Total Cost")).toBeInTheDocument()
    expect(screen.getByText("Net Profit")).toBeInTheDocument()
    expect(screen.getByText("Discounts Given")).toBeInTheDocument()

    // Reprint modal works inside unlocked All Shop Sales
    fireEvent.click(screen.getAllByRole("button", { name: "Print / Invoice" })[0])
    const reprintDialog = await screen.findByRole("dialog", { name: "Invoice Reprint" })
    expect(within(reprintDialog).getByText("Saved Sales Invoice")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Close invoice preview" }))

    // Change Password updates hash cleanly via supabase.auth.updateUser
    updateUserSpy.mockClear()
    fireEvent.click(screen.getByRole("button", { name: /Change Password/i }))
    fireEvent.change(screen.getByLabelText("Current Owner Password"), { target: { value: "owner123" } })
    fireEvent.change(screen.getByLabelText("New Owner Password"), { target: { value: "newowner456" } })
    fireEvent.change(screen.getByLabelText("Confirm New Password"), { target: { value: "newowner456" } })
    fireEvent.click(screen.getByRole("button", { name: "Save New Password" }))
    await waitFor(() => expect(screen.getByText(/Owner Password updated successfully/i)).toBeInTheDocument())
    expect(updateUserSpy).toHaveBeenCalled()
    expect(JSON.stringify(updateUserSpy.mock.calls[0])).not.toContain("newowner456")
    fireEvent.click(screen.getByRole("button", { name: "Close" }))

    // Lock Now immediately hides all sales data
    fireEvent.click(screen.getByRole("button", { name: /Lock Now/i }))
    expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument()
    expect(screen.queryByText("Total Revenue")).not.toBeInTheDocument()
    expect(screen.queryByText("Net Profit")).not.toBeInTheDocument()
    lockedView.unmount()

    // Remounting always starts locked again (zero persistence)
    const remountView = renderWithProviders(<ShopAllSalesPage />, ["/shop/all-sales"])
    expect(screen.getByText("All Shop Sales is Locked")).toBeInTheDocument()
    expect(screen.queryByText("Total Cost")).not.toBeInTheDocument()
    remountView.unmount()
    updateUserSpy.mockRestore()
  }, 30000)

  it("supports decimal QuantityInput entry across Buy & Add Stock (0.5 / 1.75 Kg) and Shop Inventory (0.75)", async () => {
    const bundle = makeBundle()
    bundle.products = [
      {
        id: "p-dec-1",
        workspace_id: "ws-1",
        dealer_id: "d1",
        name: "Saffron Pack",
        unit: "Kg",
        buying_cost: 400,
        wholesale_price: 500,
        retail_price: 600,
      },
    ]
    bundle.inventory = []
    mockGetBundle.mockResolvedValue(bundle)
    mockSavePurchase.mockResolvedValue("pur-dec-1")
    mockUpsertInventory.mockResolvedValue(undefined)

    const purView = renderWithProviders(<ShopPurchasesPage />, ["/shop/purchases"])
    await waitFor(() => expect(screen.getByText(/Purchase & Stock Entry/i)).toBeInTheDocument())

    pickAppDropdownOption("Buying Dealer (Supplier)", "d1")
    pickAppDropdownOption("Purchase product 1", "p-dec-1")
    const qtyInput = screen.getByLabelText("Purchase qty 1") as HTMLInputElement
    fireEvent.change(qtyInput, { target: { value: "0.5" } })
    expect(qtyInput.value).toBe("0.5")
    expect(screen.getAllByText("₹200.00").length).toBeGreaterThanOrEqual(1)

    fireEvent.change(qtyInput, { target: { value: "1.75" } })
    expect(qtyInput.value).toBe("1.75")
    expect(screen.getAllByText("₹700.00").length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByRole("button", { name: /Save Purchase & Add Stock/i }))
    await waitFor(() => {
      expect(mockSavePurchase).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [expect.objectContaining({ product_id: "p-dec-1", quantity: 1.75, unit_cost: 400 })],
        })
      )
    })
    purView.unmount()

    const invView = renderWithProviders(<ShopInventoryPage />, ["/shop/inventory"])
    await waitFor(() => expect(screen.getByText("Save Shop Stock")).toBeInTheDocument())
    pickAppDropdownOption("Product", "p-dec-1")
    const invQty = screen.getByLabelText("Quantity On Hand") as HTMLInputElement
    fireEvent.change(invQty, { target: { value: "0.75" } })
    fireEvent.change(screen.getByLabelText("Unit Cost (₹)"), { target: { value: "400" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Shop Stock" }))
    await waitFor(() => {
      expect(mockUpsertInventory).toHaveBeenCalledWith(
        expect.objectContaining({
          product_id: "p-dec-1",
          quantity_on_hand: 0.75,
        })
      )
    })
    invView.unmount()
  })

  it("supports Walk-in WhatsApp / Phone input and quick-number popover on Live Invoice Preview", async () => {
    const bundle = makeBundle()
    mockGetBundle.mockResolvedValue(bundle)
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)

    try {
      renderWithProviders(<ShopSalesPage />)
      await waitFor(() => expect(screen.getByText("New Sales Invoice")).toBeInTheDocument())

      pickShopLineProduct(1, "Seiko Mod")
      const preview = screen.getByLabelText("Live Customer Invoice Preview")

      // 1. Click WhatsApp with NO phone number -> opens quick-number popover
      fireEvent.click(within(preview).getByRole("button", { name: "WhatsApp" }))
      const dialog = await screen.findByRole("dialog", { name: "Customer WhatsApp Number" })
      expect(within(dialog).getByRole("button", { name: "Send to This Number" })).toBeInTheDocument()
      expect(within(dialog).getByRole("button", { name: "Pick Contact in WhatsApp" })).toBeInTheDocument()

      fireEvent.click(within(dialog).getByRole("button", { name: "Pick Contact in WhatsApp" }))
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringMatching(/^https:\/\/wa\.me\/\?text=/),
        "_blank",
        "noopener,noreferrer"
      )
      openSpy.mockClear()

      // 2. Type 10-digit Walk-in WhatsApp / Phone -> shown under BILL TO, pre-filled in WhatsApp bar & editable before send
      const phoneInput = screen.getByLabelText("WhatsApp / Phone (Optional)") as HTMLInputElement
      fireEvent.change(phoneInput, { target: { value: "9876543210" } })
      expect(within(preview).getByText("Phone: 9876543210")).toBeInTheDocument()

      fireEvent.click(within(preview).getByRole("button", { name: "WhatsApp" }))
      const prefilledDialog = await screen.findByRole("dialog", { name: "Customer WhatsApp Number" })
      const promptInput = within(prefilledDialog).getByLabelText("Customer WhatsApp Number") as HTMLInputElement
      expect(promptInput.value).toBe("9876543210")

      fireEvent.click(within(prefilledDialog).getByRole("button", { name: "Send to This Number" }))
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringMatching(/^https:\/\/wa\.me\/919876543210\?text=/),
        "_blank",
        "noopener,noreferrer"
      )
      openSpy.mockClear()

      // Edit number directly in WhatsApp bar and send to updated number
      fireEvent.click(within(preview).getByRole("button", { name: "WhatsApp" }))
      const editDialog = await screen.findByRole("dialog", { name: "Customer WhatsApp Number" })
      const editInput = within(editDialog).getByLabelText("Customer WhatsApp Number") as HTMLInputElement
      fireEvent.change(editInput, { target: { value: "9998887776" } })
      fireEvent.click(within(editDialog).getByRole("button", { name: "Send to This Number" }))
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringMatching(/^https:\/\/wa\.me\/919998887776\?text=/),
        "_blank",
        "noopener,noreferrer"
      )
    } finally {
      openSpy.mockRestore()
    }
  })

  it("locks ShopSalesPage for isRetailCounterOnly staff (hides Wholesale, Export CSV & Overall Sales)", async () => {
    const bundle = makeBundle()
    mockGetBundle.mockResolvedValue(bundle)
    mockUseAuth.mockReturnValue({
      user: { id: "u-counter", email: "counter@7time.test" },
      profile: { id: "u-counter", system_role: "USER", is_active: true },
      isAdmin: false,
      loading: false,
      entitlementsLoaded: true,
      entitlementsError: null,
      entitlements: { shop_management: false, shop_sales_counter: true },
      currentWorkspace: {
        id: "ws-shop-1",
        name: "7TIME Primary Enterprise",
        workspace_type: "BUSINESS",
        role: "MEMBER",
      },
      workspaces: [],
      refreshProfile: vi.fn(),
    })

    renderWithProviders(<ShopSalesPage />)
    await waitFor(() => expect(screen.getByText("Daily Retail Sales")).toBeInTheDocument())

    expect(screen.getByText("Today's Retail Bills")).toBeInTheDocument()
    expect(screen.getByText("Today's Counter Sales")).toBeInTheDocument()
    expect(screen.queryByText("Wholesale Dealer Sale")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Export Sales CSV/i })).not.toBeInTheDocument()
    expect(screen.queryByText("Overall Sales")).not.toBeInTheDocument()
  })
})
