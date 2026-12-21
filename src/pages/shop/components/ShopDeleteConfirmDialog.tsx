import { X } from "lucide-react"
import { ConfirmDialog } from "@/components/shared"

export const SHOP_DELETE_CANCELLED_MESSAGE =
  "Permanently delete this cancelled entry? Stock was already restored."

export const SHOP_DELETE_ACTIVE_MESSAGE =
  "Permanently delete this entry? Linked Shop stock and payment records will be reversed."

export interface ShopDeleteConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  isCancelled: boolean
  onConfirm: () => void
  isLoading?: boolean
}

/**
 * Confirmation dialog for permanent deletion of Shop transactions, selecting
 * the cancelled vs. active warning copy consistently across all Shop views.
 */
export function ShopDeleteConfirmDialog({
  open,
  onOpenChange,
  title,
  isCancelled,
  onConfirm,
  isLoading = false,
}: ShopDeleteConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={isCancelled ? SHOP_DELETE_CANCELLED_MESSAGE : SHOP_DELETE_ACTIVE_MESSAGE}
      confirmLabel="Delete Permanently"
      variant="danger"
      onConfirm={onConfirm}
      isLoading={isLoading}
    />
  )
}

export function ShopInlineActionError({
  message,
  onDismiss,
}: {
  message: string | null
  onDismiss: () => void
}) {
  if (!message) return null
  return (
    <div
      role="alert"
      className="mb-3 flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800"
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss error"
        className="shrink-0 rounded-md p-0.5 text-rose-700 hover:bg-rose-100 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
