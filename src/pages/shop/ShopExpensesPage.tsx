import { useMemo, useRef, useState } from "react"
import { Download } from "lucide-react"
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
import { useDeleteShopExpense, useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopReportCSV,
  cancelShopExpense,
  createShopExpense,
  createShopIdempotencyKey,
  updateShopExpense,
} from "@/services/shopService"
import {
  computeExpenseCategoryBreakdown,
  formatINR,
  getShopLocalDate,
} from "@/lib/shopAccounting"
import type { ShopExpense, ShopExpenseCategory } from "@/types/shop"
import { downloadCSV } from "@/lib/utils"
import { ShopSubNav } from "./components/ShopSubNav"
import { ShopDeleteConfirmDialog, ShopInlineActionError } from "./components/ShopDeleteConfirmDialog"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"

const EXPENSE_CATEGORY_FORM_OPTIONS: AppDropdownOption<string>[] = [
  "Shop rent",
  "Electricity",
  "Transportation",
  "Staff expenses",
  "Maintenance",
  "Other expenses",
].map((c) => ({ value: c, label: c }))

const EXPENSE_CATEGORY_FILTER_OPTIONS: AppDropdownOption<string>[] = [
  { value: "ALL", label: "All Categories" },
  ...EXPENSE_CATEGORY_FORM_OPTIONS,
]

const EXPENSE_FORM_STATUS_OPTIONS: AppDropdownOption<"PAID" | "UNPAID">[] = [
  { value: "PAID", label: "Paid", metaTone: "emerald" },
  { value: "UNPAID", label: "Unpaid", metaTone: "amber" },
]

const EXPENSE_METHOD_OPTIONS: AppDropdownOption<string>[] = [
  { value: "CASH", label: "CASH" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "BANK" },
  { value: "OTHER", label: "OTHER" },
]

const EXPENSE_LEDGER_STATUS_OPTIONS: AppDropdownOption<string>[] = [
  { value: "ALL", label: "All Statuses" },
  { value: "PAID", label: "Paid" },
  { value: "UNPAID", label: "Unpaid" },
  { value: "CANCELLED", label: "Cancelled" },
]

const CATEGORIES: ShopExpenseCategory[] = [
  "Shop rent",
  "Electricity",
  "Transportation",
  "Staff expenses",
  "Maintenance",
  "Other expenses",
]

export default function ShopExpensesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { data: bundle, workspaceId, isLoading, isError, error, canRetry, canWriteShop, refetch, invalidateShop } =
    useShopWorkspaceBundle()
  const deleteExpenseMutation = useDeleteShopExpense(workspaceId)

  const [expenseDate, setExpenseDate] = useState(() => getShopLocalDate())
  const [category, setCategory] = useState<string>("Shop rent")
  const [amount, setAmount] = useState("")
  const [description, setDescription] = useState("")
  const [paymentMethod, setPaymentMethod] = useState("CASH")
  const [paymentStatus, setPaymentStatus] = useState<"PAID" | "UNPAID">("PAID")
  const [notes, setNotes] = useState("")

  const [searchQuery, setSearchQuery] = useState("")
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL")
  const [statusFilter, setStatusFilter] = useState<string>("ALL")

  const [editingExpense, setEditingExpense] = useState<ShopExpense | null>(null)
  const [expenseToCancel, setExpenseToCancel] = useState<ShopExpense | null>(null)
  const [expenseToDelete, setExpenseToDelete] = useState<ShopExpense | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const expenseSubmitKeyRef = useRef(createShopIdempotencyKey())

  const categoryBreakdown = useMemo(() => {
    if (!bundle) return []
    return computeExpenseCategoryBreakdown(bundle.expenses)
  }, [bundle])

  const filteredExpenses = useMemo(() => {
    if (!bundle) return []
    const q = searchQuery.trim().toLowerCase()
    return bundle.expenses.filter((e) => {
      if (categoryFilter !== "ALL" && e.category !== categoryFilter) return false
      if (statusFilter === "PAID" && e.payment_status !== "PAID") return false
      if (statusFilter === "UNPAID" && e.payment_status !== "UNPAID") return false
      if (statusFilter === "CANCELLED" && e.status !== "CANCELLED") return false
      if (q && !`${e.description} ${e.category} ${e.notes || ""}`.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [bundle, searchQuery, categoryFilter, statusFilter])

  const expensePagination = useShopPagination(filteredExpenses, 25)

  const resetForm = () => {
    setEditingExpense(null)
    setExpenseDate(getShopLocalDate())
    setCategory("Shop rent")
    setAmount("")
    setDescription("")
    setPaymentMethod("CASH")
    setPaymentStatus("PAID")
    setNotes("")
    setFormError(null)
    expenseSubmitKeyRef.current = createShopIdempotencyKey()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setFormError(null)
    setSaving(true)
    try {
      if (editingExpense) {
        await updateShopExpense(editingExpense.id, workspaceId, {
          expense_date: expenseDate,
          category,
          amount: Number(amount),
          description,
          payment_method: paymentMethod,
          payment_status: paymentStatus,
          notes: notes || null,
        })
      } else {
        await createShopExpense({
          workspace_id: workspaceId,
          expense_date: expenseDate,
          category,
          amount: Number(amount),
          description,
          payment_method: paymentMethod,
          payment_status: paymentStatus,
          notes,
          idempotency_key: expenseSubmitKeyRef.current,
        })
      }
      resetForm()
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const startEdit = (exp: ShopExpense) => {
    if (exp.status === "CANCELLED") return
    setEditingExpense(exp)
    setExpenseDate(exp.expense_date)
    setCategory(exp.category)
    setAmount(String(exp.amount))
    setDescription(exp.description)
    setPaymentMethod(exp.payment_method)
    setPaymentStatus(exp.payment_status)
    setNotes(exp.notes || "")
  }

  const handleCancelExpense = async () => {
    if (!expenseToCancel) return
    setCancelling(true)
    try {
      await cancelShopExpense(workspaceId, expenseToCancel.id)
      setExpenseToCancel(null)
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setCancelling(false)
    }
  }

  const handleConfirmDeleteExpense = async () => {
    if (!expenseToDelete) return
    setDeleteError(null)
    try {
      await deleteExpenseMutation.mutateAsync(expenseToDelete.id)
      if (editingExpense?.id === expenseToDelete.id) setEditingExpense(null)
      setExpenseToDelete(null)
    } catch (err) {
      setDeleteError((err as Error).message)
      setExpenseToDelete(null)
    }
  }

  if (isLoading) {
    return embedded ? (
      <LoadingState message="Loading Shop expenses..." />
    ) : (
      <PageContainer>
        <LoadingState message="Loading Shop expenses..." />
      </PageContainer>
    )
  }

  if (isError || !bundle) {
    const errEl = (
      <ShopErrorState
        title="Unable to Load Shop Expenses"
        error={error}
        capability="Shop Operating Expenses"
        onRetry={canRetry ? () => refetch() : undefined}
      />
    )
    return embedded ? errEl : <PageContainer>{errEl}</PageContainer>
  }

  const content = (
    <div className="space-y-5">
      {embedded && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => downloadCSV("shop_expenses_report", buildShopReportCSV("SHOP_EXPENSES", bundle), getShopLocalDate())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Expenses CSV
          </button>
        </div>
      )}

      <SectionCard
        title={editingExpense ? "Edit Expense Entry" : "Record Operating Expense"}
        description="Active expenses reduce Shop net profit cleanly"
      >
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {formError && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label htmlFor="exp-date" className="block font-semibold mb-1">Expense Date</label>
              <input id="exp-date" type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl" required />
            </div>
            <div>
              <label htmlFor="exp-cat" className="block font-semibold mb-1">Category</label>
              <AppDropdown<string>
                id="exp-cat"
                variant="simple"
                searchable
                ariaLabel="Category"
                options={CATEGORIES.map((c) => ({ value: c, label: c }))}
                value={category}
                onValueChange={(val) => setCategory(val)}
              />
            </div>
            <div>
              <label htmlFor="exp-amt" className="block font-semibold mb-1">Amount (₹)</label>
              <input id="exp-amt" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl font-mono" required />
            </div>
            <div>
              <label htmlFor="exp-status" className="block font-semibold mb-1">Payment Status</label>
              <AppDropdown<"PAID" | "UNPAID">
                id="exp-status"
                variant="simple"
                density="compact"
                ariaLabel="Payment Status"
                options={EXPENSE_FORM_STATUS_OPTIONS}
                value={paymentStatus}
                onValueChange={(val) => setPaymentStatus(val)}
                minMenuWidth={160}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div className="md:col-span-2">
              <label htmlFor="exp-desc" className="block font-semibold mb-1">Description</label>
              <input id="exp-desc" type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Monthly shop rent" className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl" required />
            </div>
            <div>
              <label htmlFor="exp-method" className="block font-semibold mb-1">Payment Method</label>
              <AppDropdown<string>
                id="exp-method"
                variant="simple"
                density="compact"
                ariaLabel="Payment Method"
                options={EXPENSE_METHOD_OPTIONS}
                value={paymentMethod}
                onValueChange={(val) => setPaymentMethod(val)}
                minMenuWidth={160}
              />
            </div>
            <div>
              <label htmlFor="exp-notes" className="block font-semibold mb-1">Notes (Optional)</label>
              <input id="exp-notes" type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl" />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {editingExpense && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-2 rounded-xl border border-[#D9E0E8] font-semibold cursor-pointer"
              >
                Cancel Edit
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {saving ? "Saving..." : editingExpense ? "Update Expense" : "Save Expense"}
            </button>
          </div>
        </form>
      </SectionCard>

      {categoryBreakdown.length > 0 && (
        <SectionCard title="Expense Category Report" description="Active expenses grouped by category">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-3 py-2">Category</th>
                  <th className="text-right px-3 py-2">Entries</th>
                  <th className="text-right px-3 py-2">Paid</th>
                  <th className="text-right px-3 py-2">Unpaid</th>
                  <th className="text-right px-3 py-2">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categoryBreakdown.map((c) => (
                  <tr key={c.category}>
                    <td className="px-3 py-2 font-semibold">{c.category}</td>
                    <td className="px-3 py-2 text-right font-mono">{c.count}</td>
                    <td className="px-3 py-2 text-right font-mono">{formatINR(c.paid)}</td>
                    <td className="px-3 py-2 text-right font-mono text-amber-700">{formatINR(c.unpaid)}</td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-[#172B4D]">{formatINR(c.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <SectionCard
        title="Expense Ledger"
        description="All Shop operating expenses"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search expenses"
              placeholder="Search expenses..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="px-3 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white"
            />
            <AppDropdown<string>
              variant="simple"
              density="compact"
              ariaLabel="Filter expenses by category"
              options={EXPENSE_CATEGORY_FILTER_OPTIONS}
              value={categoryFilter}
              onValueChange={(val) => setCategoryFilter(val)}
              clearable
              clearValue="ALL"
              onClear={() => setCategoryFilter("ALL")}
              minMenuWidth={190}
              triggerClassName="w-auto min-w-[140px]"
            />
            <AppDropdown<string>
              variant="simple"
              density="compact"
              ariaLabel="Filter expenses by status"
              options={EXPENSE_LEDGER_STATUS_OPTIONS}
              value={statusFilter}
              onValueChange={(val) => setStatusFilter(val)}
              clearable
              clearValue="ALL"
              onClear={() => setStatusFilter("ALL")}
              minMenuWidth={165}
              triggerClassName="w-auto min-w-[130px]"
            />
          </div>
        }
      >
        <ShopInlineActionError message={deleteError} onDismiss={() => setDeleteError(null)} />
        {filteredExpenses.length === 0 ? (
          <p className="text-xs text-[#66758A]">No matching expenses found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-left px-3 py-2">Category</th>
                  <th className="text-left px-3 py-2">Description</th>
                  <th className="text-left px-3 py-2">Method</th>
                  <th className="text-center px-3 py-2">Payment Status</th>
                  <th className="text-right px-3 py-2">Amount</th>
                  <th className="text-center px-3 py-2">Record</th>
                  <th className="text-right px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expensePagination.pageItems.map((exp) => (
                  <tr key={exp.id} className={exp.status === "CANCELLED" ? "opacity-60 bg-slate-50" : ""}>
                    <td className="px-3 py-2 font-mono">{exp.expense_date}</td>
                    <td className="px-3 py-2 font-medium">{exp.category}</td>
                    <td className="px-3 py-2">
                      {exp.description}
                      {exp.notes && <div className="text-[10px] text-[#66758A]">{exp.notes}</div>}
                    </td>
                    <td className="px-3 py-2">{exp.payment_method}</td>
                    <td className="px-3 py-2 text-center">
                      <StatusBadge status={exp.payment_status === "PAID" ? "success" : "warning"} label={exp.payment_status} />
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold">{formatINR(exp.amount)}</td>
                    <td className="px-3 py-2 text-center">
                      <StatusBadge status={exp.status === "ACTIVE" ? "info" : "danger"} label={exp.status} />
                    </td>
                    <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                      {canWriteShop ? (
                        <>
                          {exp.status === "ACTIVE" && (
                            <>
                              <button type="button" onClick={() => startEdit(exp)} className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer">
                                Edit
                              </button>
                              <button type="button" onClick={() => setExpenseToCancel(exp)} className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer">
                                Cancel
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null)
                              setExpenseToDelete(exp)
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
            <ShopPaginationBar
              page={expensePagination.page}
              totalPages={expensePagination.totalPages}
              totalItems={expensePagination.totalItems}
              onPageChange={expensePagination.setPage}
            />
          </div>
        )}
      </SectionCard>

      <ConfirmDialog
        open={Boolean(expenseToCancel)}
        onOpenChange={(open) => !open && setExpenseToCancel(null)}
        title="Cancel Expense"
        description="Cancel this expense entry? Cancelled entries are preserved for audit history and excluded from net profit."
        confirmLabel="Cancel Expense"
        onConfirm={handleCancelExpense}
        isLoading={cancelling}
      />

      <ShopDeleteConfirmDialog
        open={Boolean(expenseToDelete)}
        onOpenChange={(open) => !open && setExpenseToDelete(null)}
        title="Delete Shop Expense"
        isCancelled={expenseToDelete?.status === "CANCELLED"}
        onConfirm={handleConfirmDeleteExpense}
        isLoading={deleteExpenseMutation.isPending}
      />
    </div>
  )

  if (embedded) return content

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title="Shop Operating Expenses"
        badge="Shop Expense Ledger"
        description="Record shop rent, electricity, transport, staff, and maintenance costs (never mixed with Personal Ledger or supplier inventory purchases)."
        actions={
          <button
            type="button"
            onClick={() => downloadCSV("shop_expenses_report", buildShopReportCSV("SHOP_EXPENSES", bundle), getShopLocalDate())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Expenses CSV
          </button>
        }
      />
      <ShopSubNav />
      {content}
    </PageContainer>
  )
}
