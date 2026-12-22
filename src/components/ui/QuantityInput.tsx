import { useMemo } from "react"
import { Minus, Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  MAX_DEFAULT_QUANTITY_DECIMALS,
  convertWeightQuantityString,
  formatExactQuantityDecimal,
  normalizeQuantityOnBlur,
  sanitizeQuantityDecimal,
  type QuantityWeightUnit,
} from "./quantityInputUtils"

export type { QuantityWeightUnit }

export interface QuantityPresetChip {
  label: string
  /** Numeric value to apply (in current unit, or in `unit` if specified). */
  value: number
  /** "set" replaces the quantity; "add" increments the current quantity. */
  mode?: "set" | "add"
  /** Optional unit for weight presets (e.g. `Kg` or `g`). */
  unit?: QuantityWeightUnit
}

export interface QuantityInputProps {
  id?: string
  ariaLabel?: string
  decreaseAriaLabel?: string
  increaseAriaLabel?: string
  value: string
  onValueChange: (nextValue: string) => void
  /** Base or active display unit label (e.g. "Kg", "g", "L", "Pcs", "Box"). */
  unit?: string
  /** Optional weight unit segmented toggle (`g | Kg`) for weight items. */
  showWeightToggle?: boolean
  weightUnit?: QuantityWeightUnit
  onWeightUnitChange?: (nextUnit: QuantityWeightUnit, convertedValue: string) => void
  /** Smart default step: 0.5 for Kg, 50 for g, 0.5 for L, 1 otherwise. */
  step?: number
  /** Minimum value enforced by steppers (defaults to 0). */
  min?: number
  /** Maximum decimal places permitted (defaults to 6). */
  maxDecimals?: number
  /** Show unit badge on right when not using the g|Kg toggle. */
  showUnitBadge?: boolean
  /** Optional quick set / add-on preset chips rendered beneath the input. */
  presets?: QuantityPresetChip[]
  /** Compact mode for dense table/form rows. */
  compact?: boolean
  placeholder?: string
  disabled?: boolean
  required?: boolean
  className?: string
  inputClassName?: string
  onFocus?: () => void
  inputRef?: React.Ref<HTMLInputElement>
  /** Override helper readout underneath input. */
  helperText?: string
  hideWeightReadout?: boolean
}

function getDefaultStep(unit?: string, weightUnit?: QuantityWeightUnit): number {
  const u = (weightUnit || unit || "").trim().toLowerCase()
  if (u === "g" || u === "gram" || u === "grams" || u === "ml") return 50
  if (u === "kg" || u === "kilogram" || u === "l" || u === "liter" || u === "litre") return 0.5
  return 1
}

function formatEquivNumber(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "0"
  return val.toLocaleString("en-IN", { maximumFractionDigits: 4 })
}

export function QuantityInput({
  id,
  ariaLabel,
  decreaseAriaLabel = "Decrease quantity",
  increaseAriaLabel = "Increase quantity",
  value,
  onValueChange,
  unit,
  showWeightToggle = false,
  weightUnit = "Kg",
  onWeightUnitChange,
  step,
  min = 0,
  maxDecimals = MAX_DEFAULT_QUANTITY_DECIMALS,
  showUnitBadge = false,
  presets,
  compact = false,
  placeholder = "0.00",
  disabled = false,
  required = false,
  className,
  inputClassName,
  onFocus,
  inputRef,
  helperText,
  hideWeightReadout = false,
}: QuantityInputProps) {
  const effectiveStep = step ?? getDefaultStep(unit, showWeightToggle ? weightUnit : undefined)
  const numericVal = useMemo(() => {
    const trimmed = value.trim()
    if (!trimmed || trimmed === ".") return 0
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : 0
  }, [value])

  const handleStep = (direction: -1 | 1) => {
    if (disabled) return
    const next = Math.max(min, numericVal + direction * effectiveStep)
    onValueChange(formatExactQuantityDecimal(next, maxDecimals))
  }

  const handleUnitToggle = (targetUnit: QuantityWeightUnit) => {
    if (disabled || targetUnit === weightUnit) return
    const converted = convertWeightQuantityString(value, weightUnit, targetUnit, maxDecimals)
    if (onWeightUnitChange) {
      onWeightUnitChange(targetUnit, converted)
    } else {
      onValueChange(converted)
    }
  }

  const handlePresetClick = (preset: QuantityPresetChip) => {
    if (disabled) return
    if (preset.mode === "add") {
      const next = Math.max(min, numericVal + preset.value)
      onValueChange(formatExactQuantityDecimal(next, maxDecimals))
      return
    }
    if (showWeightToggle && preset.unit && preset.unit !== weightUnit && onWeightUnitChange) {
      onWeightUnitChange(preset.unit, formatExactQuantityDecimal(preset.value, maxDecimals))
      return
    }
    onValueChange(formatExactQuantityDecimal(preset.value, maxDecimals))
  }

  const weightEquivText = useMemo(() => {
    if (!showWeightToggle || hideWeightReadout || numericVal <= 0) return null
    if (weightUnit === "Kg") {
      return `= ${formatEquivNumber(numericVal * 1000)} g`
    }
    return `= ${formatEquivNumber(numericVal / 1000)} Kg`
  }, [showWeightToggle, hideWeightReadout, numericVal, weightUnit])

  const displayReadout = helperText ?? weightEquivText

  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <div className="flex items-center gap-1.5 min-w-0">
        <div
          className={cn(
            "flex items-center flex-1 min-w-0 rounded-xl border border-[#D9E0E8] bg-white overflow-hidden transition-colors",
            "focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-blue-500/20",
            disabled && "opacity-60 bg-slate-50"
          )}
        >
          <button
            type="button"
            disabled={disabled || numericVal <= min}
            aria-label={decreaseAriaLabel}
            onClick={() => handleStep(-1)}
            className={cn(
              "inline-flex items-center justify-center shrink-0 text-slate-600 hover:bg-slate-100 border-r border-[#D9E0E8] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors",
              compact ? "min-h-[44px] w-9 md:min-h-[34px] md:w-7" : "min-h-[44px] w-10 md:min-h-[38px] md:w-8"
            )}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <input
            ref={inputRef}
            id={id}
            type="text"
            inputMode="decimal"
            aria-label={ariaLabel}
            placeholder={placeholder}
            value={value}
            disabled={disabled}
            required={required}
            onFocus={onFocus}
            onChange={(e) => {
              const sanitized = sanitizeQuantityDecimal(e.target.value, maxDecimals)
              onValueChange(sanitized)
            }}
            onBlur={() => {
              const normalized = normalizeQuantityOnBlur(value, maxDecimals)
              if (normalized !== value) onValueChange(normalized)
            }}
            className={cn(
              "w-full min-w-0 bg-transparent text-center font-mono tabular-nums font-semibold text-[#172B4D] placeholder:text-slate-400 focus:outline-none",
              compact ? "min-h-[44px] md:min-h-[34px] px-1.5 text-sm md:text-xs" : "min-h-[44px] md:min-h-[38px] px-2 text-sm",
              inputClassName
            )}
          />

          <button
            type="button"
            disabled={disabled}
            aria-label={increaseAriaLabel}
            onClick={() => handleStep(1)}
            className={cn(
              "inline-flex items-center justify-center shrink-0 text-slate-600 hover:bg-slate-100 border-l border-[#D9E0E8] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors",
              compact ? "min-h-[44px] w-9 md:min-h-[34px] md:w-7" : "min-h-[44px] w-10 md:min-h-[38px] md:w-8"
            )}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {showWeightToggle ? (
          <div
            role="group"
            aria-label={ariaLabel ? `${ariaLabel} unit` : "Weight unit"}
            className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-50 p-0.5 shrink-0"
          >
            {(["g", "Kg"] as const).map((u) => {
              const active = weightUnit === u
              return (
                <button
                  key={u}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() => handleUnitToggle(u)}
                  className={cn(
                    "rounded-lg text-xs font-bold cursor-pointer transition-colors px-2.5",
                    compact ? "min-h-[40px] md:min-h-[30px]" : "min-h-[40px] md:min-h-[34px]",
                    active ? "bg-[#172B4D] text-white shadow-2xs" : "text-[#52627A] hover:text-[#172B4D]"
                  )}
                >
                  {u}
                </button>
              )
            })}
          </div>
        ) : showUnitBadge && unit ? (
          <span
            className={cn(
              "inline-flex items-center justify-center rounded-xl border border-[#D9E0E8] bg-slate-100 px-2.5 text-[11px] font-bold text-[#52627A] shrink-0",
              compact ? "min-h-[44px] md:min-h-[34px]" : "min-h-[44px] md:min-h-[38px]"
            )}
          >
            {unit}
          </span>
        ) : null}
      </div>

      {displayReadout && (
        <div className="text-[10px] font-mono tabular-nums text-[#52627A] leading-tight">
          {displayReadout}
        </div>
      )}

      {presets && presets.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 snap-x md:flex-wrap md:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {presets.map((preset) => (
            <button
              key={`${preset.mode || "set"}-${preset.label}`}
              type="button"
              disabled={disabled}
              onClick={() => handlePresetClick(preset)}
              className={cn(
                "shrink-0 snap-start rounded-lg border px-2 py-1 text-[10px] font-bold tabular-nums cursor-pointer transition-colors whitespace-nowrap min-h-[28px] md:min-h-0",
                preset.mode === "add"
                  ? "border-blue-200 bg-blue-50 text-[#2563EB] hover:bg-blue-100"
                  : "border-[#D9E0E8] bg-slate-50 text-[#172B4D] hover:bg-slate-100"
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
