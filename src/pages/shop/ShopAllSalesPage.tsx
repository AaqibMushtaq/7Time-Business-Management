import { useContext, useEffect, useMemo, useRef, useState } from "react"
import {
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  ShieldAlert,
  TrendingUp,
  Wallet,
  Banknote,
  AlertCircle,
  X,
  Plus,
  Trash2,
} from "lucide-react"
import {
  PageContainer,
  PageHeader,
  SectionCard,
  StatusBadge,
  ConfirmDialog,
  LoadingState,
} from "@/components/shared"
import { useAuth } from "@/components/auth/useAuth"
import { RealtimeSyncContext } from "@/components/realtime/RealtimeSyncContext"
import { useDeleteShopSale, useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopReportCSV,
  buildShopSalesBreakdownByDateAndMonth,
  cancelShopSale,
  createShopIdempotencyKey,
  formatShopMonthLabel,
  saveShopSale,
} from "@/services/shopService"
import {
  calculateSaleDraftTotals,
  computeCustomerReceivables,
  decodeShopSaleInvoiceNotes,
  encodeShopSaleInvoiceNotes,
  formatCustomerInvoiceQuantity,
  formatINR,
  getShopLocalDate,
  roundINR,
  roundQty,
} from "@/lib/shopAccounting"
import {
  SHOP_SALES_VAULT_LOCKOUT_MS,
  SHOP_SALES_VAULT_MAX_ATTEMPTS,
  SHOP_SALES_VAULT_MIN_LENGTH,
  createVaultConfig,
  readVaultConfigFromUserMetadata,
  saveVaultConfigToSupabaseUser,
  verifyAccountLoginPassword,
  verifyVaultPassword,
  type ShopSalesVaultConfig,
} from "@/lib/shopSalesVault"
import { downloadCSV } from "@/lib/utils"
import type { ShopSale, ShopSaleType, ShopSaleTypeFilter } from "@/types/shop"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"
import { QuantityInput } from "@/components/ui/QuantityInput"
import { ShopSubNav } from "./components/ShopSubNav"
import { ShopErrorState } from "./components/ShopErrorState"
import { ShopPaginationBar } from "./components/ShopPaginationBar"
import { useShopPagination } from "./components/useShopPagination"
import { ShopSalesDateTable, ShopSalesMonthTable } from "./components/ShopSalesDateMonthTable"
import { ShopDeleteConfirmDialog, ShopInlineActionError } from "./components/ShopDeleteConfirmDialog"
import {
  ShopSalesInvoicePreview,
  type ShopInvoicePreviewModel,
} from "./components/ShopSalesInvoicePreview"

const SALES_STATUS_FILTER_OPTIONS: AppDropdownOption<string>[] = [
  { value: "ALL", label: "All Statuses" },
  { value: "PAID", label: "Paid", metaTone: "emerald" },
  { value: "PARTIAL", label: "Partial", metaTone: "amber" },
  { value: "UNPAID", label: "Unpaid / Credit", metaTone: "rose" },
  { value: "CANCELLED", label: "Cancelled", metaTone: "neutral" },
]

const PAYMENT_METHOD_OPTIONS: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "BANK" },
  { value: "CREDIT", label: "CREDIT" },
  { value: "OTHER", label: "OTHER" },
]

const SALE_TYPE_OPTIONS: AppDropdownOption<ShopSaleType>[] = [
  { value: "RETAIL", label: "RETAIL" },
  { value: "WHOLESALE", label: "WHOLESALE" },
]

interface EditSaleLine {
  key: string
  productId: string
  quantity: string
  sellingPrice: string
  unitCost: number
  notes: string
}

export default function ShopAllSalesPage() {
  const { user, refreshProfile } = useAuth()
  const { isConnected } = useContext(RealtimeSyncContext)
  const {
    data: bundle,
    workspaceId,
    isLoading,
    isError,
    error,
    canRetry,
    canWriteShop,
    refetch,
    invalidateShop,
  } = useShopWorkspaceBundle()
  const deleteSaleMutation = useDeleteShopSale(workspaceId)

  // Vault state lives strictly in memory (never localStorage/sessionStorage).
  const metadataVaultConfig = useMemo(
    () =>
      readVaultConfigFromUserMetadata(
        (user?.user_metadata as Record<string, unknown> | undefined) ?? null
      ),
    [user?.user_metadata]
  )
  const [localVaultConfig, setLocalVaultConfig] = useState<ShopSalesVaultConfig | null>(null)
  const activeVaultConfig = localVaultConfig ?? metadataVaultConfig

  const [isUnlocked, setIsUnlocked] = useState(false)
  const [unlockPassword, setUnlockPassword] = useState("")
  const [showUnlockPassword, setShowUnlockPassword] = useState(false)
  const [vaultError, setVaultError] = useState<string | null>(null)
  const [vaultBusy, setVaultBusy] = useState(false)
  const [failedAttempts, setFailedAttempts] = useState(0)
  const [lockoutUntil, setLockoutUntil] = useState<number | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  // First-time setup state
  const [setupPassword, setSetupPassword] = useState("")
  const [setupConfirm, setSetupConfirm] = useState("")
  const [showSetupPassword, setShowSetupPassword] = useState(false)

  // Recovery ("Verify with Account Login") state
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [accountLoginPassword, setAccountLoginPassword] = useState("")
  const [showAccountPassword, setShowAccountPassword] = useState(false)
  const [recoveryNewVaultPassword, setRecoveryNewVaultPassword] = useState("")
  const [recoveryConfirmVaultPassword, setRecoveryConfirmVaultPassword] = useState("")

  // Change Password modal state
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false)
  const [changeAuthMode, setChangeAuthMode] = useState<"VAULT" | "ACCOUNT">("VAULT")
  const [currentVerifyPassword, setCurrentVerifyPassword] = useState("")
  const [newVaultPassword, setNewVaultPassword] = useState("")
  const [confirmNewVaultPassword, setConfirmNewVaultPassword] = useState("")
  const [changePasswordError, setChangePasswordError] = useState<string | null>(null)
  const [changePasswordSuccess, setChangePasswordSuccess] = useState<string | null>(null)
  const [changePasswordBusy, setChangePasswordBusy] = useState(false)

  // Unlocked ledger filters
  const [saleTypeFilter, setSaleTypeFilter] = useState<ShopSaleTypeFilter>("ALL")
  const [salesSearch, setSalesSearch] = useState("")
  const [paymentFilter, setPaymentFilter] = useState<string>("ALL")
  const [dateFilter, setDateFilter] = useState<string>("")
  const [monthFilter, setMonthFilter] = useState<string>("")
  const [ledgerMode, setLedgerMode] = useState<"TRANSACTIONS" | "BY_DATE" | "BY_MONTH">("TRANSACTIONS")

  // Actions state
  const [reprintInvoice, setReprintInvoice] = useState<ShopInvoicePreviewModel | null>(null)
  const [saleToCancel, setSaleToCancel] = useState<ShopSale | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [saleToDelete, setSaleToDelete] = useState<ShopSale | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // In-page Edit Sale modal state
  const [editingSale, setEditingSale] = useState<ShopSale | null>(null)
  const [editSaleType, setEditSaleType] = useState<ShopSaleType>("RETAIL")
  const [editSaleDate, setEditSaleDate] = useState("")
  const [editInvoiceNumber, setEditInvoiceNumber] = useState("")
  const [editCustomerId, setEditCustomerId] = useState("")
  const [editAmountPaid, setEditAmountPaid] = useState("0")
  const [editPaymentMethod, setEditPaymentMethod] = useState("CASH")
  const [editNotes, setEditNotes] = useState("")
  const [editLines, setEditLines] = useState<EditSaleLine[]>([])
  const [editError, setEditError] = useState<string | null>(null)
  const [editSaving, setEditSaving] = useState(false)
  const editSubmitKeyRef = useRef(createShopIdempotencyKey())

  // Always auto-lock on unmount
  useEffect(() => {
    return () => {
      setIsUnlocked(false)
      setUnlockPassword("")
      setSetupPassword("")
      setSetupConfirm("")
      setAccountLoginPassword("")
    }
  }, [])

  // Countdown tick while locked out after 5 failed attempts
  useEffect(() => {
    if (!lockoutUntil) return
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNowMs(current)
      if (current >= lockoutUntil) {
        setLockoutUntil(null)
        setFailedAttempts(0)
        setVaultError(null)
      }
    }, 500)
    return () => window.clearInterval(timer)
  }, [lockoutUntil])

  // Escape key closes modals cleanly
  useEffect(() => {
    if (!reprintInvoice && !showChangePasswordModal && !editingSale) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setReprintInvoice(null)
        setShowChangePasswordModal(false)
        setEditingSale(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [reprintInvoice, showChangePasswordModal, editingSale])

  const lockoutSecondsLeft = lockoutUntil ? Math.max(0, Math.ceil((lockoutUntil - nowMs) / 1000)) : 0
  const isLockedOut = lockoutSecondsLeft > 0

  const handleLockNow = () => {
    setIsUnlocked(false)
    setUnlockPassword("")
    setShowUnlockPassword(false)
    setVaultError(null)
    setRecoveryMode(false)
    setAccountLoginPassword("")
    setRecoveryNewVaultPassword("")
    setRecoveryConfirmVaultPassword("")
    setShowChangePasswordModal(false)
    setEditingSale(null)
    setReprintInvoice(null)
    setSaleToCancel(null)
    setSaleToDelete(null)
  }

  const handleFirstTimeSetup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (vaultBusy) return
    setVaultError(null)
    if (setupPassword.length < SHOP_SALES_VAULT_MIN_LENGTH) {
      setVaultError(`Owner password must be at least ${SHOP_SALES_VAULT_MIN_LENGTH} characters.`)
      return
    }
    if (setupPassword !== setupConfirm) {
      setVaultError("Passwords do not match.")
      return
    }
    setVaultBusy(true)
    try {
      const cfg = await createVaultConfig(setupPassword)
      await saveVaultConfigToSupabaseUser(cfg)
      setLocalVaultConfig(cfg)
      setSetupPassword("")
      setSetupConfirm("")
      setIsUnlocked(true)
      refreshProfile().catch(() => {})
    } catch (err) {
      setVaultError((err as Error).message || "Could not set up vault password.")
    } finally {
      setVaultBusy(false)
    }
  }

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (vaultBusy || isLockedOut || !activeVaultConfig) return
    setVaultError(null)
    if (!unlockPassword) {
      setVaultError("Please enter your Owner Password.")
      return
    }
    setVaultBusy(true)
    try {
      const ok = await verifyVaultPassword(unlockPassword, activeVaultConfig)
      if (!ok) {
        const nextFailed = failedAttempts + 1
        setFailedAttempts(nextFailed)
        setUnlockPassword("")
        if (nextFailed >= SHOP_SALES_VAULT_MAX_ATTEMPTS) {
          const until = Date.now() + SHOP_SALES_VAULT_LOCKOUT_MS
          setLockoutUntil(until)
          setNowMs(Date.now())
          setVaultError(
            `Too many incorrect attempts. Locked for ${Math.ceil(SHOP_SALES_VAULT_LOCKOUT_MS / 1000)} seconds.`
          )
        } else {
          setVaultError(
            `Incorrect Owner Password (${SHOP_SALES_VAULT_MAX_ATTEMPTS - nextFailed} attempt(s) remaining).`
          )
        }
        return
      }
      setFailedAttempts(0)
      setLockoutUntil(null)
      setUnlockPassword("")
      setIsUnlocked(true)
    } finally {
      setVaultBusy(false)
    }
  }

  const handleRecoveryUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (vaultBusy) return
    setVaultError(null)
    const email = user?.email || ""
    if (!email) {
      setVaultError("No signed-in email found for account verification.")
      return
    }
    if (!accountLoginPassword) {
      setVaultError("Enter your account login password to verify ownership.")
      return
    }
    if (recoveryNewVaultPassword) {
      if (recoveryNewVaultPassword.length < SHOP_SALES_VAULT_MIN_LENGTH) {
        setVaultError(`New vault password must be at least ${SHOP_SALES_VAULT_MIN_LENGTH} characters.`)
        return
      }
      if (recoveryNewVaultPassword !== recoveryConfirmVaultPassword) {
        setVaultError("New vault passwords do not match.")
        return
      }
    }

    setVaultBusy(true)
    try {
      const verified = await verifyAccountLoginPassword(email, accountLoginPassword)
      if (!verified) {
        setVaultError("Account login verification failed. Please check your password.")
        return
      }
      if (recoveryNewVaultPassword) {
        const cfg = await createVaultConfig(recoveryNewVaultPassword)
        await saveVaultConfigToSupabaseUser(cfg)
        setLocalVaultConfig(cfg)
        refreshProfile().catch(() => {})
      }
      setFailedAttempts(0)
      setLockoutUntil(null)
      setAccountLoginPassword("")
      setRecoveryNewVaultPassword("")
      setRecoveryConfirmVaultPassword("")
      setRecoveryMode(false)
      setIsUnlocked(true)
    } catch (err) {
      setVaultError((err as Error).message || "Recovery verification failed.")
    } finally {
      setVaultBusy(false)
    }
  }

  const handleChangeVaultPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (changePasswordBusy) return
    setChangePasswordError(null)
    setChangePasswordSuccess(null)

    if (!currentVerifyPassword) {
      setChangePasswordError(
        changeAuthMode === "VAULT"
          ? "Enter your current Owner Password."
          : "Enter your account login password."
      )
      return
    }
    if (newVaultPassword.length < SHOP_SALES_VAULT_MIN_LENGTH) {
      setChangePasswordError(`New password must be at least ${SHOP_SALES_VAULT_MIN_LENGTH} characters.`)
      return
    }
    if (newVaultPassword !== confirmNewVaultPassword) {
      setChangePasswordError("New passwords do not match.")
      return
    }

    setChangePasswordBusy(true)
    try {
      let verified = false
      if (changeAuthMode === "VAULT") {
        if (!activeVaultConfig) {
          setChangePasswordError("No existing vault password found.")
          return
        }
        verified = await verifyVaultPassword(currentVerifyPassword, activeVaultConfig)
        if (!verified) {
          setChangePasswordError("Current Owner Password is incorrect.")
          return
        }
      } else {
        const email = user?.email || ""
        if (!email) {
          setChangePasswordError("No signed-in email available for verification.")
          return
        }
        verified = await verifyAccountLoginPassword(email, currentVerifyPassword)
        if (!verified) {
          setChangePasswordError("Account login password is incorrect.")
          return
        }
      }

      const cfg = await createVaultConfig(newVaultPassword)
      await saveVaultConfigToSupabaseUser(cfg)
      setLocalVaultConfig(cfg)
      setCurrentVerifyPassword("")
      setNewVaultPassword("")
      setConfirmNewVaultPassword("")
      setChangePasswordSuccess("Owner Password updated successfully.")
      refreshProfile().catch(() => {})
    } catch (err) {
      setChangePasswordError((err as Error).message || "Failed to update Owner Password.")
    } finally {
      setChangePasswordBusy(false)
    }
  }

  // Only compute ledger aggregates when unlocked (and never render while locked)
  const customerReceivables = useMemo(() => {
    if (!isUnlocked || !bundle) return null
    return computeCustomerReceivables(bundle.sales, bundle.customers, bundle.records)
  }, [isUnlocked, bundle])

  const salesBreakdown = useMemo(() => {
    if (!isUnlocked || !bundle) return null
    return buildShopSalesBreakdownByDateAndMonth(bundle, saleTypeFilter)
  }, [isUnlocked, bundle, saleTypeFilter])

  const monthFilterDropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    return [
      { value: "", label: "All Months" },
      ...(salesBreakdown?.availableMonths || []).map((m) => ({
        value: m,
        label: formatShopMonthLabel(m),
      })),
    ]
  }, [salesBreakdown?.availableMonths])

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
    if (!isUnlocked || !bundle) return []
    const q = salesSearch.trim().toLowerCase()
    return bundle.sales.filter((s) => {
      if ((saleTypeFilter === "RETAIL" || saleTypeFilter === "WHOLESALE") && s.sale_type !== saleTypeFilter) {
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
  }, [isUnlocked, bundle, saleTypeFilter, paymentFilter, salesSearch, dateFilter, monthFilter])

  const filteredSalesTotals = useMemo(() => {
    let revenue = 0
    let cost = 0
    let balanceDue = 0
    let discountTotal = 0
    let discountedCount = 0
    let count = 0
    for (const s of filteredSales) {
      if (s.status !== "COMPLETED") continue
      count += 1
      const rev = Number(s.total_amount || 0)
      const c = Number(s.total_cost || 0)
      const disc = Number(s.discount_total || 0)
      if (disc > 0) {
        discountTotal = roundINR(discountTotal + disc)
        discountedCount += 1
      }
      const laterPaid = customerReceivables?.linkedPaymentBySaleId.get(s.id) || 0
      const totalPaid = roundINR(Number(s.amount_paid || 0) + laterPaid)
      const due = Math.max(0, roundINR(rev - totalPaid))
      revenue = roundINR(revenue + rev)
      cost = roundINR(cost + c)
      balanceDue = roundINR(balanceDue + due)
    }
    const profit = roundINR(revenue - cost)
    const marginPercent = revenue > 0 ? roundINR((profit / revenue) * 100) : 0
    return { count, revenue, cost, profit, balanceDue, discountTotal, discountedCount, marginPercent }
  }, [filteredSales, customerReceivables])

  const salesCounts = useMemo(() => {
    if (!isUnlocked || !bundle) return { all: 0, retail: 0, wholesale: 0 }
    let retail = 0
    let wholesale = 0
    for (const s of bundle.sales) {
      if (s.sale_type === "WHOLESALE") wholesale += 1
      else retail += 1
    }
    return { all: bundle.sales.length, retail, wholesale }
  }, [isUnlocked, bundle])

  const salesPagination = useShopPagination(filteredSales, 25)

  const buildInvoiceFromSavedSale = (sale: ShopSale): ShopInvoicePreviewModel => {
    const decoded = decodeShopSaleInvoiceNotes(sale.notes, sale.id, sale.sale_date)
    const cust = sale.customer_id
      ? bundle?.customers.find((c) => c.id === sale.customer_id)
      : undefined
    const laterPaid = customerReceivables?.linkedPaymentBySaleId.get(sale.id) || 0
    return {
      invoiceNumber: decoded.invoiceNumber,
      saleDate: sale.sale_date,
      saleType: sale.sale_type,
      customerName: sale.customer?.name || cust?.name || "Walk-in / Cash Customer",
      customerPhone: sale.customer_phone || sale.customer?.phone || cust?.phone || null,
      discountTotal: Number(sale.discount_total || 0),
      paymentMethod: sale.payment_method,
      amountPaid: roundINR(Number(sale.amount_paid || 0) + laterPaid),
      notes: decoded.cleanNotes || undefined,
      isCancelled: sale.status === "CANCELLED",
      items: (sale.items || []).map((it) => ({
        id: it.id,
        productName: it.product?.name || "Item",
        baseQuantity: Number(it.quantity || 0),
        catalogUnit: it.product?.unit || "pcs",
        sellingRate: Number(it.selling_price || 0),
        lineTotal: Number(it.line_total || roundINR(Number(it.quantity || 0) * Number(it.selling_price || 0))),
        notes: it.notes || null,
      })),
    }
  }

  const openEditModal = (sale: ShopSale) => {
    const decoded = decodeShopSaleInvoiceNotes(sale.notes, sale.id, sale.sale_date)
    editSubmitKeyRef.current = createShopIdempotencyKey()
    setEditingSale(sale)
    setEditSaleType(sale.sale_type)
    setEditSaleDate(sale.sale_date)
    setEditInvoiceNumber(decoded.invoiceNumber)
    setEditCustomerId(sale.customer_id || "")
    setEditAmountPaid(String(sale.amount_paid))
    setEditPaymentMethod(sale.payment_method)
    setEditNotes(decoded.cleanNotes)
    setEditLines(
      (sale.items || []).map((it) => ({
        key: it.id || Math.random().toString(36).slice(2, 9),
        productId: it.product_id,
        quantity: String(it.quantity),
        sellingPrice: String(it.selling_price),
        unitCost: Number(it.unit_cost || 0),
        notes: it.notes || "",
      }))
    )
    setEditError(null)
  }

  const editCustomerOptions = useMemo<AppDropdownOption<string>[]>(() => {
    return [
      { value: "", label: "Walk-in / Cash Customer" },
      ...(bundle?.customers || []).map((c) => ({
        value: c.id,
        label: c.name,
        subtitle: c.phone || undefined,
      })),
    ]
  }, [bundle?.customers])

  const editProductOptions = useMemo<AppDropdownOption<string>[]>(() => {
    return (bundle?.products || []).map((p) => ({
      value: p.id,
      label: p.name,
      subtitle: p.unit,
    }))
  }, [bundle?.products])

  const editLinkedPaid = editingSale
    ? customerReceivables?.linkedPaymentBySaleId.get(editingSale.id) || 0
    : 0

  const editLiveTotals = useMemo(() => {
    if (!editingSale) return null
    try {
      const valid = editLines
        .filter((l) => l.productId && Number(l.quantity) > 0)
        .map((l) => ({
          productId: l.productId,
          quantity: roundQty(Number(l.quantity)),
          unitCost: l.unitCost,
          sellingPrice: roundINR(Number(l.sellingPrice || 0)),
          notes: l.notes,
        }))
      if (!valid.length) return null
      return calculateSaleDraftTotals(valid, Number(editAmountPaid || 0))
    } catch {
      return null
    }
  }, [editingSale, editLines, editAmountPaid])

  const handleSaveEditSale = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingSale || !workspaceId || editSaving) return
    setEditError(null)
    const items = editLines.map((l) => ({
      product_id: l.productId,
      quantity: roundQty(Number(l.quantity)),
      selling_price: roundINR(Number(l.sellingPrice)),
      unit_cost: roundINR(l.unitCost),
      notes: l.notes,
    }))
    if (
      items.length === 0 ||
      items.some(
        (it) =>
          !it.product_id ||
          !Number.isFinite(it.quantity) ||
          it.quantity <= 0 ||
          !Number.isFinite(it.selling_price) ||
          it.selling_price < 0
      )
    ) {
      setEditError("Every line needs a valid product, positive quantity, and non-negative selling price.")
      return
    }
    const totalAmount = editLiveTotals?.totalAmount || 0
    const paidNum = roundINR(Number(editAmountPaid || 0))
    if (!Number.isFinite(paidNum) || paidNum < 0) {
      setEditError("Paid amount must be a valid non-negative number.")
      return
    }
    if (roundINR(paidNum + editLinkedPaid) > totalAmount) {
      setEditError(
        `Total paid (${formatINR(paidNum + editLinkedPaid)}) cannot exceed sale total (${formatINR(totalAmount)}).`
      )
      return
    }
    if (editSaleType === "WHOLESALE" && roundINR(totalAmount - paidNum - editLinkedPaid) > 0 && !editCustomerId) {
      setEditError("Wholesale credit sales require selecting a customer.")
      return
    }

    setEditSaving(true)
    try {
      await saveShopSale({
        workspace_id: workspaceId,
        sale_id: editingSale.id,
        customer_id: editCustomerId || null,
        sale_type: editSaleType,
        sale_date: editSaleDate,
        amount_paid: paidNum,
        payment_method: editPaymentMethod,
        notes: encodeShopSaleInvoiceNotes(editInvoiceNumber, editNotes),
        idempotency_key: editSubmitKeyRef.current,
        items,
      })
      setEditingSale(null)
      invalidateShop()
    } catch (err) {
      setEditError((err as Error).message)
    } finally {
      setEditSaving(false)
    }
  }

  const handleConfirmCancel = async () => {
    if (!saleToCancel) return
    setCancelling(true)
    try {
      await cancelShopSale(workspaceId, saleToCancel.id, "Cancelled from All Shop Sales")
      setSaleToCancel(null)
      invalidateShop()
    } catch (err) {
      setDeleteError((err as Error).message)
      setSaleToCancel(null)
    } finally {
      setCancelling(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!saleToDelete) return
    setDeleteError(null)
    try {
      await deleteSaleMutation.mutateAsync(saleToDelete.id)
      if (editingSale?.id === saleToDelete.id) setEditingSale(null)
      setSaleToDelete(null)
    } catch (err) {
      setDeleteError((err as Error).message)
      setSaleToDelete(null)
    }
  }

  const activeCsvFileSlug =
    saleTypeFilter === "WHOLESALE"
      ? "shop-sales-wholesale"
      : saleTypeFilter === "RETAIL"
        ? "shop-sales-retail"
        : "shop-sales-all"

  // --- LOCKED / FIRST-TIME SETUP VIEW (ZERO SALES DOM NODES RENDERED) ---
  if (!isUnlocked) {
    return (
      <PageContainer className="space-y-5">
        <PageHeader
          title="All Shop Sales"
          badge="Password Protected"
          description="Owner-only sales history, cost prices, profit margins, and edit/cancel/delete controls."
        />

        <ShopSubNav />

        <div className="flex items-center justify-center py-6 sm:py-12">
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#D9E0E8] shadow-sm p-6 sm:p-7 space-y-5">
            {!activeVaultConfig ? (
              <>
                <div className="flex flex-col items-center text-center space-y-2.5">
                  <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
                    <ShieldCheck className="w-7 h-7" />
                  </div>
                  <h2 className="text-lg font-extrabold text-[#172B4D]">
                    Set Up Owner Password for All Shop Sales
                  </h2>
                  <p className="text-xs text-[#52627A] leading-relaxed">
                    Protect your full sales history, buy costs, profit margins, and bill controls.
                    Only a salted cryptographic hash is saved to your owner account.
                  </p>
                </div>

                {vaultError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{vaultError}</span>
                  </div>
                )}

                <form onSubmit={handleFirstTimeSetup} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="vault-setup-password"
                      className="block text-xs font-bold text-[#172B4D] mb-1"
                    >
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="vault-setup-password"
                        type={showSetupPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder={`Minimum ${SHOP_SALES_VAULT_MIN_LENGTH} characters`}
                        value={setupPassword}
                        onChange={(e) => setSetupPassword(e.target.value)}
                        className="w-full min-h-[44px] pl-3.5 pr-10 py-2 text-sm border border-[#D9E0E8] rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                      <button
                        type="button"
                        aria-label={showSetupPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowSetupPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#66758A] hover:text-[#172B4D] cursor-pointer"
                      >
                        {showSetupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="vault-setup-confirm"
                      className="block text-xs font-bold text-[#172B4D] mb-1"
                    >
                      Confirm Password
                    </label>
                    <input
                      id="vault-setup-confirm"
                      type={showSetupPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="Re-enter password"
                      value={setupConfirm}
                      onChange={(e) => setSetupConfirm(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-[#D9E0E8] rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={vaultBusy}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-bold cursor-pointer disabled:opacity-50 transition-colors shadow-xs"
                  >
                    <Lock className="w-4 h-4" />
                    {vaultBusy ? "Securing..." : "Set Password & Unlock"}
                  </button>
                </form>

                <p className="text-[11px] text-center text-[#66758A]">
                  Auto-locks when you leave this page
                </p>
              </>
            ) : recoveryMode ? (
              <>
                <div className="flex flex-col items-center text-center space-y-2.5">
                  <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 text-[#2563EB] flex items-center justify-center">
                    <KeyRound className="w-7 h-7" />
                  </div>
                  <h2 className="text-lg font-extrabold text-[#172B4D]">
                    Verify with Account Login
                  </h2>
                  <p className="text-xs text-[#52627A] leading-relaxed">
                    Sign in with your account password for{" "}
                    <span className="font-semibold text-[#172B4D]">{user?.email || "this account"}</span>{" "}
                    to unlock and optionally reset your vault password.
                  </p>
                </div>

                {vaultError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{vaultError}</span>
                  </div>
                )}

                <form onSubmit={handleRecoveryUnlock} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="vault-recovery-account-password"
                      className="block text-xs font-bold text-[#172B4D] mb-1"
                    >
                      Account Login Password
                    </label>
                    <div className="relative">
                      <input
                        id="vault-recovery-account-password"
                        type={showAccountPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="Enter your Supabase account password"
                        value={accountLoginPassword}
                        onChange={(e) => setAccountLoginPassword(e.target.value)}
                        className="w-full min-h-[44px] pl-3.5 pr-10 py-2 text-sm border border-[#D9E0E8] rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                      <button
                        type="button"
                        aria-label={showAccountPassword ? "Hide account password" : "Show account password"}
                        onClick={() => setShowAccountPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#66758A] hover:text-[#172B4D] cursor-pointer"
                      >
                        {showAccountPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 space-y-2.5">
                    <label
                      htmlFor="vault-recovery-new-password"
                      className="block text-xs font-semibold text-[#52627A]"
                    >
                      New Owner Vault Password (optional reset)
                    </label>
                    <input
                      id="vault-recovery-new-password"
                      type="password"
                      autoComplete="new-password"
                      placeholder={`Leave blank to keep current (min ${SHOP_SALES_VAULT_MIN_LENGTH} chars)`}
                      value={recoveryNewVaultPassword}
                      onChange={(e) => setRecoveryNewVaultPassword(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-[#D9E0E8] rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                    {recoveryNewVaultPassword && (
                      <input
                        id="vault-recovery-confirm-password"
                        type="password"
                        autoComplete="new-password"
                        aria-label="Confirm new vault password"
                        placeholder="Confirm new vault password"
                        value={recoveryConfirmVaultPassword}
                        onChange={(e) => setRecoveryConfirmVaultPassword(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-[#D9E0E8] rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={vaultBusy}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-bold cursor-pointer disabled:opacity-50 transition-colors shadow-xs"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {vaultBusy ? "Verifying..." : "Verify & Unlock"}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryMode(false)
                      setVaultError(null)
                      setAccountLoginPassword("")
                    }}
                    className="w-full text-xs font-semibold text-[#52627A] hover:text-[#172B4D] py-1 cursor-pointer"
                  >
                    ← Back to Owner Password
                  </button>
                </form>
              </>
            ) : (
              <>
                <div className="flex flex-col items-center text-center space-y-2.5">
                  <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 text-[#172B4D] flex items-center justify-center">
                    <ShieldAlert className="w-7 h-7 text-amber-600" />
                  </div>
                  <h2 className="text-lg font-extrabold text-[#172B4D]">
                    All Shop Sales is Locked
                  </h2>
                  <p className="text-xs text-[#52627A] leading-relaxed">
                    Enter your Owner Password to view full sales history, buy costs, profit margins,
                    and edit/cancel/delete actions.
                  </p>
                </div>

                {vaultError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{vaultError}</span>
                  </div>
                )}

                <form onSubmit={handleUnlockSubmit} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="vault-owner-password"
                      className="block text-xs font-bold text-[#172B4D] mb-1"
                    >
                      Owner Password
                    </label>
                    <div className="relative">
                      <input
                        id="vault-owner-password"
                        type={showUnlockPassword ? "text" : "password"}
                        autoComplete="off"
                        disabled={isLockedOut}
                        placeholder="Enter Owner Password"
                        value={unlockPassword}
                        onChange={(e) => setUnlockPassword(e.target.value)}
                        className="w-full min-h-[44px] pl-3.5 pr-10 py-2 text-sm border border-[#D9E0E8] rounded-xl bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                      <button
                        type="button"
                        aria-label={showUnlockPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowUnlockPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#66758A] hover:text-[#172B4D] cursor-pointer"
                      >
                        {showUnlockPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={vaultBusy || isLockedOut}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-bold cursor-pointer disabled:opacity-50 transition-colors shadow-xs"
                  >
                    <Lock className="w-4 h-4" />
                    {isLockedOut
                      ? `Try again in ${lockoutSecondsLeft}s`
                      : vaultBusy
                        ? "Unlocking..."
                        : "Unlock All Shop Sales"}
                  </button>
                </form>

                <div className="pt-2 border-t border-slate-100 flex flex-col items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryMode(true)
                      setVaultError(null)
                      setUnlockPassword("")
                    }}
                    className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    Verify with Account Login
                  </button>
                  <p className="text-[11px] text-[#66758A]">
                    Auto-locks when you leave this page
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </PageContainer>
    )
  }

  // --- UNLOCKED OWNER LEDGER VIEW ---
  if (isLoading) {
    return (
      <PageContainer>
        <LoadingState message="Loading All Shop Sales..." />
      </PageContainer>
    )
  }

  if (isError || !bundle) {
    return (
      <PageContainer>
        <ShopErrorState
          title="Unable to Load All Shop Sales"
          error={error}
          capability="Owner-Protected Shop Sales Ledger"
          onRetry={canRetry ? () => refetch() : undefined}
        />
      </PageContainer>
    )
  }

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title="All Shop Sales"
        badge="Unlocked (Owner)"
        description="Full multi-product sales ledger with cost snapshots, net profit, and bill controls."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setChangePasswordError(null)
                setChangePasswordSuccess(null)
                setCurrentVerifyPassword("")
                setNewVaultPassword("")
                setConfirmNewVaultPassword("")
                setChangeAuthMode("VAULT")
                setShowChangePasswordModal(true)
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold text-[#172B4D] cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Change Password
            </button>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-bold border ${
                isConnected
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-amber-50 text-amber-700 border-amber-200"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isConnected ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                }`}
              />
              {isConnected ? "Live Sync" : "Reconnecting..."}
            </span>
            <button
              type="button"
              onClick={handleLockNow}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-xs font-bold text-rose-700 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              Lock Now
            </button>
            <button
              type="button"
              onClick={() =>
                downloadCSV(
                  activeCsvFileSlug,
                  buildShopReportCSV("SHOP_SALES", bundle, { saleTypeFilter }),
                  getShopLocalDate()
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Sales CSV
            </button>
          </div>
        }
      />

      <ShopSubNav />

      {/* 4 Owner KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="rounded-2xl border border-blue-200/80 bg-gradient-to-br from-white to-blue-50/40 p-3 sm:p-3.5 shadow-2xs min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-[#52627A] truncate">Total Revenue</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#2563EB] truncate mt-1">
            {formatINR(filteredSalesTotals.revenue)}
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#66758A] truncate mt-0.5 tabular-nums">
            {filteredSalesTotals.count} completed sale(s)
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-3.5 shadow-2xs min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-[#52627A] truncate">Total Cost</span>
            <Banknote className="w-3.5 h-3.5 text-[#52627A] shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#172B4D] truncate mt-1">
            {formatINR(filteredSalesTotals.cost)}
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#66758A] truncate mt-0.5">
            Preserved buy cost
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-white to-emerald-50/35 p-3 sm:p-3.5 shadow-2xs min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-[#52627A] truncate">Net Profit</span>
            <Wallet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          </div>
          <div
            className={`text-lg sm:text-xl font-black font-mono tabular-nums truncate mt-1 ${
              filteredSalesTotals.profit < 0 ? "text-rose-600" : "text-emerald-700"
            }`}
          >
            {formatINR(filteredSalesTotals.profit)}
          </div>
          <div className="text-[10px] sm:text-[11px] font-semibold text-emerald-700 truncate mt-0.5 tabular-nums">
            {filteredSalesTotals.marginPercent}% margin
          </div>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-white to-amber-50/45 p-3 sm:p-3.5 shadow-2xs min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-amber-800 truncate">Discounts Given</span>
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
          </div>
          <div className="text-lg sm:text-xl font-black font-mono tabular-nums truncate mt-1 text-amber-700">
            {formatINR(filteredSalesTotals.discountTotal)}
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#52627A] truncate mt-0.5 tabular-nums">
            {`${filteredSalesTotals.discountedCount} discounted • Due ${formatINR(filteredSalesTotals.balanceDue)}`}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Sales ledger type filter">
          {(
            [
              { id: "ALL", label: `All Sales (${salesCounts.all})` },
              { id: "RETAIL", label: `Retail Sales (${salesCounts.retail})` },
              { id: "WHOLESALE", label: `Wholesale Sales (${salesCounts.wholesale})` },
            ] as Array<{ id: ShopSaleTypeFilter; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={saleTypeFilter === t.id}
              onClick={() => setSaleTypeFilter(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer tabular-nums ${
                saleTypeFilter === t.id
                  ? "bg-[#172B4D] text-white border-[#172B4D]"
                  : "bg-white text-[#52627A] border-[#D9E0E8] hover:bg-slate-50"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Search sales"
            placeholder="Search customer, item..."
            value={salesSearch}
            onChange={(e) => setSalesSearch(e.target.value)}
            className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
          />
          <AppDropdown<string>
            variant="simple"
            density="compact"
            ariaLabel="Filter sales by month"
            placeholder="All Months"
            options={monthFilterDropdownOptions}
            value={monthFilter}
            onValueChange={(val) => {
              setMonthFilter(val)
              setDateFilter("")
            }}
            clearable
            clearValue=""
            onClear={() => setMonthFilter("")}
            minMenuWidth={200}
            triggerClassName="w-auto min-w-[140px]"
          />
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
          <AppDropdown<string>
            variant="simple"
            density="compact"
            ariaLabel="Filter sales status"
            placeholder="All Statuses"
            options={SALES_STATUS_FILTER_OPTIONS}
            value={paymentFilter}
            onValueChange={(val) => setPaymentFilter(val)}
            clearable
            clearValue="ALL"
            onClear={() => setPaymentFilter("ALL")}
            minMenuWidth={185}
            triggerClassName="w-auto min-w-[135px]"
          />
        </div>
      </div>

      {/* Sales Table Card */}
      <SectionCard
        title={
          saleTypeFilter === "ALL"
            ? "All Shop Sales"
            : saleTypeFilter === "RETAIL"
              ? "Retail Sales View"
              : "Wholesale Sales View"
        }
        description={
          dateFilter
            ? `Filtered by Date: ${dateFilter} • ${filteredSalesTotals.count} sale(s) • Total ${formatINR(filteredSalesTotals.revenue)} • Profit ${formatINR(filteredSalesTotals.profit)}`
            : monthFilter
              ? `Filtered by Month: ${formatShopMonthLabel(monthFilter)} • ${filteredSalesTotals.count} sale(s) • Total ${formatINR(filteredSalesTotals.revenue)} • Profit ${formatINR(filteredSalesTotals.profit)}`
              : "Sales history, costs, and profit"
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
          <div className="overflow-x-hidden md:overflow-x-auto">
            <table className="w-full text-[11px] xl:text-xs block md:table">
              <thead className="hidden md:table-header-group bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-1.5 xl:px-2 py-2 whitespace-nowrap">Date / Type</th>
                  <th className="text-left px-1.5 xl:px-2 py-2 whitespace-nowrap">Customer &amp; Source</th>
                  <th className="text-left px-1.5 xl:px-2 py-2">Products</th>
                  <th className="text-right px-1.5 xl:px-2 py-2 whitespace-nowrap">Discount</th>
                  <th className="text-right px-1.5 xl:px-2 py-2 whitespace-nowrap">Revenue</th>
                  <th className="text-right px-1.5 xl:px-2 py-2 whitespace-nowrap">Cost</th>
                  <th className="text-right px-1.5 xl:px-2 py-2 whitespace-nowrap">Profit</th>
                  <th className="text-right px-1.5 xl:px-2 py-2 whitespace-nowrap">Paid</th>
                  <th className="text-right px-1.5 xl:px-2 py-2 whitespace-nowrap">Due</th>
                  <th className="text-center px-1.5 xl:px-2 py-2 whitespace-nowrap">Status</th>
                  <th className="text-right px-1.5 xl:px-2 py-2 whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="block md:table-row-group space-y-2.5 md:space-y-0 md:divide-y md:divide-slate-100">
                {salesPagination.pageItems.map((s) => {
                  const laterPaid = customerReceivables?.linkedPaymentBySaleId.get(s.id) || 0
                  const totalPaid = roundINR(Number(s.amount_paid || 0) + laterPaid)
                  const remDue = Math.max(0, roundINR(Number(s.total_amount || 0) - totalPaid))
                  const profit = roundINR(Number(s.total_amount || 0) - Number(s.total_cost || 0))
                  return (
                    <tr
                      key={s.id}
                      className={`block md:table-row rounded-xl border border-[#D9E0E8] md:border-0 p-3 md:p-0 ${
                        s.status === "CANCELLED" ? "opacity-65 bg-slate-50" : "bg-white hover:bg-slate-50/60"
                      }`}
                    >
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Date / Type</span>
                        <div className="flex items-center md:flex-col md:items-start gap-1.5 md:gap-0.5">
                          <span className="font-mono text-[11px]">{s.sale_date}</span>
                          <StatusBadge status={s.sale_type === "WHOLESALE" ? "info" : "neutral"} label={s.sale_type} />
                        </div>
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 font-semibold md:font-normal md:max-w-[120px]">
                        <span className="md:hidden text-[10px] font-semibold uppercase text-[#66758A]">Customer &amp; Source</span>
                        <div className="flex flex-col items-end md:items-start gap-0.5">
                          <span className="truncate max-w-[115px]">{s.customer?.name || "Walk-in"}</span>
                          <span
                            className={`inline-flex px-1.5 py-0.5 rounded-full text-[9px] font-bold ${
                              s.created_by && user?.id && s.created_by !== user.id
                                ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {s.created_by && user?.id && s.created_by !== user.id ? "Counter Staff" : "Admin"}
                          </span>
                        </div>
                      </td>
                      <td className="block md:table-cell py-1.5 md:px-1.5 xl:px-2 md:py-2 text-[#52627A] border-t border-slate-100 md:border-0 mt-1 md:mt-0 md:min-w-[140px] md:max-w-[180px]">
                        <span className="md:hidden block text-[10px] font-semibold uppercase text-[#66758A] mb-0.5">Items</span>
                        <span className="break-words">
                          {(s.items || [])
                            .map(
                              (i) =>
                                `${i.product?.name || "Item"} (${formatCustomerInvoiceQuantity(i.quantity, i.product?.unit)} × ₹${i.selling_price}${i.notes ? ` — ${i.notes}` : ""})`
                            )
                            .join(", ")}
                        </span>
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 md:text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Discount</span>
                        {Number(s.discount_total || 0) > 0 ? (
                          <span className="font-semibold text-amber-700">{`-${formatINR(Number(s.discount_total || 0))}`}</span>
                        ) : (
                          <span className="text-slate-400">{formatINR(0)}</span>
                        )}
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 md:text-right font-mono font-bold md:font-normal tabular-nums whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Revenue</span>
                        <span>{formatINR(s.total_amount)}</span>
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 md:text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Cost</span>
                        <span>{formatINR(s.total_cost)}</span>
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 md:text-right font-mono tabular-nums font-bold text-emerald-700 whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Profit</span>
                        <span>{formatINR(profit)}</span>
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 md:text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Paid</span>
                        <span>{formatINR(totalPaid)}</span>
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 md:text-right font-mono tabular-nums font-semibold text-rose-600 whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-sans font-semibold uppercase text-[#66758A]">Due</span>
                        <span>{formatINR(remDue)}</span>
                      </td>
                      <td className="flex items-center justify-between md:table-cell py-1 md:px-1.5 xl:px-2 md:py-2 md:text-center whitespace-nowrap">
                        <span className="md:hidden text-[10px] font-semibold uppercase text-[#66758A]">Status</span>
                        {s.status === "CANCELLED" ? (
                          <StatusBadge status="danger" label="CANCELLED" />
                        ) : (
                          <StatusBadge
                            status={remDue === 0 ? "success" : totalPaid > 0 ? "warning" : "danger"}
                            label={remDue === 0 ? "PAID" : totalPaid > 0 ? "PARTIAL" : "UNPAID"}
                          />
                        )}
                      </td>
                      <td className="flex flex-wrap items-center justify-end gap-2 md:table-cell pt-2 md:pt-2 md:px-1.5 xl:px-2 md:py-2 text-right border-t border-slate-100 md:border-0 mt-1 md:mt-0">
                        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
                          <button
                            type="button"
                            onClick={() => setReprintInvoice(buildInvoiceFromSavedSale(s))}
                            className="min-h-[36px] md:min-h-0 px-2.5 py-1 md:p-0 rounded-lg border border-[#D9E0E8] md:border-0 bg-slate-50 md:bg-transparent text-[11px] font-semibold text-[#172B4D] hover:text-[#2563EB] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            Print / Invoice
                          </button>
                          {canWriteShop ? (
                            <>
                              {s.status === "COMPLETED" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(s)}
                                    className="min-h-[36px] md:min-h-0 px-2.5 py-1 md:p-0 rounded-lg border border-blue-200 md:border-0 bg-blue-50 md:bg-transparent text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSaleToCancel(s)}
                                    className="min-h-[36px] md:min-h-0 px-2.5 py-1 md:p-0 rounded-lg border border-rose-200 md:border-0 bg-rose-50 md:bg-transparent text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                                  >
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
                                className="min-h-[36px] md:min-h-0 px-2.5 py-1 md:p-0 rounded-lg border border-rose-200 md:border-0 bg-rose-50 md:bg-transparent text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400">Read-only</span>
                          )}
                        </div>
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

      {/* Change Password Modal */}
      {showChangePasswordModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setShowChangePasswordModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Change Owner Password"
            className="w-full max-w-md rounded-2xl bg-white border border-[#D9E0E8] shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#172B4D]">Change Owner Password</h3>
              <button
                type="button"
                aria-label="Close change password dialog"
                onClick={() => setShowChangePasswordModal(false)}
                className="p-1.5 rounded-lg text-[#66758A] hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-slate-100 border border-[#D9E0E8]">
              <button
                type="button"
                onClick={() => {
                  setChangeAuthMode("VAULT")
                  setChangePasswordError(null)
                }}
                className={`py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  changeAuthMode === "VAULT" ? "bg-white text-[#2563EB] shadow-2xs" : "text-[#52627A]"
                }`}
              >
                Current Password
              </button>
              <button
                type="button"
                onClick={() => {
                  setChangeAuthMode("ACCOUNT")
                  setChangePasswordError(null)
                }}
                className={`py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  changeAuthMode === "ACCOUNT" ? "bg-white text-[#2563EB] shadow-2xs" : "text-[#52627A]"
                }`}
              >
                Account Login
              </button>
            </div>

            {changePasswordError && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                {changePasswordError}
              </div>
            )}
            {changePasswordSuccess && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                {changePasswordSuccess}
              </div>
            )}

            <form onSubmit={handleChangeVaultPassword} className="space-y-3">
              <div>
                <label htmlFor="change-current-pw" className="block text-xs font-semibold text-[#172B4D] mb-1">
                  {changeAuthMode === "VAULT" ? "Current Owner Password" : "Account Login Password"}
                </label>
                <input
                  id="change-current-pw"
                  type="password"
                  value={currentVerifyPassword}
                  onChange={(e) => setCurrentVerifyPassword(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl"
                />
              </div>
              <div>
                <label htmlFor="change-new-pw" className="block text-xs font-semibold text-[#172B4D] mb-1">
                  New Owner Password
                </label>
                <input
                  id="change-new-pw"
                  type="password"
                  placeholder={`Minimum ${SHOP_SALES_VAULT_MIN_LENGTH} characters`}
                  value={newVaultPassword}
                  onChange={(e) => setNewVaultPassword(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl"
                />
              </div>
              <div>
                <label htmlFor="change-confirm-pw" className="block text-xs font-semibold text-[#172B4D] mb-1">
                  Confirm New Password
                </label>
                <input
                  id="change-confirm-pw"
                  type="password"
                  value={confirmNewVaultPassword}
                  onChange={(e) => setConfirmNewVaultPassword(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-xs border border-[#D9E0E8] rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowChangePasswordModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-[#D9E0E8] bg-white text-xs font-semibold text-[#52627A] cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={changePasswordBusy}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {changePasswordBusy ? "Updating..." : "Save New Password"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* In-Page Edit Sale Modal */}
      {editingSale && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setEditingSale(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit Shop Sale"
            className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white border border-[#D9E0E8] shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#172B4D]">Edit Sales Invoice</h3>
              <button
                type="button"
                aria-label="Close edit sale modal"
                onClick={() => setEditingSale(null)}
                className="p-1.5 rounded-lg text-[#66758A] hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEditSale} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#52627A] mb-1">Sale Type</label>
                  <AppDropdown<ShopSaleType>
                    variant="simple"
                    density="compact"
                    ariaLabel="Edit sale type"
                    options={SALE_TYPE_OPTIONS}
                    value={editSaleType}
                    onValueChange={(v) => setEditSaleType(v)}
                  />
                </div>
                <div>
                  <label htmlFor="edit-sale-date" className="block text-[11px] font-semibold text-[#52627A] mb-1">
                    Date
                  </label>
                  <input
                    id="edit-sale-date"
                    type="date"
                    value={editSaleDate}
                    onChange={(e) => setEditSaleDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl"
                  />
                </div>
                <div>
                  <label htmlFor="edit-sale-inv" className="block text-[11px] font-semibold text-[#52627A] mb-1">
                    Invoice #
                  </label>
                  <input
                    id="edit-sale-inv"
                    type="text"
                    value={editInvoiceNumber}
                    onChange={(e) => setEditInvoiceNumber(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#D9E0E8] rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-[#52627A] mb-1">Customer</label>
                  <AppDropdown<string>
                    variant="entity"
                    density="compact"
                    ariaLabel="Edit sale customer"
                    options={editCustomerOptions}
                    value={editCustomerId}
                    onValueChange={(v) => setEditCustomerId(v)}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#52627A] mb-1">Method</label>
                  <AppDropdown<string>
                    variant="simple"
                    density="compact"
                    ariaLabel="Edit payment method"
                    options={PAYMENT_METHOD_OPTIONS}
                    value={editPaymentMethod}
                    onValueChange={(v) => setEditPaymentMethod(v)}
                  />
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#172B4D]">Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditLines((prev) => [
                        ...prev,
                        {
                          key: Math.random().toString(36).slice(2, 9),
                          productId: "",
                          quantity: "1",
                          sellingPrice: "0",
                          unitCost: 0,
                          notes: "",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Item
                  </button>
                </div>

                {editLines.map((line, idx) => (
                  <div
                    key={line.key}
                    className="grid grid-cols-1 sm:grid-cols-[1.5fr_0.7fr_0.7fr_auto] gap-2 items-end rounded-xl border border-[#D9E0E8] bg-slate-50/70 p-2.5"
                  >
                    <div>
                      <label className="block text-[10px] font-semibold text-[#66758A] mb-1">Product #{idx + 1}</label>
                      <AppDropdown<string>
                        variant="simple"
                        density="compact"
                        searchable
                        ariaLabel={`Edit product line ${idx + 1}`}
                        options={editProductOptions}
                        value={line.productId}
                        onValueChange={(pid) => {
                          const p = bundle.products.find((pr) => pr.id === pid)
                          const inv = bundle.inventory.find((i) => i.product_id === pid)
                          setEditLines((prev) =>
                            prev.map((l) =>
                              l.key === line.key
                                ? {
                                    ...l,
                                    productId: pid,
                                    sellingPrice: String(
                                      editSaleType === "WHOLESALE"
                                        ? p?.wholesale_price ?? p?.retail_price ?? 0
                                        : p?.retail_price ?? p?.wholesale_price ?? 0
                                    ),
                                    unitCost: Number(inv?.cost_price ?? p?.buying_cost ?? 0),
                                  }
                                : l
                            )
                          )
                        }}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-[#66758A] mb-1">Qty</label>
                      <QuantityInput
                        compact
                        ariaLabel={`Edit qty line ${idx + 1}`}
                        decreaseAriaLabel={`Decrease edit qty ${idx + 1}`}
                        increaseAriaLabel={`Increase edit qty ${idx + 1}`}
                        value={line.quantity}
                        onValueChange={(nextVal) =>
                          setEditLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, quantity: nextVal } : l))
                          )
                        }
                        maxDecimals={6}
                        placeholder="0.50"
                        hideWeightReadout
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-[#66758A] mb-1">Rate (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.sellingPrice}
                        onChange={(e) =>
                          setEditLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, sellingPrice: e.target.value } : l))
                          )
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono border border-[#D9E0E8] rounded-lg bg-white"
                      />
                    </div>
                    {editLines.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove edit line ${idx + 1}`}
                        onClick={() => setEditLines((prev) => prev.filter((l) => l.key !== line.key))}
                        className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                <div>
                  <label htmlFor="edit-sale-paid" className="block text-[11px] font-semibold text-[#52627A] mb-1">
                    Paid at Sale (₹)
                  </label>
                  <input
                    id="edit-sale-paid"
                    type="number"
                    step="0.01"
                    min="0"
                    value={editAmountPaid}
                    onChange={(e) => setEditAmountPaid(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#D9E0E8] rounded-xl"
                  />
                  {editLinkedPaid > 0 && (
                    <div className="text-[10px] text-emerald-700 mt-0.5">
                      Later payments recorded: {formatINR(editLinkedPaid)}
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor="edit-sale-notes" className="block text-[11px] font-semibold text-[#52627A] mb-1">
                    Notes
                  </label>
                  <input
                    id="edit-sale-notes"
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-xl"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#D9E0E8]">
                <div className="text-xs font-bold text-[#172B4D]">
                  Total: <span className="font-mono">{formatINR(editLiveTotals?.totalAmount || 0)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSale(null)}
                    className="px-3.5 py-2 rounded-xl border border-[#D9E0E8] bg-white text-xs font-semibold text-[#52627A] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={editSaving}
                    className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {editSaving ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(saleToCancel)}
        onOpenChange={(open) => {
          if (!open) setSaleToCancel(null)
        }}
        title="Cancel Shop Sale"
        description="Cancel this sale? All Shop inventory quantities sold in this transaction will be restored automatically."
        confirmLabel="Cancel Sale"
        onConfirm={handleConfirmCancel}
        isLoading={cancelling}
      />

      <ShopDeleteConfirmDialog
        open={Boolean(saleToDelete)}
        onOpenChange={(open) => {
          if (!open) setSaleToDelete(null)
        }}
        title="Delete Shop Sale"
        isCancelled={saleToDelete?.status === "CANCELLED"}
        onConfirm={handleConfirmDelete}
        isLoading={deleteSaleMutation.isPending}
      />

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
              printTargetId="shop-all-sales-reprint-sheet"
              onClose={() => setReprintInvoice(null)}
            />
          </div>
        </div>
      )}
    </PageContainer>
  )
}
