import type { RefObject } from "react"
import { formatINR, roundINR, sanitizeDecimalInput } from "@/lib/shopAccounting"

const SHOP_PAYMENT_NOTE_CHIPS = ["Full settlement", "Partial payment"] as const

function computeHalfDueINR(targetDue: number): number {
  const safeDue = Math.max(0, roundINR(targetDue))
  if (safeDue <= 0) return 0
  return Math.min(safeDue, roundINR(safeDue / 2))
}

export interface ShopPaymentAmountFieldProps {
  inputId: string
  inputRef?: RefObject<HTMLInputElement | null>
  amount: string
  onAmountChange: (next: string) => void
  targetDue: number
  partySelected: boolean
  billSelected?: boolean
}

/**
 * Shared Amount (INR) input with one-click Full Due and 50% quick-fill controls.
 * Clamps quick-fills strictly to <= remaining target due and disables at <= 0.
 */
export function ShopPaymentAmountField({
  inputId,
  inputRef,
  amount,
  onAmountChange,
  targetDue,
  partySelected,
  billSelected = false,
}: ShopPaymentAmountFieldProps) {
  const safeDue = Math.max(0, roundINR(targetDue))
  const canFill = partySelected && safeDue > 0

  const handleFillFullDue = () => {
    if (!canFill) return
    onAmountChange(safeDue.toFixed(2))
  }

  const handleFillHalfDue = () => {
    if (!canFill) return
    const half = computeHalfDueINR(safeDue)
    if (half > 0) {
      onAmountChange(half.toFixed(2))
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1">
        <label htmlFor={inputId} className="font-semibold text-[#172B4D]">
          Amount (₹)
        </label>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!canFill}
            onClick={handleFillFullDue}
            className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
          >
            Full Due
          </button>
          <button
            type="button"
            disabled={!canFill}
            onClick={handleFillHalfDue}
            className="px-1.5 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[10px] font-semibold text-[#172B4D] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            50%
          </button>
        </div>
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        inputMode="decimal"
        value={amount}
        onChange={(e) => onAmountChange(sanitizeDecimalInput(e.target.value, 2))}
        placeholder={canFill ? safeDue.toFixed(2) : "0.00"}
        className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg font-mono bg-white"
        required
      />
      <span
        className={`mt-1 block text-[10px] ${
          !partySelected ? "text-[#66758A]" : safeDue > 0 ? "text-amber-700 font-medium" : "text-emerald-700 font-medium"
        }`}
      >
        {!partySelected
          ? "Select a party to see due"
          : `${formatINR(safeDue)} due${billSelected ? " on selected bill" : ""}`}
      </span>
    </div>
  )
}

export function ShopQuickNoteChips({
  activeNote,
  onSelectNote,
}: {
  activeNote: string
  onSelectNote: (note: string) => void
}) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {SHOP_PAYMENT_NOTE_CHIPS.map((chip) => {
        const isSelected = activeNote.trim() === chip
        return (
          <button
            key={chip}
            type="button"
            onClick={() => onSelectNote(chip)}
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-colors cursor-pointer ${
              isSelected
                ? "bg-blue-50 text-[#2563EB] border-blue-200"
                : "bg-slate-50 text-[#52627A] border-slate-200 hover:bg-slate-100 hover:text-[#172B4D]"
            }`}
          >
            {chip}
          </button>
        )
      })}
    </div>
  )
}
