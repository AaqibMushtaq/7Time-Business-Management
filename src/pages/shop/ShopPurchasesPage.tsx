import { useEffect, useMemo, useRef, useState } from "react"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { useQueryClient } from "@tanstack/react-query"
import {
  Calculator,
  CheckCircle2,
  Download,
  PackagePlus,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from "lucide-react"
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
import { ShopBuiltInPriceCalculator, type AppliedPriceValues } from "./components/ShopBuiltInPriceCalculator"
import { ShopImageField, ShopProductImage } from "./components/ShopProductImage"
import { useDeleteShopPurchase, useDeleteShopRecord, useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopReportCSV,
  cancelShopPurchase,
  cancelShopRecord,
  createShopIdempotencyKey,
  createShopProduct,
  createShopRecord,
  createShopSupplier,
  markShopPurchaseReceived,
  saveShopPurchase,
  syncShopProductPricing,
  updateShopSupplier,
  type ShopProductOption,
} from "@/services/shopService"
import {
  SHOP_PURCHASE_UNIT_PRESETS,
  buildShopBalanceStripSummary,
  calculatePurchaseDraftTotals,
  computeLineSellingMargin,
  computeSupplierPayables,
  formatINR,
  formatQuantityDisplay,
  getShopLocalDate,
  multiplyQtyByRateINR,
  normalizePurchaseUnitLabel,
  roundINR,
  roundQty6,
  sanitizeDecimalInput,
  subtractINR,
  summarizePurchaseDraftQuantities,
} from "@/lib/shopAccounting"
import { BUSINESS_CATEGORIES } from "@/lib/productCategories"
import type { ShopPurchase, ShopRecord } from "@/types/shop"
import { downloadCSV } from "@/lib/utils"
import { ShopSubNav } from "./components/ShopSubNav"
import {
  ShopBalanceSummaryCards,
  type ShopBalancePartyFilter,
} from "./components/ShopBalanceSummaryCards"
import { ShopDeleteConfirmDialog, ShopInlineActionError } from "./components/ShopDeleteConfirmDialog"
import { ShopPaymentAmountField, ShopQuickNoteChips } from "./components/ShopPaymentQuickFill"
import { ShopBuyingDealerProfile } from "./components/ShopBuyingDealerProfile"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"
import { QuantityInput } from "@/components/ui/QuantityInput"

const PURCHASE_STATUS_DESTINATION_OPTIONS: AppDropdownOption<"RECEIVED" | "PENDING">[] = [
  { value: "RECEIVED", label: "Shop Inventory (Isolated)", subtitle: "Auto-adds to Shop stock" },
  { value: "PENDING", label: "Pending Order (No Stock Yet)", subtitle: "Marks ordered; stock added later" },
]

const PURCHASE_PAYMENT_METHOD_OPTIONS: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "BANK", label: "BANK" },
  { value: "UPI", label: "UPI" },
  { value: "CREDIT", label: "CREDIT" },
  { value: "OTHER", label: "OTHER" },
]

const SUPPLIER_PAY_METHOD_OPTIONS: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "BANK" },
  { value: "OTHER", label: "OTHER" },
]

const PURCHASE_LEDGER_STATUS_OPTIONS: AppDropdownOption<string>[] = [
  { value: "ALL", label: "All Statuses" },
  { value: "RECEIVED", label: "Received", metaTone: "emerald" },
  { value: "PENDING", label: "Pending", metaTone: "amber" },
  { value: "CANCELLED", label: "Cancelled", metaTone: "neutral" },
]

const NEW_PRODUCT_CATEGORY_OPTIONS: AppDropdownOption<string>[] = BUSINESS_CATEGORIES.map((c) => ({
  value: c.name,
  label: c.name,
}))

interface PurchaseLineDraft {
  key: string
  productId: string
  unit: string
  quantity: string
  unitCost: string
  retailPrice: string
  wholesalePrice: string
  notes: string
}

type ShopPurchasesView = "BUY" | "DEALERS"

const UNIT_OPTIONS = ["Kg", "g", "Pcs", "Box", "L", "mL", "bottle", "jar", "pack", "tin", "carton", "unit"]
const PURCHASE_UNIT_DROPDOWN_OPTIONS: AppDropdownOption<string>[] = UNIT_OPTIONS.map((u) => ({
  value: u,
  label: u,
}))

const makeKey = () => Math.random().toString(36).slice(2, 9)

function createBlankLine(): PurchaseLineDraft {
  return {
    key: makeKey(),
    productId: "",
    unit: "Pcs",
    quantity: "1",
    unitCost: "0",
    retailPrice: "",
    wholesalePrice: "",
    notes: "",
  }
}

function resolvePurchasesView(
  pathname: string,
  param: string | null,
  fallback?: ShopPurchasesView
): ShopPurchasesView {
  const upper = (param || "").toUpperCase()
  if (upper === "DEALERS" || upper === "BUY") return upper
  if (pathname === "/shop/buying-dealers") return "DEALERS"
  if (pathname === "/shop/purchases") return "BUY"
  return fallback || "BUY"
}

function resolveDealerBalanceFilter(param: string | null): ShopBalancePartyFilter {
  const upper = (param || "").toUpperCase()
  if (upper === "OWED" || upper === "SETTLED") return upper
  return "ALL"
}

export default function ShopPurchasesPage({ initialView }: { initialView?: ShopPurchasesView } = {}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const { data: bundle, workspaceId, isLoading, isError, error, canRetry, canWriteShop, refetch, invalidateShop } =
    useShopWorkspaceBundle()
  const deletePurchaseMutation = useDeleteShopPurchase(workspaceId)
  const deleteRecordMutation = useDeleteShopRecord(workspaceId)

  const activeView = resolvePurchasesView(pathname, searchParams.get("view"), initialView)
  const selectedProfileDealerId = activeView === "DEALERS" ? searchParams.get("dealer") || "" : ""
  const dealerBalanceFilter = resolveDealerBalanceFilter(searchParams.get("filter"))
  const setDealerBalanceFilter = (nextFilter: ShopBalancePartyFilter) => {
    const next = new URLSearchParams(searchParams)
    if (nextFilter === "ALL") {
      next.delete("filter")
    } else {
      next.set("filter", nextFilter.toLowerCase())
    }
    setSearchParams(next)
  }
  const setActiveView = (nextView: ShopPurchasesView) => {
    if (nextView === "DEALERS") {
      if (pathname === "/shop/buying-dealers" && !searchParams.get("view")) return
      if (pathname !== "/shop/purchases" && pathname !== "/shop/buying-dealers") {
        setSearchParams({ view: "DEALERS" })
        return
      }
      if (pathname === "/shop/purchases") {
        setSearchParams({ view: "DEALERS" })
        return
      }
      navigate("/shop/buying-dealers")
      return
    }
    if (pathname === "/shop/buying-dealers") {
      navigate("/shop/purchases")
      return
    }
    if (pathname === "/shop/purchases") {
      setSearchParams({})
      return
    }
    setSearchParams({ view: "BUY" })
  }

  const openDealerProfile = (targetDealerId: string) => {
    setProfilePaymentOpen(false)
    if (pathname === "/shop/purchases") {
      setSearchParams({ view: "DEALERS", dealer: targetDealerId })
      return
    }
    setSearchParams({ dealer: targetDealerId })
  }

  const closeDealerProfile = () => {
    setProfilePaymentOpen(false)
    if (pathname === "/shop/purchases") {
      setSearchParams({ view: "DEALERS" })
      return
    }
    setSearchParams({})
  }

  const startBuyWithPrefill = (targetDealerId: string, targetProductId?: string) => {
    setProfilePaymentOpen(false)
    setAppliedQueryPrefillKey("")
    const params = new URLSearchParams()
    params.set("dealer", targetDealerId)
    if (targetProductId) params.set("product", targetProductId)
    if (pathname === "/shop/buying-dealers") {
      navigate(`/shop/purchases?${params.toString()}`)
      return
    }
    if (pathname !== "/shop/purchases") {
      params.set("view", "BUY")
    }
    setSearchParams(params)
  }

  const [editingPurchase, setEditingPurchase] = useState<ShopPurchase | null>(null)
  const [dealerId, setDealerId] = useState("")
  const [purchaseDate, setPurchaseDate] = useState(() => getShopLocalDate())
  const [status, setStatus] = useState<"RECEIVED" | "PENDING">("RECEIVED")
  const [amountPaid, setAmountPaid] = useState("0")
  const [paymentMethod, setPaymentMethod] = useState("CASH")
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [lines, setLines] = useState<PurchaseLineDraft[]>(() => [createBlankLine()])
  const [activeLineKey, setActiveLineKey] = useState<string>(() => "")
  const [calcLoadTrigger, setCalcLoadTrigger] = useState(0)
  const [calcModalOpen, setCalcModalOpen] = useState(false)
  const [calcApplySeq, setCalcApplySeq] = useState(0)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!calcModalOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCalcModalOpen(false)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [calcModalOpen])

  // Quick add supplier (reuses public.dealers with opening_balance = 0)
  const [showNewSupplier, setShowNewSupplier] = useState(false)
  const [newSupName, setNewSupName] = useState("")
  const [newSupPhone, setNewSupPhone] = useState("")
  const [supSaving, setSupSaving] = useState(false)

  // Inline Quick Add New Product (creates catalog item with stock_quantity = 0; never touches Wholesale stock)
  const [showNewProduct, setShowNewProduct] = useState(false)
  const [newProdName, setNewProdName] = useState("")
  const [newProdUnit, setNewProdUnit] = useState("pcs")
  const [newProdCategory, setNewProdCategory] = useState("Other Products")
  const [newProdBuyCost, setNewProdBuyCost] = useState("0")
  const [newProdWholesale, setNewProdWholesale] = useState("")
  const [newProdRetail, setNewProdRetail] = useState("")
  const [newProdDealerId, setNewProdDealerId] = useState("")
  const [newProdImageUrl, setNewProdImageUrl] = useState("")
  const [prodSaving, setProdSaving] = useState(false)
  const [optimisticProducts, setOptimisticProducts] = useState<ShopProductOption[]>([])
  const [syncedPriceOverrides, setSyncedPriceOverrides] = useState<
    Record<string, { buying_cost: number; retail_price: number | null; wholesale_price: number | null; unit?: string }>
  >({})
  const [appliedQueryPrefillKey, setAppliedQueryPrefillKey] = useState("")

  // Search & Filter
  const [purchaseSearch, setPurchaseSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("ALL")
  const [dealerFilterId, setDealerFilterId] = useState<string>("")
  const [dealerSearch, setDealerSearch] = useState("")

  // Supplier payment state (shop_records SUPPLIER_PAYMENT)
  const [payDealerId, setPayDealerId] = useState("")
  const [payPurchaseId, setPayPurchaseId] = useState("")
  const [payAmount, setPayAmount] = useState("")
  const [payDate, setPayDate] = useState(() => getShopLocalDate())
  const [payMethod, setPayMethod] = useState("CASH")
  const [payNotes, setPayNotes] = useState("")
  const [showSupplierPayMore, setShowSupplierPayMore] = useState(false)
  const [showPurchaseNotes, setShowPurchaseNotes] = useState(false)
  const [payError, setPayError] = useState<string | null>(null)
  const [paySaving, setPaySaving] = useState(false)
  const [profilePaymentOpen, setProfilePaymentOpen] = useState(false)

  const [purchaseToCancel, setPurchaseToCancel] = useState<ShopPurchase | null>(null)
  const [recordToCancel, setRecordToCancel] = useState<ShopRecord | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [purchaseToDelete, setPurchaseToDelete] = useState<ShopPurchase | null>(null)
  const [recordToDelete, setRecordToDelete] = useState<ShopRecord | null>(null)
  const [purchaseDeleteError, setPurchaseDeleteError] = useState<string | null>(null)
  const [recordDeleteError, setRecordDeleteError] = useState<string | null>(null)
  const [markingPurchaseId, setMarkingPurchaseId] = useState<string | null>(null)
  const purchaseSubmitKeyRef = useRef(createShopIdempotencyKey())
  const paySubmitKeyRef = useRef(createShopIdempotencyKey())
  const payAmountInputRef = useRef<HTMLInputElement | null>(null)

  const allProducts = useMemo(() => {
    const base = bundle?.products || []
    const seen = new Set(base.map((p) => p.id))
    const merged = [...base]
    for (const p of optimisticProducts) {
      if (!seen.has(p.id)) merged.push(p)
    }
    return merged
      .map((p) => {
        const override = syncedPriceOverrides[p.id]
        return override ? { ...p, ...override } : p
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [bundle?.products, optimisticProducts, syncedPriceOverrides])

  const productMap = useMemo(() => {
    const m = new Map<string, ShopProductOption>()
    for (const p of allProducts) m.set(p.id, p)
    return m
  }, [allProducts])

  const shopStockByProductId = useMemo(() => {
    const m = new Map<string, number>()
    for (const inv of bundle?.inventory || []) {
      m.set(inv.product_id, Number(inv.quantity_on_hand || 0))
    }
    return m
  }, [bundle?.inventory])

  const queryProductId = searchParams.get("product") || ""
  const queryDealerId = searchParams.get("dealer") || ""
  const prefillKey =
    bundle && activeView === "BUY" && (queryProductId || queryDealerId)
      ? `${queryProductId}::${queryDealerId}`
      : ""

  if (prefillKey && appliedQueryPrefillKey !== prefillKey) {
    setAppliedQueryPrefillKey(prefillKey)
    const prod = queryProductId ? productMap.get(queryProductId) : undefined
    const targetDealer =
      (queryDealerId && bundle?.dealers.some((d) => d.id === queryDealerId) ? queryDealerId : "") ||
      prod?.dealer_id ||
      ""

    if (targetDealer) {
      setDealerId(targetDealer)
    }
    if (prod) {
      const nextKey = makeKey()
      setLines((prev) => {
        const first = prev[0] || createBlankLine()
        const updatedFirst: PurchaseLineDraft = {
          ...first,
          key: nextKey,
          productId: prod.id,
          unit: normalizePurchaseUnitLabel(prod.unit),
          unitCost: String(prod.buying_cost || 0),
          retailPrice: prod.retail_price != null ? String(prod.retail_price) : "",
          wholesalePrice: prod.wholesale_price != null ? String(prod.wholesale_price) : "",
        }
        return prev.length > 1 ? [updatedFirst, ...prev.slice(1)] : [updatedFirst]
      })
      setActiveLineKey(nextKey)
      setCalcLoadTrigger((n) => n + 1)
    }
  }

  const activeLineIndex = useMemo(() => {
    const idx = lines.findIndex((l) => l.key === activeLineKey)
    return idx >= 0 ? idx : 0
  }, [lines, activeLineKey])

  const activeLine = lines[activeLineIndex] || lines[0]
  const activeProduct = activeLine?.productId ? productMap.get(activeLine.productId) : undefined

  const liveCalculation = useMemo(() => {
    try {
      const valid = lines
        .filter((l) => l.productId && Number(l.quantity) > 0)
        .map((l) => ({
          productId: l.productId,
          quantity: roundQty6(Number(l.quantity)),
          unitCost: Number(l.unitCost || 0),
          notes: l.notes,
        }))
      if (!valid.length) return { error: null, totalAmount: 0, balanceDue: 0 }
      const calc = calculatePurchaseDraftTotals(valid, Number(amountPaid || 0))
      return { error: null, totalAmount: calc.totalAmount, balanceDue: calc.balanceDue }
    } catch (e) {
      const rawTotal = lines.reduce(
        (sum, l) => roundINR(sum + multiplyQtyByRateINR(Number(l.quantity || 0), Number(l.unitCost || 0))),
        0
      )
      return {
        error: (e as Error).message,
        totalAmount: rawTotal,
        balanceDue: Math.max(0, roundINR(rawTotal - Number(amountPaid || 0))),
      }
    }
  }, [lines, amountPaid])

  const purchaseQtySummary = useMemo(
    () =>
      summarizePurchaseDraftQuantities(
        lines.map((l) => ({
          productId: l.productId,
          quantity: Number(l.quantity || 0),
          unit: l.unit || productMap.get(l.productId)?.unit || "Pcs",
        }))
      ),
    [lines, productMap]
  )

  const supplierPayables = useMemo(() => {
    if (!bundle) return null
    return computeSupplierPayables(bundle.purchases, bundle.dealers, bundle.records)
  }, [bundle])

  const balanceStripSummary = useMemo(() => {
    if (!bundle) return null
    return buildShopBalanceStripSummary(bundle)
  }, [bundle])

  const supplierDirectorySummary = useMemo(() => {
    if (!bundle || !supplierPayables) {
      return {
        allCount: 0,
        owedCount: 0,
        settledCount: 0,
        filteredRows: [] as Array<{
          dealer: (typeof bundle extends null | undefined ? never : NonNullable<typeof bundle>["dealers"][number])
          purchaseCount: number
          totalPurchases: number
          paidTotal: number
          outstandingPayable: number
        }>,
      }
    }
    const q = dealerSearch.trim().toLowerCase()
    const statsById = new Map(supplierPayables.rows.map((r) => [r.dealerId, r]))
    const activePurchaseCounts = new Map<string, number>()
    for (const p of bundle.purchases) {
      if (p.status !== "CANCELLED") {
        activePurchaseCounts.set(p.dealer_id, (activePurchaseCounts.get(p.dealer_id) || 0) + 1)
      }
    }
    const sortedRows = bundle.dealers
      .map((d) => {
        const st = statsById.get(d.id)
        return {
          dealer: d,
          purchaseCount: activePurchaseCounts.get(d.id) || 0,
          totalPurchases: st?.totalPurchases || 0,
          paidTotal: roundINR((st?.paidAtPurchase || 0) + (st?.laterPayments || 0)),
          outstandingPayable: st?.outstandingPayable || 0,
        }
      })
      .sort((a, b) => {
        const aUnpaid = a.outstandingPayable > 0 ? 1 : 0
        const bUnpaid = b.outstandingPayable > 0 ? 1 : 0
        if (aUnpaid !== bUnpaid) return bUnpaid - aUnpaid
        if (aUnpaid === 1 && a.outstandingPayable !== b.outstandingPayable) {
          return b.outstandingPayable - a.outstandingPayable
        }
        return a.dealer.name.localeCompare(b.dealer.name)
      })

    const owedCount = sortedRows.filter((r) => r.outstandingPayable > 0).length
    const settledCount = sortedRows.length - owedCount

    const filteredRows = sortedRows.filter((row) => {
      if (dealerBalanceFilter === "OWED" && row.outstandingPayable <= 0) return false
      if (dealerBalanceFilter === "SETTLED" && row.outstandingPayable > 0) return false
      if (
        q &&
        !`${row.dealer.name} ${row.dealer.phone || ""} ${row.dealer.notes || ""}`
          .toLowerCase()
          .includes(q)
      ) {
        return false
      }
      return true
    })

    return {
      allCount: sortedRows.length,
      owedCount,
      settledCount,
      filteredRows,
    }
  }, [bundle, supplierPayables, dealerSearch, dealerBalanceFilter])

  const supplierDirectoryRows = supplierDirectorySummary.filteredRows

  const supplierPaymentRecords = useMemo(() => {
    if (!bundle) return []
    return bundle.records.filter((r) => r.record_type === "SUPPLIER_PAYMENT")
  }, [bundle])

  const unpaidPurchasesForSelectedDealer = useMemo(() => {
    if (!bundle || !payDealerId) return []
    return bundle.purchases
      .filter((p) => p.status !== "CANCELLED" && p.dealer_id === payDealerId)
      .map((p) => {
        const laterPaid = supplierPayables?.linkedPaymentByPurchaseId.get(p.id) || 0
        const rem = Math.max(
          0,
          roundINR(subtractINR(Number(p.total_amount || 0), roundINR(Number(p.amount_paid || 0) + laterPaid)))
        )
        return { purchase: p, remainingDue: rem }
      })
      .filter((entry) => entry.remainingDue > 0)
      .sort((a, b) => a.purchase.purchase_date.localeCompare(b.purchase.purchase_date))
  }, [bundle, payDealerId, supplierPayables])

  const supplierTargetDue = useMemo(() => {
    if (!payDealerId) return 0
    if (payPurchaseId) {
      return unpaidPurchasesForSelectedDealer.find((x) => x.purchase.id === payPurchaseId)?.remainingDue ?? 0
    }
    return Math.max(
      0,
      roundINR(supplierPayables?.rows.find((r) => r.dealerId === payDealerId)?.outstandingPayable || 0)
    )
  }, [payDealerId, payPurchaseId, unpaidPurchasesForSelectedDealer, supplierPayables])

  const supplierDropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    const dueById = new Map<string, number>()
    for (const r of supplierPayables?.rows || []) {
      dueById.set(r.dealerId, r.outstandingPayable)
    }
    return (bundle?.dealers || []).map((d) => {
      const due = dueById.get(d.id) || 0
      return {
        value: d.id,
        label: d.name,
        subtitle: d.phone || undefined,
        badges: [{ label: "SUPPLIER", tone: "indigo" }],
        meta: due > 0 ? `Due: ${formatINR(due)}` : "Settled",
        metaTone: due > 0 ? "amber" : "emerald",
        keywords: `${d.phone || ""} ${d.notes || ""}`,
      }
    })
  }, [bundle?.dealers, supplierPayables])

  const applyToPurchaseDropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    return [
      { value: "", label: "General Supplier Payment", subtitle: "Applies against total supplier balance" },
      ...unpaidPurchasesForSelectedDealer.map(({ purchase: p, remainingDue: rem }) => ({
        value: p.id,
        label: `${p.purchase_date}${p.reference ? ` (${p.reference})` : ""}`,
        meta: `Due ${formatINR(rem)}`,
        metaTone: "amber" as const,
      })),
    ]
  }, [unpaidPurchasesForSelectedDealer])

  const purchaseProductDropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    return allProducts.map((p) => {
      const normU = normalizePurchaseUnitLabel(p.unit)
      const inShopQty = shopStockByProductId.get(p.id)
      const skuText = (p as { sku?: string | null }).sku || ""
      return {
        value: p.id,
        label: p.name,
        subtitle: `${p.category || "Shop Item"} (${normU})`,
        imageUrl: p.image_url,
        stockText:
          inShopQty !== undefined ? `In Shop: ${formatQuantityDisplay(inShopQty)} ${normU}` : undefined,
        stockTone: inShopQty && inShopQty > 0 ? "emerald" : "neutral",
        rateText: p.buying_cost > 0 ? formatINR(p.buying_cost).replace(/\.00$/, "") : undefined,
        rateSubtext: p.buying_cost > 0 ? `Buy / ${normU}` : undefined,
        keywords: `${normU} ${skuText}`,
      }
    })
  }, [allProducts, shopStockByProductId])

  const handleSelectDealerForPayment = (
    targetDealerId: string,
    options?: { autoFillDue?: boolean }
  ) => {
    setPayError(null)
    setPayDealerId(targetDealerId)
    const oldestUnpaid = (bundle?.purchases || [])
      .filter((p) => p.status !== "CANCELLED" && p.dealer_id === targetDealerId)
      .map((p) => {
        const laterPaid = supplierPayables?.linkedPaymentByPurchaseId.get(p.id) || 0
        const rem = Math.max(
          0,
          roundINR(subtractINR(Number(p.total_amount || 0), roundINR(Number(p.amount_paid || 0) + laterPaid)))
        )
        return { id: p.id, date: p.purchase_date, rem }
      })
      .filter((x) => x.rem > 0)
      .sort((a, b) => a.date.localeCompare(b.date))[0]
    setPayPurchaseId(oldestUnpaid?.id || "")
    if (oldestUnpaid) {
      setShowSupplierPayMore(true)
    }
    const prefillDue = oldestUnpaid
      ? oldestUnpaid.rem
      : Math.max(
          0,
          roundINR(
            supplierPayables?.rows.find((r) => r.dealerId === targetDealerId)?.outstandingPayable || 0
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

  const editingPurchaseLinkedPaid = useMemo(() => {
    if (!editingPurchase || !supplierPayables) return 0
    return supplierPayables.linkedPaymentByPurchaseId.get(editingPurchase.id) || 0
  }, [editingPurchase, supplierPayables])

  const filteredPurchases = useMemo(() => {
    if (!bundle) return []
    const q = purchaseSearch.trim().toLowerCase()
    return bundle.purchases.filter((p) => {
      if (dealerFilterId && p.dealer_id !== dealerFilterId) return false
      if (statusFilter !== "ALL" && p.status !== statusFilter) return false
      if (q) {
        const itemsText = (p.items || []).map((i) => `${i.product?.name || ""} ${i.notes || ""}`).join(" ")
        const hay = `${p.dealer?.name || ""} ${p.reference || ""} ${itemsText}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [bundle, dealerFilterId, purchaseSearch, statusFilter])

  const purchasePagination = useShopPagination(filteredPurchases, 25)

  const handleProductChange = (key: string, productId: string) => {
    const prod = productMap.get(productId)
    setActiveLineKey(key)
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              productId,
              unit: prod ? normalizePurchaseUnitLabel(prod.unit) : "Pcs",
              unitCost: prod ? String(prod.buying_cost || 0) : l.unitCost,
              retailPrice: prod && prod.retail_price != null ? String(prod.retail_price) : "",
              wholesalePrice: prod && prod.wholesale_price != null ? String(prod.wholesale_price) : "",
            }
          : l
      )
    )
  }

  const handleApplyCalculatorValues = async (values: AppliedPriceValues): Promise<boolean> => {
    const targetKey = activeLine?.key || lines[0]?.key
    if (!targetKey) return false
    const targetLine = lines.find((l) => l.key === targetKey) || lines[0]

    setLines((prev) =>
      prev.map((l) =>
        l.key === targetKey
          ? {
              ...l,
              unitCost: String(values.landedCost),
              wholesalePrice:
                values.wholesalePrice !== null ? String(values.wholesalePrice) : l.wholesalePrice,
              retailPrice: values.retailPrice !== null ? String(values.retailPrice) : l.retailPrice,
            }
          : l
      )
    )

    if (!targetLine?.productId || !workspaceId) return false
    const existing = productMap.get(targetLine.productId)
    if (!existing) return false

    const nextBuy = roundINR(values.landedCost)
    const nextRetail =
      values.retailPrice !== null
        ? roundINR(values.retailPrice)
        : targetLine.retailPrice.trim() !== ""
          ? roundINR(Number(targetLine.retailPrice))
          : existing.retail_price
    const nextWholesale =
      values.wholesalePrice !== null
        ? roundINR(values.wholesalePrice)
        : targetLine.wholesalePrice.trim() !== ""
          ? roundINR(Number(targetLine.wholesalePrice))
          : existing.wholesale_price

    const changed =
      roundINR(Number(existing.buying_cost || 0)) !== nextBuy ||
      (existing.retail_price ?? null) !== (nextRetail ?? null) ||
      (existing.wholesale_price ?? null) !== (nextWholesale ?? null)

    if (!changed) return false

    try {
      await syncShopProductPricing({
        workspace_id: workspaceId,
        product_id: targetLine.productId,
        buying_cost: nextBuy,
        retail_price: nextRetail ?? null,
        wholesale_price: nextWholesale ?? null,
      })
      setSyncedPriceOverrides((prev) => ({
        ...prev,
        [targetLine.productId]: {
          buying_cost: nextBuy,
          retail_price: nextRetail ?? null,
          wholesale_price: nextWholesale ?? null,
        },
      }))
      invalidateShop()
      queryClient.invalidateQueries({ queryKey: ["products"] })
      return true
    } catch (err) {
      setFormError((err as Error).message)
      return false
    }
  }

  const handleApplyFromCalculatorAndClose = async (values: AppliedPriceValues): Promise<boolean> => {
    const saved = await handleApplyCalculatorValues(values)
    setCalcApplySeq((n) => n + 1)
    setCalcModalOpen(false)
    return saved
  }

  const handleOpenLineCalculator = (lineKey: string) => {
    setActiveLineKey(lineKey)
    setCalcLoadTrigger((n) => n + 1)
    setCalcModalOpen(true)
  }

  const resetForm = () => {
    const blank = createBlankLine()
    setEditingPurchase(null)
    setDealerId("")
    setPurchaseDate(getShopLocalDate())
    setStatus("RECEIVED")
    setLines([blank])
    setActiveLineKey(blank.key)
    setAmountPaid("0")
    setPaymentMethod("CASH")
    setReference("")
    setNotes("")
    setFormError(null)
    purchaseSubmitKeyRef.current = createShopIdempotencyKey()
  }

  const startEditPurchase = (p: ShopPurchase) => {
    setEditingPurchase(p)
    setDealerId(p.dealer_id)
    setPurchaseDate(p.purchase_date)
    setStatus(p.status === "PENDING" ? "PENDING" : "RECEIVED")
    setAmountPaid(String(p.amount_paid))
    setPaymentMethod(p.payment_method)
    setReference(p.reference || "")
    setNotes(p.notes || "")
    const mappedLines =
      (p.items || []).length > 0
        ? (p.items || []).map((it) => {
            const prod = productMap.get(it.product_id)
            return {
              key: makeKey(),
              productId: it.product_id,
              unit: normalizePurchaseUnitLabel(prod?.unit || it.product?.unit),
              quantity: String(it.quantity),
              unitCost: String(it.unit_cost),
              retailPrice: prod && prod.retail_price != null ? String(prod.retail_price) : "",
              wholesalePrice: prod && prod.wholesale_price != null ? String(prod.wholesale_price) : "",
              notes: it.notes || "",
            }
          })
        : [createBlankLine()]
    setLines(mappedLines)
    setActiveLineKey(mappedLines[0]?.key || "")
    setFormError(null)
    if (activeView !== "BUY") {
      setActiveView("BUY")
    }
  }

  const handleSubmitPurchase = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setFormError(null)
    if (!dealerId) {
      setFormError("Please select a supplier.")
      return
    }
    const items = lines.map((l) => ({
      product_id: l.productId,
      unit: l.unit,
      quantity: roundQty6(Number(l.quantity)),
      unit_cost: Number(l.unitCost),
      retail_price: l.retailPrice.trim() !== "" ? Number(l.retailPrice) : null,
      wholesale_price: l.wholesalePrice.trim() !== "" ? Number(l.wholesalePrice) : null,
      notes: l.notes,
    }))
    if (
      items.some(
        (it) =>
          !it.product_id ||
          !Number.isFinite(it.quantity) ||
          it.quantity <= 0 ||
          !Number.isFinite(it.unit_cost) ||
          it.unit_cost < 0 ||
          (it.retail_price !== null && (!Number.isFinite(it.retail_price) || it.retail_price < 0)) ||
          (it.wholesale_price !== null && (!Number.isFinite(it.wholesale_price) || it.wholesale_price < 0))
      )
    ) {
      setFormError("Each purchase line requires a product, quantity > 0, and valid non-negative prices.")
      return
    }
    if (liveCalculation.error) {
      setFormError(liveCalculation.error)
      return
    }
    const paidNum = Number(amountPaid || 0)
    if (!Number.isFinite(paidNum) || paidNum < 0) {
      setFormError("Amount paid must be a valid non-negative number.")
      return
    }
    if (editingPurchase && roundINR(paidNum + editingPurchaseLinkedPaid) > roundINR(liveCalculation.totalAmount + 0.01)) {
      setFormError(
        `Paid at purchase (${formatINR(paidNum)}) + linked supplier payments (${formatINR(editingPurchaseLinkedPaid)}) cannot exceed purchase total (${formatINR(liveCalculation.totalAmount)}).`
      )
      return
    }

    setSubmitting(true)
    try {
      await saveShopPurchase({
        workspace_id: workspaceId,
        purchase_id: editingPurchase?.id || null,
        dealer_id: dealerId,
        purchase_date: purchaseDate,
        status,
        amount_paid: paidNum,
        payment_method: paymentMethod,
        reference,
        notes,
        idempotency_key: editingPurchase ? undefined : purchaseSubmitKeyRef.current,
        items: items.map(({ product_id, quantity, unit_cost, notes: lineNotes }) => ({
          product_id,
          quantity,
          unit_cost,
          notes: lineNotes,
        })),
      })

      // Optionally synchronize changed Retail / Wholesale / Buy rates back to product catalog (never stock_quantity)
      const rateSyncTasks: Array<Promise<void>> = []
      const syncedIds = new Set<string>()
      for (const it of items) {
        if (syncedIds.has(it.product_id)) continue
        const existing = productMap.get(it.product_id)
        if (!existing) continue
        const nextBuy = roundINR(it.unit_cost)
        const nextRetail = it.retail_price !== null ? roundINR(it.retail_price) : existing.retail_price
        const nextWholesale =
          it.wholesale_price !== null ? roundINR(it.wholesale_price) : existing.wholesale_price
        const unitChanged =
          normalizePurchaseUnitLabel(existing.unit) !== normalizePurchaseUnitLabel(it.unit)
        const changed =
          roundINR(Number(existing.buying_cost || 0)) !== nextBuy ||
          (existing.retail_price ?? null) !== nextRetail ||
          (existing.wholesale_price ?? null) !== nextWholesale ||
          unitChanged
        if (changed) {
          syncedIds.add(it.product_id)
          rateSyncTasks.push(
            syncShopProductPricing({
              workspace_id: workspaceId,
              product_id: it.product_id,
              buying_cost: nextBuy,
              retail_price: nextRetail,
              wholesale_price: nextWholesale,
              ...(unitChanged ? { unit: it.unit } : {}),
            })
          )
        }
      }
      if (rateSyncTasks.length > 0) {
        await Promise.allSettled(rateSyncTasks)
      }

      resetForm()
      invalidateShop()
      queryClient.invalidateQueries({ queryKey: ["products"] })
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const handleAddSupplier = async (e: React.SyntheticEvent) => {
    e.preventDefault()
    if (supSaving || !newSupName.trim()) return
    setSupSaving(true)
    setFormError(null)
    try {
      const created = await createShopSupplier({
        workspace_id: workspaceId,
        name: newSupName,
        phone: newSupPhone,
      })
      setDealerId(created.id)
      setNewProdDealerId(created.id)
      if (!payDealerId) setPayDealerId(created.id)
      setNewSupName("")
      setNewSupPhone("")
      setShowNewSupplier(false)
      invalidateShop()
      queryClient.invalidateQueries({ queryKey: ["dealers"] })
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setSupSaving(false)
    }
  }

  const handleAddProduct = async (e: React.SyntheticEvent) => {
    e.preventDefault()
    if (prodSaving) return
    setFormError(null)
    const effectiveDealer = dealerId || newProdDealerId || bundle?.dealers[0]?.id || ""
    if (!newProdName.trim()) {
      setFormError("New product name is required.")
      return
    }
    if (!effectiveDealer) {
      setFormError("Select or add a Buying Dealer first before creating a product.")
      return
    }
    const costNum = Number(newProdBuyCost || 0)
    const wholesaleNum = newProdWholesale.trim() !== "" ? Number(newProdWholesale) : null
    const retailNum = newProdRetail.trim() !== "" ? Number(newProdRetail) : null
    if (!Number.isFinite(costNum) || costNum < 0) {
      setFormError("New product buy cost must be zero or positive.")
      return
    }
    if (wholesaleNum !== null && (!Number.isFinite(wholesaleNum) || wholesaleNum < 0)) {
      setFormError("New product wholesale price cannot be negative.")
      return
    }
    if (retailNum !== null && (!Number.isFinite(retailNum) || retailNum < 0)) {
      setFormError("New product retail price cannot be negative.")
      return
    }

    setProdSaving(true)
    try {
      const created = await createShopProduct({
        workspace_id: workspaceId,
        dealer_id: effectiveDealer,
        name: newProdName,
        unit: newProdUnit,
        category: newProdCategory,
        image_url: newProdImageUrl.trim() || null,
        buying_cost: costNum,
        wholesale_price: wholesaleNum,
        retail_price: retailNum,
      })
      setOptimisticProducts((prev) => [...prev, created])
      if (!dealerId) setDealerId(effectiveDealer)

      const targetKey = activeLine?.key || lines[0]?.key
      if (targetKey) {
        setLines((prev) =>
          prev.map((l) =>
            l.key === targetKey
              ? {
                  ...l,
                  productId: created.id,
                  unit: normalizePurchaseUnitLabel(created.unit),
                  unitCost: String(created.buying_cost || 0),
                  retailPrice: created.retail_price != null ? String(created.retail_price) : "",
                  wholesalePrice: created.wholesale_price != null ? String(created.wholesale_price) : "",
                }
              : l
          )
        )
      }

      setNewProdName("")
      setNewProdBuyCost("0")
      setNewProdWholesale("")
      setNewProdRetail("")
      setNewProdImageUrl("")
      setShowNewProduct(false)
      invalidateShop()
      queryClient.invalidateQueries({ queryKey: ["products"] })
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setProdSaving(false)
    }
  }

  const handleRecordSupplierPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (paySaving) return
    setPayError(null)
    if (!payDealerId) {
      setPayError("Please select a supplier.")
      return
    }
    const amt = Number(payAmount)
    if (!Number.isFinite(amt) || amt <= 0) {
      setPayError("Payment amount must be greater than zero.")
      return
    }
    if (payPurchaseId && amt > roundINR(supplierTargetDue + 0.01)) {
      setPayError(
        `Payment amount cannot exceed remaining due on selected purchase (${formatINR(supplierTargetDue)}).`
      )
      return
    }
    if (!payPurchaseId && supplierTargetDue > 0 && amt > roundINR(supplierTargetDue + 0.01)) {
      setPayError(
        `Payment amount cannot exceed supplier's total outstanding due (${formatINR(supplierTargetDue)}).`
      )
      return
    }
    setPaySaving(true)
    try {
      await createShopRecord({
        workspace_id: workspaceId,
        record_type: "SUPPLIER_PAYMENT",
        record_date: payDate,
        dealer_id: payDealerId,
        purchase_id: payPurchaseId || null,
        amount: amt,
        payment_method: payMethod,
        notes: payNotes,
        idempotency_key: paySubmitKeyRef.current,
      })
      paySubmitKeyRef.current = createShopIdempotencyKey()
      setPayAmount("")
      setPayNotes("")
      setPayPurchaseId("")
      if (selectedProfileDealerId) {
        setProfilePaymentOpen(false)
      }
      invalidateShop()
    } catch (err) {
      setPayError((err as Error).message)
    } finally {
      setPaySaving(false)
    }
  }

  const handleRecordPaymentFromProfile = (targetDealerId: string) => {
    setProfilePaymentOpen(true)
    handleSelectDealerForPayment(targetDealerId)
  }

  const renderSupplierPaymentForm = (lockedDealerId?: string) => (
    <form onSubmit={handleRecordSupplierPayment} className="space-y-3 text-xs">
      {payError && (
        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">{payError}</div>
      )}
      {!lockedDealerId ? (
        <div>
          <label htmlFor="sp-sup" className="block font-semibold mb-1">Supplier</label>
          <AppDropdown<string>
            id="sp-sup"
            variant="entity"
            ariaLabel="Supplier"
            mobileTitle="Select Buying Dealer"
            placeholder="Select supplier..."
            searchPlaceholder="Search supplier..."
            options={supplierDropdownOptions}
            value={payDealerId}
            onValueChange={(val) => {
              setPayDealerId(val)
              setPayPurchaseId("")
              setPayAmount("")
              setPayError(null)
            }}
            clearable
            clearValue=""
            onClear={() => {
              setPayDealerId("")
              setPayPurchaseId("")
              setPayAmount("")
              setPayError(null)
            }}
          />
        </div>
      ) : (
        <div className="px-3 py-2 rounded-xl bg-slate-50 border border-[#D9E0E8] flex items-center justify-between">
          <span className="text-[#52627A] font-medium">Supplier</span>
          <span className="font-bold text-[#172B4D]">
            {bundle?.dealers.find((d) => d.id === lockedDealerId)?.name || "Selected Supplier"}
          </span>
        </div>
      )}
      <ShopPaymentAmountField
        inputId="sp-amt"
        inputRef={payAmountInputRef}
        amount={payAmount}
        onAmountChange={setPayAmount}
        targetDue={supplierTargetDue}
        partySelected={Boolean(payDealerId)}
        billSelected={Boolean(payPurchaseId)}
      />
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="sp-date" className="block font-semibold mb-1">Date</label>
          <input id="sp-date" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="w-full px-2 py-1.5 border border-[#D9E0E8] rounded-lg" required />
        </div>
        <div>
          <label htmlFor="sp-meth" className="block font-semibold mb-1">Method</label>
          <AppDropdown<string>
            id="sp-meth"
            variant="simple"
            density="compact"
            ariaLabel="Method"
            options={SUPPLIER_PAY_METHOD_OPTIONS}
            value={payMethod}
            onValueChange={(val) => setPayMethod(val)}
            minMenuWidth={160}
          />
        </div>
      </div>
      <div>
        <button
          type="button"
          onClick={() => setShowSupplierPayMore((prev) => !prev)}
          className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
        >
          {showSupplierPayMore || payPurchaseId || payNotes ? "− Hide extra options" : "+ More options (link bill / note)"}
        </button>
        {(showSupplierPayMore || payPurchaseId || payNotes) && (
          <div className="mt-2 space-y-2 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="sp-pur" className="block font-semibold mb-1">Apply to Purchase (Optional)</label>
              <AppDropdown<string>
                id="sp-pur"
                variant="simple"
                ariaLabel="Apply to Purchase (Optional)"
                placeholder="General Supplier Payment"
                options={applyToPurchaseDropdownOptions}
                value={payPurchaseId}
                onValueChange={(val) => {
                  setPayPurchaseId(val)
                  setPayAmount("")
                  setPayError(null)
                }}
                clearable
                clearValue=""
                onClear={() => {
                  setPayPurchaseId("")
                  setPayAmount("")
                  setPayError(null)
                }}
              />
            </div>
            <div>
              <label htmlFor="sp-notes" className="block font-semibold mb-1">Notes</label>
              <input id="sp-notes" type="text" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg" />
              <ShopQuickNoteChips activeNote={payNotes} onSelectNote={setPayNotes} />
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2">
        {lockedDealerId && (
          <button
            type="button"
            onClick={() => setProfilePaymentOpen(false)}
            className="px-3 py-2 rounded-xl border border-[#D9E0E8] bg-white font-semibold cursor-pointer"
          >
            Close
          </button>
        )}
        <button
          type="submit"
          disabled={paySaving}
          className="flex-1 py-2 px-3 rounded-xl bg-[#2563EB] text-white font-bold cursor-pointer disabled:opacity-50"
        >
          {paySaving ? "Recording..." : "Record Supplier Payment"}
        </button>
      </div>
    </form>
  )

  const handleMarkReceived = async (purchaseId: string) => {
    if (markingPurchaseId) return
    setMarkingPurchaseId(purchaseId)
    setFormError(null)
    try {
      await markShopPurchaseReceived(workspaceId, purchaseId)
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setMarkingPurchaseId(null)
    }
  }

  const handleConfirmCancel = async () => {
    setCancelling(true)
    try {
      if (purchaseToCancel) {
        await cancelShopPurchase(workspaceId, purchaseToCancel.id, "Cancelled from Shop Purchases")
        setPurchaseToCancel(null)
      } else if (recordToCancel) {
        await cancelShopRecord(workspaceId, recordToCancel.id)
        setRecordToCancel(null)
      }
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
      setPurchaseToCancel(null)
      setRecordToCancel(null)
    } finally {
      setCancelling(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (purchaseToDelete) {
      setPurchaseDeleteError(null)
      try {
        await deletePurchaseMutation.mutateAsync(purchaseToDelete.id)
        if (editingPurchase?.id === purchaseToDelete.id) setEditingPurchase(null)
        setPurchaseToDelete(null)
      } catch (err) {
        setPurchaseDeleteError((err as Error).message)
        setPurchaseToDelete(null)
      }
    } else if (recordToDelete) {
      setRecordDeleteError(null)
      try {
        await deleteRecordMutation.mutateAsync(recordToDelete.id)
        setRecordToDelete(null)
      } catch (err) {
        setRecordDeleteError((err as Error).message)
        setRecordToDelete(null)
      }
    }
  }

  if (isLoading) {
    return (
      <PageContainer>
        <LoadingState message="Loading Buy & Add Stock and Buying Dealers..." />
      </PageContainer>
    )
  }

  if (isError || !bundle) {
    return (
      <PageContainer>
        <ShopErrorState
          title="Unable to Load Shop Purchases"
          error={error}
          capability="Buy & Add Stock + Buying Dealers"
          onRetry={canRetry ? () => refetch() : undefined}
        />
      </PageContainer>
    )
  }

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title={activeView === "DEALERS" ? "Buying Dealers" : "Buy & Add Stock"}
        description={
          activeView === "DEALERS"
            ? "Suppliers you buy from and pending balances."
            : "Record supplier bills and update stock in one step."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#D9E0E8] bg-white p-0.5" role="tablist" aria-label="Purchases and Buying Dealers switch">
              <button
                type="button"
                role="tab"
                aria-selected={activeView === "BUY"}
                onClick={() => setActiveView("BUY")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  activeView === "BUY" ? "bg-[#172B4D] text-white" : "text-[#52627A] hover:text-[#172B4D]"
                }`}
              >
                Buy & Add Stock
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeView === "DEALERS"}
                onClick={() => setActiveView("DEALERS")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  activeView === "DEALERS" ? "bg-[#172B4D] text-white" : "text-[#52627A] hover:text-[#172B4D]"
                }`}
              >
                Buying Dealers
              </button>
            </div>
            <button
              type="button"
              onClick={() => downloadCSV("shop_purchases_report", buildShopReportCSV("SHOP_PURCHASES", bundle), getShopLocalDate())}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Purchases CSV
            </button>
          </div>
        }
      />

      <ShopSubNav />

      {activeView === "BUY" && (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_325px] 2xl:grid-cols-[minmax(0,1fr)_355px] gap-5 items-start">
          {/* LEFT PANEL: 1. Purchase & Instant Stock Entry */}
          <div className="min-w-0">
            <SectionCard
              title={editingPurchase ? "1. Edit Purchase" : "1. Purchase & Stock Entry"}
              description="Add items, buy rates, and update stock."
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold whitespace-nowrap">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Isolated Shop Stock Only
                  </span>
                  {editingPurchase && (
                    <button type="button" onClick={resetForm} className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer">
                      Cancel Edit
                    </button>
                  )}
                </div>
              }
            >
              <form onSubmit={handleSubmitPurchase} className="space-y-4">
                {formError && (
                  <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                    {formError}
                  </div>
                )}

                {/* STEP 1 — SUPPLIER & BILL DETAILS */}
                <div className="rounded-xl border border-slate-200/90 bg-slate-50/55 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#172B4D]">
                      STEP 1 — Supplier &amp; Bill Details
                    </span>
                    <span className="text-[11px] text-[#66758A]">
                      Updates Supplier ledger &amp; isolated Shop stock automatically
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
                    <div>
                      <label htmlFor="pur-supplier" className="block text-xs font-semibold text-[#172B4D] mb-1">
                        Buying Dealer (Supplier)
                      </label>
                      <AppDropdown<string>
                        id="pur-supplier"
                        variant="entity"
                        ariaLabel="Buying Dealer (Supplier)"
                        mobileTitle="Select Buying Dealer"
                        placeholder="Select Buying Dealer..."
                        searchPlaceholder="Search supplier..."
                        options={supplierDropdownOptions}
                        value={dealerId}
                        onValueChange={(val) => setDealerId(val)}
                        clearable
                        clearValue=""
                        onClear={() => setDealerId("")}
                        footerAction={{
                          label: "+ New Supplier",
                          icon: <UserPlus className="w-3.5 h-3.5" />,
                          onClick: () => setShowNewSupplier(true),
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewSupplier((v) => !v)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                      >
                        <UserPlus className="w-3 h-3" /> + New Supplier
                      </button>
                    </div>
                    <div>
                      <label htmlFor="pur-ref" className="block text-xs font-semibold text-[#172B4D] mb-1">
                        Invoice / Bill #
                      </label>
                      <input
                        id="pur-ref"
                        type="text"
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                        placeholder="e.g. INV-2026-041"
                        className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                      />
                      <span className="mt-1 block text-[11px] text-[#66758A]">Supplier bill number</span>
                    </div>
                    <div>
                      <label htmlFor="pur-date" className="block text-xs font-semibold text-[#172B4D] mb-1">
                        Purchase Date
                      </label>
                      <input
                        id="pur-date"
                        type="date"
                        value={purchaseDate}
                        onChange={(e) => setPurchaseDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                        required
                      />
                      <span className="mt-1 block text-[11px] text-[#66758A]">Date of purchase</span>
                    </div>
                    <div>
                      <label htmlFor="pur-status" className="block text-xs font-semibold text-[#172B4D] mb-1">
                        Stock Destination
                      </label>
                      <AppDropdown<"RECEIVED" | "PENDING">
                        id="pur-status"
                        variant="simple"
                        density="compact"
                        ariaLabel="Stock Destination"
                        options={PURCHASE_STATUS_DESTINATION_OPTIONS}
                        value={status}
                        onValueChange={(val) => setStatus(val)}
                      />
                      <span className="mt-1 block text-[11px] text-[#66758A]">
                        {status === "RECEIVED" ? "Auto-adds to Shop stock" : "Marks ordered; stock added on receipt"}
                      </span>
                    </div>
                  </div>
                </div>

                {showNewSupplier && (
                  <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200 flex flex-wrap items-end gap-2">
                    <div>
                      <label htmlFor="new-sup-name" className="block text-[11px] font-semibold mb-1">New Supplier Name</label>
                      <input
                        id="new-sup-name"
                        type="text"
                        value={newSupName}
                        onChange={(e) => setNewSupName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            void handleAddSupplier(e)
                          }
                        }}
                        className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-sup-phone" className="block text-[11px] font-semibold mb-1">Phone</label>
                      <input
                        id="new-sup-phone"
                        type="text"
                        value={newSupPhone}
                        onChange={(e) => setNewSupPhone(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            void handleAddSupplier(e)
                          }
                        }}
                        className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={supSaving || !newSupName.trim()}
                      onClick={handleAddSupplier}
                      className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {supSaving ? "Saving..." : "Save Supplier"}
                    </button>
                  </div>
                )}

                {/* STEP 2 — ADD PRODUCTS & PRICING */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-[#172B4D]">
                        STEP 2 — Add Products &amp; Pricing
                      </span>
                      <span className="text-[11px] text-[#66758A]">
                        Click any row or the calculator icon to compute landed cost &amp; margins
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = createBlankLine()
                          setLines((prev) => [...prev, next])
                          setActiveLineKey(next.key)
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-[#2563EB] hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> + Add Product Line
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!newProdDealerId && (dealerId || bundle.dealers[0]?.id)) {
                            setNewProdDealerId(dealerId || bundle.dealers[0].id)
                          }
                          setShowNewProduct((v) => !v)
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-[11px] font-semibold cursor-pointer"
                      >
                        <PackagePlus className="w-3.5 h-3.5" /> + Add New Product
                      </button>
                    </div>
                  </div>

                  {showNewProduct && (
                    <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-emerald-900">Quick Add Product to Catalog (Wholesale stock stays 0; Shop stock updates via purchase)</span>
                        <button type="button" onClick={() => setShowNewProduct(false)} className="text-[11px] text-slate-600 hover:underline cursor-pointer">
                          Close
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2 items-end">
                        <div className="sm:col-span-2">
                          <label htmlFor="new-prod-name" className="block text-[11px] font-semibold mb-1">New Product Name</label>
                          <input
                            id="new-prod-name"
                            type="text"
                            value={newProdName}
                            onChange={(e) => setNewProdName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault()
                                void handleAddProduct(e)
                              }
                            }}
                            placeholder="e.g. Kashmiri Sidr Honey 500g"
                            className="w-full px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
                          />
                        </div>
                        <div>
                          <label htmlFor="new-prod-unit" className="block text-[11px] font-semibold mb-1">Unit</label>
                          <AppDropdown<string>
                            id="new-prod-unit"
                            variant="simple"
                            density="compact"
                            ariaLabel="Unit"
                            options={PURCHASE_UNIT_DROPDOWN_OPTIONS}
                            value={newProdUnit}
                            onValueChange={(val) => setNewProdUnit(val)}
                            minMenuWidth={150}
                          />
                        </div>
                        <div>
                          <label htmlFor="new-prod-cat" className="block text-[11px] font-semibold mb-1">Category</label>
                          <AppDropdown<string>
                            id="new-prod-cat"
                            variant="simple"
                            searchable
                            ariaLabel="Category"
                            options={NEW_PRODUCT_CATEGORY_OPTIONS}
                            value={newProdCategory}
                            onValueChange={(val) => setNewProdCategory(val)}
                          />
                        </div>
                        <div>
                          <label htmlFor="new-prod-cost" className="block text-[11px] font-semibold mb-1">Buy Cost (₹)</label>
                          <input
                            id="new-prod-cost"
                            type="number"
                            step="any"
                            min="0"
                            value={newProdBuyCost}
                            onChange={(e) => setNewProdBuyCost(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white font-mono"
                          />
                        </div>
                        <div>
                          <label htmlFor="new-prod-retail" className="block text-[11px] font-semibold mb-1">Retail Price (₹)</label>
                          <input
                            id="new-prod-retail"
                            type="number"
                            step="any"
                            min="0"
                            value={newProdRetail}
                            onChange={(e) => setNewProdRetail(e.target.value)}
                            placeholder="Optional"
                            className="w-full px-2 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white font-mono"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                        <div>
                          <label htmlFor="new-prod-wholesale" className="block text-[11px] font-semibold mb-1">Wholesale Price (₹)</label>
                          <input
                            id="new-prod-wholesale"
                            type="number"
                            step="any"
                            min="0"
                            value={newProdWholesale}
                            onChange={(e) => setNewProdWholesale(e.target.value)}
                            placeholder="Optional"
                            className="w-full px-2 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white font-mono"
                          />
                        </div>
                        {!dealerId && (
                          <div>
                            <label htmlFor="new-prod-dealer" className="block text-[11px] font-semibold mb-1">Default Dealer</label>
                            <AppDropdown<string>
                              id="new-prod-dealer"
                              variant="entity"
                              ariaLabel="Default Dealer"
                              placeholder="Select dealer..."
                              searchPlaceholder="Search supplier..."
                              options={supplierDropdownOptions}
                              value={newProdDealerId}
                              onValueChange={(val) => setNewProdDealerId(val)}
                              clearable
                              clearValue=""
                              onClear={() => setNewProdDealerId("")}
                            />
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
                        <div className="flex-1 min-w-0">
                          <ShopImageField
                            id="new-prod-image"
                            productName={newProdName || "New Product"}
                            category={newProdCategory}
                            value={newProdImageUrl}
                            onChange={setNewProdImageUrl}
                            onError={setFormError}
                            compact
                          />
                        </div>
                        <button
                          type="button"
                          disabled={prodSaving || !newProdName.trim()}
                          onClick={handleAddProduct}
                          className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {prodSaving ? "Saving Product..." : "Save & Select Product"}
                        </button>
                      </div>
                    </div>
                  )}

                  {allProducts.length === 0 && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                      No products found in this workspace catalog yet. Click <strong>+ Add New Product</strong> above to add one directly.
                    </div>
                  )}

                  {/* Column Header Strip on Desktop (>= 1360px; 6 balanced columns, zero horizontal scroll) */}
                  <div className="hidden min-[1360px]:grid min-[1360px]:grid-cols-[minmax(150px,1.8fr)_minmax(115px,1.25fr)_minmax(88px,0.95fr)_minmax(100px,1.05fr)_minmax(100px,1.05fr)_minmax(92px,1fr)] gap-2.5 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] font-semibold text-[#66758A]">
                    <span>Product Item</span>
                    <span>Qty &amp; Unit</span>
                    <span>Buy Cost (₹ / Unit)</span>
                    <span>Retail Price (₹ / Unit)</span>
                    <span>Wholesale Price (₹ / Unit)</span>
                    <span className="text-right">Line Total (₹)</span>
                  </div>

                  {/* Product Lines (responsive cards/grid — zero horizontal scroll on desktop & mobile) */}
                  <div className="space-y-2.5">
                    {lines.map((line, idx) => {
                      const isActiveRow = idx === activeLineIndex
                      const selectedProd = line.productId ? productMap.get(line.productId) : undefined
                      const unitLabel = line.unit || normalizePurchaseUnitLabel(selectedProd?.unit)
                      const availableUnits = Array.from(
                        new Set([
                          ...SHOP_PURCHASE_UNIT_PRESETS,
                          ...(selectedProd?.unit ? [normalizePurchaseUnitLabel(selectedProd.unit)] : []),
                          ...(line.unit ? [line.unit] : []),
                        ])
                      )
                      const qtyNum = Number(line.quantity || 0)
                      const costNum = Number(line.unitCost || 0)
                      const lineTotal = multiplyQtyByRateINR(
                        Number.isFinite(qtyNum) ? qtyNum : 0,
                        Number.isFinite(costNum) ? costNum : 0
                      )
                      const retailMargin = computeLineSellingMargin(costNum, line.retailPrice)
                      const wholesaleMargin = computeLineSellingMargin(costNum, line.wholesalePrice)
                      const inShopQty = selectedProd ? shopStockByProductId.get(selectedProd.id) ?? 0 : null

                      return (
                        <div
                          key={line.key}
                          onClick={() => setActiveLineKey(line.key)}
                          className={`rounded-xl border p-3 transition-colors ${
                            isActiveRow
                              ? "border-blue-300 bg-blue-50/35 ring-1 ring-blue-100"
                              : "border-[#D9E0E8] bg-white hover:border-slate-300"
                          }`}
                        >
                          {/* Row Header / Action Bar */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2.5 border-b border-slate-100">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${
                                  isActiveRow
                                    ? "bg-[#2563EB] text-white"
                                    : "bg-slate-100 text-[#52627A]"
                                }`}
                              >
                                Line {idx + 1}
                              </span>
                              <span className="text-xs font-semibold text-[#172B4D] truncate">
                                {selectedProd ? selectedProd.name : "Select product"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleOpenLineCalculator(line.key)
                                }}
                                title={`Open Built-in Price Calculator for Line ${idx + 1}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 text-[#2563EB] hover:bg-blue-100 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
                              >
                                <Calculator className="w-3.5 h-3.5" />
                                <span>Price Calculator</span>
                              </button>
                              {lines.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setLines((prev) => prev.filter((l) => l.key !== line.key))
                                  }}
                                  aria-label={`Remove purchase line ${idx + 1}`}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 hover:bg-rose-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">Remove</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-12 min-[1360px]:grid-cols-[minmax(150px,1.8fr)_minmax(115px,1.25fr)_minmax(88px,0.95fr)_minmax(100px,1.05fr)_minmax(100px,1.05fr)_minmax(92px,1fr)] gap-2.5 items-start text-xs">
                            {/* Product Item */}
                            <div className="md:col-span-5 min-[1360px]:col-span-1 min-w-0">
                              <span className="min-[1360px]:hidden block text-[11px] font-semibold text-[#52627A] mb-1">
                                Product Item
                              </span>
                              <div className="flex items-start gap-2">
                                <ShopProductImage
                                  name={selectedProd?.name || `Item ${idx + 1}`}
                                  imageUrl={selectedProd?.image_url}
                                  category={selectedProd?.category}
                                  className="w-8 h-8 rounded-lg border border-[#D9E0E8] shrink-0"
                                  fallbackClassName="w-5 h-5"
                                />
                                <div className="flex-1 min-w-0">
                                  <AppDropdown<string>
                                    variant="rich"
                                    density="compact"
                                    ariaLabel={`Purchase product ${idx + 1}`}
                                    mobileTitle={`Select Product (Row #${idx + 1})`}
                                    placeholder="Select product..."
                                    searchPlaceholder="Search product or unit..."
                                    options={purchaseProductDropdownOptions}
                                    value={line.productId}
                                    onValueChange={(pid) => handleProductChange(line.key, pid)}
                                    minMenuWidth={320}
                                    footerAction={{
                                      label: "+ Add New Product",
                                      icon: <Plus className="w-3.5 h-3.5" />,
                                      onClick: () => setShowNewProduct(true),
                                    }}
                                    renderOptionThumb={(opt) => (
                                      <ShopProductImage
                                        name={opt.label}
                                        imageUrl={opt.imageUrl}
                                        category={opt.subtitle}
                                        className="w-8 h-8 rounded-lg border border-[#E2E8F0] shrink-0"
                                        fallbackClassName="w-5 h-5"
                                      />
                                    )}
                                  />
                                  <div className="mt-1 text-[10px] text-[#66758A] flex flex-wrap items-center gap-x-2">
                                    <span>{selectedProd?.category || "Shop Item"}</span>
                                    {inShopQty !== null && (
                                      <span>
                                        • In Shop: {formatQuantityDisplay(inShopQty)} {normalizePurchaseUnitLabel(selectedProd?.unit)}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* Qty & Unit */}
                            <div className="md:col-span-4 min-[1360px]:col-span-1 min-w-0">
                              <span className="min-[1360px]:hidden block text-[11px] font-semibold text-[#52627A] mb-1">
                                Qty &amp; Unit
                              </span>
                              <div className="space-y-1">
                                <QuantityInput
                                  compact
                                  ariaLabel={`Purchase qty ${idx + 1}`}
                                  decreaseAriaLabel={`Decrease qty ${idx + 1}`}
                                  increaseAriaLabel={`Increase qty ${idx + 1}`}
                                  value={line.quantity}
                                  unit={unitLabel}
                                  maxDecimals={6}
                                  step={unitLabel.toLowerCase() === "g" || unitLabel.toLowerCase() === "ml" ? 50 : 0.5}
                                  hideWeightReadout
                                  required
                                  onFocus={() => setActiveLineKey(line.key)}
                                  onValueChange={(nextVal) => {
                                    setActiveLineKey(line.key)
                                    setLines((prev) =>
                                      prev.map((l) => (l.key === line.key ? { ...l, quantity: nextVal } : l))
                                    )
                                  }}
                                />
                                <AppDropdown<string>
                                  variant="simple"
                                  density="compact"
                                  ariaLabel={`Purchase unit ${idx + 1}`}
                                  options={availableUnits.map((u) => ({ value: u, label: u }))}
                                  value={unitLabel}
                                  onValueChange={(nextUnit) => {
                                    setActiveLineKey(line.key)
                                    setLines((prev) =>
                                      prev.map((l) => (l.key === line.key ? { ...l, unit: nextUnit } : l))
                                    )
                                  }}
                                  minMenuWidth={130}
                                />
                              </div>
                            </div>

                            {/* Line Total shown right of Qty on md..1359px; moved to end on >=1360px via order */}
                            <div className="md:col-span-3 md:order-3 min-[1360px]:order-6 min-[1360px]:col-span-1 text-left md:text-right min-w-0">
                              <span className="min-[1360px]:hidden block text-[11px] font-semibold text-[#52627A] mb-1">
                                Line Total (₹)
                              </span>
                              <div className="font-mono text-sm font-bold text-[#172B4D]">
                                {formatINR(lineTotal)}
                              </div>
                              <div className="mt-0.5 text-[10px] font-mono text-[#66758A]">
                                {formatQuantityDisplay(Number.isFinite(qtyNum) ? qtyNum : 0)} {unitLabel} × {formatINR(Number.isFinite(costNum) ? costNum : 0)}
                              </div>
                            </div>

                            {/* Buy Cost (₹ / Unit) */}
                            <div className="md:col-span-4 md:order-4 min-[1360px]:order-3 min-[1360px]:col-span-1 min-w-0">
                              <span className="min-[1360px]:hidden block text-[11px] font-semibold text-[#52627A] mb-1">
                                Buy Cost (₹ / Unit)
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Purchase unit cost ${idx + 1}`}
                                value={line.unitCost}
                                onChange={(e) => {
                                  const nextVal = sanitizeDecimalInput(e.target.value, 2)
                                  setActiveLineKey(line.key)
                                  setLines((prev) =>
                                    prev.map((l) => (l.key === line.key ? { ...l, unitCost: nextVal } : l))
                                  )
                                }}
                                className="w-full px-2 py-1.5 text-right font-mono border border-[#D9E0E8] rounded-lg bg-white"
                                required
                              />
                              <span className="mt-1 block text-[10px] text-[#66758A]">per {unitLabel}</span>
                            </div>

                            {/* Retail Price (₹ / Unit) */}
                            <div className="md:col-span-4 md:order-5 min-[1360px]:order-4 min-[1360px]:col-span-1 min-w-0">
                              <span className="min-[1360px]:hidden block text-[11px] font-semibold text-[#52627A] mb-1">
                                Retail Price (₹ / Unit)
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Purchase retail price ${idx + 1}`}
                                value={line.retailPrice}
                                onChange={(e) => {
                                  const nextVal = sanitizeDecimalInput(e.target.value, 2)
                                  setActiveLineKey(line.key)
                                  setLines((prev) =>
                                    prev.map((l) => (l.key === line.key ? { ...l, retailPrice: nextVal } : l))
                                  )
                                }}
                                placeholder="Optional"
                                className="w-full px-2 py-1.5 text-right font-mono border border-[#D9E0E8] rounded-lg bg-white"
                              />
                              {retailMargin.configured ? (
                                <span
                                  className={`mt-1 inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-semibold font-mono ${
                                    retailMargin.isNegative
                                      ? "bg-rose-50 text-rose-700 border-rose-200"
                                      : retailMargin.isPositive
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      : "bg-slate-50 text-slate-600 border-slate-200"
                                  }`}
                                >
                                  {retailMargin.displayPercent} • {formatINR(retailMargin.profit)}/{unitLabel}
                                </span>
                              ) : (
                                <span className="mt-1 block text-[10px] text-slate-400">Set retail rate</span>
                              )}
                            </div>

                            {/* Wholesale Price (₹ / Unit) */}
                            <div className="md:col-span-4 md:order-6 min-[1360px]:order-5 min-[1360px]:col-span-1 min-w-0">
                              <span className="min-[1360px]:hidden block text-[11px] font-semibold text-[#52627A] mb-1">
                                Wholesale Price (₹ / Unit)
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Purchase wholesale price ${idx + 1}`}
                                value={line.wholesalePrice}
                                onChange={(e) => {
                                  const nextVal = sanitizeDecimalInput(e.target.value, 2)
                                  setActiveLineKey(line.key)
                                  setLines((prev) =>
                                    prev.map((l) => (l.key === line.key ? { ...l, wholesalePrice: nextVal } : l))
                                  )
                                }}
                                placeholder="Optional"
                                className="w-full px-2 py-1.5 text-right font-mono border border-[#D9E0E8] rounded-lg bg-white"
                              />
                              {wholesaleMargin.configured ? (
                                <span
                                  className={`mt-1 inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-semibold font-mono ${
                                    wholesaleMargin.isNegative
                                      ? "bg-rose-50 text-rose-700 border-rose-200"
                                      : wholesaleMargin.isPositive
                                      ? "bg-blue-50 text-blue-700 border-blue-200"
                                      : "bg-slate-50 text-slate-600 border-slate-200"
                                  }`}
                                >
                                  {wholesaleMargin.displayPercent} • {formatINR(wholesaleMargin.profit)}/{unitLabel}
                                </span>
                              ) : (
                                <span className="mt-1 block text-[10px] text-slate-400">Set wholesale rate</span>
                              )}
                            </div>
                          </div>

                          {/* Optional Line Notes */}
                          <div className="mt-2 pt-2 border-t border-slate-100 flex items-center gap-2">
                            <input
                              type="text"
                              aria-label={`Purchase notes line ${idx + 1}`}
                              placeholder="Optional batch / expiry / line note..."
                              value={line.notes}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l) => (l.key === line.key ? { ...l, notes: e.target.value } : l))
                                )
                              }
                              className="w-full px-2.5 py-1 text-[11px] border border-slate-200/80 rounded-lg bg-slate-50/60 focus:bg-white focus:outline-none"
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Subtle Decimal & Units Tip Bar */}
                  <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-[#52627A]">
                    Supports decimal quantities (e.g. 0.25, 1.50, 2.75) &amp; decimal prices (₹0.01) • Units: Kg, g, Pcs, Box, L • Click <strong>Price Calculator</strong> on any row for landed cost &amp; margins.
                  </div>
                </div>

                {/* STEP 3 — PAYMENT & SUMMARY */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#172B4D]">
                    STEP 3 — Payment &amp; Summary
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
                    {/* Card 1: Total Bill (Blue) */}
                    <div className="rounded-xl border border-blue-200 bg-blue-50/75 px-3 py-2.5 flex flex-col justify-between">
                      <span className="text-[11px] font-semibold text-blue-900">Total Bill</span>
                      <span className="mt-1 text-base font-bold font-mono text-blue-950">
                        {formatINR(liveCalculation.totalAmount)}
                      </span>
                      <span className="mt-1 text-[11px] text-blue-800 font-medium">
                        {purchaseQtySummary.summaryText}
                      </span>
                    </div>

                    {/* Card 2: Paid to Supplier Now (Green) */}
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 px-3 py-2.5 flex flex-col justify-between">
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label htmlFor="pur-paid" className="text-[11px] font-semibold text-emerald-900">
                          Paid to Supplier Now (₹)
                        </label>
                        {liveCalculation.totalAmount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setAmountPaid(String(Math.max(0, roundINR(liveCalculation.totalAmount - editingPurchaseLinkedPaid))))
                            }
                            className="text-[11px] font-bold text-emerald-800 hover:underline cursor-pointer shrink-0"
                          >
                            Full Paid
                          </button>
                        )}
                      </div>
                      <input
                        id="pur-paid"
                        type="text"
                        inputMode="decimal"
                        value={amountPaid}
                        onChange={(e) => setAmountPaid(sanitizeDecimalInput(e.target.value, 2))}
                        className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold border border-emerald-300 rounded-lg bg-white text-[#172B4D]"
                      />
                      {editingPurchaseLinkedPaid > 0 ? (
                        <span className="mt-1 text-[10px] text-emerald-800">
                          Linked payments recorded: {formatINR(editingPurchaseLinkedPaid)}
                        </span>
                      ) : (
                        <span className="mt-1 text-[11px] text-emerald-800">Upfront payment at entry</span>
                      )}
                    </div>

                    {/* Card 3: Balance Due (Amber) */}
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2.5 flex flex-col justify-between">
                      <span className="text-[11px] font-semibold text-amber-900">Balance Due</span>
                      <span className={`mt-1 text-base font-bold font-mono ${liveCalculation.balanceDue > 0 ? "text-amber-800" : "text-emerald-700"}`}>
                        {formatINR(liveCalculation.balanceDue)}
                      </span>
                      <span className="mt-1 text-[11px] text-amber-900 font-medium truncate">
                        {liveCalculation.balanceDue > 0
                          ? `Owed to ${bundle.dealers.find((d) => d.id === dealerId)?.name || "Supplier"}`
                          : "Fully settled"}
                      </span>
                    </div>

                    {/* Card 4: Payment Method (Neutral) */}
                    <div className="rounded-xl border border-[#D9E0E8] bg-white px-3 py-2.5 flex flex-col justify-between">
                      <label htmlFor="pur-method" className="text-[11px] font-semibold text-[#172B4D] mb-1">
                        Payment Method
                      </label>
                      <AppDropdown<string>
                        id="pur-method"
                        variant="simple"
                        density="compact"
                        ariaLabel="Payment Method"
                        options={PURCHASE_PAYMENT_METHOD_OPTIONS}
                        value={paymentMethod}
                        onValueChange={(val) => setPaymentMethod(val)}
                        minMenuWidth={160}
                      />
                      <span className="mt-1 text-[11px] text-[#66758A]">Settlement mode</span>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-end gap-3 justify-between">
                    <div className="flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => setShowPurchaseNotes((prev) => !prev)}
                        className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                      >
                        {showPurchaseNotes || notes ? "− Hide purchase note" : "+ Add purchase note"}
                      </button>
                      {(showPurchaseNotes || notes) && (
                        <div className="mt-1.5">
                          <label htmlFor="pur-notes" className="sr-only">Header Notes</label>
                          <input
                            id="pur-notes"
                            type="text"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder="Optional invoice or delivery notes..."
                            className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                          />
                        </div>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="sm:w-auto w-full shrink-0 py-2.5 px-5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs"
                    >
                      {submitting ? "Saving..." : editingPurchase ? "Update Purchase & Stock" : "Save Purchase & Add Stock"}
                    </button>
                  </div>

                  <div className="rounded-xl bg-emerald-50/90 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-900 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-emerald-800">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>AUTO-SYNC WORKFLOW (NO DOUBLE ENTRY)</span>
                    </div>
                    <div className="font-medium text-emerald-900">
                      {`[Save Purchase] → [${
                        status === "RECEIVED"
                          ? `Adds ${purchaseQtySummary.unitsText} to Shop Inventory`
                          : `Marks ${purchaseQtySummary.unitsText} Pending (No Stock Yet)`
                      }] → [${
                        liveCalculation.balanceDue > 0
                          ? `Updates Supplier Balance: ${formatINR(liveCalculation.balanceDue)} Due`
                          : "Updates Supplier Balance: ₹0.00 Settled"
                      }] → [${
                        Number(amountPaid || 0) > 0
                          ? `Creates Payment Receipt (${formatINR(roundINR(Number(amountPaid || 0)))} ${paymentMethod})`
                          : "Logs Credit Bill (No Cash Paid Now)"
                      }]`}
                    </div>
                  </div>
                </div>
              </form>
            </SectionCard>
          </div>

          {/* RIGHT PANEL: Embedded Built-in Price Calculator */}
          <div className="xl:sticky xl:top-4">
            {calcModalOpen ? (
              <SectionCard
                title="2. Built-in Price Calculator"
                description="Currently open in the calculator drawer for the selected product row."
              >
                <div className="py-6 text-center space-y-2 text-xs text-[#52627A]">
                  <p className="font-semibold text-[#172B4D]">
                    Editing Line {activeLineIndex + 1}
                    {activeProduct?.name ? ` — ${activeProduct.name}` : ""}
                  </p>
                  <button
                    type="button"
                    onClick={() => setCalcModalOpen(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-50 text-xs font-semibold text-[#172B4D] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" /> Return to inline view
                  </button>
                </div>
              </SectionCard>
            ) : (
              <ShopBuiltInPriceCalculator
                key={`side-${activeLineKey || "line0"}-${calcApplySeq}`}
                activeLineNumber={activeLineIndex + 1}
                activeProductName={activeProduct?.name}
                activeProductUnit={activeLine?.unit || activeProduct?.unit}
                lineQuantity={Number(activeLine?.quantity) > 0 ? Number(activeLine?.quantity) : 1}
                lineUnitCost={activeLine?.unitCost || "0"}
                lineWholesalePrice={activeLine?.wholesalePrice || ""}
                lineRetailPrice={activeLine?.retailPrice || ""}
                loadTrigger={calcLoadTrigger}
                onApplyToProduct={handleApplyCalculatorValues}
              />
            )}
          </div>
        </div>
      )}

      {/* Slide-over / Modal Drawer when user clicks row Price Calculator button */}
      {activeView === "BUY" && calcModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center md:justify-end p-3 sm:p-5 bg-slate-900/45 backdrop-blur-xs animate-in fade-in-50 duration-150"
          onClick={() => setCalcModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Built-in Price Calculator"
            className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl shadow-2xl bg-slate-50 p-1 animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <ShopBuiltInPriceCalculator
              key={`modal-${activeLineKey || "line0"}-${calcLoadTrigger}`}
              activeLineNumber={activeLineIndex + 1}
              activeProductName={activeProduct?.name}
              activeProductUnit={activeLine?.unit || activeProduct?.unit}
              lineQuantity={Number(activeLine?.quantity) > 0 ? Number(activeLine?.quantity) : 1}
              lineUnitCost={activeLine?.unitCost || "0"}
              lineWholesalePrice={activeLine?.wholesalePrice || ""}
              lineRetailPrice={activeLine?.retailPrice || ""}
              loadTrigger={calcLoadTrigger}
              onApplyToProduct={handleApplyFromCalculatorAndClose}
              onClose={() => setCalcModalOpen(false)}
            />
          </div>
        </div>
      )}

      {activeView === "DEALERS" && selectedProfileDealerId && (
        (() => {
          const profileDealer = bundle.dealers.find((d) => d.id === selectedProfileDealerId)
          if (!profileDealer) {
            return (
              <SectionCard title="Buying Dealer Not Found">
                <div className="space-y-2 text-xs">
                  <p className="text-[#52627A]">The selected Buying Dealer was not found in this workspace.</p>
                  <button
                    type="button"
                    onClick={closeDealerProfile}
                    className="inline-flex items-center gap-1 font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    ← Back to Buying Dealers
                  </button>
                </div>
              </SectionCard>
            )
          }
          return (
            <ShopBuyingDealerProfile
              dealer={profileDealer}
              purchases={bundle.purchases}
              records={bundle.records}
              products={allProducts}
              productMap={productMap}
              canWriteShop={canWriteShop}
              markingPurchaseId={markingPurchaseId}
              purchaseDeleteError={purchaseDeleteError}
              recordDeleteError={recordDeleteError}
              onDismissPurchaseError={() => setPurchaseDeleteError(null)}
              onDismissRecordError={() => setRecordDeleteError(null)}
              onBack={closeDealerProfile}
              onBuyStock={(id) => startBuyWithPrefill(id)}
              onReorderProduct={(dId, pId) => startBuyWithPrefill(dId, pId)}
              onRecordPayment={handleRecordPaymentFromProfile}
              onSaveDealerEdit={async (updates) => {
                await updateShopSupplier({
                  workspace_id: workspaceId,
                  dealer_id: profileDealer.id,
                  name: updates.name,
                  phone: updates.phone,
                  notes: updates.notes,
                })
                invalidateShop()
                queryClient.invalidateQueries({ queryKey: ["dealers"] })
              }}
              onEditPurchase={startEditPurchase}
              onCancelPurchase={(p) => setPurchaseToCancel(p)}
              onDeletePurchase={(p) => {
                setPurchaseDeleteError(null)
                setPurchaseToDelete(p)
              }}
              onMarkReceived={(id) => void handleMarkReceived(id)}
              onCancelRecord={(r) => setRecordToCancel(r)}
              onDeleteRecord={(r) => {
                setRecordDeleteError(null)
                setRecordToDelete(r)
              }}
              paymentPanelOpen={profilePaymentOpen}
              renderPaymentPanel={() => renderSupplierPaymentForm(profileDealer.id)}
            />
          )
        })()
      )}

      {activeView === "DEALERS" && !selectedProfileDealerId && (
        <div className="space-y-4">
          {balanceStripSummary && (
            <ShopBalanceSummaryCards
              summary={balanceStripSummary}
              context="BUYING_DEALERS"
              activeFilter={dealerBalanceFilter}
              onClickIOwe={() =>
                setDealerBalanceFilter(dealerBalanceFilter === "OWED" ? "ALL" : "OWED")
              }
              onClickTheyOwe={() => navigate("/shop/resell-dealers?filter=owed")}
              onClickContextCard={() =>
                setDealerBalanceFilter(dealerBalanceFilter === "SETTLED" ? "ALL" : "SETTLED")
              }
            />
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-w-0">
            <SectionCard className="lg:col-span-2 min-w-0">
              <div className="flex flex-col gap-3 min-w-0 pb-4 mb-4 border-b border-[#D9E0E8]">
                <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <h3 className="text-base sm:text-lg font-bold text-[#172B4D] leading-snug">
                      Buying Dealers &amp; Payables
                    </h3>
                    <p className="text-xs text-[#52627A]">
                      Click any dealer to inspect itemized bills, products bought &amp; payment ledger
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewSupplier((v) => !v)}
                    className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5 shrink-0" /> Add Dealer
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
                  <div
                    className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-50 p-0.5 overflow-x-auto max-w-full"
                    role="group"
                    aria-label="Filter Buying Dealers by Balance"
                  >
                    {(
                      [
                        { id: "ALL", label: `All (${supplierDirectorySummary.allCount})` },
                        { id: "OWED", label: `I Owe (${supplierDirectorySummary.owedCount})` },
                        { id: "SETTLED", label: `Settled (${supplierDirectorySummary.settledCount})` },
                      ] as Array<{ id: ShopBalancePartyFilter; label: string }>
                    ).map((pill) => {
                      const active = dealerBalanceFilter === pill.id
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setDealerBalanceFilter(pill.id)}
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
                  <div className="w-full sm:w-auto sm:min-w-[200px] lg:w-56">
                    <input
                      type="search"
                      aria-label="Search buying dealers"
                      placeholder="Search buying dealers..."
                      value={dealerSearch}
                      onChange={(e) => setDealerSearch(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                    />
                  </div>
                </div>
              </div>
              {showNewSupplier && (
                <form onSubmit={handleAddSupplier} className="mb-3 p-3 rounded-xl bg-blue-50/60 border border-blue-200 flex flex-wrap items-end gap-2">
                  <div>
                    <label htmlFor="bd-new-name" className="block text-[11px] font-semibold mb-1">Buying Dealer Name</label>
                    <input
                      id="bd-new-name"
                      type="text"
                      value={newSupName}
                      onChange={(e) => setNewSupName(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="bd-new-phone" className="block text-[11px] font-semibold mb-1">Phone</label>
                    <input
                      id="bd-new-phone"
                      type="text"
                      value={newSupPhone}
                      onChange={(e) => setNewSupPhone(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
                    />
                  </div>
                  <button type="submit" disabled={supSaving || !newSupName.trim()} className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-50">
                    {supSaving ? "Saving..." : "Save Dealer"}
                  </button>
                </form>
              )}

              {supplierDirectoryRows.length === 0 ? (
                <p className="text-xs text-[#66758A]">No Buying Dealers found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-[#66758A] font-semibold">
                      <tr>
                        <th className="text-left px-3 py-2">Buying Dealer</th>
                        <th className="text-right px-3 py-2">Bills</th>
                        <th className="text-right px-3 py-2">Purchases</th>
                        <th className="text-right px-3 py-2">Paid Total</th>
                        <th className="text-right px-3 py-2">Outstanding</th>
                        <th className="text-right px-3 py-2">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {supplierDirectoryRows.map((row) => (
                        <tr
                          key={row.dealer.id}
                          onClick={() => openDealerProfile(row.dealer.id)}
                          className={`cursor-pointer hover:bg-blue-50/40 transition-colors ${
                            dealerFilterId === row.dealer.id ? "bg-blue-50/40" : ""
                          }`}
                        >
                          <td className="px-3 py-2 font-semibold">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                openDealerProfile(row.dealer.id)
                              }}
                              className="text-left font-semibold text-[#172B4D] hover:text-[#2563EB] hover:underline cursor-pointer"
                            >
                              {row.dealer.name}
                            </button>
                            {row.dealer.phone && (
                              <div className="text-[10px] font-normal text-[#66758A]">{row.dealer.phone}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{row.purchaseCount}</td>
                          <td className="px-3 py-2 text-right font-mono">{formatINR(row.totalPurchases)}</td>
                          <td className="px-3 py-2 text-right font-mono">{formatINR(row.paidTotal)}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {row.outstandingPayable > 0 ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold font-mono">
                                I Owe {formatINR(row.outstandingPayable)}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold">
                                ✓ Settled
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                openDealerProfile(row.dealer.id)
                              }}
                              className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                            >
                              History
                            </button>
                            {row.outstandingPayable > 0 ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleSelectDealerForPayment(row.dealer.id, { autoFillDue: true })
                                }}
                                className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                              >
                                Pay Due
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleSelectDealerForPayment(row.dealer.id)
                                }}
                                className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                              >
                                Pay
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                startBuyWithPrefill(row.dealer.id)
                              }}
                              className="text-[11px] font-semibold text-slate-600 hover:underline cursor-pointer"
                            >
                              + Buy Stock
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {supplierPaymentRecords.length > 0 && (
                <div className="mt-4 pt-3 border-t border-slate-100">
                  <h4 className="text-xs font-bold text-[#172B4D] mb-2">Supplier Payment Records</h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-[#66758A] font-semibold">
                        <tr>
                          <th className="text-left px-3 py-1.5">Date</th>
                          <th className="text-left px-3 py-1.5">Supplier</th>
                          <th className="text-left px-3 py-1.5">Method / Notes</th>
                          <th className="text-right px-3 py-1.5">Amount</th>
                          <th className="text-center px-3 py-1.5">Status</th>
                          <th className="text-right px-3 py-1.5">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {supplierPaymentRecords.slice(0, 15).map((r) => (
                          <tr key={r.id} className={r.status === "CANCELLED" ? "opacity-55" : ""}>
                            <td className="px-3 py-1.5 font-mono">{r.record_date}</td>
                            <td className="px-3 py-1.5 font-medium">{r.dealer?.name || "Supplier"}</td>
                            <td className="px-3 py-1.5">{r.payment_method || "CASH"}{r.notes ? ` • ${r.notes}` : ""}</td>
                            <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatINR(r.amount)}</td>
                            <td className="px-3 py-1.5 text-center">
                              <StatusBadge status={r.status === "ACTIVE" ? "success" : "danger"} label={r.status} />
                            </td>
                            <td className="px-3 py-1.5 text-right space-x-2 whitespace-nowrap">
                              {canWriteShop ? (
                                <>
                                  {r.status === "ACTIVE" && (
                                    <button type="button" onClick={() => setRecordToCancel(r)} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                                      Cancel
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRecordDeleteError(null)
                                      setRecordToDelete(r)
                                    }}
                                    className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                </>
                              ) : (
                                <span className="text-[11px] text-slate-400">Read-only</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-2">
                    <ShopInlineActionError message={recordDeleteError} onDismiss={() => setRecordDeleteError(null)} />
                  </div>
                </div>
              )}
            </SectionCard>

            <SectionCard title="Pay Supplier" description="Quick payment — updates balance automatically">
              {renderSupplierPaymentForm()}
            </SectionCard>
          </div>
        </div>
      )}

      {/* Purchases Table (shown when not viewing an individual dealer's profile) */}
      {!(activeView === "DEALERS" && selectedProfileDealerId) && (
      <SectionCard
        title="Purchase History"
        description={
          dealerFilterId
            ? `Filtered by Buying Dealer: ${bundle.dealers.find((d) => d.id === dealerFilterId)?.name || "Selected"}`
            : "Multi-product Shop supplier purchases"
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            {dealerFilterId && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (activeView !== "DEALERS") setActiveView("DEALERS")
                    handleSelectDealerForPayment(dealerFilterId)
                  }}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                >
                  Pay Dealer
                </button>
                <button
                  type="button"
                  onClick={() => setDealerFilterId("")}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-[#D9E0E8] bg-white hover:bg-slate-50 cursor-pointer"
                >
                  Clear Dealer Filter
                </button>
              </>
            )}
            <input
              type="search"
              aria-label="Search purchases"
              placeholder="Search supplier, bill, product..."
              value={purchaseSearch}
              onChange={(e) => setPurchaseSearch(e.target.value)}
              className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            <AppDropdown<string>
              variant="simple"
              density="compact"
              ariaLabel="Filter purchase status"
              options={PURCHASE_LEDGER_STATUS_OPTIONS}
              value={statusFilter}
              onValueChange={(val) => setStatusFilter(val)}
              clearable
              clearValue="ALL"
              onClear={() => setStatusFilter("ALL")}
              minMenuWidth={170}
              triggerClassName="w-auto min-w-[135px]"
            />
          </div>
        }
      >
        <ShopInlineActionError message={purchaseDeleteError} onDismiss={() => setPurchaseDeleteError(null)} />
        {filteredPurchases.length === 0 ? (
          <p className="text-xs text-[#66758A]">No Shop purchases recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-left px-3 py-2">Supplier</th>
                  <th className="text-left px-3 py-2">Items</th>
                  <th className="text-center px-3 py-2">Status</th>
                  <th className="text-right px-3 py-2">Total</th>
                  <th className="text-right px-3 py-2">Paid (Incl. Settled)</th>
                  <th className="text-right px-3 py-2">Remaining Due</th>
                  <th className="text-right px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {purchasePagination.pageItems.map((p) => {
                  const laterPaid = supplierPayables?.linkedPaymentByPurchaseId.get(p.id) || 0
                  const totalPaid = roundINR(Number(p.amount_paid || 0) + laterPaid)
                  const remDue = Math.max(0, roundINR(Number(p.total_amount || 0) - totalPaid))
                  return (
                    <tr key={p.id} className={p.status === "CANCELLED" ? "opacity-60 bg-slate-50" : ""}>
                      <td className="px-3 py-2 font-mono">{p.purchase_date}</td>
                      <td className="px-3 py-2 font-medium">
                        {p.dealer?.name || "Supplier"}
                        {p.reference && <div className="text-[10px] text-[#66758A]">Ref: {p.reference}</div>}
                      </td>
                      <td className="px-3 py-2">
                        {(p.items || [])
                          .map((it) => `${it.product?.name || "Item"} (${it.quantity} × ₹${it.unit_cost}${it.notes ? ` — ${it.notes}` : ""})`)
                          .join(", ")}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <StatusBadge
                          status={p.status === "RECEIVED" ? "success" : p.status === "PENDING" ? "warning" : "danger"}
                          label={p.status}
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">{formatINR(p.total_amount)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatINR(totalPaid)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-amber-700">{formatINR(remDue)}</td>
                      <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                        {canWriteShop ? (
                          <>
                            {p.status === "PENDING" && (
                              <button
                                type="button"
                                disabled={markingPurchaseId === p.id}
                                onClick={() => handleMarkReceived(p.id)}
                                className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {markingPurchaseId === p.id ? "Receiving..." : "Mark Received"}
                              </button>
                            )}
                            {p.status !== "CANCELLED" && (
                              <>
                                <button type="button" onClick={() => startEditPurchase(p)} className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer">
                                  Edit
                                </button>
                                <button type="button" onClick={() => setPurchaseToCancel(p)} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                                  Cancel
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setPurchaseDeleteError(null)
                                setPurchaseToDelete(p)
                              }}
                              className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400">Read-only</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <ShopPaginationBar
              page={purchasePagination.page}
              totalPages={purchasePagination.totalPages}
              totalItems={purchasePagination.totalItems}
              onPageChange={purchasePagination.setPage}
            />
          </div>
        )}
      </SectionCard>
      )}

      <ConfirmDialog
        open={Boolean(purchaseToCancel || recordToCancel)}
        onOpenChange={(open) => {
          if (!open) {
            setPurchaseToCancel(null)
            setRecordToCancel(null)
          }
        }}
        title={purchaseToCancel ? "Cancel Purchase" : "Cancel Supplier Payment"}
        description={
          purchaseToCancel
            ? "Cancel this purchase? Any received Shop stock from this purchase will be reversed safely (blocked if items were already sold)."
            : "Cancel this payment record? The supplier balance will automatically reflect the cancellation."
        }
        confirmLabel={purchaseToCancel ? "Cancel Purchase" : "Cancel Payment"}
        onConfirm={handleConfirmCancel}
        isLoading={cancelling}
      />

      <ShopDeleteConfirmDialog
        open={Boolean(purchaseToDelete || recordToDelete)}
        onOpenChange={(open) => {
          if (!open) {
            setPurchaseToDelete(null)
            setRecordToDelete(null)
          }
        }}
        title={purchaseToDelete ? "Delete Shop Purchase" : "Delete Supplier Payment"}
        isCancelled={(purchaseToDelete?.status ?? recordToDelete?.status) === "CANCELLED"}
        onConfirm={handleConfirmDelete}
        isLoading={deletePurchaseMutation.isPending || deleteRecordMutation.isPending}
      />
    </PageContainer>
  )
}
