import { useMemo, useRef, useState } from "react"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { Download, Plus, Trash2, UserPlus, X } from "lucide-react"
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
import { useDeleteShopRecord, useDeleteShopSale, useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopReportCSV,
  buildShopSalesBreakdownByDateAndMonth,
  cancelShopRecord,
  cancelShopSale,
  computeShopSalesSnapshots,
  createShopCustomer,
  createShopIdempotencyKey,
  createShopRecord,
  formatShopMonthLabel,
  saveShopSale,
  updateShopCustomer,
} from "@/services/shopService"
import {
  buildShopBalanceStripSummary,
  calculateSaleDraftTotals,
  computeCustomerReceivables,
  formatINR,
  getDefaultSellingRate,
  getShopLocalDate,
  roundINR,
  subtractINR,
} from "@/lib/shopAccounting"
import type { ShopCustomer, ShopRecord, ShopSale, ShopSaleType, ShopSaleTypeFilter } from "@/types/shop"
import { downloadCSV } from "@/lib/utils"
import { ShopSubNav } from "./components/ShopSubNav"
import {
  ShopBalanceSummaryCards,
  type ShopBalancePartyFilter,
} from "./components/ShopBalanceSummaryCards"
import { ShopSalesSummaryStrip } from "./components/ShopSalesSummaryStrip"
import { ShopSalesDateTable, ShopSalesMonthTable } from "./components/ShopSalesDateMonthTable"
import { ShopDeleteConfirmDialog, ShopInlineActionError } from "./components/ShopDeleteConfirmDialog"
import { ShopPaymentAmountField, ShopQuickNoteChips } from "./components/ShopPaymentQuickFill"

interface DraftLine {
  key: string
  productId: string
  quantity: string
  sellingPrice: string
  unitCost?: number
  isCustomPrice: boolean
  notes: string
}

const makeDraftKey = () => Math.random().toString(36).slice(2, 9)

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
  const { data: bundle, workspaceId, isLoading, isError, error, canRetry, canWriteShop, refetch, invalidateShop } =
    useShopWorkspaceBundle()
  const deleteSaleMutation = useDeleteShopSale(workspaceId)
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
    setSearchParams(nextView === "ALL" ? {} : { view: nextView })
  }

  // Create / Edit Sale Form
  const [editingSale, setEditingSale] = useState<ShopSale | null>(null)
  const [saleType, setSaleType] = useState<ShopSaleType>("RETAIL")
  const [saleDate, setSaleDate] = useState(() => getShopLocalDate())
  const [customerId, setCustomerId] = useState("")
  const [lines, setLines] = useState<DraftLine[]>([
    { key: makeDraftKey(), productId: "", quantity: "1", sellingPrice: "0", isCustomPrice: false, notes: "" },
  ])
  const [amountPaid, setAmountPaid] = useState("0")
  const [paymentMethod, setPaymentMethod] = useState("CASH")
  const [notes, setNotes] = useState("")
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const saleSubmitKeyRef = useRef(createShopIdempotencyKey())
  const paySubmitKeyRef = useRef(createShopIdempotencyKey())
  const payAmountInputRef = useRef<HTMLInputElement | null>(null)
  const [appliedSaleProductPrefill, setAppliedSaleProductPrefill] = useState("")

  // Table Search & Filters
  const [salesSearch, setSalesSearch] = useState("")
  const [paymentFilter, setPaymentFilter] = useState<string>("ALL")
  const [dateFilter, setDateFilter] = useState<string>("")
  const [monthFilter, setMonthFilter] = useState<string>("")
  const [ledgerMode, setLedgerMode] = useState<"TRANSACTIONS" | "BY_DATE" | "BY_MONTH">("TRANSACTIONS")
  const [customerSearch, setCustomerSearch] = useState("")
  const [selectedLedgerCustomerId, setSelectedLedgerCustomerId] = useState<string | null>(null)

  // Add / Edit Shop Customer state
  const [showCustomerForm, setShowCustomerForm] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<ShopCustomer | null>(null)
  const [custName, setCustName] = useState("")
  const [custPhone, setCustPhone] = useState("")
  const [custOpening, setCustOpening] = useState("0")
  const [custNotes, setCustNotes] = useState("")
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
  const [saleToCancel, setSaleToCancel] = useState<ShopSale | null>(null)
  const [recordToCancel, setRecordToCancel] = useState<ShopRecord | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [saleToDelete, setSaleToDelete] = useState<ShopSale | null>(null)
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

  const queryProductId = searchParams.get("product") || ""
  if (bundle && queryProductId && appliedSaleProductPrefill !== queryProductId) {
    setAppliedSaleProductPrefill(queryProductId)
    const prod = productMap.get(queryProductId)
    if (prod) {
      const inv = inventoryMap.get(queryProductId)
      const defPrice = getDefaultSellingRate(prod, saleType, inv?.costPrice ?? prod.buying_cost ?? 0)
      setLines((prev) => {
        const first = prev[0] || {
          key: makeDraftKey(),
          productId: "",
          quantity: "1",
          sellingPrice: "0",
          isCustomPrice: false,
          notes: "",
        }
        const updatedFirst: DraftLine = {
          ...first,
          productId: prod.id,
          sellingPrice: String(defPrice),
          unitCost: inv?.costPrice ?? prod.buying_cost ?? 0,
          isCustomPrice: false,
        }
        return prev.length > 1 ? [updatedFirst, ...prev.slice(1)] : [updatedFirst]
      })
    }
  }

  const handleSaleTypeChange = (nextType: ShopSaleType) => {
    setSaleType(nextType)
    setLines((prev) =>
      prev.map((line) => {
        if (!line.productId || line.isCustomPrice) return line
        const prod = productMap.get(line.productId)
        const inv = inventoryMap.get(line.productId)
        return {
          ...line,
          sellingPrice: String(getDefaultSellingRate(prod, nextType, inv?.costPrice ?? prod?.buying_cost ?? 0)),
        }
      })
    )
  }

  const handleProductChange = (key: string, productId: string) => {
    const prod = productMap.get(productId)
    const inv = inventoryMap.get(productId)
    const defPrice = prod ? getDefaultSellingRate(prod, saleType, inv?.costPrice ?? prod.buying_cost ?? 0) : 0
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              productId,
              sellingPrice: String(defPrice),
              unitCost: inv?.costPrice ?? prod?.buying_cost ?? 0,
              isCustomPrice: false,
            }
          : l
      )
    )
  }

  const resetForm = () => {
    setEditingSale(null)
    setSaleDate(getShopLocalDate())
    setCustomerId("")
    setLines([
      { key: makeDraftKey(), productId: "", quantity: "1", sellingPrice: "0", isCustomPrice: false, notes: "" },
    ])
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
      map.set(it.product_id, (map.get(it.product_id) || 0) + Number(it.quantity || 0))
    }
    return map
  }, [editingSale])

  const startEditSale = (sale: ShopSale) => {
    setEditingSale(sale)
    setSaleType(sale.sale_type)
    setSaleDate(sale.sale_date)
    setCustomerId(sale.customer_id || "")
    setLines(
      (sale.items || []).length > 0
        ? (sale.items || []).map((it) => ({
            key: makeDraftKey(),
            productId: it.product_id,
            quantity: String(it.quantity),
            sellingPrice: String(it.selling_price),
            unitCost: Number(it.unit_cost),
            isCustomPrice: true,
            notes: it.notes || "",
          }))
        : [{ key: makeDraftKey(), productId: "", quantity: "1", sellingPrice: "0", isCustomPrice: false, notes: "" }]
    )
    setAmountPaid(String(sale.amount_paid))
    setPaymentMethod(sale.payment_method)
    setNotes(sale.notes || "")
    setFormError(null)
  }

  const liveCalculation = useMemo(() => {
    try {
      const validLines = lines
        .filter((l) => l.productId && Number(l.quantity) > 0)
        .map((l) => {
          const invCost = inventoryMap.get(l.productId)?.costPrice
          const prodCost = productMap.get(l.productId)?.buying_cost
          return {
            productId: l.productId,
            quantity: Number(l.quantity),
            unitCost: l.unitCost ?? invCost ?? prodCost ?? 0,
            sellingPrice: Number(l.sellingPrice || 0),
            notes: l.notes,
          }
        })
      if (!validLines.length) return { error: null, result: null }
      const result = calculateSaleDraftTotals(validLines, Number(amountPaid || 0))
      return { error: null, result }
    } catch (e) {
      return { error: (e as Error).message, result: null }
    }
  }, [lines, amountPaid, inventoryMap, productMap])

  const balanceStripSummary = useMemo(() => {
    if (!bundle) return null
    return buildShopBalanceStripSummary(bundle)
  }, [bundle])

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
    const owedCount = sortedRows.filter((r) => r.outstandingBalance > 0).length
    const settledCount = sortedRows.length - owedCount
    const q = customerSearch.trim().toLowerCase()
    const filteredRows = sortedRows.filter((c) => {
      if (customerBalanceFilter === "OWED" && c.outstandingBalance <= 0) return false
      if (customerBalanceFilter === "SETTLED" && c.outstandingBalance > 0) return false
      if (q && !`${c.customerName} ${c.phone || ""}`.toLowerCase().includes(q)) return false
      return true
    })
    return {
      ...summary,
      rows: sortedRows,
      counts: {
        all: sortedRows.length,
        owed: owedCount,
        settled: settledCount,
      },
      filteredRows,
    }
  }, [bundle, customerSearch, customerBalanceFilter])

  const editingSaleLinkedPaid = useMemo(() => {
    if (!editingSale || !customerReceivables) return 0
    return customerReceivables.linkedPaymentBySaleId.get(editingSale.id) || 0
  }, [editingSale, customerReceivables])

  const customerPaymentRecords = useMemo(() => {
    if (!bundle) return []
    return bundle.records.filter((r) => r.record_type === "CUSTOMER_PAYMENT")
  }, [bundle])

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

  const salesBreakdown = useMemo(() => {
    if (!bundle) return null
    return buildShopSalesBreakdownByDateAndMonth(bundle, salesSnapshotFilter)
  }, [bundle, salesSnapshotFilter])

  const filteredByDateRows = useMemo(() => {
    if (!salesBreakdown) return []
    return salesBreakdown.byDate.filter((r) => {
      if (dateFilter && r.date !== dateFilter) return false
      if (monthFilter && !r.date.startsWith(monthFilter)) return false
      return true
    })
  }, [salesBreakdown, dateFilter, monthFilter])

  const filteredByMonthRows = useMemo(() => {
    if (!salesBreakdown) return []
    return salesBreakdown.byMonth.filter((r) => {
      if (monthFilter && r.month !== monthFilter) return false
      return true
    })
  }, [salesBreakdown, monthFilter])

  const filteredSales = useMemo(() => {
    if (!bundle) return []
    const q = salesSearch.trim().toLowerCase()
    return bundle.sales.filter((s) => {
      if ((activeView === "RETAIL" || activeView === "WHOLESALE") && s.sale_type !== activeView) {
        return false
      }
      if (dateFilter && s.sale_date.slice(0, 10) !== dateFilter) return false
      if (!dateFilter && monthFilter && s.sale_date.slice(0, 7) !== monthFilter) return false
      if (paymentFilter === "CANCELLED" && s.status !== "CANCELLED") return false
      if (
        (paymentFilter === "PAID" || paymentFilter === "PARTIAL" || paymentFilter === "UNPAID") &&
        (s.status !== "COMPLETED" || s.payment_status !== paymentFilter)
      ) {
        return false
      }
      if (q) {
        const itemNames = (s.items || []).map((i) => `${i.product?.name || ""} ${i.notes || ""}`).join(" ")
        const hay = `${s.sale_date} ${s.customer?.name || "walk-in"} ${s.sale_type} ${itemNames}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [bundle, activeView, paymentFilter, salesSearch, dateFilter, monthFilter])

  const filteredSalesTotals = useMemo(() => {
    let revenue = 0
    let cost = 0
    let count = 0
    for (const s of filteredSales) {
      if (s.status !== "COMPLETED") continue
      count += 1
      revenue = roundINR(revenue + Number(s.total_amount || 0))
      cost = roundINR(cost + Number(s.total_cost || 0))
    }
    return {
      count,
      revenue,
      profit: roundINR(revenue - cost),
    }
  }, [filteredSales])

  const salesPagination = useShopPagination(filteredSales, 25)
  const customerPagination = useShopPagination(customerReceivables?.filteredRows || [], 25)

  const handleSubmitSale = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setFormError(null)
    if (!workspaceId) {
      setFormError("Active business workspace is required.")
      return
    }

    const parsedItems = lines.map((l) => ({
      product_id: l.productId,
      quantity: Number(l.quantity),
      selling_price: Number(l.sellingPrice),
      ...(l.unitCost !== undefined ? { unit_cost: Number(l.unitCost) } : {}),
      notes: l.notes,
    }))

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

    const reqByProduct = new Map<string, number>()
    for (const it of parsedItems) {
      reqByProduct.set(it.product_id, (reqByProduct.get(it.product_id) || 0) + it.quantity)
    }
    for (const [pid, qty] of reqByProduct.entries()) {
      const avail = (inventoryMap.get(pid)?.qty || 0) + (editingOldQtyMap.get(pid) || 0)
      if (qty > avail) {
        const name = productMap.get(pid)?.name || "selected product"
        setFormError(`Insufficient Shop stock for ${name}: available ${avail}, requested ${qty}.`)
        return
      }
    }

    if (liveCalculation.error) {
      setFormError(liveCalculation.error)
      return
    }

    const totalAmt = liveCalculation.result?.totalAmount || 0
    const paidNum = Number(amountPaid || 0)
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

    setSubmitting(true)
    try {
      await saveShopSale({
        workspace_id: workspaceId,
        sale_id: editingSale?.id || null,
        sale_type: saleType,
        customer_id: customerId || null,
        sale_date: saleDate,
        amount_paid: Number(amountPaid || 0),
        payment_method: paymentMethod,
        notes,
        idempotency_key: editingSale ? undefined : saleSubmitKeyRef.current,
        items: parsedItems,
      })
      resetForm()
      invalidateShop()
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
    try {
      if (editingCustomer) {
        await updateShopCustomer(editingCustomer.id, workspaceId, {
          name: custName,
          phone: custPhone || null,
          opening_balance: Number(custOpening || 0),
          notes: custNotes || null,
        })
      } else {
        const created = await createShopCustomer({
          workspace_id: workspaceId,
          name: custName,
          phone: custPhone,
          opening_balance: Number(custOpening || 0),
          notes: custNotes,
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
      if (saleToCancel) {
        await cancelShopSale(workspaceId, saleToCancel.id, "Cancelled from Shop Sales")
        setSaleToCancel(null)
      } else if (recordToCancel) {
        await cancelShopRecord(workspaceId, recordToCancel.id)
        setRecordToCancel(null)
      }
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
      setSaleToCancel(null)
      setRecordToCancel(null)
    } finally {
      setCancelling(false)
    }
  }

  const handleConfirmDelete = async () => {
    setDeleteError(null)
    try {
      if (saleToDelete) {
        await deleteSaleMutation.mutateAsync(saleToDelete.id)
        if (editingSale?.id === saleToDelete.id) setEditingSale(null)
        setSaleToDelete(null)
      } else if (recordToDelete) {
        await deleteRecordMutation.mutateAsync(recordToDelete.id)
        setRecordToDelete(null)
      }
    } catch (err) {
      setDeleteError((err as Error).message)
      setSaleToDelete(null)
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

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title={activeView === "CUSTOMERS" ? "Resell Dealers & Customers" : "Shop Sales"}
        badge={activeView === "CUSTOMERS" ? "Wholesale Receivables & Ledger" : "Unified Retail & Wholesale"}
        description={
          activeView === "CUSTOMERS"
            ? "Wholesale dealers we resell to & Shop customers — receivables, wholesale sales history, and payment collection."
            : "Record multi-product Retail and Wholesale Shop sales sharing isolated Shop inventory and Shop customers."
        }
        actions={
          <button
            type="button"
            onClick={() => downloadCSV("shop_sales_report", buildShopReportCSV("SHOP_SALES", bundle), getShopLocalDate())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Sales CSV
          </button>
        }
      />

      <ShopSubNav />

      {activeView !== "CUSTOMERS" && salesSnapshots && (
        <ShopSalesSummaryStrip
          snapshots={salesSnapshots}
          saleTypeFilter={salesSnapshotFilter}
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

      {/* UNIFIED MULTI-PRODUCT CREATE / EDIT SALE FORM */}
      <SectionCard
        title={editingSale ? "Edit Sale" : "Create Sale"}
        description="Select Retail or Wholesale, add multiple products, customize line rates & notes, and record payment"
        action={
          editingSale ? (
            <button type="button" onClick={resetForm} className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer">
              Cancel Edit
            </button>
          ) : undefined
        }
      >
        <form onSubmit={handleSubmitSale} className="space-y-4">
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <span className="block text-xs font-semibold text-[#172B4D] mb-1">Sale Type</span>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Sale Type">
                {(["RETAIL", "WHOLESALE"] as ShopSaleType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleSaleTypeChange(t)}
                    aria-pressed={saleType === t}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                      saleType === t
                        ? "bg-[#2563EB] text-white border-[#2563EB]"
                        : "bg-slate-50 text-[#52627A] border-[#D9E0E8] hover:bg-slate-100"
                    }`}
                  >
                    {t === "RETAIL" ? "Retail" : "Wholesale"}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="shop-sale-date" className="block text-xs font-semibold text-[#172B4D] mb-1">
                Sale Date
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

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="shop-sale-customer" className="text-xs font-semibold text-[#172B4D]">
                  Customer (Optional for Full Paid)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCustomer(null)
                    setShowCustomerForm((v) => !v)
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                >
                  <UserPlus className="w-3 h-3" /> Add Customer
                </button>
              </div>
              <select
                id="shop-sale-customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white"
              >
                <option value="">Walk-in / Cash Customer</option>
                {bundle.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {showCustomerForm && (
            <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200 flex flex-wrap items-end gap-2">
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
                  placeholder="Customer full name"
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
          )}

          {/* Product Line Items */}
          <div className="border border-[#D9E0E8] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-3 py-2">Product (Shop Stock)</th>
                  <th className="text-right px-3 py-2">Avail</th>
                  <th className="text-right px-3 py-2">Unit Cost</th>
                  <th className="text-right px-3 py-2">Qty</th>
                  <th className="text-right px-3 py-2">Selling Rate (₹)</th>
                  <th className="text-left px-3 py-2">Line Notes</th>
                  <th className="text-right px-3 py-2">Line Total</th>
                  <th className="text-right px-3 py-2">Profit</th>
                  <th className="text-center px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((line, idx) => {
                  const inv = line.productId ? inventoryMap.get(line.productId) : undefined
                  const availQty = (inv?.qty ?? 0) + (line.productId ? editingOldQtyMap.get(line.productId) || 0 : 0)
                  const unitCost = line.unitCost ?? inv?.costPrice ?? 0
                  const qtyNum = Number(line.quantity || 0)
                  const priceNum = Number(line.sellingPrice || 0)
                  const lineRev = roundINR(qtyNum * priceNum)
                  const lineProfit = roundINR(lineRev - qtyNum * unitCost)

                  return (
                    <tr key={line.key}>
                      <td className="px-3 py-2 min-w-[200px]">
                        <select
                          aria-label={`Product line ${idx + 1}`}
                          value={line.productId}
                          onChange={(e) => handleProductChange(line.key, e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
                          required
                        >
                          <option value="">Select product...</option>
                          {bundle.products.map((p) => {
                            const st = inventoryMap.get(p.id)?.qty ?? 0
                            return (
                              <option key={p.id} value={p.id}>
                                {p.name} (Stock: {st} {p.unit})
                              </option>
                            )
                          })}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{availQty}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatINR(unitCost)}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          aria-label={`Quantity line ${idx + 1}`}
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, quantity: e.target.value } : l))
                            )
                          }
                          className="w-20 px-2 py-1 text-right font-mono border border-[#D9E0E8] rounded-lg"
                          required
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={`Selling rate line ${idx + 1}`}
                          value={line.sellingPrice}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) =>
                                l.key === line.key
                                  ? { ...l, sellingPrice: e.target.value, isCustomPrice: true }
                                  : l
                              )
                            )
                          }
                          className="w-24 px-2 py-1 text-right font-mono border border-[#D9E0E8] rounded-lg"
                          required
                        />
                      </td>
                      <td className="px-3 py-2 min-w-[130px]">
                        <input
                          type="text"
                          aria-label={`Notes line ${idx + 1}`}
                          placeholder="Optional note"
                          value={line.notes}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, notes: e.target.value } : l))
                            )
                          }
                          className="w-full px-2 py-1 text-xs border border-[#D9E0E8] rounded-lg"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">{formatINR(lineRev)}</td>
                      <td className={`px-3 py-2 text-right font-mono font-semibold ${lineProfit < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                        {formatINR(lineProfit)}
                      </td>
                      <td className="px-2 py-2 text-center">
                        {lines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                            aria-label="Remove line"
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="px-3 py-2 bg-slate-50/70 border-t border-[#D9E0E8] flex items-center justify-between">
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { key: makeDraftKey(), productId: "", quantity: "1", sellingPrice: "0", isCustomPrice: false, notes: "" },
                  ])
                }
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Product Line
              </button>
              <span className="text-[11px] text-[#66758A]">
                Default rate follows {saleType} price and can be customized per line.
              </span>
            </div>
          </div>

          {/* Payment & Submission Row */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-3 items-end">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="sale-paid" className="text-xs font-semibold text-[#172B4D]">
                  Amount Paid Now (₹)
                </label>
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
              </div>
              <input
                id="sale-paid"
                type="number"
                step="0.01"
                min="0"
                value={amountPaid}
                onChange={(e) => setAmountPaid(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-[#D9E0E8] rounded-xl"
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
              <select
                id="sale-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white"
              >
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
                <option value="BANK">BANK</option>
                <option value="CREDIT">CREDIT</option>
                <option value="OTHER">OTHER</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="sale-notes" className="block text-xs font-semibold text-[#172B4D] mb-1">
                Sale Notes
              </label>
              <input
                id="sale-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional order notes..."
                className="w-full px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl"
              />
            </div>
            <div className="flex flex-col justify-end gap-1.5">
              {liveCalculation.result && (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-[#D9E0E8] text-[11px] space-y-0.5">
                  <div className="flex justify-between">
                    <span>Total:</span>
                    <span className="font-mono font-bold">{formatINR(liveCalculation.result.totalAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Est. Profit:</span>
                    <span className="font-mono font-bold text-emerald-700">{formatINR(liveCalculation.result.grossProfit)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Balance Due:</span>
                    <span className="font-mono font-bold text-rose-600">{formatINR(liveCalculation.result.balanceDue)}</span>
                  </div>
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs"
              >
                {submitting
                  ? "Saving..."
                  : editingSale
                  ? "Update Sale"
                  : `Save ${saleType === "RETAIL" ? "Retail" : "Wholesale"} Sale`}
              </button>
            </div>
          </div>
        </form>
      </SectionCard>

      {/* Sub-view Switch Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Sales ledger views">
          {(
            [
              { id: "ALL", label: "All Sales" },
              { id: "RETAIL", label: "Retail Sales" },
              { id: "WHOLESALE", label: "Wholesale Sales" },
              { id: "CUSTOMERS", label: "Resell Dealers & Customers" },
            ] as Array<{ id: ShopSalesView; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeView === t.id}
              onClick={() => setActiveView(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                activeView === t.id
                  ? "bg-[#172B4D] text-white border-[#172B4D]"
                  : "bg-white text-[#52627A] border-[#D9E0E8] hover:bg-slate-50"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeView !== "CUSTOMERS" ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search sales"
              placeholder="Search customer, item..."
              value={salesSearch}
              onChange={(e) => setSalesSearch(e.target.value)}
              className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            <select
              aria-label="Filter sales by month"
              value={monthFilter}
              onChange={(e) => {
                setMonthFilter(e.target.value)
                setDateFilter("")
              }}
              className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            >
              <option value="">All Months</option>
              {(salesBreakdown?.availableMonths || []).map((m) => (
                <option key={m} value={m}>
                  {formatShopMonthLabel(m)}
                </option>
              ))}
            </select>
            <input
              type="date"
              aria-label="Filter sales by date"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value)
                if (e.target.value) setMonthFilter("")
              }}
              className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            {(dateFilter || monthFilter) && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter("")
                  setMonthFilter("")
                }}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-[#D9E0E8] bg-white hover:bg-slate-50 text-[#52627A] cursor-pointer"
              >
                Clear Date
              </button>
            )}
            <select
              aria-label="Filter sales status"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="PAID">Paid</option>
              <option value="PARTIAL">Partial</option>
              <option value="UNPAID">Unpaid / Credit</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
        ) : (
          <input
            type="search"
            aria-label="Search customers"
            placeholder="Search customer name or phone..."
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
            className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
          />
        )}
      </div>

      {/* SALES LIST OR CUSTOMERS & RECEIVABLES */}
      {activeView !== "CUSTOMERS" ? (
        <SectionCard
          title={
            activeView === "ALL"
              ? "All Shop Sales"
              : activeView === "RETAIL"
              ? "Retail Sales View"
              : "Wholesale Sales View"
          }
          description={
            dateFilter
              ? `Filtered by Date: ${dateFilter} • ${filteredSalesTotals.count} sale(s) • Total ${formatINR(filteredSalesTotals.revenue)} • Profit ${formatINR(filteredSalesTotals.profit)}`
              : monthFilter
              ? `Filtered by Month: ${formatShopMonthLabel(monthFilter)} • ${filteredSalesTotals.count} sale(s) • Total ${formatINR(filteredSalesTotals.revenue)} • Profit ${formatINR(filteredSalesTotals.profit)}`
              : "Multi-product sales with preserved cost & rate snapshots"
          }
          action={
            <div className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-100 p-0.5" role="tablist" aria-label="Sales grouping">
              {(
                [
                  { id: "TRANSACTIONS", label: "Transactions" },
                  { id: "BY_DATE", label: "By Date" },
                  { id: "BY_MONTH", label: "By Month" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={ledgerMode === m.id}
                  onClick={() => setLedgerMode(m.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    ledgerMode === m.id ? "bg-white text-[#2563EB] shadow-2xs" : "text-[#52627A] hover:text-[#172B4D]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          }
        >
          <ShopInlineActionError message={deleteError} onDismiss={() => setDeleteError(null)} />
          {ledgerMode === "BY_DATE" ? (
            <ShopSalesDateTable
              rows={filteredByDateRows}
              onSelectDate={(date) => {
                setDateFilter(date)
                setMonthFilter("")
                setLedgerMode("TRANSACTIONS")
              }}
            />
          ) : ledgerMode === "BY_MONTH" ? (
            <ShopSalesMonthTable
              rows={filteredByMonthRows}
              onSelectMonth={(month) => {
                setMonthFilter(month)
                setDateFilter("")
                setLedgerMode("TRANSACTIONS")
              }}
            />
          ) : filteredSales.length === 0 ? (
            <p className="text-xs text-[#66758A]">No matching sales found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-[#66758A] font-semibold">
                  <tr>
                    <th className="text-left px-3 py-2">Date</th>
                    <th className="text-left px-3 py-2">Type</th>
                    <th className="text-left px-3 py-2">Customer</th>
                    <th className="text-left px-3 py-2">Products</th>
                    <th className="text-right px-3 py-2">Revenue</th>
                    <th className="text-right px-3 py-2">Cost</th>
                    <th className="text-right px-3 py-2">Profit</th>
                    <th className="text-right px-3 py-2">Paid Total</th>
                    <th className="text-right px-3 py-2">Due</th>
                    <th className="text-center px-3 py-2">Status</th>
                    <th className="text-right px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {salesPagination.pageItems.map((s) => {
                    const laterPaid = customerReceivables?.linkedPaymentBySaleId.get(s.id) || 0
                    const totalPaid = roundINR(Number(s.amount_paid || 0) + laterPaid)
                    const remDue = Math.max(0, roundINR(Number(s.total_amount || 0) - totalPaid))
                    const profit = roundINR(Number(s.total_amount || 0) - Number(s.total_cost || 0))
                    return (
                      <tr key={s.id} className={s.status === "CANCELLED" ? "opacity-60 bg-slate-50" : "hover:bg-slate-50/60"}>
                        <td className="px-3 py-2 font-mono">{s.sale_date}</td>
                        <td className="px-3 py-2">
                          <StatusBadge status={s.sale_type === "WHOLESALE" ? "info" : "neutral"} label={s.sale_type} />
                        </td>
                        <td className="px-3 py-2">{s.customer?.name || "Walk-in"}</td>
                        <td className="px-3 py-2 text-[#52627A]">
                          {(s.items || [])
                            .map((i) => `${i.product?.name || "Item"} (${i.quantity} × ₹${i.selling_price}${i.notes ? ` — ${i.notes}` : ""})`)
                            .join(", ")}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{formatINR(s.total_amount)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatINR(s.total_cost)}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">{formatINR(profit)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatINR(totalPaid)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-rose-600">{formatINR(remDue)}</td>
                        <td className="px-3 py-2 text-center">
                          {s.status === "CANCELLED" ? (
                            <StatusBadge status="danger" label="CANCELLED" />
                          ) : (
                            <StatusBadge
                              status={remDue === 0 ? "success" : totalPaid > 0 ? "warning" : "danger"}
                              label={remDue === 0 ? "PAID" : totalPaid > 0 ? "PARTIAL" : "UNPAID"}
                            />
                          )}
                        </td>
                        <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                          {canWriteShop ? (
                            <>
                              {s.status === "COMPLETED" && (
                                <>
                                  <button type="button" onClick={() => startEditSale(s)} className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer">
                                    Edit
                                  </button>
                                  <button type="button" onClick={() => setSaleToCancel(s)} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                                    Cancel
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null)
                                  setSaleToDelete(s)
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
                page={salesPagination.page}
                totalPages={salesPagination.totalPages}
                totalItems={salesPagination.totalItems}
                onPageChange={salesPagination.setPage}
              />
            </div>
          )}
        </SectionCard>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <SectionCard
              title="Resell Dealers & Customer Receivables"
              description="Wholesale resell buyers & Shop customers with receivables and sales history (isolated from Personal Ledger & legacy wholesale)"
              className="lg:col-span-2"
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-50 p-0.5"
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
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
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
                  <input
                    type="search"
                    aria-label="Search resell dealers"
                    placeholder="Search resell dealers..."
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
                  />
                </div>
              }
            >
              {customerPagination.pageItems.length === 0 ? (
                <p className="text-xs text-[#66758A]">No Shop customers found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-[#66758A] font-semibold">
                      <tr>
                        <th className="text-left px-3 py-2">Customer</th>
                        <th className="text-right px-3 py-2">Opening</th>
                        <th className="text-right px-3 py-2">Billed</th>
                        <th className="text-right px-3 py-2">Paid Total</th>
                        <th className="text-right px-3 py-2">Outstanding</th>
                        <th className="text-right px-3 py-2">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {customerPagination.pageItems.map((c) => {
                        const rawCust = bundle.customers.find((x) => x.id === c.customerId)
                        const wholesaleCount = bundle.sales.filter(
                          (s) => s.status === "COMPLETED" && s.sale_type === "WHOLESALE" && s.customer_id === c.customerId
                        ).length
                        return (
                          <tr key={c.customerId}>
                            <td className="px-3 py-2 font-semibold">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>{c.customerName}</span>
                                {wholesaleCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#2563EB] text-[10px] font-semibold">
                                    {wholesaleCount} Wholesale
                                  </span>
                                )}
                              </div>
                              {c.phone && <div className="text-[10px] font-normal text-[#66758A]">{c.phone}</div>}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{formatINR(c.openingBalance)}</td>
                            <td className="px-3 py-2 text-right font-mono">{formatINR(c.totalSales)}</td>
                            <td className="px-3 py-2 text-right font-mono">{formatINR(c.paidAtSale + c.laterPayments)}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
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
                            <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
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
                                onClick={() => {
                                  setEditingSale(null)
                                  setSaleType("WHOLESALE")
                                  setCustomerId(c.customerId)
                                  setActiveView("WHOLESALE")
                                }}
                                className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                              >
                                + Wholesale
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

            <SectionCard title="Receive Customer Payment" description="Quick payment — updates balance automatically">
              <form onSubmit={handleRecordCustomerPayment} className="space-y-3 text-xs">
                {payError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">{payError}</div>
                )}
                <div>
                  <label htmlFor="rc-cust" className="block font-semibold mb-1">Customer</label>
                  <select
                    id="rc-cust"
                    value={payCustomerId}
                    onChange={(e) => {
                      setPayCustomerId(e.target.value)
                      setPaySaleId("")
                      setPayAmount("")
                      setPayError(null)
                    }}
                    className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl"
                    required
                  >
                    <option value="">Select customer...</option>
                    {bundle.customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rc-sale" className="block font-semibold mb-1">Apply to Sale (Optional)</label>
                  <select
                    id="rc-sale"
                    value={paySaleId}
                    onChange={(e) => {
                      setPaySaleId(e.target.value)
                      setPayAmount("")
                      setPayError(null)
                    }}
                    className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl"
                  >
                    <option value="">General Account Settlement</option>
                    {unpaidSalesForSelectedCustomer.map(({ sale: s, remainingDue: rem }) => (
                      <option key={s.id} value={s.id}>
                        {s.sale_date} ({s.sale_type}) — Due {formatINR(rem)}
                      </option>
                    ))}
                  </select>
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
                    <select id="rc-meth" value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="w-full px-2 py-1.5 border border-[#D9E0E8] rounded-lg">
                      <option value="CASH">CASH</option>
                      <option value="UPI">UPI</option>
                      <option value="BANK">BANK</option>
                      <option value="OTHER">OTHER</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="rc-notes" className="block font-semibold mb-1">Notes</label>
                  <input id="rc-notes" type="text" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg" />
                  <ShopQuickNoteChips activeNote={payNotes} onSelectNote={setPayNotes} />
                </div>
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
        open={Boolean(saleToCancel || recordToCancel)}
        onOpenChange={(open) => {
          if (!open) {
            setSaleToCancel(null)
            setRecordToCancel(null)
          }
        }}
        title={saleToCancel ? "Cancel Shop Sale" : "Cancel Customer Payment"}
        description={
          saleToCancel
            ? "Cancel this sale? All Shop inventory quantities sold in this transaction will be restored automatically."
            : "Cancel this customer payment record? Customer balance will update immediately."
        }
        confirmLabel={saleToCancel ? "Cancel Sale" : "Cancel Payment"}
        onConfirm={handleConfirmCancel}
        isLoading={cancelling}
      />

      <ShopDeleteConfirmDialog
        open={Boolean(saleToDelete || recordToDelete)}
        onOpenChange={(open) => {
          if (!open) {
            setSaleToDelete(null)
            setRecordToDelete(null)
          }
        }}
        title={saleToDelete ? "Delete Shop Sale" : "Delete Customer Payment"}
        isCancelled={(saleToDelete?.status ?? recordToDelete?.status) === "CANCELLED"}
        onConfirm={handleConfirmDelete}
        isLoading={deleteSaleMutation.isPending || deleteRecordMutation.isPending}
      />
    </PageContainer>
  )
}
