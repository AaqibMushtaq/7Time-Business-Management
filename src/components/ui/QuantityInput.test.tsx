import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { QuantityInput } from "./QuantityInput"
import {
  convertWeightQuantityString,
  normalizeQuantityOnBlur,
  sanitizeQuantityDecimal,
  type QuantityWeightUnit,
} from "./quantityInputUtils"

describe("QuantityInput decimal helpers & component", () => {
  it("sanitizes decimal input cleanly without rejecting fractional values", () => {
    expect(sanitizeQuantityDecimal("0.25")).toBe("0.25")
    expect(sanitizeQuantityDecimal(".5")).toBe("0.5")
    expect(sanitizeQuantityDecimal("1.75")).toBe("1.75")
    expect(sanitizeQuantityDecimal("12.50")).toBe("12.50")
    expect(sanitizeQuantityDecimal("-3.5abc")).toBe("3.5")
    expect(sanitizeQuantityDecimal("1.2.3")).toBe("1.23")
    expect(sanitizeQuantityDecimal("0.123456789", 6)).toBe("0.123456")
    expect(normalizeQuantityOnBlur(".5")).toBe("0.5")
    expect(normalizeQuantityOnBlur("2.")).toBe("2")
  })

  it("converts weight strings cleanly between Kg and g", () => {
    expect(convertWeightQuantityString("0.25", "Kg", "g")).toBe("250")
    expect(convertWeightQuantityString("1.5", "Kg", "g")).toBe("1500")
    expect(convertWeightQuantityString("250", "g", "Kg")).toBe("0.25")
    expect(convertWeightQuantityString("1500", "g", "Kg")).toBe("1.5")
  })

  it("supports typing decimals, g|Kg toggle conversion, steppers, and set/add presets", () => {
    function ControlledDemo() {
      const [qty, setQty] = useState("0.25")
      const [unit, setUnit] = useState<QuantityWeightUnit>("Kg")
      return (
        <QuantityInput
          ariaLabel="Stock quantity"
          value={qty}
          onValueChange={setQty}
          showWeightToggle
          weightUnit={unit}
          onWeightUnitChange={(nextUnit, converted) => {
            setUnit(nextUnit)
            setQty(converted)
          }}
          presets={[
            { label: "0.5Kg", value: 0.5, unit: "Kg" },
            { label: "2.5Kg", value: 2.5, unit: "Kg" },
            { label: "+0.5", value: 0.5, mode: "add" },
          ]}
        />
      )
    }

    render(<ControlledDemo />)
    const input = screen.getByLabelText("Stock quantity") as HTMLInputElement
    expect(input.value).toBe("0.25")
    expect(screen.getByText("= 250 g")).toBeInTheDocument()

    // Convert Kg -> g (0.25 Kg => 250 g)
    fireEvent.click(screen.getByRole("button", { name: "g" }))
    expect(input.value).toBe("250")
    expect(screen.getByText("= 0.25 Kg")).toBeInTheDocument()

    // Stepper in g uses smart default step of 50
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity" }))
    expect(input.value).toBe("300")
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity" }))
    expect(input.value).toBe("250")

    // Preset with unit automatically switches back to Kg
    fireEvent.click(screen.getByRole("button", { name: "2.5Kg" }))
    expect(input.value).toBe("2.5")
    expect(screen.getByText("= 2,500 g")).toBeInTheDocument()

    // Add-on preset increments exact decimals
    fireEvent.click(screen.getByRole("button", { name: "+0.5" }))
    expect(input.value).toBe("3")

    // Typing ".5" normalizes on blur to "0.5"
    fireEvent.change(input, { target: { value: ".5" } })
    fireEvent.blur(input)
    expect(input.value).toBe("0.5")

    // Typing "12.50" preserves input cleanly
    fireEvent.change(input, { target: { value: "12.50" } })
    expect(input.value).toBe("12.50")
  })

  it("never decrements below min=0 and renders unit badge for non-weight items", () => {
    const onChange = vi.fn()
    render(
      <QuantityInput
        ariaLabel="Liquid qty"
        value="0"
        onValueChange={onChange}
        unit="L"
        showUnitBadge
      />
    )
    expect(screen.getByText("L")).toBeInTheDocument()
    const dec = screen.getByRole("button", { name: "Decrease quantity" })
    expect(dec).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity" }))
    expect(onChange).toHaveBeenCalledWith("0.5")
  })
})
