import { useEffect, useMemo, useRef, useState } from "react"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { Download, Eye, Plus, Printer, Trash2, UserPlus, X } from "lucide-react"
import {
  PageContainer,
  PageHeader,
  SectionCard,
  StatusBadge,
  ConfirmDialog,
  LoadingState,
} from "@/components/shared"
import { ShopErrorState } from "./components/ShopErrorState"
import { ShopPaginationBar } from "./components/ShopPaginationBar"
import { useShopPagination } from "./components/useShopPagination"
import { useDeleteShopRecord, useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopReportCSV,
  cancelShopRecord,
  computeShopSalesSnapshots,
  createShopCustomer,
  createShopIdempotencyKey,
  createShopRecord,
  saveShopSale,
  updateShopCustomer,
} from "@/services/shopService"
import {
  buildShopBalanceStripSummary,
  calculateSaleDraftTotals,
  classifyShopCustomers,
  computeCustomerReceivables,
  computeSaleLineFromAmount,
  computeSaleLineFromQuantity,
  convertShopWeightUnit,
  encodeShopSaleInvoiceNotes,
  formatINR,
  formatQuantityDisplay,
  formatScaleGramsDisplay,
  formatStockQuantityShort,
  getDefaultSellingRate,
  getShopLocalDate,
  isShopWeightUnit,
  normalizePurchaseUnitLabel,
  resolveShopCustomerPaymentSaleType,
  roundINR,
  roundQty,
  sanitizeDecimalInput,
  sanitizeCounterInput,
  subtractINR,
  suggestShopInvoiceNumber,
} from "@/lib/shopAccounting"
import type { ShopCustomer, ShopRecord, ShopSale, ShopSaleType, ShopSaleTypeFilter } from "@/types/shop"
import { downloadCSV, triggerShopInvoicePrint } from "@/lib/utils"
import { ShopSubNav } from "./components/ShopSubNav"
import {
  ShopBalanceSummaryCards,
  type ShopBalancePartyFilter,
} from "./components/ShopBalanceSummaryCards"
import { ShopSalesSummaryStrip } from "./components/ShopSalesSummaryStrip"
import { ShopDeleteConfirmDialog, ShopInlineActionError } from "./components/ShopDeleteConfirmDialog"
import { ShopPaymentAmountField, ShopQuickNoteChips } from "./components/ShopPaymentQuickFill"
import {
  ShopSalesInvoicePreview,
  type ShopInvoicePreviewModel,
} from "./components/ShopSalesInvoicePreview"
import { ShopProductPicker } from "./components/ShopProductPicker"
import { ShopProductImage } from "./components/ShopProductImage"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"

const SALE_PAYMENT_METHOD_OPTIONS: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "BANK" },
  { value: "CREDIT", label: "CREDIT" },
  { value: "OTHER", label: "OTHER" },
]

const RC_PAYMENT_METHOD_OPTIONS: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "BANK" },
  { value: "OTHER", label: "OTHER" },
]

interface DraftLine {
  key: string
  productId: string
  entryMode: "weight" | "amount"
  weightUnit: "g" | "Kg"
  unitManuallyLocked: boolean
  rawWeightInput: string
  rawAmountInput: string
  sellingPrice: string
  discountAmount: string
  unitCost?: number
  isCustomPrice: boolean
  notes: string
}

const makeDraftKey = () => Math.random().toString(36).slice(2, 9)

function createBlankInvoiceLine(): DraftLine {
  return {
    key: makeDraftKey(),
    productId: "",
    entryMode: "weight",
    weightUnit: "Kg",
    unitManuallyLocked: false,
    rawWeightInput: "1",
    rawAmountInput: "0",
    sellingPrice: "0",
    discountAmount: "0",
    isCustomPrice: false,
    notes: "",
  }
}

type SaleCatalogProduct = {
  id: string
  name: string
  unit: string
  category?: string | null
  image_url?: string | null
  buying_cost: number
  wholesale_price: number | null
  retail_price: number | null
}

function computeDraftLineMetrics(
  line: DraftLine,
  productMap: Map<string, SaleCatalogProduct>,
  inventoryMap: Map<string, { qty: number; costPrice: number }>
) {
  const prod = line.productId ? productMap.get(line.productId) : undefined
  const inv = line.productId ? inventoryMap.get(line.productId) : undefined
  const normCatalogUnit = normalizePurchaseUnitLabel(prod?.unit)
  const isWeight = isShopWeightUnit(normCatalogUnit)
  const rateNum = Number(line.sellingPrice)
  const safeRate = Number.isFinite(rateNum) && rateNum >= 0 ? roundINR(rateNum) : 0
  const unitCost = line.unitCost ?? inv?.costPrice ?? prod?.buying_cost ?? 0

  if (line.entryMode === "amount") {
    const trimmedAmt = line.rawAmountInput.trim()
    const parsedAmt = trimmedAmt === "" || trimmedAmt === "." ? 0 : Number(line.rawAmountInput)
    const safeAmt = Number.isFinite(parsedAmt) && parsedAmt > 0 ? parsedAmt : 0
    const rev = computeSaleLineFromAmount({
      targetAmount: safeAmt,
      catalogUnit: normCatalogUnit,
      sellingRate: safeRate,
      preferredWeightUnit: line.unitManuallyLocked ? line.weightUnit : undefined,
    })
    const grossTotal = rev.reconciledAmount
    const rawDisc = Number(line.discountAmount || 0)
    const discountAmount = Number.isFinite(rawDisc) && rawDisc > 0 ? Math.min(grossTotal, roundINR(rawDisc)) : 0
    const lineTotal = roundINR(Math.max(0, grossTotal - discountAmount))
    return {
      prod,
      inv,
      normCatalogUnit,
      isWeight,
      safeRate,
      unitCost,
      baseQuantity: rev.baseQuantity,
      qtyInKg: rev.qtyInKg,
      qtyInGrams: rev.qtyInGrams,
      grossTotal,
      discountAmount,
      lineTotal,
    }
  }

  const trimmedQty = line.rawWeightInput.trim()
  const parsedQty = trimmedQty === "" || trimmedQty === "." ? 0 : Number(line.rawWeightInput)
  const safeQty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 0
  const calc = computeSaleLineFromQuantity({
    displayedQty: safeQty,
    displayUnit: isWeight ? line.weightUnit : normCatalogUnit,
    catalogUnit: normCatalogUnit,
    sellingRate: safeRate,
  })
  const grossTotal = calc.lineTotal
  const rawDisc = Number(line.discountAmount || 0)
  const discountAmount = Number.isFinite(rawDisc) && rawDisc > 0 ? Math.min(grossTotal, roundINR(rawDisc)) : 0
  const lineTotal = roundINR(Math.max(0, grossTotal - discountAmount))
  return {
    prod,
    inv,
    normCatalogUnit,
    isWeight,
    safeRate,
    unitCost,
    baseQuantity: calc.baseQuantity,
    qtyInKg: calc.qtyInKg,
    qtyInGrams: calc.qtyInGrams,
    grossTotal,
    discountAmount,
    lineTotal,
  }
}

type ShopSalesView = ShopSaleTypeFilter | "CUSTOMERS"

function resolveSalesView(param: string | null, fallback?: ShopSalesView): ShopSalesView {
  const upper = (param || "").toUpperCase()
  if (upper === "ALL" || upper === "RETAIL" || upper === "WHOLESALE" || upper === "CUSTOMERS") {
    return upper
  }
  return fallback || "ALL"
}

function resolveCustomerBalanceFilter(param: string | null): ShopBalancePartyFilter {
  const upper = (param || "").toUpperCase()
  if (upper === "OWED" || upper === "SETTLED") return upper
  return "ALL"
}

export default function ShopSalesPage({ initialView }: { initialView?: ShopSalesView } = {}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { data: bundle, workspaceId, isLoading, isError, error, canRetry, canWriteShop, isRetailCounterOnly, refetch, invalidateShop } =
    useShopWorkspaceBundle()
  const deleteRecordMutation = useDeleteShopRecord(workspaceId)

  const activeView = resolveSalesView(searchParams.get("view"), initialView)
  const customerBalanceFilter = resolveCustomerBalanceFilter(searchParams.get("filter"))
  const setCustomerBalanceFilter = (nextFilter: ShopBalancePartyFilter) => {
    const next = new URLSearchParams(searchParams)
    if (nextFilter === "ALL") {
      next.delete("filter")
    } else {
      next.set("filter", nextFilter.toLowerCase())
    }
    setSearchParams(next)
  }
  const setActiveView = (nextView: ShopSalesView) => {
    if (nextView === "CUSTOMERS") {
      navigate("/shop/resell-dealers")
      return
    }
    if (pathname !== "/shop/sales") {
      navigate(nextView === "ALL" ? "/shop/sales" : `/shop/sales?view=${nextView}`)
      return
    }
    const next = new URLSearchParams()
    if (nextView !== "ALL") next.set("view", nextView)
    setSearchParams(next)
  }

  // Create / Edit Sale Form
  const [editingSale, setEditingSale] = useState<ShopSale | null>(null)
  const [saleType, setSaleType] = useState<ShopSaleType>("RETAIL")
  const [saleDate, setSaleDate] = useState(() => getShopLocalDate())
  const [invoiceNumber, setInvoiceNumber] = useState("")
  const [invoiceNumberTouched, setInvoiceNumberTouched] = useState(false)
  const [editingInvoiceNo, setEditingInvoiceNo] = useState(false)
  const [expandedLineNotes, setExpandedLineNotes] = useState<Record<string, boolean>>({})
  const [showOrderNote, setShowOrderNote] = useState(false)
  const [showPaymentMoreOptions, setShowPaymentMoreOptions] = useState(false)
  const [customerId, setCustomerId] = useState("")
  const [walkInPhone, setWalkInPhone] = useState("")
  const [lines, setLines] = useState<DraftLine[]>(() => [createBlankInvoiceLine()])
  const [activeLineKey, setActiveLineKey] = useState<string>("")
  const [amountPaid, setAmountPaid] = useState("0")
  const [paymentMethod, setPaymentMethod] = useState("CASH")
  const [notes, setNotes] = useState("")
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [reprintInvoice, setReprintInvoice] = useState<ShopInvoicePreviewModel | null>(null)
  const [mobileInvoiceTab, setMobileInvoiceTab] = useState<"BUILD" | "PREVIEW">("BUILD")
  const [tabletPreviewOpen, setTabletPreviewOpen] = useState(false)
  const [openPickerKey, setOpenPickerKey] = useState<string | null>(null)
  const weightInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const pendingWeightFocusRafRef = useRef<number | null>(null)
  const cancelPendingWeightFocus = () => {
    if (pendingWeightFocusRafRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(pendingWeightFocusRafRef.current)
      pendingWeightFocusRafRef.current = null
    }
  }
  const saleSubmitKeyRef = useRef(createShopIdempotencyKey())
  const paySubmitKeyRef = useRef(createShopIdempotencyKey())
  const payAmountInputRef = useRef<HTMLInputElement | null>(null)
  const [appliedSaleProductPrefill, setAppliedSaleProductPrefill] = useState("")
  const [appliedNavPrefill, setAppliedNavPrefill] = useState("")

  useEffect(() => cancelPendingWeightFocus, [])

  useEffect(() => {
    if (!reprintInvoice && !tabletPreviewOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setReprintInvoice(null)
        setTabletPreviewOpen(false)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [reprintInvoice, tabletPreviewOpen])

  // Table Search & Filters
  const [customerSearch, setCustomerSearch] = useState("")
  const [customerTypeFilter, setCustomerTypeFilter] = useState<ShopSaleTypeFilter>("ALL")
  const [paymentRecordTypeFilter, setPaymentRecordTypeFilter] = useState<ShopSaleTypeFilter>("ALL")
  const [selectedLedgerCustomerId, setSelectedLedgerCustomerId] = useState<string | null>(null)

  // Add / Edit Shop Customer state
  const [showCustomerForm, setShowCustomerForm] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<ShopCustomer | null>(null)
  const [custName, setCustName] = useState("")
  const [custPhone, setCustPhone] = useState("")
  const [custOpening, setCustOpening] = useState("0")
  const [custNotes, setCustNotes] = useState("")
  const [custBuyerType, setCustBuyerType] = useState<ShopSaleType>("RETAIL")
  const [custSaving, setCustSaving] = useState(false)

  // Customer Payment state (shop_records CUSTOMER_PAYMENT)
  const [payCustomerId, setPayCustomerId] = useState("")
  const [paySaleId, setPaySaleId] = useState("")
  const [payAmount, setPayAmount] = useState("")
  const [payDate, setPayDate] = useState(() => getShopLocalDate())
  const [payMethod, setPayMethod] = useState("CASH")
  const [payNotes, setPayNotes] = useState("")
  const [payError, setPayError] = useState<string | null>(null)
  const [paySaving, setPaySaving] = useState(false)

  // Confirm Dialog state
  const [recordToCancel, setRecordToCancel] = useState<ShopRecord | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [recordToDelete, setRecordToDelete] = useState<ShopRecord | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const inventoryMap = useMemo(() => {
    const m = new Map<string, { qty: number; costPrice: number }>()
    for (const inv of bundle?.inventory || []) {
      m.set(inv.product_id, {
        qty: Number(inv.quantity_on_hand),
        costPrice: Number(inv.cost_price),
      })
    }
    return m
  }, [bundle?.inventory])

  const productMap = useMemo(() => {
    const m = new Map<string, NonNullable<typeof bundle>["products"][number]>()
    for (const p of bundle?.products || []) m.set(p.id, p)
    return m
  }, [bundle?.products])

  const suggestedInvoiceNumber = useMemo(
    () => suggestShopInvoiceNumber(saleDate, bundle?.sales || []),
    [saleDate, bundle?.sales]
  )
  const effectiveInvoiceNumber = invoiceNumberTouched ? invoiceNumber : suggestedInvoiceNumber

  const queryProductId = searchParams.get("product") || ""
  if (bundle && queryProductId && appliedSaleProductPrefill !== queryProductId) {
    setAppliedSaleProductPrefill(queryProductId)
    const prod = productMap.get(queryProductId)
    if (prod) {
      const inv = inventoryMap.get(queryProductId)
      const defPrice = getDefaultSellingRate(prod, saleType, inv?.costPrice ?? prod.buying_cost ?? 0)
      const normUnit = normalizePurchaseUnitLabel(prod.unit)
      const nextWeightUnit: "g" | "Kg" = normUnit === "g" ? "g" : "Kg"
      const firstCalc = computeSaleLineFromQuantity({
        displayedQty: 1,
        displayUnit: isShopWeightUnit(normUnit) ? nextWeightUnit : normUnit,
        catalogUnit: normUnit,
        sellingRate: defPrice,
      })
      const targetKey = makeDraftKey()
      setActiveLineKey(targetKey)
      setLines([
        {
          key: targetKey,
          productId: prod.id,
          entryMode: "weight",
          weightUnit: nextWeightUnit,
          unitManuallyLocked: false,
          rawWeightInput: "1",
          rawAmountInput: defPrice > 0 ? firstCalc.lineTotal.toFixed(2) : "0",
          sellingPrice: String(defPrice),
          discountAmount: "0",
          unitCost: inv?.costPrice ?? prod.buying_cost ?? 0,
          isCustomPrice: false,
          notes: "",
        },
      ])
    }
  }

  const queryModeParam = (searchParams.get("mode") || "").toUpperCase()
  const queryCustomerParam = searchParams.get("customer") || ""
  const navPrefillKey = queryModeParam || queryCustomerParam ? `${queryModeParam}:${queryCustomerParam}` : ""
  if (bundle && navPrefillKey && appliedNavPrefill !== navPrefillKey) {
    setAppliedNavPrefill(navPrefillKey)
    if (queryModeParam === "WHOLESALE" || queryModeParam === "RETAIL") {
      setSaleType(queryModeParam)
      setLines((prev) =>
        prev.map((line) => {
          if (!line.productId) {
            return {
              ...line,
              weightUnit: queryModeParam === "RETAIL" ? "g" : "Kg",
              rawWeightInput: queryModeParam === "RETAIL" ? "" : "1",
            }
          }
          if (line.isCustomPrice) return line
          const prod = productMap.get(line.productId)
          const inv = inventoryMap.get(line.productId)
          const nextPrice = getDefaultSellingRate(prod, queryModeParam, inv?.costPrice ?? prod?.buying_cost ?? 0)
          return {
            ...line,
            sellingPrice: String(nextPrice),
          }
        })
      )
    }
    if (queryCustomerParam) {
      setCustomerId(queryCustomerParam)
    }
  }

  const handleSaleTypeChange = (nextType: ShopSaleType) => {
    cancelPendingWeightFocus()
    setSaleType(nextType)
    const targetDefaultUnit: "g" | "Kg" = nextType === "RETAIL" ? "g" : "Kg"
    setLines((prev) =>
      prev.map((line) => {
        if (!line.productId) {
          return {
            ...line,
            weightUnit: targetDefaultUnit,
            rawWeightInput: nextType === "RETAIL" ? "" : "1",
            rawAmountInput: "0",
          }
        }
        const prod = productMap.get(line.productId)
        const inv = inventoryMap.get(line.productId)
        const nextPrice = line.isCustomPrice
          ? Number(line.sellingPrice || 0)
          : getDefaultSellingRate(prod, nextType, inv?.costPrice ?? prod?.buying_cost ?? 0)
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)
        const isWeight = isShopWeightUnit(normUnit)

        if (line.entryMode === "amount") {
          const trimmedAmt = line.rawAmountInput.trim()
          const parsedAmt = trimmedAmt === "" || trimmedAmt === "." ? 0 : Number(line.rawAmountInput)
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0 || nextPrice <= 0) {
            return {
              ...line,
              sellingPrice: line.isCustomPrice ? line.sellingPrice : String(nextPrice),
              weightUnit: isWeight ? targetDefaultUnit : line.weightUnit,
              rawWeightInput: trimmedAmt === "0" ? "0" : "",
            }
          }
          const rev = computeSaleLineFromAmount({
            targetAmount: parsedAmt,
            catalogUnit: normUnit,
            sellingRate: nextPrice,
            preferredWeightUnit: line.unitManuallyLocked ? line.weightUnit : undefined,
          })
          return {
            ...line,
            sellingPrice: line.isCustomPrice ? line.sellingPrice : String(nextPrice),
            weightUnit: isWeight ? (rev.displayUnit === "g" ? "g" : "Kg") : line.weightUnit,
            rawWeightInput: rev.baseQuantity > 0 ? String(rev.displayQuantity) : "",
          }
        }

        const trimmedQty = line.rawWeightInput.trim()
        const parsedQty = trimmedQty === "" || trimmedQty === "." ? 0 : Number(line.rawWeightInput)
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
          return {
            ...line,
            sellingPrice: line.isCustomPrice ? line.sellingPrice : String(nextPrice),
            weightUnit: isWeight ? targetDefaultUnit : line.weightUnit,
            rawWeightInput: isWeight && nextType === "WHOLESALE" && trimmedQty === "" ? "1" : line.rawWeightInput,
            rawAmountInput:
              isWeight && nextType === "WHOLESALE" && trimmedQty === "" && nextPrice > 0
                ? computeSaleLineFromQuantity({
                    displayedQty: 1,
                    displayUnit: "Kg",
                    catalogUnit: normUnit,
                    sellingRate: nextPrice,
                  }).lineTotal.toFixed(2)
                : trimmedQty === "0"
                  ? "0"
                  : "",
          }
        }

        let nextDisplayUnit: string = isWeight ? line.weightUnit : normUnit
        let nextDisplayQty = parsedQty
        let nextRawWeight = line.rawWeightInput
        if (isWeight && !line.unitManuallyLocked && line.weightUnit !== targetDefaultUnit) {
          nextDisplayUnit = targetDefaultUnit
          nextDisplayQty = convertShopWeightUnit(parsedQty, line.weightUnit, targetDefaultUnit)
          nextRawWeight = String(nextDisplayQty)
        }

        const calc = computeSaleLineFromQuantity({
          displayedQty: nextDisplayQty,
          displayUnit: nextDisplayUnit,
          catalogUnit: normUnit,
          sellingRate: nextPrice,
        })
        return {
          ...line,
          sellingPrice: line.isCustomPrice ? line.sellingPrice : String(nextPrice),
          weightUnit: isWeight ? (nextDisplayUnit === "g" ? "g" : "Kg") : line.weightUnit,
          rawWeightInput: nextRawWeight,
          rawAmountInput: calc.lineTotal.toFixed(2),
        }
      })
    )
  }

  const handleProductChange = (key: string, productId: string) => {
    const prod = productMap.get(productId)
    const inv = inventoryMap.get(productId)
    const defPrice = prod ? getDefaultSellingRate(prod, saleType, inv?.costPrice ?? prod.buying_cost ?? 0) : 0
    const normUnit = normalizePurchaseUnitLabel(prod?.unit)
    const isWeight = isShopWeightUnit(normUnit)
    const nextWeightUnit: "g" | "Kg" =
      isWeight ? (saleType === "RETAIL" ? "g" : "Kg") : normUnit === "g" ? "g" : "Kg"
    setOpenPickerKey(null)
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        const nextQty = isWeight && saleType === "RETAIL" ? "" : "1"
        const parsedQty = Number(nextQty || 0)
        const calc = computeSaleLineFromQuantity({
          displayedQty: Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 0,
          displayUnit: isWeight ? nextWeightUnit : normUnit,
          catalogUnit: normUnit,
          sellingRate: defPrice,
        })
        return {
          ...l,
          productId,
          entryMode: "weight",
          weightUnit: nextWeightUnit,
          unitManuallyLocked: false,
          rawWeightInput: nextQty,
          rawAmountInput: parsedQty > 0 && defPrice > 0 ? calc.lineTotal.toFixed(2) : "",
          sellingPrice: String(defPrice),
          unitCost: inv?.costPrice ?? prod?.buying_cost ?? 0,
          isCustomPrice: false,
        }
      })
    )
    cancelPendingWeightFocus()
    pendingWeightFocusRafRef.current = requestAnimationFrame(() => {
      pendingWeightFocusRafRef.current = null
      const activeTag = typeof document !== "undefined" ? document.activeElement?.tagName : undefined
      if (activeTag === "INPUT" || activeTag === "SELECT" || activeTag === "TEXTAREA") return
      weightInputRefs.current[key]?.focus?.()
    })
  }

  const handleWeightFocus = (key: string) => {
    cancelPendingWeightFocus()
    setActiveLineKey(key)
  }

  const handleAmountFocus = (key: string) => {
    cancelPendingWeightFocus()
    setActiveLineKey(key)
  }

  const handleWeightInputChange = (key: string, rawQty: string) => {
    cancelPendingWeightFocus()
    const cleanQty = sanitizeCounterInput(rawQty, 6)
    const trimmed = cleanQty.trim()
    const parsedQty = trimmed === "" || trimmed === "." ? 0 : Number(cleanQty)
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        const prod = l.productId ? productMap.get(l.productId) : undefined
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)
        const isWeight = isShopWeightUnit(normUnit)
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
          return {
            ...l,
            entryMode: "weight",
            unitManuallyLocked: false,
            rawWeightInput: cleanQty,
            rawAmountInput: trimmed === "0" ? "0" : "",
          }
        }
        const safeRate = Number(l.sellingPrice || 0)
        const calc = computeSaleLineFromQuantity({
          displayedQty: parsedQty,
          displayUnit: isWeight ? l.weightUnit : normUnit,
          catalogUnit: normUnit,
          sellingRate: Number.isFinite(safeRate) && safeRate >= 0 ? safeRate : 0,
        })
        return {
          ...l,
          entryMode: "weight",
          unitManuallyLocked: false,
          rawWeightInput: cleanQty,
          rawAmountInput: calc.lineTotal.toFixed(2),
        }
      })
    )
  }

  const handleJumpToSaleWithMode = (nextMode: ShopSaleType, targetCustId?: string) => {
    setEditingSale(null)
    handleSaleTypeChange(nextMode)
    if (targetCustId !== undefined) {
      setCustomerId(targetCustId)
    }
    if (nextMode === "WHOLESALE" && targetCustId === undefined && pathname === "/shop/resell-dealers") {
      setCustomerId("")
    }
    const nextParams = new URLSearchParams()
    nextParams.set("mode", nextMode.toLowerCase())
    if (targetCustId) {
      nextParams.set("customer", targetCustId)
    }
    navigate(`/shop/sales?${nextParams.toString()}`)
  }

  const handleResetLineToCatalogPrice = (key: string) => {
    cancelPendingWeightFocus()
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key || !l.productId) return l
        const prod = productMap.get(l.productId)
        const inv = inventoryMap.get(l.productId)
        const defPrice = getDefaultSellingRate(prod, saleType, inv?.costPrice ?? prod?.buying_cost ?? 0)
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)
        const isWeight = isShopWeightUnit(normUnit)
        if (l.entryMode === "amount") {
          const parsedAmt = Number(l.rawAmountInput || 0)
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0 || defPrice <= 0) {
            return { ...l, sellingPrice: String(defPrice), isCustomPrice: false }
          }
          const rev = computeSaleLineFromAmount({
            targetAmount: parsedAmt,
            catalogUnit: normUnit,
            sellingRate: defPrice,
            preferredWeightUnit: l.unitManuallyLocked ? l.weightUnit : undefined,
          })
          return {
            ...l,
            sellingPrice: String(defPrice),
            isCustomPrice: false,
            weightUnit: isWeight ? (rev.displayUnit === "g" ? "g" : "Kg") : l.weightUnit,
            rawWeightInput: rev.baseQuantity > 0 ? String(rev.displayQuantity) : "",
          }
        }
        const parsedQty = Number(l.rawWeightInput || 0)
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
          return { ...l, sellingPrice: String(defPrice), isCustomPrice: false }
        }
        const calc = computeSaleLineFromQuantity({
          displayedQty: parsedQty,
          displayUnit: isWeight ? l.weightUnit : normUnit,
          catalogUnit: normUnit,
          sellingRate: defPrice,
        })
        return {
          ...l,
          sellingPrice: String(defPrice),
          isCustomPrice: false,
          rawAmountInput: calc.lineTotal.toFixed(2),
        }
      })
    )
  }

  const handleToggleWeightUnit = (key: string, nextUnit: "g" | "Kg") => {
    cancelPendingWeightFocus()
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key || l.weightUnit === nextUnit) return l
        const prod = l.productId ? productMap.get(l.productId) : undefined
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)

        if (l.entryMode === "amount") {
          const trimmedAmt = l.rawAmountInput.trim()
          const parsedAmt = trimmedAmt === "" || trimmedAmt === "." ? 0 : Number(l.rawAmountInput)
          const safeRate = Number(l.sellingPrice || 0)
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0 || !Number.isFinite(safeRate) || safeRate <= 0) {
            return {
              ...l,
              weightUnit: nextUnit,
              unitManuallyLocked: true,
            }
          }
          const rev = computeSaleLineFromAmount({
            targetAmount: parsedAmt,
            catalogUnit: normUnit,
            sellingRate: safeRate,
            preferredWeightUnit: nextUnit,
          })
          return {
            ...l,
            weightUnit: nextUnit,
            unitManuallyLocked: true,
            rawWeightInput: rev.baseQuantity > 0 ? String(rev.displayQuantity) : "",
          }
        }

        const trimmed = l.rawWeightInput.trim()
        if (trimmed === "" || trimmed === ".") {
          return {
            ...l,
            weightUnit: nextUnit,
          }
        }
        const currentQty = Number(l.rawWeightInput || 0)
        const converted = convertShopWeightUnit(currentQty, l.weightUnit, nextUnit)
        const safeRate = Number(l.sellingPrice || 0)
        const calc = computeSaleLineFromQuantity({
          displayedQty: converted,
          displayUnit: nextUnit,
          catalogUnit: normUnit,
          sellingRate: Number.isFinite(safeRate) && safeRate >= 0 ? safeRate : 0,
        })
        return {
          ...l,
          weightUnit: nextUnit,
          rawWeightInput: String(converted),
          rawAmountInput: converted > 0 ? calc.lineTotal.toFixed(2) : trimmed === "0" ? "0" : "",
        }
      })
    )
  }

  const handleAmountInputChange = (key: string, rawAmt: string) => {
    cancelPendingWeightFocus()
    const cleanAmt = sanitizeCounterInput(rawAmt, 2)
    const trimmed = cleanAmt.trim()
    const parsedAmt = trimmed === "" || trimmed === "." ? 0 : Number(cleanAmt)
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        const prod = l.productId ? productMap.get(l.productId) : undefined
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)
        const keepUnitLocked = l.entryMode === "amount" && l.unitManuallyLocked
        if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
          return {
            ...l,
            entryMode: "amount",
            unitManuallyLocked: trimmed === "" ? false : keepUnitLocked,
            rawAmountInput: cleanAmt,
            rawWeightInput: trimmed === "0" ? "0" : "",
          }
        }
        const safeRate = Number(l.sellingPrice || 0)
        if (!Number.isFinite(safeRate) || safeRate <= 0) {
          return {
            ...l,
            entryMode: "amount",
            unitManuallyLocked: keepUnitLocked,
            rawAmountInput: cleanAmt,
            rawWeightInput: "",
          }
        }
        const rev = computeSaleLineFromAmount({
          targetAmount: parsedAmt,
          catalogUnit: normUnit,
          sellingRate: safeRate,
          preferredWeightUnit: keepUnitLocked ? l.weightUnit : undefined,
        })
        return {
          ...l,
          entryMode: "amount",
          unitManuallyLocked: keepUnitLocked,
          rawAmountInput: cleanAmt,
          weightUnit: isShopWeightUnit(normUnit) ? (rev.displayUnit === "g" ? "g" : "Kg") : l.weightUnit,
          rawWeightInput: rev.baseQuantity > 0 ? String(rev.displayQuantity) : "",
        }
      })
    )
  }

  const handleRateChange = (key: string, rateStr: string) => {
    cancelPendingWeightFocus()
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        const prod = l.productId ? productMap.get(l.productId) : undefined
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)
        const isWeight = isShopWeightUnit(normUnit)
        const nextRate = Number(rateStr)
        if (!Number.isFinite(nextRate) || nextRate < 0 || rateStr.trim() === "") {
          return {
            ...l,
            sellingPrice: rateStr,
            isCustomPrice: true,
            rawWeightInput: l.entryMode === "amount" ? "" : l.rawWeightInput,
            rawAmountInput: l.entryMode === "weight" && Number(l.rawWeightInput || 0) > 0 ? "0.00" : l.rawAmountInput,
          }
        }
        if (l.entryMode === "amount") {
          const trimmedAmt = l.rawAmountInput.trim()
          const parsedAmt = trimmedAmt === "" || trimmedAmt === "." ? 0 : Number(l.rawAmountInput)
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0 || nextRate <= 0) {
            return {
              ...l,
              sellingPrice: rateStr,
              isCustomPrice: true,
              rawWeightInput: trimmedAmt === "0" ? "0" : "",
            }
          }
          const rev = computeSaleLineFromAmount({
            targetAmount: parsedAmt,
            catalogUnit: normUnit,
            sellingRate: nextRate,
            preferredWeightUnit: l.unitManuallyLocked ? l.weightUnit : undefined,
          })
          return {
            ...l,
            sellingPrice: rateStr,
            isCustomPrice: true,
            weightUnit: isWeight ? (rev.displayUnit === "g" ? "g" : "Kg") : l.weightUnit,
            rawWeightInput: rev.baseQuantity > 0 ? String(rev.displayQuantity) : "",
          }
        }
        const trimmedQty = l.rawWeightInput.trim()
        const parsedQty = trimmedQty === "" || trimmedQty === "." ? 0 : Number(l.rawWeightInput)
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
          return {
            ...l,
            sellingPrice: rateStr,
            isCustomPrice: true,
            rawAmountInput: trimmedQty === "0" ? "0" : "",
          }
        }
        const calc = computeSaleLineFromQuantity({
          displayedQty: parsedQty,
          displayUnit: isWeight ? l.weightUnit : normUnit,
          catalogUnit: normUnit,
          sellingRate: nextRate,
        })
        return {
          ...l,
          sellingPrice: rateStr,
          isCustomPrice: true,
          rawAmountInput: calc.lineTotal.toFixed(2),
        }
      })
    )
  }

  const handleQuickQtyChip = (key: string, qtyVal: number, unitVal?: "g" | "Kg") => {
    cancelPendingWeightFocus()
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        const prod = l.productId ? productMap.get(l.productId) : undefined
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)
        const targetWeightUnit: "g" | "Kg" = unitVal || l.weightUnit
        const safeRate = Number(l.sellingPrice || 0)
        const calc = computeSaleLineFromQuantity({
          displayedQty: qtyVal,
          displayUnit: isShopWeightUnit(normUnit) ? targetWeightUnit : normUnit,
          catalogUnit: normUnit,
          sellingRate: Number.isFinite(safeRate) && safeRate >= 0 ? safeRate : 0,
        })
        return {
          ...l,
          entryMode: "weight",
          unitManuallyLocked: false,
          weightUnit: targetWeightUnit,
          rawWeightInput: String(qtyVal),
          rawAmountInput: calc.lineTotal.toFixed(2),
        }
      })
    )
  }

  const handleQuickAmountChip = (key: string, amountVal: number) => {
    cancelPendingWeightFocus()
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        const prod = l.productId ? productMap.get(l.productId) : undefined
        const normUnit = normalizePurchaseUnitLabel(prod?.unit)
        const safeRate = Number(l.sellingPrice || 0)
        if (!Number.isFinite(safeRate) || safeRate <= 0) {
          return {
            ...l,
            entryMode: "amount",
            unitManuallyLocked: false,
            rawAmountInput: String(amountVal),
            rawWeightInput: "",
          }
        }
        const rev = computeSaleLineFromAmount({
          targetAmount: amountVal,
          catalogUnit: normUnit,
          sellingRate: safeRate,
        })
        return {
          ...l,
          entryMode: "amount",
          unitManuallyLocked: false,
          rawAmountInput: String(amountVal),
          weightUnit: isShopWeightUnit(normUnit) ? (rev.displayUnit === "g" ? "g" : "Kg") : l.weightUnit,
          rawWeightInput: rev.baseQuantity > 0 ? String(rev.displayQuantity) : "",
        }
      })
    )
  }

  const resetForm = () => {
    const fresh = createBlankInvoiceLine()
    setEditingSale(null)
    setSaleDate(getShopLocalDate())
    setInvoiceNumber("")
    setInvoiceNumberTouched(false)
    setCustomerId("")
    setWalkInPhone("")
    setLines([fresh])
    setActiveLineKey(fresh.key)
    setAmountPaid("0")
    setPaymentMethod("CASH")
    setNotes("")
    setFormError(null)
    saleSubmitKeyRef.current = createShopIdempotencyKey()
  }

  const editingOldQtyMap = useMemo(() => {
    const map = new Map<string, number>()
    if (!editingSale) return map
    for (const it of editingSale.items || []) {
      map.set(it.product_id, roundQty((map.get(it.product_id) || 0) + Number(it.quantity || 0)))
    }
    return map
  }, [editingSale])

  const oversellCheck = useMemo(() => {
    const requestedByProduct = new Map<string, number>()
    for (const line of lines) {
      if (!line.productId) continue
      const m = computeDraftLineMetrics(line, productMap, inventoryMap)
      requestedByProduct.set(
        line.productId,
        roundQty((requestedByProduct.get(line.productId) || 0) + m.baseQuantity)
      )
    }
    const messagesByProductId = new Map<string, string>()
    for (const [pid, reqQty] of requestedByProduct.entries()) {
      const avail = roundQty((inventoryMap.get(pid)?.qty || 0) + (editingOldQtyMap.get(pid) || 0))
      if (reqQty > avail) {
        const prod = productMap.get(pid)
        const name = prod?.name || "selected product"
        const unit = prod?.unit || "pcs"
        messagesByProductId.set(
          pid,
          `Insufficient Shop stock for ${name}: available ${formatStockQuantityShort(avail, unit)}, requested ${formatStockQuantityShort(reqQty, unit)}.`
        )
      }
    }
    return {
      requestedByProduct,
      messagesByProductId,
      firstMessage: Array.from(messagesByProductId.values())[0] || null,
    }
  }, [lines, inventoryMap, editingOldQtyMap, productMap])

  const liveCalculation = useMemo(() => {
    try {
      const validLines = lines
        .map((l) => {
          if (!l.productId) return null
          const m = computeDraftLineMetrics(l, productMap, inventoryMap)
          if (!(m.baseQuantity > 0)) return null
          return {
            productId: l.productId,
            quantity: m.baseQuantity,
            unitCost: m.unitCost,
            sellingPrice: m.safeRate,
            discountAmount: m.discountAmount,
            notes: l.notes,
          }
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
      if (!validLines.length) return { error: null, result: null }
      const base = calculateSaleDraftTotals(validLines, Number(amountPaid || 0))
      const totalDiscount = roundINR(validLines.reduce((acc, vl) => acc + (vl.discountAmount || 0), 0))
      const netTotal = roundINR(Math.max(0, base.totalAmount - totalDiscount))
      const paid = Math.min(netTotal, Math.max(0, roundINR(Number(amountPaid || 0))))
      return {
        error: null,
        result: {
          ...base,
          totalAmount: netTotal,
          amountPaid: paid,
          balanceDue: Math.max(0, roundINR(netTotal - paid)),
          totalDiscount,
        },
      }
    } catch (e) {
      return { error: (e as Error).message, result: null }
    }
  }, [lines, amountPaid, inventoryMap, productMap])

  const liveInvoiceModel = useMemo<ShopInvoicePreviewModel>(() => {
    const selectedCustomer = customerId ? bundle?.customers.find((c) => c.id === customerId) : undefined
    const items = lines
      .map((l) => {
        if (!l.productId) return null
        const m = computeDraftLineMetrics(l, productMap, inventoryMap)
        if (!(m.baseQuantity > 0)) return null
        return {
          id: l.key,
          productName: m.prod?.name || "Product",
          baseQuantity: m.baseQuantity,
          catalogUnit: m.normCatalogUnit,
          sellingRate: m.safeRate,
          discountAmount: m.discountAmount,
          lineTotal: m.lineTotal,
          notes: l.notes || null,
        }
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
    const discountTotal = roundINR(items.reduce((acc, it) => acc + Number(it.discountAmount || 0), 0))
    return {
      invoiceNumber: effectiveInvoiceNumber,
      saleDate,
      saleType,
      customerName: selectedCustomer?.name || "Walk-in / Cash Customer",
      customerPhone: walkInPhone.trim() || selectedCustomer?.phone || null,
      paymentMethod,
      amountPaid: Number(amountPaid || 0),
      discountTotal,
      notes: notes.trim() || undefined,
      items,
    }
  }, [
    lines,
    customerId,
    walkInPhone,
    bundle?.customers,
    effectiveInvoiceNumber,
    saleDate,
    saleType,
    paymentMethod,
    amountPaid,
    notes,
    inventoryMap,
    productMap,
  ])

  const balanceStripSummary = useMemo(() => {
    if (!bundle) return null
    return buildShopBalanceStripSummary(bundle)
  }, [bundle])

  const customerClassMap = useMemo(() => {
    if (!bundle) return new Map()
    return classifyShopCustomers(bundle.customers, bundle.sales)
  }, [bundle])

  const salesByIdMap = useMemo(() => {
    const map = new Map<string, ShopSale>()
    for (const s of bundle?.sales || []) map.set(s.id, s)
    return map
  }, [bundle?.sales])

  const customerReceivables = useMemo(() => {
    if (!bundle) return null
    const summary = computeCustomerReceivables(bundle.sales, bundle.customers, bundle.records)
    const sortedRows = [...summary.rows].sort((a, b) => {
      const aUnpaid = a.outstandingBalance > 0 ? 1 : 0
      const bUnpaid = b.outstandingBalance > 0 ? 1 : 0
      if (aUnpaid !== bUnpaid) return bUnpaid - aUnpaid
      if (aUnpaid === 1 && a.outstandingBalance !== b.outstandingBalance) {
        return b.outstandingBalance - a.outstandingBalance
      }
      return a.customerName.localeCompare(b.customerName)
    })

    let wholesaleTypeCount = 0
    let retailTypeCount = 0
    for (const r of sortedRows) {
      const cls = customerClassMap.get(r.customerId)
      if (cls?.hasWholesale) wholesaleTypeCount += 1
      if (cls?.hasRetail) retailTypeCount += 1
    }

    const typeMatchedRows = sortedRows.filter((c) => {
      if (customerTypeFilter === "ALL") return true
      const cls = customerClassMap.get(c.customerId)
      return customerTypeFilter === "WHOLESALE" ? Boolean(cls?.hasWholesale) : Boolean(cls?.hasRetail)
    })

    const owedCount = typeMatchedRows.filter((r) => r.outstandingBalance > 0).length
    const settledCount = typeMatchedRows.length - owedCount
    const q = customerSearch.trim().toLowerCase()
    const filteredRows = typeMatchedRows.filter((c) => {
      if (customerBalanceFilter === "OWED" && c.outstandingBalance <= 0) return false
      if (customerBalanceFilter === "SETTLED" && c.outstandingBalance > 0) return false
      if (q && !`${c.customerName} ${c.phone || ""}`.toLowerCase().includes(q)) return false
      return true
    })
    return {
      ...summary,
      rows: sortedRows,
      counts: {
        all: typeMatchedRows.length,
        owed: owedCount,
        settled: settledCount,
      },
      typeCounts: {
        all: sortedRows.length,
        wholesale: wholesaleTypeCount,
        retail: retailTypeCount,
      },
      filteredRows,
    }
  }, [bundle, customerSearch, customerBalanceFilter, customerTypeFilter, customerClassMap])

  const customerOutstandingById = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of customerReceivables?.rows || []) {
      map.set(r.customerId, r.outstandingBalance)
    }
    return map
  }, [customerReceivables?.rows])

  const saleCustomerDropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    const walkIn: AppDropdownOption<string> = {
      value: "",
      label: "Walk-in / Cash Customer",
      subtitle: "Instant counter billing",
      badges: [{ label: "COUNTER", tone: "neutral" }],
    }
    const items: AppDropdownOption<string>[] = (bundle?.customers || []).map((c) => {
      const due = customerOutstandingById.get(c.id) || 0
      const cls = customerClassMap.get(c.id)
      const badges: AppDropdownOption["badges"] = []
      if (cls?.hasWholesale) badges.push({ label: "WHOLESALE", tone: "indigo" })
      if (cls?.hasRetail) badges.push({ label: "RETAIL", tone: "sky" })
      return {
        value: c.id,
        label: c.name,
        subtitle: c.phone || undefined,
        badges,
        meta: due > 0 ? `Due: ${formatINR(due)}` : "Settled",
        metaTone: due > 0 ? "amber" : "emerald",
        keywords: `${c.phone || ""} ${c.notes || ""}`,
      }
    })
    return [walkIn, ...items]
  }, [bundle?.customers, customerOutstandingById, customerClassMap])

  const receiveCustomerDropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    return (bundle?.customers || []).map((c) => {
      const due = customerOutstandingById.get(c.id) || 0
      const cls = customerClassMap.get(c.id)
      const badges: AppDropdownOption["badges"] = []
      if (cls?.hasWholesale) badges.push({ label: "WHOLESALE", tone: "indigo" })
      if (cls?.hasRetail) badges.push({ label: "RETAIL", tone: "sky" })
      return {
        value: c.id,
        label: c.name,
        subtitle: c.phone || undefined,
        badges,
        meta: due > 0 ? `Due: ${formatINR(due)}` : "Settled",
        metaTone: due > 0 ? "amber" : "emerald",
        keywords: `${c.phone || ""} ${c.notes || ""}`,
      }
    })
  }, [bundle?.customers, customerOutstandingById, customerClassMap])

  const editingSaleLinkedPaid = useMemo(() => {
    if (!editingSale || !customerReceivables) return 0
    return customerReceivables.linkedPaymentBySaleId.get(editingSale.id) || 0
  }, [editingSale, customerReceivables])

  const customerPaymentRecords = useMemo(() => {
    if (!bundle) return []
    return bundle.records.filter((r) => r.record_type === "CUSTOMER_PAYMENT")
  }, [bundle])

  const customerPaymentRecordSummary = useMemo(() => {
    let wholesaleCount = 0
    let retailCount = 0
    const enriched: Array<{ record: ShopRecord; resolvedType: ShopSaleType }> = []
    for (const rec of customerPaymentRecords) {
      const resolvedType = resolveShopCustomerPaymentSaleType(rec, salesByIdMap, customerClassMap)
      if (resolvedType === "WHOLESALE") wholesaleCount += 1
      else retailCount += 1
      enriched.push({ record: rec, resolvedType })
    }
    const filtered = enriched.filter(({ resolvedType }) =>
      paymentRecordTypeFilter === "ALL" ? true : resolvedType === paymentRecordTypeFilter
    )
    return {
      counts: {
        all: enriched.length,
        wholesale: wholesaleCount,
        retail: retailCount,
      },
      filtered,
    }
  }, [customerPaymentRecords, salesByIdMap, customerClassMap, paymentRecordTypeFilter])

  const unpaidSalesForSelectedCustomer = useMemo(() => {
    if (!bundle || !payCustomerId) return []
    return bundle.sales
      .filter((s) => s.status === "COMPLETED" && s.customer_id === payCustomerId)
      .map((s) => {
        const laterPaid = customerReceivables?.linkedPaymentBySaleId.get(s.id) || 0
        const rem = Math.max(
          0,
          roundINR(subtractINR(Number(s.total_amount || 0), roundINR(Number(s.amount_paid || 0) + laterPaid)))
        )
        return { sale: s, remainingDue: rem }
      })
      .filter((entry) => entry.remainingDue > 0)
      .sort((a, b) => a.sale.sale_date.localeCompare(b.sale.sale_date))
  }, [bundle, payCustomerId, customerReceivables])

  const customerTargetDue = useMemo(() => {
    if (!payCustomerId) return 0
    if (paySaleId) {
      return unpaidSalesForSelectedCustomer.find((x) => x.sale.id === paySaleId)?.remainingDue ?? 0
    }
    return Math.max(
      0,
      roundINR(customerReceivables?.rows.find((r) => r.customerId === payCustomerId)?.outstandingBalance || 0)
    )
  }, [payCustomerId, paySaleId, unpaidSalesForSelectedCustomer, customerReceivables])

  const handleSelectCustomerForPayment = (
    targetCustId: string,
    options?: { autoFillDue?: boolean }
  ) => {
    setPayError(null)
    setPayCustomerId(targetCustId)
    const oldestUnpaid = (bundle?.sales || [])
      .filter((s) => s.status === "COMPLETED" && s.customer_id === targetCustId)
      .map((s) => {
        const laterPaid = customerReceivables?.linkedPaymentBySaleId.get(s.id) || 0
        const rem = Math.max(
          0,
          roundINR(subtractINR(Number(s.total_amount || 0), roundINR(Number(s.amount_paid || 0) + laterPaid)))
        )
        return { id: s.id, date: s.sale_date, rem }
      })
      .filter((x) => x.rem > 0)
      .sort((a, b) => a.date.localeCompare(b.date))[0]
    setPaySaleId(oldestUnpaid?.id || "")
    if (oldestUnpaid) {
      setShowPaymentMoreOptions(true)
    }
    const prefillDue = oldestUnpaid
      ? oldestUnpaid.rem
      : Math.max(
          0,
          roundINR(
            customerReceivables?.rows.find((r) => r.customerId === targetCustId)?.outstandingBalance || 0
          )
        )
    setPayAmount(options?.autoFillDue && prefillDue > 0 ? prefillDue.toFixed(2) : "")
    if (payAmountInputRef.current) {
      payAmountInputRef.current.scrollIntoView?.({ behavior: "smooth", block: "center" })
      payAmountInputRef.current.focus()
    } else {
      requestAnimationFrame(() => {
        payAmountInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" })
        payAmountInputRef.current?.focus?.()
      })
    }
  }

  const salesSnapshotFilter: ShopSaleTypeFilter =
    activeView === "RETAIL" || activeView === "WHOLESALE" ? activeView : "ALL"

  const salesSnapshots = useMemo(() => {
    if (!bundle) return null
    return computeShopSalesSnapshots(bundle, salesSnapshotFilter)
  }, [bundle, salesSnapshotFilter])

  const applyToSaleDropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    return [
      { value: "", label: "General Account Settlement", subtitle: "Applies to oldest unpaid buyer balance" },
      ...unpaidSalesForSelectedCustomer.map(({ sale: s, remainingDue: rem }) => ({
        value: s.id,
        label: `${s.sale_date} (${s.sale_type})`,
        badges: [{ label: s.sale_type, tone: (s.sale_type === "WHOLESALE" ? "indigo" : "sky") as "indigo" | "sky" }],
        meta: `Due ${formatINR(rem)}`,
        metaTone: "amber" as const,
      })),
    ]
  }, [unpaidSalesForSelectedCustomer])

  const customerPagination = useShopPagination(customerReceivables?.filteredRows || [], 25)

  const handleSubmitSale = async (e: React.FormEvent, shouldPrint = false) => {
    e.preventDefault()
    if (submitting) return
    setFormError(null)
    if (!workspaceId) {
      setFormError("Active business workspace is required.")
      return
    }

    const parsedItems = lines.map((l) => {
      const m = computeDraftLineMetrics(l, productMap, inventoryMap)
      return {
        product_id: l.productId,
        quantity: m.baseQuantity,
        selling_price: m.safeRate,
        discount_amount: m.discountAmount,
        unit_cost: m.unitCost,
        notes: l.notes,
      }
    })

    if (
      parsedItems.some(
        (it) =>
          !it.product_id ||
          !Number.isFinite(it.quantity) ||
          it.quantity <= 0 ||
          !Number.isFinite(it.selling_price) ||
          it.selling_price < 0 ||
          (it.unit_cost !== undefined && (!Number.isFinite(it.unit_cost) || it.unit_cost < 0))
      )
    ) {
      setFormError("Every line must select a product, positive quantity, and valid selling price.")
      return
    }

    if (oversellCheck.firstMessage) {
      setFormError(oversellCheck.firstMessage)
      return
    }

    if (liveCalculation.error) {
      setFormError(liveCalculation.error)
      return
    }

    const totalAmt = liveCalculation.result?.totalAmount || 0
    const paidNum = roundINR(Number(amountPaid || 0))
    if (!Number.isFinite(paidNum) || paidNum < 0) {
      setFormError("Amount paid must be a valid non-negative number.")
      return
    }
    if (editingSale && roundINR(paidNum + editingSaleLinkedPaid) > roundINR(totalAmt + 0.01)) {
      setFormError(
        `Paid at sale (${formatINR(paidNum)}) + linked customer payments (${formatINR(editingSaleLinkedPaid)}) cannot exceed sale total (${formatINR(totalAmt)}).`
      )
      return
    }

    const effectiveBalance = Math.max(0, roundINR(totalAmt - paidNum - editingSaleLinkedPaid))
    if (effectiveBalance > 0 && !customerId) {
      setFormError("Select a Shop customer for partial or credit sales.")
      return
    }

    const savedSnapshot: ShopInvoicePreviewModel = {
      ...liveInvoiceModel,
      amountPaid: editingSale ? roundINR(paidNum + editingSaleLinkedPaid) : paidNum,
    }

    setSubmitting(true)
    try {
      await saveShopSale({
        workspace_id: workspaceId,
        sale_id: editingSale?.id || null,
        sale_type: saleType,
        customer_id: customerId || null,
        customer_phone: walkInPhone.trim() || null,
        sale_date: saleDate,
        amount_paid: paidNum,
        payment_method: paymentMethod,
        notes: encodeShopSaleInvoiceNotes(effectiveInvoiceNumber, notes),
        idempotency_key: editingSale ? undefined : saleSubmitKeyRef.current,
        items: parsedItems,
      })
      resetForm()
      setTabletPreviewOpen(false)
      setMobileInvoiceTab("BUILD")
      invalidateShop()
      if (shouldPrint) {
        setReprintInvoice(savedSnapshot)
        requestAnimationFrame(() => triggerShopInvoicePrint("shop-reprint-invoice-sheet"))
      }
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const handleSaveCustomer = async (e: React.SyntheticEvent) => {
    e.preventDefault()
    if (custSaving || !custName.trim()) return
    const openingNum = Number(custOpening || 0)
    if (!Number.isFinite(openingNum)) {
      setFormError("Opening balance must be a valid number.")
      return
    }
    setCustSaving(true)
    setFormError(null)
    const effectiveNotes =
      custNotes.trim() || (custBuyerType === "WHOLESALE" ? "Wholesale Resell Dealer" : "")
    try {
      if (editingCustomer) {
        await updateShopCustomer(editingCustomer.id, workspaceId, {
          name: custName,
          phone: custPhone || null,
          opening_balance: Number(custOpening || 0),
          notes: effectiveNotes || null,
        })
      } else {
        const created = await createShopCustomer({
          workspace_id: workspaceId,
          name: custName,
          phone: custPhone,
          opening_balance: Number(custOpening || 0),
          notes: effectiveNotes,
        })
        setCustomerId(created.id)
      }
      setEditingCustomer(null)
      setCustName("")
      setCustPhone("")
      setCustOpening("0")
      setCustNotes("")
      setShowCustomerForm(false)
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setCustSaving(false)
    }
  }

  const handleRecordCustomerPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (paySaving) return
    setPayError(null)
    if (!payCustomerId) {
      setPayError("Please select a customer.")
      return
    }
    const amt = Number(payAmount)
    if (!Number.isFinite(amt) || amt <= 0) {
      setPayError("Payment amount must be greater than zero.")
      return
    }
    if (paySaleId && amt > roundINR(customerTargetDue + 0.01)) {
      setPayError(
        `Payment amount cannot exceed remaining due on selected sale (${formatINR(customerTargetDue)}).`
      )
      return
    }
    if (!paySaleId && customerTargetDue > 0 && amt > roundINR(customerTargetDue + 0.01)) {
      setPayError(
        `Payment amount cannot exceed customer's total outstanding due (${formatINR(customerTargetDue)}).`
      )
      return
    }
    setPaySaving(true)
    try {
      await createShopRecord({
        workspace_id: workspaceId,
        record_type: "CUSTOMER_PAYMENT",
        record_date: payDate,
        customer_id: payCustomerId,
        sale_id: paySaleId || null,
        amount: amt,
        payment_method: payMethod,
        notes: payNotes,
        idempotency_key: paySubmitKeyRef.current,
      })
      paySubmitKeyRef.current = createShopIdempotencyKey()
      setPayAmount("")
      setPayNotes("")
      setPaySaleId("")
      invalidateShop()
    } catch (err) {
      setPayError((err as Error).message)
    } finally {
      setPaySaving(false)
    }
  }

  const handleConfirmCancel = async () => {
    setCancelling(true)
    try {
      if (recordToCancel) {
        await cancelShopRecord(workspaceId, recordToCancel.id)
        setRecordToCancel(null)
      }
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
      setRecordToCancel(null)
    } finally {
      setCancelling(false)
    }
  }

  const handleConfirmDelete = async () => {
    setDeleteError(null)
    try {
      if (recordToDelete) {
        await deleteRecordMutation.mutateAsync(recordToDelete.id)
        setRecordToDelete(null)
      }
    } catch (err) {
      setDeleteError((err as Error).message)
      setRecordToDelete(null)
    }
  }

  if (isLoading) {
    return (
      <PageContainer>
        <LoadingState message="Loading unified Shop Sales..." />
      </PageContainer>
    )
  }

  if (isError || !bundle) {
    return (
      <PageContainer>
        <ShopErrorState
          title="Unable to Load Shop Sales"
          error={error}
          capability="Unified Multi-Product Shop Sales (Retail & Wholesale) & Customer Receivables"
          onRetry={canRetry ? () => refetch() : undefined}
        />
      </PageContainer>
    )
  }

  const selectedCustomerObj = selectedLedgerCustomerId
    ? bundle.customers.find((c) => c.id === selectedLedgerCustomerId)
    : null
  const selectedCustomerSales = selectedLedgerCustomerId
    ? bundle.sales.filter((s) => s.customer_id === selectedLedgerCustomerId)
    : []
  const selectedCustomerPays = selectedLedgerCustomerId
    ? customerPaymentRecords.filter((p) => p.customer_id === selectedLedgerCustomerId)
    : []

  const draftItemCount = liveInvoiceModel.items.length
  const draftGrandTotal = liveCalculation.result?.totalAmount || 0
  const draftBalanceDue = Math.max(
    0,
    roundINR(draftGrandTotal - Number(amountPaid || 0) - editingSaleLinkedPaid)
  )

  const activeCsvFilter: ShopSaleTypeFilter =
    activeView === "RETAIL" || activeView === "WHOLESALE" ? activeView : "ALL"
  const activeCsvFileSlug =
    activeCsvFilter === "WHOLESALE"
      ? "shop-sales-wholesale"
      : activeCsvFilter === "RETAIL"
        ? "shop-sales-retail"
        : "shop-sales-all"

  const customerFormCard = showCustomerForm && (
    <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-[#172B4D]">
          {editingCustomer
            ? `Edit ${custBuyerType === "WHOLESALE" ? "Resell Dealer" : "Customer"}`
            : custBuyerType === "WHOLESALE"
              ? "Add Wholesale Resell Dealer"
              : "Add Shop Customer"}
        </span>
        <div
          className="inline-flex rounded-lg border border-[#D9E0E8] bg-white p-0.5"
          role="group"
          aria-label="New Buyer Classification"
        >
          {(
            [
              { id: "RETAIL", label: "Retail Customer" },
              { id: "WHOLESALE", label: "Wholesale Resell Dealer" },
            ] as const
          ).map((bt) => (
            <button
              key={bt.id}
              type="button"
              aria-pressed={custBuyerType === bt.id}
              onClick={() => setCustBuyerType(bt.id)}
              className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                custBuyerType === bt.id
                  ? bt.id === "WHOLESALE"
                    ? "bg-indigo-600 text-white"
                    : "bg-[#2563EB] text-white"
                  : "text-[#52627A] hover:text-[#172B4D]"
              }`}
            >
              {bt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="new-cust-name" className="block text-[11px] font-semibold text-[#172B4D] mb-1">
            {editingCustomer ? "Edit Customer Name" : "New Customer Name"}
          </label>
          <input
            id="new-cust-name"
            type="text"
            value={custName}
            onChange={(e) => setCustName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                void handleSaveCustomer(e)
              }
            }}
            className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
            placeholder={custBuyerType === "WHOLESALE" ? "Dealer / business name" : "Customer full name"}
          />
        </div>
        <div>
          <label htmlFor="new-cust-phone" className="block text-[11px] font-semibold text-[#172B4D] mb-1">
            Phone
          </label>
          <input
            id="new-cust-phone"
            type="text"
            value={custPhone}
            onChange={(e) => setCustPhone(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                void handleSaveCustomer(e)
              }
            }}
            className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
            placeholder="Optional"
          />
        </div>
        <div>
          <label htmlFor="new-cust-open" className="block text-[11px] font-semibold text-[#172B4D] mb-1">
            Opening Balance (₹)
          </label>
          <input
            id="new-cust-open"
            type="number"
            step="0.01"
            value={custOpening}
            onChange={(e) => setCustOpening(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                void handleSaveCustomer(e)
              }
            }}
            className="w-28 px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white font-mono"
          />
        </div>
        <div>
          <label htmlFor="new-cust-notes" className="block text-[11px] font-semibold text-[#172B4D] mb-1">
            Notes
          </label>
          <input
            id="new-cust-notes"
            type="text"
            value={custNotes}
            onChange={(e) => setCustNotes(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                void handleSaveCustomer(e)
              }
            }}
            className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
          />
        </div>
        <button
          type="button"
          disabled={custSaving || !custName.trim()}
          onClick={handleSaveCustomer}
          className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          {custSaving ? "Saving..." : editingCustomer ? "Update Customer" : "Save Customer"}
        </button>
        <button
          type="button"
          onClick={() => {
            setEditingCustomer(null)
            setShowCustomerForm(false)
          }}
          className="px-2.5 py-1.5 rounded-lg border border-[#D9E0E8] bg-white text-xs cursor-pointer"
        >
          Close
        </button>
      </div>
    </div>
  )

  return (
    <PageContainer className="space-y-4 sm:space-y-5 overflow-x-hidden">
      <PageHeader
        title={
          activeView === "CUSTOMERS"
            ? "Resell Dealers"
            : isRetailCounterOnly
              ? "Daily Retail Sales"
              : "Shop Sales"
        }
        description={
          activeView === "CUSTOMERS"
            ? "Buyers, balances, and payments."
            : undefined
        }
        actions={
          !isRetailCounterOnly ? (
          <div className="flex flex-wrap items-center gap-2">
            {activeView === "CUSTOMERS" && (
              <button
                type="button"
                onClick={() => handleJumpToSaleWithMode("WHOLESALE")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer shadow-xs"
              >
                + New Wholesale Sale
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                downloadCSV(
                  activeCsvFileSlug,
                  buildShopReportCSV("SHOP_SALES", bundle, { saleTypeFilter: activeCsvFilter }),
                  getShopLocalDate()
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Sales CSV
            </button>
          </div>
          ) : undefined
        }
      />

      {!isRetailCounterOnly && <ShopSubNav />}

      {activeView !== "CUSTOMERS" && isRetailCounterOnly && (
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-white border border-[#D9E0E8] rounded-2xl p-3 shadow-2xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#66758A]">
              Today&apos;s Retail Bills
            </div>
            <div className="text-xl font-black text-[#172B4D] font-mono mt-0.5">
              {(bundle?.sales || []).filter((s) => s.status === "COMPLETED" && s.sale_type === "RETAIL" && s.sale_date === getShopLocalDate()).length}
            </div>
          </div>
          <div className="bg-white border border-blue-200 rounded-2xl p-3 shadow-2xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
              Today&apos;s Counter Sales
            </div>
            <div className="text-xl font-black text-[#2563EB] font-mono mt-0.5">
              {formatINR(
                (bundle?.sales || [])
                  .filter((s) => s.status === "COMPLETED" && s.sale_type === "RETAIL" && s.sale_date === getShopLocalDate())
                  .reduce((acc, s) => acc + Number(s.total_amount || 0), 0)
              )}
            </div>
          </div>
        </div>
      )}

      {activeView !== "CUSTOMERS" && !isRetailCounterOnly && salesSnapshots && (
        <ShopSalesSummaryStrip
          snapshots={salesSnapshots}
          saleTypeFilter={salesSnapshotFilter}
          customerOutstanding={balanceStripSummary?.theyOweTotal}
          unpaidBuyersCount={balanceStripSummary?.unpaidBuyersCount || 0}
          onClickOutstanding={() => setActiveView("CUSTOMERS")}
          hideProfit
        />
      )}

      {activeView === "CUSTOMERS" && balanceStripSummary && (
        <ShopBalanceSummaryCards
          summary={balanceStripSummary}
          context="RESELL_DEALERS"
          activeFilter={customerBalanceFilter}
          onClickIOwe={() => navigate("/shop/buying-dealers?filter=owed")}
          onClickTheyOwe={() =>
            setCustomerBalanceFilter(customerBalanceFilter === "OWED" ? "ALL" : "OWED")
          }
          onClickContextCard={() =>
            setCustomerBalanceFilter(customerBalanceFilter === "SETTLED" ? "ALL" : "SETTLED")
          }
        />
      )}

      {activeView !== "CUSTOMERS" && (
        <>
      {/* Mobile 2-Tab View Switcher (< 768px) */}
      <div
        className="md:hidden grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1 border border-[#D9E0E8]"
        role="tablist"
        aria-label="Mobile invoice view"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileInvoiceTab === "BUILD"}
          onClick={() => setMobileInvoiceTab("BUILD")}
          className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            mobileInvoiceTab === "BUILD"
              ? "bg-[#2563EB] text-white shadow-xs"
              : "text-[#52627A] hover:text-[#172B4D]"
          }`}
        >
          1. Build Bill ({draftItemCount})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileInvoiceTab === "PREVIEW"}
          onClick={() => setMobileInvoiceTab("PREVIEW")}
          className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold tabular-nums transition-colors cursor-pointer ${
            mobileInvoiceTab === "PREVIEW"
              ? "bg-[#172B4D] text-white shadow-xs"
              : "text-[#52627A] hover:text-[#172B4D]"
          }`}
        >
          2. Invoice Preview ({formatINR(draftGrandTotal)})
        </button>
      </div>

      {/* FAST COUNTER MULTI-ITEM SALES INVOICE + LIVE PREVIEW */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,1fr)] gap-5 items-start">
        <div className={mobileInvoiceTab === "BUILD" ? "block min-w-0 space-y-3" : "hidden md:block min-w-0 space-y-3"}>
          <SectionCard
            headerClassName="py-3 px-4 sm:px-5"
            contentClassName="p-4 sm:p-4"
            title={
              <span className="inline-flex items-center gap-2 flex-wrap">
                <span>{editingSale ? "Edit Sales Invoice" : "New Sales Invoice"}</span>
                {editingInvoiceNo ? (
                  <input
                    id="shop-invoice-no"
                    aria-label="Invoice #"
                    type="text"
                    value={effectiveInvoiceNumber}
                    autoFocus
                    onBlur={() => setEditingInvoiceNo(false)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "Escape") setEditingInvoiceNo(false)
                    }}
                    onChange={(e) => {
                      setInvoiceNumber(e.target.value)
                      setInvoiceNumberTouched(true)
                    }}
                    className="w-40 px-2 py-0.5 text-xs font-mono font-semibold border border-blue-300 rounded-lg bg-white"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingInvoiceNo(true)}
                    title="Click to edit invoice number"
                    className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-blue-50 border border-slate-200 hover:border-blue-200 text-[11px] font-mono font-semibold text-[#52627A] hover:text-[#2563EB] cursor-pointer"
                  >
                    #{effectiveInvoiceNumber}
                  </button>
                )}
              </span>
            }
            action={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTabletPreviewOpen(true)}
                  className="hidden md:inline-flex xl:hidden items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[#2563EB] text-xs font-bold cursor-pointer tabular-nums"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Preview Invoice ({draftItemCount} {draftItemCount === 1 ? "item" : "items"} • {formatINR(draftGrandTotal)})
                </button>
                {editingSale && (
                  <button type="button" onClick={resetForm} className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer">
                    Cancel Edit
                  </button>
                )}
              </div>
            }
          >
          <form onSubmit={(e) => handleSubmitSale(e, false)} className="space-y-3">
            {/* Bold 2-Card Color-Coded Retail vs Wholesale Mode Switcher */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="group" aria-label="Invoice Sale Mode">
              <button
                type="button"
                aria-pressed={saleType === "RETAIL"}
                onClick={() => handleSaleTypeChange("RETAIL")}
                className={`text-left rounded-2xl border p-3 transition-all cursor-pointer ${
                  saleType === "RETAIL"
                    ? "border-[#2563EB] ring-2 ring-blue-100 bg-gradient-to-br from-blue-50/90 to-white shadow-2xs"
                    : "border-[#D9E0E8] bg-white hover:border-blue-200 hover:bg-slate-50/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-extrabold ${saleType === "RETAIL" ? "text-[#2563EB]" : "text-[#172B4D]"}`}>
                    Retail Counter Sale
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                      saleType === "RETAIL"
                        ? "bg-[#2563EB] text-white border-[#2563EB]"
                        : "bg-slate-100 text-[#52627A] border-slate-200"
                    }`}
                  >
                    Retail
                  </span>
                </div>
                <p className="text-[11px] text-[#52627A] mt-1">
                  Walk-in customers • Retail prices • Fast grams/₹
                </p>
              </button>

              {!isRetailCounterOnly && (
              <button
                type="button"
                aria-pressed={saleType === "WHOLESALE"}
                onClick={() => handleSaleTypeChange("WHOLESALE")}
                className={`text-left rounded-2xl border p-3 transition-all cursor-pointer ${
                  saleType === "WHOLESALE"
                    ? "border-indigo-600 ring-2 ring-indigo-100 bg-gradient-to-br from-indigo-50/90 to-white shadow-2xs"
                    : "border-[#D9E0E8] bg-white hover:border-indigo-200 hover:bg-slate-50/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-extrabold ${saleType === "WHOLESALE" ? "text-indigo-700" : "text-[#172B4D]"}`}>
                    Wholesale Dealer Sale
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                      saleType === "WHOLESALE"
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-100 text-[#52627A] border-slate-200"
                    }`}
                  >
                    Wholesale
                  </span>
                </div>
                <p className="text-[11px] text-[#52627A] mt-1">
                  Resell dealers • Wholesale prices • Bulk &amp; credit
                </p>
              </button>
              )}
            </div>

            {bundle.products.length === 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                No products found in this workspace catalog yet. Record a purchase or add Shop inventory first.
              </div>
            )}
            {formError && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                {formError}
              </div>
            )}

            {/* Compact Header: Date, Customer / Resell Dealer, WhatsApp / Phone */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-3">
                <label htmlFor="shop-sale-date" className="block text-xs font-semibold text-[#172B4D] mb-1">
                  Date
                </label>
                <input
                  id="shop-sale-date"
                  type="date"
                  value={saleDate}
                  onChange={(e) => setSaleDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                  required
                />
              </div>

              <div className="sm:col-span-5">
                <div className="flex items-center justify-between gap-2 mb-1 whitespace-nowrap">
                  <label htmlFor="shop-sale-customer" className="text-xs font-semibold text-[#172B4D]">
                    {saleType === "WHOLESALE" ? "Resell Dealer / Buyer" : "Customer / Buyer"}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCustomer(null)
                      setCustName("")
                      setCustPhone("")
                      setCustOpening("0")
                      setCustNotes("")
                      setCustBuyerType(saleType === "WHOLESALE" ? "WHOLESALE" : "RETAIL")
                      setShowCustomerForm((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold hover:underline cursor-pointer shrink-0 ${
                      saleType === "WHOLESALE" ? "text-indigo-700" : "text-[#2563EB]"
                    }`}
                  >
                    <UserPlus className="w-3 h-3" />
                    {saleType === "WHOLESALE" ? "Add Resell Dealer" : "Add Customer"}
                  </button>
                </div>
                <AppDropdown<string>
                  id="shop-sale-customer"
                  variant="entity"
                  ariaLabel={saleType === "WHOLESALE" ? "Resell Dealer / Buyer" : "Customer / Buyer"}
                  mobileTitle={saleType === "WHOLESALE" ? "Select Resell Dealer" : "Select Customer"}
                  placeholder="Walk-in / Cash Customer"
                  searchPlaceholder="Search name or phone..."
                  options={saleCustomerDropdownOptions}
                  value={customerId}
                  onValueChange={(nextId) => {
                    setCustomerId(nextId)
                    const found = bundle.customers.find((c) => c.id === nextId)
                    setWalkInPhone(found?.phone || "")
                  }}
                  clearable
                  clearValue=""
                  onClear={() => {
                    setCustomerId("")
                    setWalkInPhone("")
                  }}
                  footerAction={{
                    label: saleType === "WHOLESALE" ? "+ Add Resell Dealer" : "+ Add Customer",
                    icon: <UserPlus className="w-3.5 h-3.5" />,
                    onClick: () => {
                      setEditingCustomer(null)
                      setCustName("")
                      setCustPhone("")
                      setCustOpening("0")
                      setCustNotes("")
                      setCustBuyerType(saleType === "WHOLESALE" ? "WHOLESALE" : "RETAIL")
                      setShowCustomerForm(true)
                    },
                  }}
                />
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="shop-sale-phone" className="block text-xs font-semibold text-[#172B4D] mb-1">
                  WhatsApp / Phone (Optional)
                </label>
                <input
                  id="shop-sale-phone"
                  type="tel"
                  inputMode="numeric"
                  placeholder="e.g. 9876543210"
                  value={walkInPhone}
                  onChange={(e) => setWalkInPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#D9E0E8] rounded-xl bg-white"
                />
              </div>
            </div>

            {customerFormCard}

            {/* Fast Counter Multi-Item Rows */}
            <div className="space-y-2.5">
              {lines.map((line, idx) => {
                const m = computeDraftLineMetrics(line, productMap, inventoryMap)
                const availQty = (m.inv?.qty ?? 0) + (line.productId ? editingOldQtyMap.get(line.productId) || 0 : 0)
                const oversellError = line.productId ? oversellCheck.messagesByProductId.get(line.productId) : undefined
                const isRowActive = activeLineKey ? activeLineKey === line.key : idx === 0

                return (
                  <div
                    key={line.key}
                    onClick={() => setActiveLineKey(line.key)}
                    className={`rounded-xl border p-3 transition-colors space-y-2.5 ${
                      oversellError
                        ? "border-rose-300 bg-rose-50/35"
                        : isRowActive
                          ? "border-blue-300 bg-blue-50/15"
                          : "border-[#D9E0E8] bg-white"
                    }`}
                  >
                    {/* Row 1: Searchable Product Picker OR Selected Product Card */}
                    {line.productId && m.prod ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <ShopProductImage
                              name={m.prod.name}
                              imageUrl={m.prod.image_url}
                              category={m.prod.category}
                              className="w-10 h-10 rounded-lg border border-[#E2E8F0] shrink-0"
                              fallbackClassName="w-8 h-8"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-bold uppercase text-[#66758A]">
                                  Item #{idx + 1}
                                </span>
                                <span className="text-xs font-extrabold text-[#172B4D] truncate">
                                  {m.prod.name}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums border ${
                                    oversellError || availQty <= 0
                                      ? "bg-rose-50 border-rose-200 text-rose-700"
                                      : "bg-emerald-50 border-emerald-200 text-emerald-800"
                                  }`}
                                >
                                  In Stock: {formatStockQuantityShort(availQty, m.normCatalogUnit)}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    line.entryMode === "amount"
                                      ? "bg-blue-50 text-[#2563EB] border border-blue-200"
                                      : "bg-slate-100 text-[#52627A]"
                                  }`}
                                >
                                  {line.entryMode === "amount" ? "Entering by ₹" : "Entering by Weight"}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            <div
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 ${
                                saleType === "WHOLESALE"
                                  ? "border-indigo-200 bg-indigo-50/80"
                                  : "border-blue-200 bg-blue-50/80"
                              }`}
                            >
                              <label
                                htmlFor={`sale-rate-${line.key}`}
                                className={`text-[10px] font-bold whitespace-nowrap ${
                                  saleType === "WHOLESALE" ? "text-indigo-700" : "text-[#2563EB]"
                                }`}
                              >
                                {saleType === "WHOLESALE" ? "Wholesale" : "Retail"} Rate ₹/{m.normCatalogUnit}
                              </label>
                              <input
                                id={`sale-rate-${line.key}`}
                                type="number"
                                step="any"
                                min="0"
                                aria-label={`Selling rate line ${idx + 1}`}
                                value={line.sellingPrice}
                                onFocus={() => setActiveLineKey(line.key)}
                                onChange={(e) => handleRateChange(line.key, e.target.value)}
                                className="w-20 min-h-[36px] xl:min-h-0 px-2 py-1 text-right text-xs font-mono tabular-nums font-bold border border-[#D9E0E8] rounded-md bg-white"
                                required
                              />
                            </div>
                            {line.isCustomPrice &&
                              Number(line.sellingPrice || 0) !==
                                getDefaultSellingRate(
                                  m.prod,
                                  saleType,
                                  m.inv?.costPrice ?? m.prod.buying_cost ?? 0
                                ) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleResetLineToCatalogPrice(line.key)
                                  }}
                                  className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[10px] font-semibold text-[#52627A] cursor-pointer"
                                >
                                  Reset to {saleType === "WHOLESALE" ? "Wholesale" : "Retail"} ₹
                                  {getDefaultSellingRate(m.prod, saleType, m.inv?.costPrice ?? m.prod.buying_cost ?? 0)}
                                </button>
                              )}
                            <button
                              type="button"
                              aria-label={`Change product line ${idx + 1}`}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation()
                                setOpenPickerKey((cur) => (cur === line.key ? null : line.key))
                              }}
                              className="min-h-[38px] xl:min-h-0 px-2.5 py-1 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-50 text-[11px] font-semibold text-[#2563EB] cursor-pointer"
                            >
                              Change
                            </button>
                            {lines.length > 1 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setLines((prev) => {
                                    const remaining = prev.filter((l) => l.key !== line.key)
                                    if (activeLineKey === line.key) {
                                      setActiveLineKey(remaining[0]?.key || "")
                                    }
                                    return remaining
                                  })
                                  if (openPickerKey === line.key) setOpenPickerKey(null)
                                }}
                                aria-label="Remove line"
                                className="min-h-[38px] xl:min-h-0 p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        {openPickerKey === line.key && (
                          <ShopProductPicker
                            lineIndex={idx}
                            products={bundle.products}
                            inventoryMap={inventoryMap}
                            saleType={saleType}
                            selectedProductId={line.productId}
                            editingBonusQtyByProduct={editingOldQtyMap}
                            open={true}
                            hideTrigger={true}
                            onOpenChange={(nextOpen) => setOpenPickerKey(nextOpen ? line.key : null)}
                            onSelectProduct={(pid) => handleProductChange(line.key, pid)}
                            onNavigateBuyStock={(pid) => navigate(`/shop/purchases?product=${pid}`)}
                          />
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[#52627A]">Item #{idx + 1}</span>
                          {lines.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setLines((prev) => {
                                  const remaining = prev.filter((l) => l.key !== line.key)
                                  if (activeLineKey === line.key) {
                                    setActiveLineKey(remaining[0]?.key || "")
                                  }
                                  return remaining
                                })
                                if (openPickerKey === line.key) setOpenPickerKey(null)
                              }}
                              aria-label="Remove line"
                              className="p-1 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        <ShopProductPicker
                          lineIndex={idx}
                          products={bundle.products}
                          inventoryMap={inventoryMap}
                          saleType={saleType}
                          selectedProductId={line.productId}
                          editingBonusQtyByProduct={editingOldQtyMap}
                          open={openPickerKey === line.key}
                          onOpenChange={(nextOpen) => setOpenPickerKey(nextOpen ? line.key : null)}
                          onSelectProduct={(pid) => handleProductChange(line.key, pid)}
                          onNavigateBuyStock={(pid) => navigate(`/shop/purchases?product=${pid}`)}
                        />
                      </div>
                    )}

                    {/* Row 2: Two-Way Weight (g/Kg) / Quantity ⇄ Amount (₹) + Notes */}
                    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(140px,0.8fr)] gap-2.5 items-start">
                      {/* Quantity / Weight Input + Unit Toggle */}
                      <div>
                        <div className="flex items-center justify-between gap-1.5 mb-1">
                          <label htmlFor={`sale-qty-${line.key}`} className="text-[11px] font-semibold text-[#52627A]">
                            {m.isWeight ? "Weight" : "Quantity"}
                          </label>
                          {line.entryMode === "amount" && m.isWeight && m.qtyInGrams !== null && m.qtyInGrams > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] font-extrabold tabular-nums">
                              Give:{" "}
                              {m.qtyInKg !== null && m.qtyInKg >= 1
                                ? `${formatQuantityDisplay(m.qtyInKg)} Kg`
                                : `${formatScaleGramsDisplay(m.qtyInGrams)} g`}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            ref={(el) => {
                              weightInputRefs.current[line.key] = el
                            }}
                            id={`sale-qty-${line.key}`}
                            type="text"
                            inputMode="decimal"
                            aria-label={`Quantity line ${idx + 1}`}
                            placeholder={m.isWeight ? (line.weightUnit === "g" ? "e.g. 250" : "e.g. 1") : "1"}
                            value={line.rawWeightInput}
                            onFocus={() => handleWeightFocus(line.key)}
                            onChange={(e) => handleWeightInputChange(line.key, e.target.value)}
                            className="w-full min-w-0 min-h-[44px] xl:min-h-0 px-2.5 py-1.5 text-right text-sm xl:text-xs font-mono tabular-nums font-bold border border-[#D9E0E8] rounded-lg bg-white"
                            required
                          />
                          {m.isWeight ? (
                            <div
                              className="inline-flex rounded-lg border border-[#D9E0E8] bg-slate-50 p-0.5 shrink-0"
                              role="group"
                              aria-label={`Weight unit line ${idx + 1}`}
                            >
                              {(["g", "Kg"] as const).map((u) => {
                                const unitActive = line.weightUnit === u
                                return (
                                  <button
                                    key={u}
                                    type="button"
                                    aria-pressed={unitActive}
                                    onClick={() => handleToggleWeightUnit(line.key, u)}
                                    className={`min-h-[40px] xl:min-h-0 px-2.5 xl:px-2 py-1 rounded-md text-xs xl:text-[11px] font-bold cursor-pointer transition-colors ${
                                      unitActive
                                        ? "bg-[#172B4D] text-white"
                                        : "text-[#52627A] hover:text-[#172B4D]"
                                    }`}
                                  >
                                    {u}
                                  </button>
                                )
                              })}
                            </div>
                          ) : (
                            <span className="min-h-[44px] xl:min-h-0 inline-flex items-center px-2.5 py-1.5 rounded-lg bg-slate-100 border border-[#D9E0E8] text-[11px] font-semibold text-[#52627A] shrink-0">
                              {m.normCatalogUnit}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Two-Way Swap Symbol */}
                      <div className="hidden md:flex items-center justify-center pt-7 text-sm font-bold text-[#2563EB]">
                        <span aria-hidden="true">⇄</span>
                      </div>

                      {/* Editable Amount (₹) */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label htmlFor={`sale-amt-${line.key}`} className="text-[11px] font-semibold text-[#52627A]">
                            Line Amount (₹)
                          </label>
                          {line.entryMode === "amount" && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[#2563EB] text-[10px] font-bold">
                              Entered by ₹
                            </span>
                          )}
                        </div>
                        <input
                          id={`sale-amt-${line.key}`}
                          type="text"
                          inputMode="decimal"
                          aria-label={`Amount (₹) line ${idx + 1}`}
                          value={line.rawAmountInput}
                          onFocus={() => handleAmountFocus(line.key)}
                          onChange={(e) => handleAmountInputChange(line.key, e.target.value)}
                          className={`w-full min-h-[44px] xl:min-h-0 px-2.5 py-1.5 text-right text-sm xl:text-xs font-mono tabular-nums font-bold border rounded-lg bg-white ${
                            line.entryMode === "amount" ? "border-blue-400 ring-1 ring-blue-200" : "border-[#D9E0E8]"
                          }`}
                        />
                        <div className="mt-1.5 flex items-center justify-between gap-1.5 flex-wrap">
                          <div className="flex items-center gap-1">
                            <label htmlFor={`sale-disc-${line.key}`} className="text-[10px] font-semibold text-amber-700">
                              Discount (₹)
                            </label>
                            <input
                              id={`sale-disc-${line.key}`}
                              type="text"
                              inputMode="decimal"
                              aria-label={`Discount (₹) line ${idx + 1}`}
                              value={line.discountAmount}
                              onChange={(e) => {
                                const cleaned = sanitizeDecimalInput(e.target.value, 2)
                                setLines((prev) =>
                                  prev.map((l) => (l.key === line.key ? { ...l, discountAmount: cleaned } : l))
                                )
                              }}
                              className="w-16 px-1.5 py-0.5 text-right text-[11px] font-mono border border-amber-200 rounded bg-amber-50/40 text-amber-900"
                            />
                            {[0, 4, 10].map((dVal) => (
                              <button
                                key={dVal}
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.key === line.key ? { ...l, discountAmount: String(dVal) } : l
                                    )
                                  )
                                }
                                className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-amber-100 text-[10px] font-mono font-semibold text-[#52627A] hover:text-amber-800 cursor-pointer"
                              >
                                ₹{dVal}
                              </button>
                            ))}
                          </div>
                          {m.discountAmount > 0 && (
                            <span className="text-[10px] font-mono font-bold text-emerald-700">
                              {`Net: ${formatINR(m.lineTotal)}`}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Optional Line Notes (collapsed behind + Note toggle) */}
                      <div className="flex flex-col justify-end">
                        {expandedLineNotes[line.key] || line.notes ? (
                          <>
                            <label htmlFor={`sale-note-${line.key}`} className="block text-[11px] font-semibold text-[#52627A] mb-1">
                              Line Note
                            </label>
                            <input
                              id={`sale-note-${line.key}`}
                              type="text"
                              aria-label={`Notes line ${idx + 1}`}
                              placeholder="Optional note"
                              value={line.notes}
                              onFocus={() => setActiveLineKey(line.key)}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l) => (l.key === line.key ? { ...l, notes: e.target.value } : l))
                                )
                              }
                              className="w-full min-h-[44px] xl:min-h-0 px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
                            />
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLineNotes((prev) => ({ ...prev, [line.key]: true }))
                            }
                            className="self-start text-[11px] font-semibold text-[#52627A] hover:text-[#2563EB] py-1.5 cursor-pointer"
                          >
                            + Note
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Oversell Inline Alert */}
                    {oversellError && (
                      <div className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                        {oversellError}
                      </div>
                    )}

                    {/* 1-Tap Quick Chips on Active Row (Retail Counter vs Wholesale Bulk) */}
                    {isRowActive && (
                      <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto sm:flex-wrap pb-0.5 text-[11px]">
                        <span className="font-semibold text-[#52627A] shrink-0">Quick Qty:</span>
                        {m.isWeight
                          ? (
                              saleType === "WHOLESALE"
                                ? [
                                    { label: "1Kg", qty: 1, unit: "Kg" as const },
                                    { label: "2Kg", qty: 2, unit: "Kg" as const },
                                    { label: "5Kg", qty: 5, unit: "Kg" as const },
                                    { label: "10Kg", qty: 10, unit: "Kg" as const },
                                  ]
                                : [
                                    { label: "100g", qty: 100, unit: "g" as const },
                                    { label: "250g", qty: 250, unit: "g" as const },
                                    { label: "500g", qty: 500, unit: "g" as const },
                                    { label: "1Kg", qty: 1, unit: "Kg" as const },
                                  ]
                            ).map((chip) => (
                              <button
                                key={chip.label}
                                type="button"
                                onClick={() => handleQuickQtyChip(line.key, chip.qty, chip.unit)}
                                className="shrink-0 min-h-[36px] xl:min-h-0 px-2.5 py-1 xl:px-2 xl:py-0.5 rounded-full border border-[#D9E0E8] bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-[#172B4D] font-mono font-semibold cursor-pointer"
                              >
                                {chip.label}
                              </button>
                            ))
                          : (saleType === "WHOLESALE" ? [1, 5, 10, 25] : [1, 2, 5, 10]).map((q) => (
                              <button
                                key={q}
                                type="button"
                                onClick={() => handleQuickQtyChip(line.key, q)}
                                className="shrink-0 min-h-[36px] xl:min-h-0 px-2.5 py-1 xl:px-2 xl:py-0.5 rounded-full border border-[#D9E0E8] bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-[#172B4D] font-mono font-semibold cursor-pointer"
                              >
                                {q}
                              </button>
                            ))}

                        <span className="text-[#CBD5E1] shrink-0 mx-0.5">|</span>
                        <span className="font-semibold text-[#52627A] shrink-0">Quick ₹:</span>
                        {(
                          saleType === "WHOLESALE"
                            ? [500, 1000, 2000, 5000]
                            : m.isWeight
                              ? [50, 100, 200, 500]
                              : [100, 200, 500]
                        ).map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => handleQuickAmountChip(line.key, amt)}
                            className="shrink-0 min-h-[36px] xl:min-h-0 px-2.5 py-1 xl:px-2 xl:py-0.5 rounded-full border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-800 font-mono font-semibold cursor-pointer"
                          >
                            ₹{amt.toLocaleString("en-IN")}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}

              <button
                type="button"
                onClick={() => {
                  const fresh = createBlankInvoiceLine()
                  setLines((prev) => [...prev, fresh])
                  setActiveLineKey(fresh.key)
                }}
                className="w-full py-2 px-3 rounded-xl border border-dashed border-[#CBD5E1] bg-slate-50/70 hover:bg-blue-50/60 hover:border-blue-300 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#2563EB] cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> Add Another Item to Invoice
              </button>
            </div>

            {/* Payment Footer & Actions */}
            <div className="pt-3 border-t border-[#D9E0E8] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="sale-paid" className="text-xs font-semibold text-[#172B4D]">
                      Paid Now (₹)
                    </label>
                    <div className="flex items-center gap-2">
                      {liveCalculation.result && (
                        <button
                          type="button"
                          onClick={() =>
                            setAmountPaid(
                              String(Math.max(0, roundINR((liveCalculation.result?.totalAmount || 0) - editingSaleLinkedPaid)))
                            )
                          }
                          className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                        >
                          Full Paid
                        </button>
                      )}
                      {saleType === "WHOLESALE" && (
                        <button
                          type="button"
                          onClick={() => {
                            setAmountPaid("0")
                            setPaymentMethod("CREDIT")
                          }}
                          className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                        >
                          On Credit (₹0)
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    id="sale-paid"
                    type="number"
                    step="0.01"
                    min="0"
                    value={amountPaid}
                    onChange={(e) => setAmountPaid(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#D9E0E8] rounded-xl bg-white"
                  />
                  {editingSaleLinkedPaid > 0 && (
                    <div className="text-[10px] text-emerald-700 mt-0.5">
                      Later customer payments already recorded: {formatINR(editingSaleLinkedPaid)}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="sale-method" className="block text-xs font-semibold text-[#172B4D] mb-1">
                    Payment Method
                  </label>
                  <AppDropdown<string>
                    id="sale-method"
                    variant="simple"
                    density="compact"
                    ariaLabel="Payment Method"
                    options={SALE_PAYMENT_METHOD_OPTIONS}
                    value={paymentMethod}
                    onValueChange={(val) => setPaymentMethod(val)}
                    minMenuWidth={180}
                  />
                </div>
              </div>

              {showOrderNote || notes ? (
                <div>
                  <label htmlFor="sale-notes" className="block text-xs font-semibold text-[#172B4D] mb-1">
                    Order Notes
                  </label>
                  <input
                    id="sale-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional order notes..."
                    className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowOrderNote(true)}
                  className="text-[11px] font-semibold text-[#52627A] hover:text-[#2563EB] cursor-pointer"
                >
                  + Add order note
                </button>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-[#D9E0E8]">
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div>
                    <span className="text-[#66758A] font-medium block text-[10px] uppercase">Grand Total</span>
                    <span className="font-mono font-black text-base text-[#172B4D]">
                      {formatINR(liveCalculation.result?.totalAmount || 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#66758A] font-medium block text-[10px] uppercase">Balance Due</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`font-mono font-bold text-sm ${
                          draftBalanceDue > 0 ? "text-amber-700" : "text-emerald-700"
                        }`}
                      >
                        {formatINR(draftBalanceDue)}
                      </span>
                      {saleType === "WHOLESALE" && draftBalanceDue > 0 && (
                        <span className="text-[10px] font-semibold text-amber-700">(Added to Dealer Due)</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className={`min-h-[44px] xl:min-h-0 py-2.5 px-4 rounded-xl text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs ${
                      saleType === "WHOLESALE"
                        ? "bg-indigo-600 hover:bg-indigo-700"
                        : "bg-[#2563EB] hover:bg-[#1D4ED8]"
                    }`}
                  >
                    {submitting
                      ? "Saving..."
                      : editingSale
                        ? saleType === "WHOLESALE"
                          ? "Update Wholesale Bill"
                          : "Update Retail Bill"
                        : saleType === "WHOLESALE"
                          ? "Save Wholesale Bill"
                          : "Save Retail Bill"}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={(e) => handleSubmitSale(e, true)}
                    className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 py-2.5 px-4 rounded-xl bg-[#172B4D] hover:bg-[#0F1F38] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Save &amp; Print
                  </button>
                </div>
              </div>
            </div>
          </form>
        </SectionCard>

          {/* Sticky Mobile Bottom Action Bar (< 768px) */}
          <div
            aria-label="Mobile sticky checkout bar"
            className="md:hidden sticky bottom-2 z-20 rounded-2xl border border-[#CBD5E1] bg-white/95 backdrop-blur-xs shadow-lg p-3 flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase text-[#66758A]">Grand Total</div>
              <div className="text-sm font-black font-mono tabular-nums text-[#172B4D] truncate">
                {formatINR(draftGrandTotal)}
              </div>
              <div className={`text-[10px] font-mono tabular-nums font-semibold ${draftBalanceDue > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                Due: {formatINR(draftBalanceDue)}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={(e) => handleSubmitSale(e, false)}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-white text-xs font-bold cursor-pointer disabled:opacity-50 ${
                  saleType === "WHOLESALE"
                    ? "bg-indigo-600 hover:bg-indigo-700"
                    : "bg-[#2563EB] hover:bg-[#1D4ED8]"
                }`}
              >
                {submitting ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={(e) => handleSubmitSale(e, true)}
                className="min-h-[44px] inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#172B4D] hover:bg-[#0F1F38] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                Save + Print
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT PANEL: Live Customer Invoice Preview (Desktop always visible; Mobile visible when tab=PREVIEW) */}
        <div className={mobileInvoiceTab === "PREVIEW" ? "block min-w-0 xl:sticky xl:top-4" : "hidden xl:block min-w-0 xl:sticky xl:top-4"}>
          <ShopSalesInvoicePreview
            invoice={liveInvoiceModel}
            printTargetId="shop-live-invoice-sheet"
          />
        </div>
      </div>

        </>
      )}

      {activeView === "CUSTOMERS" && (
        <div className="space-y-4">
          {customerFormCard}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start min-w-0">
            <div className="lg:col-span-2 space-y-4 min-w-0">
              <SectionCard className="min-w-0">
                <div className="flex flex-col gap-3 min-w-0 pb-4 mb-4 border-b border-[#D9E0E8]">
                  <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <h3 className="text-base sm:text-lg font-bold text-[#172B4D] leading-snug">
                        Resell Dealers &amp; Customer Receivables
                      </h3>
                      <p className="text-xs text-[#52627A]">
                        Wholesale resell buyers &amp; Shop customers with receivables and sales history
                      </p>
                    </div>
                    {canWriteShop && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCustomer(null)
                          setCustName("")
                          setCustPhone("")
                          setCustOpening("0")
                          setCustNotes("")
                          setCustBuyerType("WHOLESALE")
                          setShowCustomerForm((v) => !v)
                        }}
                        className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-semibold cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5 shrink-0" /> + Add Dealer
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[11px] font-semibold text-[#52627A] whitespace-nowrap">Type:</span>
                        <div
                          className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-50 p-0.5 overflow-x-auto max-w-full"
                          role="group"
                          aria-label="Filter Resell Dealers by Type"
                        >
                          {(
                            [
                              { id: "ALL", label: `All (${customerReceivables?.typeCounts.all ?? 0})` },
                              { id: "WHOLESALE", label: `Wholesale (${customerReceivables?.typeCounts.wholesale ?? 0})` },
                              { id: "RETAIL", label: `Retail (${customerReceivables?.typeCounts.retail ?? 0})` },
                            ] as Array<{ id: ShopSaleTypeFilter; label: string }>
                          ).map((pill) => {
                            const active = customerTypeFilter === pill.id
                            return (
                              <button
                                key={pill.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setCustomerTypeFilter(pill.id)}
                                className={`whitespace-nowrap px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                                  active
                                    ? pill.id === "WHOLESALE"
                                      ? "bg-indigo-600 text-white"
                                      : pill.id === "RETAIL"
                                        ? "bg-[#0284C7] text-white"
                                        : "bg-[#172B4D] text-white"
                                    : "text-[#52627A] hover:text-[#172B4D]"
                                }`}
                              >
                                {pill.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      <div className="hidden sm:block h-5 w-px bg-slate-200 shrink-0" aria-hidden="true" />

                      <div
                        className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-50 p-0.5 overflow-x-auto max-w-full"
                        role="group"
                        aria-label="Filter Resell Dealers by Balance"
                      >
                        {(
                          [
                            { id: "ALL", label: `All (${customerReceivables?.counts.all ?? 0})` },
                            { id: "OWED", label: `Owes Me (${customerReceivables?.counts.owed ?? 0})` },
                            { id: "SETTLED", label: `Settled (${customerReceivables?.counts.settled ?? 0})` },
                          ] as Array<{ id: ShopBalancePartyFilter; label: string }>
                        ).map((pill) => {
                          const active = customerBalanceFilter === pill.id
                          return (
                            <button
                              key={pill.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setCustomerBalanceFilter(pill.id)}
                              className={`whitespace-nowrap px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                                active
                                  ? pill.id === "OWED"
                                    ? "bg-amber-600 text-white"
                                    : pill.id === "SETTLED"
                                      ? "bg-emerald-600 text-white"
                                      : "bg-[#172B4D] text-white"
                                  : "text-[#52627A] hover:text-[#172B4D]"
                              }`}
                            >
                              {pill.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="w-full sm:w-auto sm:min-w-[200px] lg:w-56">
                      <input
                        type="search"
                        aria-label="Search resell dealers"
                        placeholder="Search resell dealers..."
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                      />
                    </div>
                  </div>
                </div>
                {customerPagination.pageItems.length === 0 ? (
                  <p className="text-xs text-[#66758A]">No matching buyers found.</p>
                ) : (
                  <div className="overflow-x-hidden md:overflow-x-auto">
                    <table className="w-full text-xs block md:table">
                      <thead className="hidden md:table-header-group bg-slate-50 text-[#66758A] font-semibold">
                        <tr>
                          <th className="text-left px-3 py-2">Customer</th>
                          <th className="text-right px-3 py-2">Billed</th>
                          <th className="text-right px-3 py-2">Paid Total</th>
                          <th className="text-right px-3 py-2">Outstanding</th>
                          <th className="text-right px-3 py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="block md:table-row-group space-y-2.5 md:space-y-0 md:divide-y md:divide-slate-100">
                        {customerPagination.pageItems.map((c) => {
                          const rawCust = bundle.customers.find((x) => x.id === c.customerId)
                          const cls = customerClassMap.get(c.customerId)
                          return (
                            <tr
                              key={c.customerId}
                              className="block md:table-row rounded-xl border border-[#D9E0E8] md:border-0 p-3 md:p-0 bg-white hover:bg-slate-50/70"
                            >
                              <td className="block md:table-cell py-1 md:px-3 md:py-2 font-semibold">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedLedgerCustomerId(c.customerId)}
                                    className="text-left font-bold text-[#172B4D] hover:text-[#2563EB] hover:underline cursor-pointer"
                                  >
                                    {c.customerName}
                                  </button>
                                  {cls?.hasWholesale && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-bold uppercase">
                                      WHOLESALE
                                    </span>
                                  )}
                                  {cls?.hasRetail && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-[10px] font-bold uppercase">
                                      RETAIL
                                    </span>
                                  )}
                                </div>
                                {c.phone && <div className="text-[10px] font-normal text-[#66758A] mt-0.5">{c.phone}</div>}
                                {c.openingBalance !== 0 && (
                                  <div className="text-[10px] font-normal text-[#66758A] mt-0.5 font-mono">
                                    Opening: {formatINR(c.openingBalance)}
                                  </div>
                                )}
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2 md:text-right font-mono">
                                <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Billed</span>
                                <span>{formatINR(c.totalSales)}</span>
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2 md:text-right font-mono">
                                <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Paid Total</span>
                                <span>{formatINR(c.paidAtSale + c.laterPayments)}</span>
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-1 md:px-3 md:py-2 md:text-right whitespace-nowrap">
                                <span className="md:hidden text-[10px] font-semibold uppercase text-[#66758A]">Outstanding</span>
                                {c.outstandingBalance > 0 ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold font-mono">
                                    Owes Me {formatINR(c.outstandingBalance)}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold">
                                    ✓ Settled
                                  </span>
                                )}
                              </td>
                              <td className="flex flex-wrap items-center justify-end gap-2 md:table-cell pt-2 md:pt-2 md:px-3 md:py-2 md:text-right border-t border-slate-100 md:border-0 mt-1 md:mt-0 whitespace-nowrap">
                                <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedLedgerCustomerId(c.customerId)}
                                    className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                                  >
                                    Ledger
                                  </button>
                                  {c.outstandingBalance > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleSelectCustomerForPayment(c.customerId, { autoFillDue: true })
                                      }
                                      className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      Collect Due
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSelectCustomerForPayment(c.customerId)}
                                      className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                                    >
                                      Pay
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleJumpToSaleWithMode("WHOLESALE", c.customerId)}
                                    className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                                  >
                                    + Wholesale
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleJumpToSaleWithMode("RETAIL", c.customerId)}
                                    className="text-[11px] font-semibold text-sky-700 hover:underline cursor-pointer"
                                  >
                                    + Retail
                                  </button>
                                  {rawCust && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingCustomer(rawCust)
                                        setCustName(rawCust.name)
                                        setCustPhone(rawCust.phone || "")
                                        setCustOpening(String(rawCust.opening_balance || 0))
                                        setCustNotes(rawCust.notes || "")
                                        setCustBuyerType(cls?.primaryType || "RETAIL")
                                        setShowCustomerForm(true)
                                        requestAnimationFrame(() => {
                                          const input = document.getElementById("new-cust-name") as HTMLInputElement | null
                                          input?.scrollIntoView?.({ behavior: "smooth", block: "center" })
                                          input?.focus?.()
                                        })
                                      }}
                                      className="text-[11px] font-semibold text-slate-600 hover:underline cursor-pointer"
                                    >
                                      Edit
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    <ShopPaginationBar
                      page={customerPagination.page}
                      totalPages={customerPagination.totalPages}
                      totalItems={customerPagination.totalItems}
                      onPageChange={customerPagination.setPage}
                    />
                  </div>
                )}
              </SectionCard>

              <SectionCard
                className="min-w-0"
                title={`Customer Payment Records (${customerPaymentRecordSummary.filtered.length})`}
                description="Collections linked to Wholesale and Retail invoices or general buyer settlements"
                action={
                  <div
                    className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-50 p-0.5 overflow-x-auto max-w-full"
                    role="group"
                    aria-label="Filter Customer Payment Records by Type"
                  >
                    {(
                      [
                        { id: "ALL", label: `All (${customerPaymentRecordSummary.counts.all})` },
                        { id: "WHOLESALE", label: `Wholesale (${customerPaymentRecordSummary.counts.wholesale})` },
                        { id: "RETAIL", label: `Retail (${customerPaymentRecordSummary.counts.retail})` },
                      ] as Array<{ id: ShopSaleTypeFilter; label: string }>
                    ).map((pill) => {
                      const active = paymentRecordTypeFilter === pill.id
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setPaymentRecordTypeFilter(pill.id)}
                          className={`whitespace-nowrap px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                            active
                              ? pill.id === "WHOLESALE"
                                ? "bg-indigo-600 text-white"
                                : pill.id === "RETAIL"
                                  ? "bg-[#0284C7] text-white"
                                  : "bg-[#172B4D] text-white"
                              : "text-[#52627A] hover:text-[#172B4D]"
                          }`}
                        >
                          {pill.label}
                        </button>
                      )
                    })}
                  </div>
                }
              >
                <ShopInlineActionError message={deleteError} onDismiss={() => setDeleteError(null)} />
                {customerPaymentRecordSummary.filtered.length === 0 ? (
                  <p className="text-xs text-[#66758A]">No matching customer payment records found.</p>
                ) : (
                  <div className="overflow-x-hidden md:overflow-x-auto">
                    <table className="w-full text-xs block md:table">
                      <thead className="hidden md:table-header-group bg-slate-50 text-[#66758A] font-semibold">
                        <tr>
                          <th className="text-left px-3 py-2">Date</th>
                          <th className="text-left px-3 py-2">Buyer / Type</th>
                          <th className="text-left px-3 py-2">Applied To</th>
                          <th className="text-left px-3 py-2">Method</th>
                          <th className="text-right px-3 py-2">Amount</th>
                          <th className="text-center px-3 py-2">Status</th>
                          <th className="text-right px-3 py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="block md:table-row-group space-y-2 md:space-y-0 md:divide-y md:divide-slate-100">
                        {customerPaymentRecordSummary.filtered.map(({ record: rec, resolvedType }) => {
                          const linkedSale = rec.sale_id ? salesByIdMap.get(rec.sale_id) : undefined
                          const buyerName =
                            rec.customer?.name ||
                            (rec.customer_id
                              ? bundle.customers.find((c) => c.id === rec.customer_id)?.name
                              : undefined) ||
                            "Buyer"
                          return (
                            <tr
                              key={rec.id}
                              className={`block md:table-row rounded-xl border border-[#D9E0E8] md:border-0 p-3 md:p-0 ${
                                rec.status === "CANCELLED" ? "opacity-65 bg-slate-50" : "bg-white hover:bg-slate-50/70"
                              }`}
                            >
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2 font-mono whitespace-nowrap">
                                <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Date</span>
                                <span>{rec.record_date}</span>
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2 font-semibold">
                                <span className="md:hidden text-[10px] font-semibold uppercase text-[#66758A]">Buyer</span>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span>{buyerName}</span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                      resolvedType === "WHOLESALE"
                                        ? "bg-indigo-50 border-indigo-200 text-indigo-700"
                                        : "bg-sky-50 border-sky-200 text-sky-700"
                                    }`}
                                  >
                                    {resolvedType}
                                  </span>
                                </div>
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2 text-[#52627A]">
                                <span className="md:hidden text-[10px] font-semibold uppercase text-[#66758A]">Applied To</span>
                                <span>
                                  {linkedSale ? `Sale ${linkedSale.sale_date}` : "General Settlement"}
                                  {rec.notes ? ` • ${rec.notes}` : ""}
                                </span>
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2">
                                <span className="md:hidden text-[10px] font-semibold uppercase text-[#66758A]">Method</span>
                                <span>{rec.payment_method || "CASH"}</span>
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2 md:text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                                <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Amount</span>
                                <span>+{formatINR(rec.amount)}</span>
                              </td>
                              <td className="flex items-center justify-between md:table-cell py-0.5 md:px-3 md:py-2 md:text-center whitespace-nowrap">
                                <span className="md:hidden text-[10px] font-semibold uppercase text-[#66758A]">Status</span>
                                <StatusBadge
                                  status={rec.status === "ACTIVE" ? "success" : "danger"}
                                  label={rec.status}
                                />
                              </td>
                              <td className="flex items-center justify-end gap-2 md:table-cell pt-2 md:pt-2 md:px-3 md:py-2 md:text-right border-t border-slate-100 md:border-0 mt-1 md:mt-0 whitespace-nowrap">
                                {canWriteShop ? (
                                  <div className="inline-flex items-center gap-2">
                                    {rec.status === "ACTIVE" && (
                                      <button
                                        type="button"
                                        onClick={() => setRecordToCancel(rec)}
                                        className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDeleteError(null)
                                        setRecordToDelete(rec)
                                      }}
                                      className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">Read-only</span>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionCard>
            </div>

            <div className="lg:sticky lg:top-4">
              <SectionCard title="Receive Customer Payment" description="Quick payment — updates balance automatically">
              <form onSubmit={handleRecordCustomerPayment} className="space-y-3 text-xs">
                {payError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">{payError}</div>
                )}
                <div>
                  <label htmlFor="rc-cust" className="block font-semibold mb-1">Customer</label>
                  <AppDropdown<string>
                    id="rc-cust"
                    variant="entity"
                    ariaLabel="Customer"
                    mobileTitle="Select Buyer / Customer"
                    placeholder="Select customer..."
                    searchPlaceholder="Search buyer..."
                    options={receiveCustomerDropdownOptions}
                    value={payCustomerId}
                    onValueChange={(val) => {
                      setPayCustomerId(val)
                      setPaySaleId("")
                      setPayAmount("")
                      setPayError(null)
                    }}
                    clearable
                    clearValue=""
                    onClear={() => {
                      setPayCustomerId("")
                      setPaySaleId("")
                      setPayAmount("")
                      setPayError(null)
                    }}
                  />
                </div>
                <ShopPaymentAmountField
                  inputId="rc-amt"
                  inputRef={payAmountInputRef}
                  amount={payAmount}
                  onAmountChange={setPayAmount}
                  targetDue={customerTargetDue}
                  partySelected={Boolean(payCustomerId)}
                  billSelected={Boolean(paySaleId)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="rc-date" className="block font-semibold mb-1">Date</label>
                    <input id="rc-date" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="w-full px-2 py-1.5 border border-[#D9E0E8] rounded-lg" required />
                  </div>
                  <div>
                    <label htmlFor="rc-meth" className="block font-semibold mb-1">Method</label>
                    <AppDropdown<string>
                      id="rc-meth"
                      variant="simple"
                      density="compact"
                      ariaLabel="Method"
                      options={RC_PAYMENT_METHOD_OPTIONS}
                      value={payMethod}
                      onValueChange={(val) => setPayMethod(val)}
                      minMenuWidth={160}
                    />
                  </div>
                </div>
                {showPaymentMoreOptions || paySaleId || payNotes ? (
                  <div className="space-y-2.5 pt-2 border-t border-slate-100">
                    <div>
                      <label htmlFor="rc-sale" className="block font-semibold mb-1">Apply to Sale (Optional)</label>
                      <AppDropdown<string>
                        id="rc-sale"
                        variant="simple"
                        ariaLabel="Apply to Sale (Optional)"
                        placeholder="General Account Settlement"
                        options={applyToSaleDropdownOptions}
                        value={paySaleId}
                        onValueChange={(val) => {
                          setPaySaleId(val)
                          setPayAmount("")
                          setPayError(null)
                        }}
                        clearable
                        clearValue=""
                        onClear={() => {
                          setPaySaleId("")
                          setPayAmount("")
                          setPayError(null)
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor="rc-notes" className="block font-semibold mb-1">Notes</label>
                      <input id="rc-notes" type="text" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg" />
                      <ShopQuickNoteChips activeNote={payNotes} onSelectNote={setPayNotes} />
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowPaymentMoreOptions(true)}
                    className="text-[11px] font-semibold text-[#52627A] hover:text-[#2563EB] cursor-pointer"
                  >
                    + More options (link bill / note)
                  </button>
                )}
                <button
                  type="submit"
                  disabled={paySaving}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {paySaving ? "Recording..." : "Record Customer Payment"}
                </button>
              </form>
            </SectionCard>
            </div>
          </div>

          {selectedCustomerObj && (
            <SectionCard
              title={`Customer Statement: ${selectedCustomerObj.name}`}
              description={`Opening Balance: ${formatINR(selectedCustomerObj.opening_balance)} • ${selectedCustomerObj.phone || "No phone"}`}
              action={
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectCustomerForPayment(selectedCustomerObj.id)}
                    className="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold cursor-pointer"
                  >
                    Pay Customer
                  </button>
                  <button type="button" onClick={() => setSelectedLedgerCustomerId(null)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 cursor-pointer">
                    <X className="w-3.5 h-3.5" /> Close
                  </button>
                </div>
              }
            >
              <ShopInlineActionError message={deleteError} onDismiss={() => setDeleteError(null)} />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <h4 className="font-bold text-[#172B4D] mb-2">Sales History ({selectedCustomerSales.length})</h4>
                  <div className="space-y-1.5">
                    {selectedCustomerSales.map((s) => (
                      <div key={s.id} className="flex justify-between border-b border-slate-100 pb-1">
                        <span>{s.sale_date} ({s.sale_type}) {s.status === "CANCELLED" ? "[CANCELLED]" : ""}</span>
                        <span className="font-mono">{formatINR(s.total_amount)} (Paid {formatINR(s.amount_paid)})</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h4 className="font-bold text-[#172B4D] mb-2">Payment Records ({selectedCustomerPays.length})</h4>
                  <div className="space-y-1.5">
                    {selectedCustomerPays.map((p) => (
                      <div key={p.id} className="flex justify-between items-center border-b border-slate-100 pb-1">
                        <span>
                          {p.record_date} ({p.payment_method || "CASH"}) {p.status === "CANCELLED" ? "[CANCELLED]" : ""}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-emerald-700">+{formatINR(p.amount)}</span>
                          {canWriteShop && (
                            <>
                              {p.status === "ACTIVE" && (
                                <button type="button" onClick={() => setRecordToCancel(p)} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                                  Cancel
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null)
                                  setRecordToDelete(p)
                                }}
                                className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </SectionCard>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(recordToCancel)}
        onOpenChange={(open) => {
          if (!open) {
            setRecordToCancel(null)
          }
        }}
        title="Cancel Customer Payment"
        description="Cancel this customer payment record? Customer balance will update immediately."
        confirmLabel="Cancel Payment"
        onConfirm={handleConfirmCancel}
        isLoading={cancelling}
      />

      <ShopDeleteConfirmDialog
        open={Boolean(recordToDelete)}
        onOpenChange={(open) => {
          if (!open) {
            setRecordToDelete(null)
          }
        }}
        title="Delete Customer Payment"
        isCancelled={recordToDelete?.status === "CANCELLED"}
        onConfirm={handleConfirmDelete}
        isLoading={deleteRecordMutation.isPending}
      />

      {/* Tablet Invoice Preview Drawer / Modal */}
      {tabletPreviewOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end sm:justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setTabletPreviewOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Tablet Invoice Preview"
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <ShopSalesInvoicePreview
              invoice={liveInvoiceModel}
              title="Live Invoice Preview"
              printTargetId="shop-tablet-invoice-sheet"
              onClose={() => setTabletPreviewOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Saved Invoice Reprint Modal */}
      {reprintInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setReprintInvoice(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Invoice Reprint"
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <ShopSalesInvoicePreview
              invoice={reprintInvoice}
              title="Saved Sales Invoice"
              printTargetId="shop-reprint-invoice-sheet"
              onClose={() => setReprintInvoice(null)}
            />
          </div>
        </div>
      )}
    </PageContainer>
  )
}
