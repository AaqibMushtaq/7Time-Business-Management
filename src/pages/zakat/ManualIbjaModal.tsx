import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import {
  applyManualMetalRates,
  getManualMetalRateOverride,
  getValuationSourcePreference,
} from "@/services/zakatService"
import type { ActiveMetalValuationRates } from "@/types/zakat"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  ShieldCheck,
} from "lucide-react"

interface ManualIbjaModalProps {
  isOpen: boolean
  onClose: () => void
  activeRates?: ActiveMetalValuationRates | null
  onSuccess?: () => void
}

export function ManualIbjaModal(props: ManualIbjaModalProps) {
  if (!props.isOpen) return null
  return <ManualIbjaModalContent {...props} />
}

function ManualIbjaModalContent({
  onClose,
  activeRates = null,
  onSuccess,
}: Omit<ManualIbjaModalProps, "isOpen">) {
  const queryClient = useQueryClient()
  const existingManual = getManualMetalRateOverride()
  const preferManualDefaults = getValuationSourcePreference() === "IBJA_MANUAL"

  const initGold24k =
    (preferManualDefaults ? existingManual?.gold999 : null) ??
    activeRates?.gold24k ??
    existingManual?.gold999 ??
    14005.4
  const initGold22k =
    (preferManualDefaults ? existingManual?.gold916 : null) ??
    activeRates?.gold22k ??
    existingManual?.gold916 ??
    Math.round(initGold24k * (22 / 24) * 100) / 100
  const initGold18k =
    (preferManualDefaults ? existingManual?.gold750 : null) ??
    activeRates?.gold18k ??
    existingManual?.gold750 ??
    Math.round(initGold24k * (18 / 24) * 100) / 100
  const initSilver =
    (preferManualDefaults ? existingManual?.silver999 : null) ??
    activeRates?.silver999 ??
    existingManual?.silver999 ??
    181.34

  const [inputMode, setInputMode] = useState<"PER_GRAM" | "IBJA_BOARD">("PER_GRAM")
  const [date, setDate] = useState(
    () => existingManual?.effectiveDate || new Date().toISOString().split("T")[0]
  )
  const [session, setSession] = useState<"AM" | "PM">("PM")
  const [gold24kInput, setGold24kInput] = useState(() => String(initGold24k))
  const [gold22kInput, setGold22kInput] = useState(() => String(initGold22k))
  const [gold18kInput, setGold18kInput] = useState(() => String(initGold18k))
  const [silver999Input, setSilver999Input] = useState(() => String(initSilver))
  const [verifiedBy, setVerifiedBy] = useState(
    () => existingManual?.enteredBy || "User Manual Verification"
  )
  const [notes, setNotes] = useState(
    () => existingManual?.notes || "Manual INR/gram override verified against current market rates"
  )
  const [error, setError] = useState<string | null>(null)

  const handleModeSwitch = (nextMode: "PER_GRAM" | "IBJA_BOARD") => {
    if (nextMode === inputMode) return
    const g24 = parseFloat(gold24kInput) || 0
    const g22 = parseFloat(gold22kInput) || 0
    const g18 = parseFloat(gold18kInput) || 0
    const s999 = parseFloat(silver999Input) || 0

    if (nextMode === "IBJA_BOARD") {
      setGold24kInput(String(Math.round(g24 * 10 * 100) / 100))
      setGold22kInput(String(Math.round(g22 * 10 * 100) / 100))
      setGold18kInput(String(Math.round(g18 * 10 * 100) / 100))
      setSilver999Input(String(Math.round(s999 * 1000 * 100) / 100))
    } else {
      setGold24kInput(String(Math.round((g24 / 10) * 100) / 100))
      setGold22kInput(String(Math.round((g22 / 10) * 100) / 100))
      setGold18kInput(String(Math.round((g18 / 10) * 100) / 100))
      setSilver999Input(String(Math.round((s999 / 1000) * 100) / 100))
    }
    setInputMode(nextMode)
  }

  const goldDivisor = inputMode === "IBJA_BOARD" ? 10 : 1
  const silverDivisor = inputMode === "IBJA_BOARD" ? 1000 : 1

  const gold999PerGram = gold24kInput ? (parseFloat(gold24kInput) / goldDivisor) || 0 : 0
  const gold916PerGram = gold22kInput ? (parseFloat(gold22kInput) / goldDivisor) || 0 : 0
  const gold750PerGram = gold18kInput ? (parseFloat(gold18kInput) / goldDivisor) || 0 : 0
  const silver999PerGram = silver999Input ? (parseFloat(silver999Input) / silverDivisor) || 0 : 0

  const mutation = useMutation({
    mutationFn: async () => {
      if (!Number.isFinite(gold999PerGram) || gold999PerGram <= 0) {
        throw new Error("Please enter a valid positive rate for Gold 24K (999).")
      }
      if (!Number.isFinite(silver999PerGram) || silver999PerGram <= 0) {
        throw new Error("Please enter a valid positive rate for Silver (999).")
      }

      return applyManualMetalRates({
        rateDate: date,
        session,
        gold999: gold999PerGram,
        gold916: gold916PerGram > 0 ? gold916PerGram : undefined,
        gold750: gold750PerGram > 0 ? gold750PerGram : undefined,
        silver999: silver999PerGram,
        enteredBy: verifiedBy.trim() || "User Manual Entry",
        verifiedFromUrl: "https://ibjarates.com/",
        notes: notes.trim() || undefined,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["zakat-rates"] })
      queryClient.invalidateQueries({ queryKey: ["zakat-evaluation"] })
      queryClient.invalidateQueries({ queryKey: ["zakat-historical-rates"] })
      if (onSuccess) onSuccess()
      handleClose()
    },
    onError: (err: Error) => {
      setError(err.message || "Failed to save manual IBJA rate entry.")
    },
  })

  const handleClose = () => {
    if (mutation.isPending) return
    setError(null)
    onClose()
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (mutation.isPending) return
    setError(null)
    mutation.mutate()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-ibja-title"
    >
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-xl border border-[#D9E0E8] overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/80">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-50 text-amber-600 border border-amber-200">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h2 id="manual-ibja-title" className="text-base font-bold text-slate-900">
                Record Verified IBJA Benchmark Rates
              </h2>
              <p className="text-xs text-slate-500">
                Enter manual Gold &amp; Silver rates (INR/g or IBJA portal units) to recalculate wealth immediately.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={mutation.isPending}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Verification Link Banner */}
        <div className="bg-blue-50/70 border-b border-blue-100 px-6 py-2.5 flex items-center justify-between text-xs text-blue-900">
          <span>Official Benchmark Source:</span>
          <a
            href="https://ibjarates.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
          >
            Open ibjarates.com <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mx-6 mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs font-medium text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit}>
          <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
            {/* Unit Mode Toggle */}
            <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold text-slate-700 pl-1">Entry Unit:</span>
              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => handleModeSwitch("PER_GRAM")}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    inputMode === "PER_GRAM"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Direct ₹ / Gram
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch("IBJA_BOARD")}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    inputMode === "IBJA_BOARD"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  IBJA Board (₹/10g · ₹/kg)
                </button>
              </div>
            </div>

            {/* Date and Session Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="ibja-date" className="text-xs font-semibold text-slate-700">
                  Effective Date
                </Label>
                <Input
                  id="ibja-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="mt-1 text-xs h-9"
                  required
                />
              </div>

              <div>
                <Label htmlFor="ibja-session" className="text-xs font-semibold text-slate-700">
                  Trading Session
                </Label>
                <select
                  id="ibja-session"
                  value={session}
                  onChange={(e) => setSession(e.target.value as "AM" | "PM")}
                  className="mt-1 w-full h-9 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="PM">PM Session (Closing Benchmark)</option>
                  <option value="AM">AM Session (Opening Benchmark)</option>
                </select>
              </div>
            </div>

            {/* Gold Rates Input */}
            <div className="p-3.5 rounded-xl border border-blue-100 bg-blue-50/30 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-blue-900">
                  Gold Manual Rates ({inputMode === "IBJA_BOARD" ? "₹ per 10g" : "₹ per gram"})
                </span>
                <span className="text-[10px] text-blue-600 font-medium">
                  {inputMode === "IBJA_BOARD" ? "Auto-divides by 10" : "Auto-syncs 22K / 18K"}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label htmlFor="ibja-g999" className="text-[11px] font-semibold text-slate-700">
                    Gold 24K (999) *
                  </Label>
                  <Input
                    id="ibja-g999"
                    type="number"
                    step="any"
                    value={gold24kInput}
                    onChange={(e) => {
                      const val = e.target.value
                      setGold24kInput(val)
                      const n = parseFloat(val)
                      if (Number.isFinite(n) && n > 0) {
                        setGold22kInput(String(Math.round(n * (22 / 24) * 100) / 100))
                        setGold18kInput(String(Math.round(n * (18 / 24) * 100) / 100))
                      }
                    }}
                    className="mt-1 text-xs h-8"
                    required
                  />
                  <span className="text-[10px] text-slate-500 mt-0.5 block">
                    = ₹{gold999PerGram.toFixed(2)}/g
                  </span>
                </div>

                <div>
                  <Label htmlFor="ibja-g916" className="text-[11px] font-semibold text-slate-700">
                    Gold 22K (916)
                  </Label>
                  <Input
                    id="ibja-g916"
                    type="number"
                    step="any"
                    value={gold22kInput}
                    onChange={(e) => setGold22kInput(e.target.value)}
                    className="mt-1 text-xs h-8"
                  />
                  <span className="text-[10px] text-slate-500 mt-0.5 block">
                    = ₹{gold916PerGram.toFixed(2)}/g
                  </span>
                </div>

                <div>
                  <Label htmlFor="ibja-g750" className="text-[11px] font-semibold text-slate-700">
                    Gold 18K (750)
                  </Label>
                  <Input
                    id="ibja-g750"
                    type="number"
                    step="any"
                    value={gold18kInput}
                    onChange={(e) => setGold18kInput(e.target.value)}
                    className="mt-1 text-xs h-8"
                  />
                  <span className="text-[10px] text-slate-500 mt-0.5 block">
                    = ₹{gold750PerGram.toFixed(2)}/g
                  </span>
                </div>
              </div>
            </div>

            {/* Silver Rates Input */}
            <div className="p-3.5 rounded-xl border border-amber-100 bg-amber-50/30 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-900">
                  Silver Manual Rate ({inputMode === "IBJA_BOARD" ? "₹ per 1kg" : "₹ per gram"})
                </span>
                <span className="text-[10px] text-amber-700 font-medium">
                  {inputMode === "IBJA_BOARD" ? "Auto-divides by 1,000" : "Fine 999 Silver"}
                </span>
              </div>

              <div>
                <Label htmlFor="ibja-s999" className="text-[11px] font-semibold text-slate-700">
                  Silver 999 (Fine Silver) *
                </Label>
                <Input
                  id="ibja-s999"
                  type="number"
                  step="any"
                  value={silver999Input}
                  onChange={(e) => setSilver999Input(e.target.value)}
                  className="mt-1 text-xs h-8"
                  required
                />
                <span className="text-[10px] text-slate-500 mt-0.5 block">
                  = ₹{silver999PerGram.toFixed(2)}/g (Nisab 612.36g = ₹
                  {(silver999PerGram * 612.36).toLocaleString("en-IN", {
                    maximumFractionDigits: 0,
                  })}
                  )
                </span>
              </div>
            </div>

            {/* Provenance & Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="ibja-verified-by" className="text-xs font-semibold text-slate-700">
                  Verified By
                </Label>
                <Input
                  id="ibja-verified-by"
                  type="text"
                  value={verifiedBy}
                  onChange={(e) => setVerifiedBy(e.target.value)}
                  className="mt-1 text-xs h-8"
                />
              </div>

              <div>
                <Label htmlFor="ibja-notes" className="text-xs font-semibold text-slate-700">
                  Audit Notes
                </Label>
                <Input
                  id="ibja-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 text-xs h-8"
                />
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-200 bg-slate-50/60">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClose}
              disabled={mutation.isPending}
              className="text-xs h-9 cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={mutation.isPending}
              className="text-xs h-9 bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  Saving Rates...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                  Apply Manual Rates
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
