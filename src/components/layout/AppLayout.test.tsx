import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { AppLayout } from "./AppLayout"

vi.mock("../auth/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-1", email: "admin@7time.com" },
    profile: { id: "admin-1", email: "admin@7time.com", system_role: "SUPER_ADMIN", is_active: true },
    isAdmin: true,
    signOut: vi.fn(),
  }),
}))

vi.mock("../common/UpdateNotificationBanner", () => ({
  UpdateNotificationBanner: () => <div data-testid="update-banner" />,
}))

vi.mock("@/lib/versionManager", () => ({
  getCurrentAppVersion: () => "1.3.1",
  forceAppReload: vi.fn(),
}))

describe("AppLayout Navigation Sidebar", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("renders streamlined SHOP group links and PERSONAL group without duplicate legacy Business/WHOLESALE sidebar links", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/shop"]}>
        <AppLayout />
      </MemoryRouter>
    )

    const sectionHeadings = Array.from(container.querySelectorAll("h3")).map((h) => h.textContent?.trim())
    expect(sectionHeadings).toContain("SHOP")
    expect(sectionHeadings).toContain("PERSONAL")
    expect(sectionHeadings).not.toContain("Business")
    expect(sectionHeadings).not.toContain("WHOLESALE")

    const expectedShopLinks: Array<[string, string]> = [
      ["Shop Overview", "/shop"],
      ["Buy & Add Stock", "/shop/purchases"],
      ["Shop Inventory", "/shop/inventory"],
      ["Sales (Retail & Wholesale)", "/shop/sales"],
      ["Buying Dealers", "/shop/buying-dealers"],
      ["Resell Dealers", "/shop/resell-dealers"],
      ["Expenses & Partners", "/shop/expenses"],
    ]

    for (const [label, href] of expectedShopLinks) {
      const link = screen.getByRole("link", { name: label })
      expect(link.getAttribute("href")).toBe(href)
      expect(link.closest("div")?.parentElement?.querySelector("h3")?.textContent?.trim()).toBe("SHOP")
    }

    const personalLedgerLink = screen.getByRole("link", { name: "Personal Ledger" })
    expect(personalLedgerLink.getAttribute("href")).toBe("/local-customers")
    expect(personalLedgerLink.closest("div")?.parentElement?.querySelector("h3")?.textContent?.trim()).toBe("PERSONAL")

    const zakatLink = screen.getByRole("link", { name: "Zakat Tracker" })
    expect(zakatLink.getAttribute("href")).toBe("/zakat")
    expect(zakatLink.closest("div")?.parentElement?.querySelector("h3")?.textContent?.trim()).toBe("PERSONAL")

    // Duplicate legacy sidebar links remain hidden while Deliveries/REPORTS/SYSTEM remain intact
    expect(screen.queryByRole("link", { name: "Wholesale Sales" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Price Calculator" })).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: /Deliveries/i })).toBeDefined()
    expect(screen.getByRole("heading", { name: /REPORTS/i })).toBeDefined()
    expect(screen.getByRole("heading", { name: /SYSTEM/i })).toBeDefined()
  })

  it("supports mobile navigation drawer toggle, Escape close, and close button", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>
    )

    const mobileMenuBtn = screen.getByLabelText(/Open mobile navigation menu/i)
    expect(mobileMenuBtn.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(mobileMenuBtn)
    expect(mobileMenuBtn.getAttribute("aria-expanded")).toBe("true")

    fireEvent.keyDown(window, { key: "Escape" })
    expect(mobileMenuBtn.getAttribute("aria-expanded")).toBe("false")

    fireEvent.click(mobileMenuBtn)
    expect(mobileMenuBtn.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(screen.getByLabelText(/Close navigation menu/i))
    expect(mobileMenuBtn.getAttribute("aria-expanded")).toBe("false")
  })

  it("displays clean Buying Dealers, Resell Dealers, and Buy & Add Stock header breadcrumbs", () => {
    const first = render(
      <MemoryRouter initialEntries={["/shop/buying-dealers"]}>
        <AppLayout />
      </MemoryRouter>
    )
    expect(screen.getAllByText("Buying Dealers").length).toBeGreaterThanOrEqual(2) // header + nav link
    expect(screen.getByText("Buying Dealers", { selector: "header span" })).toBeInTheDocument()
    first.unmount()

    const queryView = render(
      <MemoryRouter initialEntries={["/shop/purchases?view=DEALERS"]}>
        <AppLayout />
      </MemoryRouter>
    )
    expect(screen.getByText("Buying Dealers", { selector: "header span" })).toBeInTheDocument()
    queryView.unmount()

    const resellView = render(
      <MemoryRouter initialEntries={["/shop/resell-dealers"]}>
        <AppLayout />
      </MemoryRouter>
    )
    expect(screen.getByText("Resell Dealers", { selector: "header span" })).toBeInTheDocument()
    resellView.unmount()
  })
})
