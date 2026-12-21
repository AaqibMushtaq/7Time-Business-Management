import { useEffect, useMemo, useState } from "react"
import { Calculator, ArrowLeft, CheckCircle2, RefreshCw, X } from "lucide-react"
import { SectionCard } from "@/components/shared"
import { calculateDualProfit } from "@/lib/productPricing"
import { getCompatibleUnits, calculateQuantityToPrice, normalizeUnit } from "@/lib/productCalculator"
import { formatINR, roundINR } from "@/lib/shopAccounting"

export interface AppliedPriceValues {
  landedCost: number
  wholesalePrice: number | null
  retailPrice: number | null
}

interface ShopBuiltInPriceCalculatorProps {
  title?: string
  targetPrefix?: string
  activeLineNumber: number
  activeProductName?: string
  activeProductUnit?: string
  lineQuantity: number
  lineUnitCost: string
  lineWholesalePrice: string
  lineRetailPrice: string
  loadTrigger?: number
  applyButtonLabel?: string
  onApplyToProduct: (values: AppliedPriceValues) => void | Promise<boolean | void>
  onClose?: () => void
}

function calcMarginPercent(cost: number, price: number): string {
  if (!(cost > 0) || !Number.isFinite(price)) return "0"
  return String(Math.round(((price - cost) / cost) * 10000) / 100)
}

export function ShopBuiltInPriceCalculator({
  title = "2. Built-in Price Calculator",
  targetPrefix,
  activeLineNumber,
  activeProductName,
  activeProductUnit,
  lineQuantity,
  lineUnitCost,
  lineWholesalePrice,
  lineRetailPrice,
  loadTrigger = 0,
  applyButtonLabel = "Apply to Product",
  onApplyToProduct,
  onClose,
}: ShopBuiltInPriceCalculatorProps) {
  const [baseCost, setBaseCost] = useState<string>(() => lineUnitCost || "0")
  const [extraCost, setExtraCost] = useState<string>("0")
  const [bulkTotalExtra, setBulkTotalExtra] = useState<string>("")
  const [isDirty, setIsDirty] = useState(false)

  const initialBase = Number(lineUnitCost || 0)
  const [wholesalePrice, setWholesalePrice] = useState<string>(() => lineWholesalePrice || "")
  const [retailPrice, setRetailPrice] = useState<string>(() => lineRetailPrice || "")
  const [wholesaleMargin, setWholesaleMargin] = useState<string>(() => {
    const wp = Number(lineWholesalePrice)
    return initialBase > 0 && lineWholesalePrice !== "" && Number.isFinite(wp)
      ? calcMarginPercent(initialBase, wp)
      : "15"
  })
  const [retailMargin, setRetailMargin] = useState<string>(() => {
    const rp = Number(lineRetailPrice)
    return initialBase > 0 && lineRetailPrice !== "" && Number.isFinite(rp)
      ? calcMarginPercent(initialBase, rp)
      : "30"
  })
  const [appliedBanner, setAppliedBanner] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)

  const landedCost = useMemo(() => {
    const b = Number(baseCost || 0)
    const e = Number(extraCost || 0)
    if (!Number.isFinite(b) || !Number.isFinite(e)) return 0
    return Math.max(0, roundINR(b + e))
  }, [baseCost, extraCost])

  const dualProfit = useMemo(
    () =>
      calculateDualProfit(
        landedCost,
        wholesalePrice.trim() !== "" ? wholesalePrice : null,
        retailPrice.trim() !== "" ? retailPrice : null
      ),
    [landedCost, wholesalePrice, retailPrice]
  )

  const syncPricesFromLandedAndMargins = (
    nextLanded: number,
    wMarginStr: string,
    rMarginStr: string
  ) => {
    const wm = Number(wMarginStr)
    if (wMarginStr.trim() !== "" && Number.isFinite(wm) && nextLanded >= 0) {
      setWholesalePrice(String(Math.max(0, roundINR(nextLanded * (1 + wm / 100)))))
    }
    const rm = Number(rMarginStr)
    if (rMarginStr.trim() !== "" && Number.isFinite(rm) && nextLanded >= 0) {
      setRetailPrice(String(Math.max(0, roundINR(nextLanded * (1 + rm / 100)))))
    }
  }

  const handleBaseCostChange = (nextBase: string) => {
    setIsDirty(true)
    setBaseCost(nextBase)
    setAppliedBanner(null)
    const b = Number(nextBase || 0)
    const e = Number(extraCost || 0)
    const nextLanded = Number.isFinite(b) && Number.isFinite(e) ? Math.max(0, roundINR(b + e)) : 0
    syncPricesFromLandedAndMargins(nextLanded, wholesaleMargin, retailMargin)
  }

  const handleExtraCostChange = (nextExtra: string) => {
    setIsDirty(true)
    setExtraCost(nextExtra)
    setAppliedBanner(null)
    const b = Number(baseCost || 0)
    const e = Number(nextExtra || 0)
    const nextLanded = Number.isFinite(b) && Number.isFinite(e) ? Math.max(0, roundINR(b + e)) : 0
    syncPricesFromLandedAndMargins(nextLanded, wholesaleMargin, retailMargin)
  }

  const handleSplitBulkExtra = () => {
    const totalExtra = Number(bulkTotalExtra)
    const qty = lineQuantity > 0 ? lineQuantity : 1
    if (!Number.isFinite(totalExtra) || totalExtra < 0) return
    const perUnit = String(roundINR(totalExtra / qty))
    handleExtraCostChange(perUnit)
  }

  const handleWholesaleMarginChange = (val: string) => {
    setIsDirty(true)
    setWholesaleMargin(val)
    setAppliedBanner(null)
    const m = Number(val)
    if (val.trim() === "") {
      setWholesalePrice("")
      return
    }
    if (Number.isFinite(m)) {
      setWholesalePrice(String(Math.max(0, roundINR(landedCost * (1 + m / 100)))))
    }
  }

  const handleRetailMarginChange = (val: string) => {
    setIsDirty(true)
    setRetailMargin(val)
    setAppliedBanner(null)
    const m = Number(val)
    if (val.trim() === "") {
      setRetailPrice("")
      return
    }
    if (Number.isFinite(m)) {
      setRetailPrice(String(Math.max(0, roundINR(landedCost * (1 + m / 100)))))
    }
  }

  const handleWholesalePriceChange = (val: string) => {
    setIsDirty(true)
    setWholesalePrice(val)
    setAppliedBanner(null)
    const p = Number(val)
    if (val.trim() !== "" && Number.isFinite(p) && landedCost > 0) {
      setWholesaleMargin(calcMarginPercent(landedCost, p))
    }
  }

  const handleRetailPriceChange = (val: string) => {
    setIsDirty(true)
    setRetailPrice(val)
    setAppliedBanner(null)
    const p = Number(val)
    if (val.trim() !== "" && Number.isFinite(p) && landedCost > 0) {
      setRetailMargin(calcMarginPercent(landedCost, p))
    }
  }

  const handleLoadFromActiveLine = () => {
    setIsDirty(false)
    const nextBase = lineUnitCost || "0"
    const baseNum = Number(nextBase || 0)
    setBaseCost(nextBase)
    setExtraCost("0")
    setBulkTotalExtra("")
    setWholesalePrice(lineWholesalePrice || "")
    setRetailPrice(lineRetailPrice || "")
    if (baseNum > 0 && lineWholesalePrice.trim() !== "" && Number.isFinite(Number(lineWholesalePrice))) {
      setWholesaleMargin(calcMarginPercent(baseNum, Number(lineWholesalePrice)))
    }
    if (baseNum > 0 && lineRetailPrice.trim() !== "" && Number.isFinite(Number(lineRetailPrice))) {
      setRetailMargin(calcMarginPercent(baseNum, Number(lineRetailPrice)))
    }
    setAppliedBanner(null)
  }

  useEffect(() => {
    if (loadTrigger > 0 || !isDirty) {
      handleLoadFromActiveLine()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadTrigger, activeLineNumber, activeProductName, lineUnitCost, lineWholesalePrice, lineRetailPrice])

  const compatibleUnitPreviews = useMemo(() => {
    if (!activeProductUnit) return []
    const compat = getCompatibleUnits(activeProductUnit)
    const baseDef = normalizeUnit(activeProductUnit)
    if (compat.length <= 1 || !(dualProfit.retail.sellingPrice && dualProfit.retail.sellingPrice > 0)) {
      return []
    }
    const subUnit = compat.find((u) => u.code !== baseDef.code)
    if (!subUnit) return []
    const sampleQty = subUnit.conversionToBase < 1 ? 500 : 1
    const rRes = calculateQuantityToPrice({
      quantity: sampleQty,
      inputUnit: subUnit.code,
      unitPrice: dualProfit.retail.sellingPrice,
      productUnit: activeProductUnit,
    })
    const wPrice = dualProfit.wholesale.sellingPrice
    const wRes =
      wPrice && wPrice > 0
        ? calculateQuantityToPrice({
            quantity: sampleQty,
            inputUnit: subUnit.code,
            unitPrice: wPrice,
            productUnit: activeProductUnit,
          })
        : null
    return [
      {
        label: `${sampleQty} ${subUnit.symbol}`,
        retail: rRes.totalPrice,
        wholesale: wRes ? wRes.totalPrice : null,
      },
    ]
  }, [activeProductUnit, dualProfit])

  const handleApply = async () => {
    if (applying) return
    const wpNum = wholesalePrice.trim() !== "" ? Number(wholesalePrice) : null
    const rpNum = retailPrice.trim() !== "" ? Number(retailPrice) : null
    const safeWp = wpNum !== null && Number.isFinite(wpNum) && wpNum >= 0 ? roundINR(wpNum) : null
    const safeRp = rpNum !== null && Number.isFinite(rpNum) && rpNum >= 0 ? roundINR(rpNum) : null
    setApplying(true)
    try {
      const savedCatalog = await onApplyToProduct({
        landedCost,
        wholesalePrice: safeWp,
        retailPrice: safeRp,
      })
      const targetName = targetPrefix || `Line ${activeLineNumber}`
      setAppliedBanner(
        `Applied to ${targetName}${activeProductName ? ` (${activeProductName})` : ""}: Landed Cost ${formatINR(landedCost)}${savedCatalog ? " & saved catalog prices" : ""}`
      )
    } finally {
      setApplying(false)
    }
  }

  const effectiveQty = lineQuantity > 0 ? lineQuantity : 1
  const retailUnitProfit = dualProfit.retail.profit
  const wholesaleUnitProfit = dualProfit.wholesale.profit

  return (
    <SectionCard
      title={title}
      description="Base Cost + Extra Cost (Freight/Tax) → Landed Cost → Retail & Wholesale margins"
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleLoadFromActiveLine}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
            title="Load cost and selling prices from the selected item"
          >
            <RefreshCw className="w-3 h-3" /> {targetPrefix ? "Reset" : `Load Line ${activeLineNumber}`}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Price Calculator"
              className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-3.5 text-xs">
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-[#D9E0E8]">
          <div className="flex items-center gap-2 min-w-0">
            <Calculator className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
            <span className="font-semibold text-[#172B4D] truncate">
              Target: {targetPrefix || `Line ${activeLineNumber}`}
              {activeProductName ? ` — ${activeProductName}` : " (select a product row)"}
            </span>
          </div>
          {activeProductUnit && (
            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-white border border-[#D9E0E8] text-[#52627A] shrink-0">
              per {activeProductUnit}
            </span>
          )}
        </div>

        {/* Step 1: Landed Cost */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="calc-base-cost" className="block font-semibold text-[#172B4D] mb-1">
              Base Cost (₹)
            </label>
            <input
              id="calc-base-cost"
              type="number"
              step="any"
              min="0"
              value={baseCost}
              onChange={(e) => handleBaseCostChange(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-xl font-mono bg-white"
            />
          </div>
          <div>
            <label htmlFor="calc-extra-cost" className="block font-semibold text-[#172B4D] mb-1">
              Extra Cost (Freight/Tax)
            </label>
            <input
              id="calc-extra-cost"
              type="number"
              step="any"
              min="0"
              value={extraCost}
              onChange={(e) => handleExtraCostChange(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-xl font-mono bg-white"
              placeholder="Freight / tax / unit"
            />
          </div>
        </div>

        {/* Optional Bulk Extra Cost Splitter */}
        <div className="flex items-center gap-2 bg-slate-50/70 p-2 rounded-xl border border-slate-200">
          <input
            type="number"
            step="any"
            min="0"
            aria-label="Bulk extra cost to split across line quantity"
            value={bulkTotalExtra}
            onChange={(e) => setBulkTotalExtra(e.target.value)}
            placeholder="Bulk freight/tax ₹ (optional)"
            className="flex-1 min-w-0 px-2.5 py-1 text-[11px] border border-[#D9E0E8] rounded-lg bg-white font-mono"
          />
          <button
            type="button"
            onClick={handleSplitBulkExtra}
            disabled={!bulkTotalExtra.trim()}
            className="px-2.5 py-1 rounded-lg bg-white border border-[#D9E0E8] hover:bg-slate-100 text-[11px] font-semibold text-[#172B4D] cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            ÷ {effectiveQty} Qty
          </button>
        </div>

        {/* Landed Cost Banner */}
        <div className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-200 flex items-center justify-between">
          <span className="font-semibold text-blue-900">Landed Cost</span>
          <span className="text-sm font-bold font-mono text-blue-900">{formatINR(landedCost)}</span>
        </div>

        {/* Step 2: Retail & Wholesale Resell Margins + Selling Prices */}
        <div className="space-y-2.5 pt-1">
          <div className="p-2.5 rounded-xl border border-[#D9E0E8] bg-white space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#172B4D]">Retail Price</span>
              <span
                className={`text-[11px] font-semibold ${
                  dualProfit.retail.isNegative
                    ? "text-rose-600"
                    : dualProfit.retail.isPositive
                    ? "text-emerald-700"
                    : "text-[#66758A]"
                }`}
              >
                {dualProfit.retail.statusText}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="calc-retail-margin" className="block text-[11px] text-[#52627A] mb-0.5">
                  Margin (%)
                </label>
                <input
                  id="calc-retail-margin"
                  type="number"
                  step="any"
                  value={retailMargin}
                  onChange={(e) => handleRetailMarginChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg font-mono"
                />
              </div>
              <div>
                <label htmlFor="calc-retail-price" className="block text-[11px] text-[#52627A] mb-0.5">
                  Retail Price (₹)
                </label>
                <input
                  id="calc-retail-price"
                  type="number"
                  step="any"
                  min="0"
                  value={retailPrice}
                  onChange={(e) => handleRetailPriceChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg font-mono font-semibold"
                />
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-xl border border-[#D9E0E8] bg-white space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#172B4D]">Wholesale Resell Price</span>
              <span
                className={`text-[11px] font-semibold ${
                  dualProfit.wholesale.isNegative
                    ? "text-rose-600"
                    : dualProfit.wholesale.isPositive
                    ? "text-emerald-700"
                    : "text-[#66758A]"
                }`}
              >
                {dualProfit.wholesale.statusText}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="calc-wholesale-margin" className="block text-[11px] text-[#52627A] mb-0.5">
                  Margin (%)
                </label>
                <input
                  id="calc-wholesale-margin"
                  type="number"
                  step="any"
                  value={wholesaleMargin}
                  onChange={(e) => handleWholesaleMarginChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg font-mono"
                />
              </div>
              <div>
                <label htmlFor="calc-wholesale-price" className="block text-[11px] text-[#52627A] mb-0.5">
                  Wholesale Resell Price (₹)
                </label>
                <input
                  id="calc-wholesale-price"
                  type="number"
                  step="any"
                  min="0"
                  value={wholesalePrice}
                  onChange={(e) => handleWholesalePriceChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg font-mono font-semibold"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Profit Summary */}
        <div className="p-2.5 rounded-xl bg-slate-50 border border-[#D9E0E8] space-y-1.5">
          <div className="text-[11px] font-bold text-[#172B4D] uppercase tracking-wider">
            Profit Summary
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="bg-white rounded-lg border border-slate-200 px-2.5 py-1.5">
              <div className="text-[#66758A]">Retail Profit / Unit</div>
              <div
                className={`font-mono font-bold ${
                  retailUnitProfit !== null && retailUnitProfit < 0
                    ? "text-rose-600"
                    : retailUnitProfit !== null
                    ? "text-emerald-700"
                    : "text-slate-400"
                }`}
              >
                {retailUnitProfit !== null
                  ? `${formatINR(retailUnitProfit)} (${dualProfit.retail.displayPercent})`
                  : "—"}
              </div>
            </div>
            <div className="bg-white rounded-lg border border-slate-200 px-2.5 py-1.5">
              <div className="text-[#66758A]">Wholesale Profit / Unit</div>
              <div
                className={`font-mono font-bold ${
                  wholesaleUnitProfit !== null && wholesaleUnitProfit < 0
                    ? "text-rose-600"
                    : wholesaleUnitProfit !== null
                    ? "text-emerald-700"
                    : "text-slate-400"
                }`}
              >
                {wholesaleUnitProfit !== null
                  ? `${formatINR(wholesaleUnitProfit)} (${dualProfit.wholesale.displayPercent})`
                  : "—"}
              </div>
            </div>
          </div>
          {effectiveQty > 1 && (retailUnitProfit !== null || wholesaleUnitProfit !== null) && (
            <div className="flex items-center justify-between text-[11px] text-[#52627A] pt-0.5">
              <span>Batch ({effectiveQty} units) Est. Profit:</span>
              <span className="font-mono font-semibold text-[#172B4D]">
                {retailUnitProfit !== null ? `Ret ${formatINR(roundINR(retailUnitProfit * effectiveQty))}` : ""}
                {retailUnitProfit !== null && wholesaleUnitProfit !== null ? " • " : ""}
                {wholesaleUnitProfit !== null ? `Whl ${formatINR(roundINR(wholesaleUnitProfit * effectiveQty))}` : ""}
              </span>
            </div>
          )}
        </div>

        {compatibleUnitPreviews.length > 0 && (
          <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-[#52627A]">
            {compatibleUnitPreviews.map((p) => (
              <div key={p.label} className="flex justify-between">
                <span>Pack rate ({p.label}):</span>
                <span className="font-mono font-semibold text-[#172B4D]">
                  Retail {formatINR(p.retail)}
                  {p.wholesale !== null ? ` • Whl ${formatINR(p.wholesale)}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}

        {appliedBanner && (
          <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{appliedBanner}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleApply}
          disabled={applying}
          className="w-full py-2.5 px-4 rounded-xl bg-[#172B4D] hover:bg-[#0F1F38] text-white font-bold flex items-center justify-center gap-2 cursor-pointer shadow-xs disabled:opacity-50"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {applying ? "Applying..." : applyButtonLabel}
        </button>
      </div>
    </SectionCard>
  )
}
