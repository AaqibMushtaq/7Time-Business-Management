import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { insertOrdinaryEntry, updateOrdinaryEntry } from "@/services/zakatService"
import { getApplicableMetalRatePerGram, roundCurrency } from "@/lib/zakatFiqh"
import type {
  ActiveMetalValuationRates,
  WealthAssetCategory,
  WealthEntryType,
  ZakatWealthEntryRow,
} from "@/types/zakat"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { X, Loader2, Plus, Pencil, AlertCircle, Scale, Info } from "lucide-react"

interface AddEntryModalProps {
  isOpen: boolean
  onClose: () => void
  userId: string
  entryToEdit?: ZakatWealthEntryRow | null
  activeRates?: ActiveMetalValuationRates | null
  hasDependentCorrections?: boolean
}

const CATEGORY_OPTIONS: { label: string; value: WealthAssetCategory }[] = [
  { label: "Cash on Hand", value: "CASH" },
  { label: "Bank Account", value: "BANK" },
  { label: "Digital Wallet", value: "DIGITAL_WALLET" },
  { label: "Gold (Bullion/Jewelry)", value: "GOLD" },
  { label: "Silver (Bullion/Utensils)", value: "SILVER" },
  { label: "Business Inventory", value: "BUSINESS_INVENTORY" },
  { label: "Investments / Shares", value: "INVESTMENTS" },
  { label: "Strong Receivables (Expected Soon)", value: "RECEIVABLES_STRONG" },
  { label: "Doubtful / Bad Receivables (Exempt)", value: "RECEIVABLES_DOUBTFUL" },
  { label: "Immediate Debt (Deductible)", value: "LIABILITIES_IMMEDIATE" },
  { label: "Long-term Debt (Non-deductible)", value: "LIABILITIES_LONG_TERM" },
  { label: "Personal Expense", value: "PERSONAL_EXPENSE" },
  { label: "Other Eligible Asset", value: "OTHER_ASSET" },
]

const BASE_ENTRY_TYPE_OPTIONS: { label: string; value: WealthEntryType }[] = [
  { label: "Acquired Wealth (Inflow / Salary / Gift)", value: "ACQUIRED" },
  { label: "Valuation Adjustment (Balance Re-evaluation)", value: "VALUATION_ADJUSTMENT" },
  { label: "Liability Incurred (Debt Taken)", value: "LIABILITY_INCURRED" },
  { label: "Liability Settled (Debt Paid)", value: "LIABILITY_SETTLED" },
  { label: "Expense (Personal Outflow)", value: "EXPENSE" },
]

function isLiabilityCategory(category: WealthAssetCategory): boolean {
  return category === "LIABILITIES_IMMEDIATE" || category === "LIABILITIES_LONG_TERM"
}

function getCompatibleEntryTypes(
  category: WealthAssetCategory,
  editingEntryType?: WealthEntryType
): WealthEntryType[] {
  const base: WealthEntryType[] = isLiabilityCategory(category)
    ? ["LIABILITY_INCURRED", "LIABILITY_SETTLED"]
    : category === "PERSONAL_EXPENSE"
    ? ["EXPENSE"]
    : ["ACQUIRED", "VALUATION_ADJUSTMENT", "EXPENSE"]

  if (editingEntryType === "CORRECTION" && !base.includes("CORRECTION")) {
    return [...base, "CORRECTION"]
  }
  return base
}

const GOLD_PURITY_PRESETS = ["24", "22", "18", "14"]
const SILVER_PURITY_PRESETS = ["24", "22.2", "19.2"]

function formatPurityPreset(category: WealthAssetCategory, carat: number | null | undefined): string {
  if (carat === null || carat === undefined) return "24"
  const str = String(Number(carat))
  const presets = category === "SILVER" ? SILVER_PURITY_PRESETS : GOLD_PURITY_PRESETS
  return presets.includes(str) ? str : "CUSTOM"
}

export function AddEntryModal(props: AddEntryModalProps) {
  if (!props.isOpen) return null
  return <AddEntryModalContent key={props.entryToEdit?.id ?? "new-entry"} {...props} />
}

function AddEntryModalContent({
  onClose,
  userId,
  entryToEdit = null,
  activeRates = null,
  hasDependentCorrections = false,
}: Omit<AddEntryModalProps, "isOpen">) {
  const queryClient = useQueryClient()
  const isEditMode = Boolean(entryToEdit)

  const initialCategory: WealthAssetCategory = entryToEdit?.category ?? "CASH"
  const initialCarat = entryToEdit?.purity_carat ?? 24

  const [entryDate, setEntryDate] = useState(
    () => entryToEdit?.entry_date || new Date().toISOString().split("T")[0]
  )
  const [entryType, setEntryType] = useState<WealthEntryType>(
    entryToEdit?.entry_type ?? "ACQUIRED"
  )
  const [category, setCategory] = useState<WealthAssetCategory>(initialCategory)
  const [amountInr, setAmountInr] = useState(() =>
    entryToEdit && initialCategory !== "GOLD" && initialCategory !== "SILVER"
      ? String(Math.abs(entryToEdit.amount_inr))
      : ""
  )
  const [referenceCostInr, setReferenceCostInr] = useState(() =>
    entryToEdit && (initialCategory === "GOLD" || initialCategory === "SILVER")
      ? String(Math.abs(entryToEdit.amount_inr))
      : ""
  )
  const [quantity, setQuantity] = useState(() =>
    entryToEdit?.quantity !== null && entryToEdit?.quantity !== undefined
      ? String(Math.abs(entryToEdit.quantity))
      : ""
  )
  const [purityPreset, setPurityPreset] = useState(() =>
    formatPurityPreset(initialCategory, initialCarat)
  )
  const [customCarat, setCustomCarat] = useState(() => String(initialCarat))
  const [source, setSource] = useState(() => entryToEdit?.source || "Personal Funds")
  const [description, setDescription] = useState(() => entryToEdit?.description || "")
  const [notes, setNotes] = useState(() => entryToEdit?.notes || "")
  const [error, setError] = useState<string | null>(null)

  const isMetal = category === "GOLD" || category === "SILVER"

  const resolvedCaratNum = (() => {
    const raw = purityPreset === "CUSTOM" ? customCarat : purityPreset
    const parsed = parseFloat(raw)
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 24) return null
    return Math.round(parsed * 100) / 100
  })()

  const parsedWeightNum = (() => {
    const parsed = parseFloat(quantity)
    if (!Number.isFinite(parsed) || parsed <= 0) return null
    return parsed
  })()

  const applicableMetalRate = (() => {
    if (!isMetal || !activeRates || resolvedCaratNum === null) return null
    return getApplicableMetalRatePerGram(category as "GOLD" | "SILVER", resolvedCaratNum, {
      goldRateInrPerGram: activeRates.gold24k,
      silverRateInrPerGram: activeRates.silver999,
      goldPurityRates: activeRates.gold24k
        ? {
            rate24k: activeRates.gold24k,
            rate22k: activeRates.gold22k,
            rate18k: activeRates.gold18k,
            rate14k: activeRates.gold14k,
          }
        : null,
    })
  })()

  const derivedMetalValuation =
    isMetal && parsedWeightNum !== null && applicableMetalRate !== null && applicableMetalRate > 0
      ? roundCurrency(parsedWeightNum * applicableMetalRate)
      : null

  const metalStatus =
    category === "GOLD" ? activeRates?.goldStatus : category === "SILVER" ? activeRates?.silverStatus : null
  const metalSourceLabel =
    category === "GOLD" ? activeRates?.goldSourceLabel : category === "SILVER" ? activeRates?.silverSourceLabel : null

  const compatibleEntryTypes = getCompatibleEntryTypes(category, entryToEdit?.entry_type)
  const entryTypeOptions = [
    ...BASE_ENTRY_TYPE_OPTIONS,
    ...(entryToEdit?.entry_type === "CORRECTION"
      ? [{ label: "Audit Correction", value: "CORRECTION" as WealthEntryType }]
      : []),
  ].filter((opt) => compatibleEntryTypes.includes(opt.value))

  const mutation = useMutation({
    mutationFn: async (
      payload: Omit<ZakatWealthEntryRow, "id" | "user_id" | "created_at" | "updated_at">
    ) => {
      if (isEditMode && entryToEdit) {
        return updateOrdinaryEntry({
          existingEntry: entryToEdit,
          updates: payload,
          hasDependentCorrections,
        })
      }
      return insertOrdinaryEntry({
        user_id: userId,
        ...payload,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["zakat-entries"] })
      queryClient.invalidateQueries({ queryKey: ["zakat-evaluation"] })
      handleClose()
    },
    onError: (err: Error) => {
      setError(err.message || "Failed to save wealth entry.")
    },
  })

  function handleClose() {
    if (mutation.isPending) return
    setError(null)
    onClose()
  }

  function handleCategoryChange(nextCategory: WealthAssetCategory) {
    setCategory(nextCategory)
    setError(null)

    const nextCompatible = getCompatibleEntryTypes(nextCategory, entryToEdit?.entry_type)
    if (!nextCompatible.includes(entryType)) {
      setEntryType(nextCompatible[0])
    }

    if (nextCategory === "SILVER" && GOLD_PURITY_PRESETS.includes(purityPreset) && purityPreset !== "24") {
      setPurityPreset("24")
      setCustomCarat("24")
    } else if (nextCategory === "GOLD" && SILVER_PURITY_PRESETS.includes(purityPreset) && purityPreset !== "24") {
      setPurityPreset("24")
      setCustomCarat("24")
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (mutation.isPending) return
    setError(null)

    if (!entryDate) {
      setError("Entry date is required.")
      return
    }

    if (!description.trim()) {
      setError("Description is required.")
      return
    }

    if (entryType === "CORRECTION" && description.trim().length < 5) {
      setError("Correction description must be at least 5 characters.")
      return
    }

    if (!getCompatibleEntryTypes(category, entryToEdit?.entry_type).includes(entryType)) {
      setError(`Entry type '${entryType}' is incompatible with category '${category.replace(/_/g, " ")}'.`)
      return
    }

    if (isMetal) {
      if (parsedWeightNum === null || parsedWeightNum <= 0) {
        setError("Metal weight must be a positive number in grams.")
        return
      }

      if (resolvedCaratNum === null) {
        setError("Purity must be between 1 and 24 carats.")
        return
      }

      const parsedRefCost =
        referenceCostInr.trim() !== "" ? parseFloat(referenceCostInr) : null
      if (parsedRefCost !== null && (!Number.isFinite(parsedRefCost) || parsedRefCost <= 0)) {
        setError("Optional historical cost reference must be a positive number in INR.")
        return
      }

      // Preserve existing DB amount_inr on pure metadata-only edits of metal entries so rate movement
      // does not trigger unnecessary row replacement when only description/notes/source changed.
      const initialRefStr = entryToEdit ? String(Math.abs(entryToEdit.amount_inr)) : ""
      const isPureMetadataEditOnMetal = Boolean(
        isEditMode &&
          entryToEdit &&
          entryDate === entryToEdit.entry_date &&
          entryType === entryToEdit.entry_type &&
          category === entryToEdit.category &&
          parsedWeightNum === Math.abs(entryToEdit.quantity ?? 0) &&
          resolvedCaratNum === (entryToEdit.purity_carat ?? 24) &&
          referenceCostInr === initialRefStr
      )

      const persistedAmount = isPureMetadataEditOnMetal && entryToEdit
        ? Math.abs(Number(entryToEdit.amount_inr))
        : parsedRefCost !== null && referenceCostInr !== initialRefStr
        ? parsedRefCost
        : derivedMetalValuation ??
          parsedRefCost ??
          (isEditMode && entryToEdit && Number(entryToEdit.amount_inr) > 0
            ? Number(entryToEdit.amount_inr)
            : null)

      if (persistedAmount === null || persistedAmount <= 0) {
        setError(
          "No active market or manual rate is set for this metal. Fetch live rates, enter a manual rate, or enter an optional purchase cost reference to save."
        )
        return
      }

      mutation.mutate({
        entry_date: entryDate,
        entry_type: entryType,
        category,
        source: source.trim() || "Personal Funds",
        amount_inr: roundCurrency(persistedAmount),
        quantity: parsedWeightNum,
        purity_carat: resolvedCaratNum,
        linked_entry_id: null,
        description: description.trim(),
        notes: notes.trim() || null,
        correction_of_entry_id: entryToEdit?.correction_of_entry_id ?? null,
      })
      return
    }

    const numAmount = parseFloat(amountInr)
    if (isNaN(numAmount) || numAmount <= 0) {
      setError("Please enter a valid positive amount in INR.")
      return
    }

    mutation.mutate({
      entry_date: entryDate,
      entry_type: entryType,
      category,
      source: source.trim() || "Personal Funds",
      amount_inr: roundCurrency(numAmount),
      quantity: null,
      purity_carat: null,
      linked_entry_id: null,
      description: description.trim(),
      notes: notes.trim() || null,
      correction_of_entry_id: entryToEdit?.correction_of_entry_id ?? null,
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-entry-title"
    >
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-xl border border-[#D9E0E8] overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
              {isEditMode ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            </div>
            <div>
              <h2 id="add-entry-title" className="text-base font-bold text-[#172B4D]">
                {isEditMode ? "Edit Wealth Entry" : "Add Wealth Entry"}
              </h2>
              <p className="text-xs text-[#52627A]">
                {isEditMode
                  ? "Update asset weight, purity, monetary value, category, or notes."
                  : "Record cash, bank, gold/silver weights, receivables, or immediate debts."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={mutation.isPending}
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 transition-colors cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 rounded-xl bg-[#FDECEC] border border-[#F87171]/40 flex items-center gap-2 text-xs font-medium text-[#DC2626]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="entryDate" className="text-xs font-bold text-[#172B4D]">
                  Entry Date
                </Label>
                <Input
                  id="entryDate"
                  type="date"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="mt-1 text-xs"
                  required
                />
              </div>

              <div>
                <Label htmlFor="entryType" className="text-xs font-bold text-[#172B4D]">
                  Entry Type
                </Label>
                <select
                  id="entryType"
                  value={entryType}
                  onChange={(e) => setEntryType(e.target.value as WealthEntryType)}
                  className="mt-1 w-full h-9 rounded-md border border-input bg-transparent px-3 py-1 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {entryTypeOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <Label htmlFor="category" className="text-xs font-bold text-[#172B4D]">
                Asset / Debt Category
              </Label>
              <select
                id="category"
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value as WealthAssetCategory)}
                className="mt-1 w-full h-9 rounded-md border border-input bg-transparent px-3 py-1 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {isMetal ? (
              <div className="p-3.5 rounded-xl bg-amber-50/60 border border-amber-200/80 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-amber-950 flex items-center gap-1.5">
                    <Scale className="h-3.5 w-3.5 text-amber-700" />
                    {category === "GOLD" ? "Gold" : "Silver"} Valuation by Current Market Rate
                  </span>
                  {metalStatus && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-amber-200 text-amber-800">
                      {metalStatus === "MANUAL"
                        ? "MANUAL RATE"
                        : metalStatus === "LIVE"
                        ? "LIVE RATE"
                        : metalStatus}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="quantity" className="text-xs font-semibold text-amber-900">
                      Weight (Grams) *
                    </Label>
                    <Input
                      id="quantity"
                      type="number"
                      step="0.001"
                      min="0"
                      placeholder="e.g. 15.5"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="mt-1 text-xs bg-white font-medium"
                      required
                    />
                  </div>

                  <div>
                    <Label htmlFor="purity" className="text-xs font-semibold text-amber-900">
                      {category === "GOLD" ? "Gold Purity" : "Silver Purity"}
                    </Label>
                    <select
                      id="purity"
                      value={purityPreset}
                      onChange={(e) => {
                        const val = e.target.value
                        setPurityPreset(val)
                        if (val !== "CUSTOM") setCustomCarat(val)
                      }}
                      className="mt-1 w-full h-9 rounded-md border border-input bg-white px-3 py-1 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {category === "GOLD" ? (
                        <>
                          <option value="24">24K (999 Pure Bullion)</option>
                          <option value="22">22K (916 Hallmarked Jewelry)</option>
                          <option value="18">18K (750 Jewelry)</option>
                          <option value="14">14K (585 Jewelry)</option>
                          <option value="CUSTOM">Custom Carat (1–24)</option>
                        </>
                      ) : (
                        <>
                          <option value="24">999 Fine Silver (Pure)</option>
                          <option value="22.2">925 Sterling Silver (22.2K eq.)</option>
                          <option value="19.2">800 Silver (19.2K eq.)</option>
                          <option value="CUSTOM">Custom Purity Carat (1–24)</option>
                        </>
                      )}
                    </select>
                  </div>
                </div>

                {purityPreset === "CUSTOM" && (
                  <div>
                    <Label htmlFor="customCarat" className="text-xs font-semibold text-amber-900">
                      Custom Purity (Carats, 1–24) *
                    </Label>
                    <Input
                      id="customCarat"
                      type="number"
                      step="0.1"
                      min="1"
                      max="24"
                      value={customCarat}
                      onChange={(e) => setCustomCarat(e.target.value)}
                      className="mt-1 text-xs bg-white"
                      required
                    />
                  </div>
                )}

                {/* Read-only Derived Current Valuation */}
                <div className="p-3 rounded-lg bg-white border border-amber-200/90 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-600">
                    <span>
                      Applicable Current Rate ({resolvedCaratNum ?? "—"}K):
                    </span>
                    <span className="font-bold text-slate-800" data-testid="applicable-metal-rate">
                      {applicableMetalRate !== null
                        ? `₹${applicableMetalRate.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/g`
                        : "Rate unavailable"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <span className="text-xs font-bold text-slate-800">
                      Calculated Market Value (Read-Only)
                    </span>
                    <span
                      className="text-sm font-black text-amber-900"
                      data-testid="derived-metal-valuation"
                    >
                      {derivedMetalValuation !== null
                        ? `₹${derivedMetalValuation.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : "—"}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 text-[10px] text-slate-500 pt-0.5">
                    <Info className="h-3 w-3 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      Derived automatically as <strong>Weight (g) × Applicable Rate/g</strong>
                      {metalSourceLabel ? ` (${metalSourceLabel})` : ""}. Updates automatically whenever rates change.
                    </span>
                  </div>
                </div>

                {/* Optional Historical Reference Cost */}
                <div>
                  <Label htmlFor="referenceCostInr" className="text-[11px] font-semibold text-amber-900">
                    Original Purchase Amount (Optional Reference Only, ₹ INR)
                  </Label>
                  <Input
                    id="referenceCostInr"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Optional — does not override live weight × rate"
                    value={referenceCostInr}
                    onChange={(e) => setReferenceCostInr(e.target.value)}
                    className="mt-1 text-xs bg-white"
                  />
                </div>
              </div>
            ) : (
              <div>
                <Label htmlFor="amountInr" className="text-xs font-bold text-[#172B4D]">
                  Amount / Value (₹ INR)
                </Label>
                <Input
                  id="amountInr"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="e.g. 50000"
                  value={amountInr}
                  onChange={(e) => setAmountInr(e.target.value)}
                  className="mt-1 text-xs font-medium"
                  required
                />
              </div>
            )}

            <div>
              <Label htmlFor="description" className="text-xs font-bold text-[#172B4D]">
                Description
              </Label>
              <Input
                id="description"
                placeholder="e.g. Gold necklace, Monthly savings, Loan to friend"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 text-xs"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="source" className="text-xs font-bold text-[#172B4D]">
                  Source / Tag
                </Label>
                <Input
                  id="source"
                  placeholder="e.g. Salary, Business"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  className="mt-1 text-xs"
                />
              </div>

              <div>
                <Label htmlFor="notes" className="text-xs font-bold text-[#172B4D]">
                  Notes (Optional)
                </Label>
                <Input
                  id="notes"
                  placeholder="Optional notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC]">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClose}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={mutation.isPending}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  Saving...
                </>
              ) : isEditMode ? (
                "Save Changes"
              ) : (
                "Save Entry"
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
