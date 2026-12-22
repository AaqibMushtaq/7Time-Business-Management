import { useState } from "react"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, within } from "@testing-library/react"
import { AppDropdown, type AppDropdownOption } from "./AppDropdown"

const SAMPLE_ENTITIES: AppDropdownOption<string>[] = [
  {
    value: "c1",
    label: "Zaid Wholesale",
    subtitle: "9876543210",
    badges: [{ label: "WHOLESALE", tone: "indigo" }],
    meta: "Due: ₹1,980.00",
    metaTone: "amber",
  },
  {
    value: "c2",
    label: "Aarti Retail",
    subtitle: "9123456780",
    badges: [{ label: "RETAIL", tone: "sky" }],
    meta: "Settled",
    metaTone: "emerald",
  },
  {
    value: "c3",
    label: "Bilal Distributors",
    badges: [{ label: "WHOLESALE", tone: "indigo" }],
    meta: "Settled",
    metaTone: "emerald",
  },
]

const SAMPLE_SIMPLE: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "BANK" },
  { value: "CREDIT", label: "CREDIT" },
]

describe("AppDropdown", () => {
  const originalInnerWidth = window.innerWidth
  const originalInnerHeight = window.innerHeight

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1280, writable: true, configurable: true })
    Object.defineProperty(window, "innerHeight", { value: 800, writable: true, configurable: true })
  })

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, writable: true, configurable: true })
    Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, writable: true, configurable: true })
    document.body.style.overflow = ""
    vi.restoreAllMocks()
  })

  it("renders open menu via Portal outside overflow-hidden containers and auto-flips upward near viewport bottom", () => {
    const onChange = vi.fn()
    render(
      <div data-testid="clipped-parent" className="overflow-hidden relative" style={{ height: 60 }}>
        <AppDropdown
          variant="simple"
          ariaLabel="Payment Method"
          options={SAMPLE_SIMPLE}
          value="CASH"
          onValueChange={onChange}
        />
      </div>
    )

    const parent = screen.getByTestId("clipped-parent")
    const trigger = screen.getByRole("combobox", { name: "Payment Method" })
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 720,
      top: 720,
      bottom: 760,
      left: 100,
      right: 300,
      width: 200,
      height: 40,
      toJSON: () => ({}),
    } as DOMRect)

    fireEvent.click(trigger)
    const listbox = screen.getByRole("listbox", { name: "Payment Method options" })
    expect(parent.contains(listbox)).toBe(false)
    expect(document.body.contains(listbox)).toBe(true)
    expect(listbox).toHaveAttribute("data-placement", "top")

    fireEvent.click(within(listbox).getByRole("option", { name: "UPI" }))
    expect(onChange).toHaveBeenCalledWith("UPI")
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
  })

  it("supports entity search, badges, due metadata, sticky footer CTA, keyboard navigation, and clearable reset without opening", () => {
    const onFooterClick = vi.fn()
    const onClear = vi.fn()

    function ControlledEntity() {
      const [val, setVal] = useState("c1")
      return (
        <AppDropdown
          variant="entity"
          ariaLabel="Resell Dealer"
          options={SAMPLE_ENTITIES}
          value={val}
          onValueChange={setVal}
          clearable
          clearValue=""
          onClear={onClear}
          footerAction={{ label: "+ Add Resell Dealer", onClick: onFooterClick }}
        />
      )
    }

    render(<ControlledEntity />)
    const combo = screen.getByRole("combobox", { name: "Resell Dealer" })
    expect(combo).toHaveAttribute("data-value", "c1")

    // Clicking clear × resets to "" without opening the menu
    fireEvent.click(screen.getByRole("button", { name: "Clear Resell Dealer" }))
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(combo).toHaveAttribute("data-value", "")
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()

    // Open, search "Aarti", navigate via ArrowDown / Enter, and trigger footer CTA
    fireEvent.click(combo)
    const listbox = screen.getByRole("listbox")
    expect(within(listbox).getByText("Due: ₹1,980.00")).toBeInTheDocument()
    expect(within(listbox).getAllByText("WHOLESALE").length).toBe(2)

    const searchInput = within(listbox).getByLabelText("Search Resell Dealer")
    fireEvent.change(searchInput, { target: { value: "Bilal" } })
    expect(within(listbox).queryByText("Aarti Retail")).not.toBeInTheDocument()
    expect(within(listbox).getByText("Bilal Distributors")).toBeInTheDocument()

    fireEvent.keyDown(searchInput, { key: "Enter" })
    expect(combo).toHaveAttribute("data-value", "c3")
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()

    // Re-open and test sticky footer CTA & Escape close
    fireEvent.click(combo)
    fireEvent.click(screen.getByRole("button", { name: /\+ Add Resell Dealer/i }))
    expect(onFooterClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()

    fireEvent.click(combo)
    expect(screen.getByRole("listbox")).toBeInTheDocument()
    fireEvent.keyDown(combo, { key: "Escape" })
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
  })

  it("supports rich variant with thumbnails, stock pills, filter chips, and disabled row action link", () => {
    const onBuyStock = vi.fn()
    const onSelect = vi.fn()
    const richOptions: AppDropdownOption<string>[] = [
      {
        value: "p1",
        label: "Safawi Dates",
        subtitle: "Dry Fruits",
        stockText: "4.50 Kg in stock",
        stockTone: "emerald",
        rateText: "₹680",
        rateSubtext: "Retail / Kg",
        group: "primary",
      },
      {
        value: "p2",
        label: "Saffron Zero",
        subtitle: "Spices",
        stockText: "Out of Stock",
        stockTone: "rose",
        group: "secondary",
        disabled: true,
        disabledActionLabel: "+ Buy Stock",
        onDisabledAction: onBuyStock,
      },
    ]

    render(
      <AppDropdown
        variant="rich"
        density="compact"
        ariaLabel="Product"
        options={richOptions}
        value=""
        onValueChange={onSelect}
        groupHeaders={{
          primary: { label: "IN STOCK", tone: "emerald" },
          secondary: { label: "OUT OF STOCK", tone: "rose" },
        }}
      />
    )

    fireEvent.click(screen.getByRole("combobox", { name: "Product" }))
    const listbox = screen.getByRole("listbox")
    expect(listbox).toHaveAttribute("data-density", "compact")
    expect(within(listbox).getByText("4.50 Kg in stock")).toBeInTheDocument()
    expect(within(listbox).getByText("₹680")).toBeInTheDocument()

    const disabledOpt = within(listbox).getByRole("option", { name: /Saffron Zero/i })
    expect(disabledOpt).toHaveAttribute("aria-disabled", "true")
    expect(disabledOpt.className).toContain("lg:min-h-[34px]")

    fireEvent.click(within(listbox).getByRole("button", { name: /\+ Buy Stock/i }))
    expect(onBuyStock).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("supports multiSelect tag pills, +N more collapse, Select All / Clear, Backspace removal, and Apply", () => {
    function ControlledMulti() {
      const [vals, setVals] = useState<string[]>(["c1", "c2", "c3"])
      return (
        <AppDropdown
          variant="entity"
          multiSelect
          maxVisibleTags={2}
          ariaLabel="Buyers"
          options={SAMPLE_ENTITIES}
          values={vals}
          onValuesChange={setVals}
        />
      )
    }

    render(<ControlledMulti />)
    expect(screen.getByText("Zaid Wholesale")).toBeInTheDocument()
    expect(screen.getByText("Aarti Retail")).toBeInTheDocument()
    expect(screen.getByText("+1 more")).toBeInTheDocument()

    // Backspace on trigger removes last pill ("c3"), removing overflow pill
    const combo = screen.getByRole("combobox", { name: "Buyers" })
    fireEvent.keyDown(combo, { key: "Backspace" })
    expect(screen.queryByText("+1 more")).not.toBeInTheDocument()
    expect(combo).toHaveAttribute("data-value", "c1,c2")

    // Remove pill via inline × button
    fireEvent.click(screen.getByRole("button", { name: "Remove Zaid Wholesale" }))
    expect(combo).toHaveAttribute("data-value", "c2")

    // Open menu -> Select All -> Apply commits 3 items
    fireEvent.click(combo)
    const listbox = screen.getByRole("listbox")
    fireEvent.click(within(listbox).getByRole("button", { name: "Select All" }))
    expect(within(listbox).getByText("3 selected")).toBeInTheDocument()
    fireEvent.click(within(listbox).getByRole("button", { name: "Apply" }))
    expect(combo).toHaveAttribute("data-value", "c1,c2,c3")

    // Open menu -> Clear -> Apply commits 0 items
    fireEvent.click(combo)
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("button", { name: "Clear" }))
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("button", { name: "Apply" }))
    expect(combo).toHaveAttribute("data-value", "")
  })

  it("renders as a bottom sheet on Mobile (< 768px) with backdrop, 52px rows, scroll lock, and close button", () => {
    Object.defineProperty(window, "innerWidth", { value: 375, writable: true, configurable: true })

    render(
      <AppDropdown
        variant="simple"
        density="compact"
        ariaLabel="Status"
        options={SAMPLE_SIMPLE}
        value="CASH"
        onValueChange={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole("combobox", { name: "Status" }))
    const listbox = screen.getByRole("listbox")
    expect(listbox).toHaveAttribute("data-placement", "sheet")
    expect(screen.getByTestId("app-dropdown-backdrop")).toBeInTheDocument()
    expect(document.body.style.overflow).toBe("hidden")

    const opt = within(listbox).getByRole("option", { name: "UPI" })
    expect(opt.className).toContain("min-h-[52px]")

    fireEvent.click(screen.getByRole("button", { name: "Close Status" }))
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe("")
  })
})
