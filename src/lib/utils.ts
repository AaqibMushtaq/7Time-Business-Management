import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatMoney(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined) return "₹0.00"
  const num = typeof amount === "string" ? parseFloat(amount) : amount
  if (isNaN(num)) return "₹0.00"
  
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
  }).format(num)
}

export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return "-"
  const d = new Date(date)
  if (isNaN(d.getTime())) return "-"
  return new Intl.DateTimeFormat("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(d)
}

export function escapeCSV(val: unknown): string {
  if (val === null || val === undefined) return '""'
  const str = String(val).replace(/"/g, '""')
  return `"${str}"`
}

export function downloadCSV(
  filename: string,
  csvContent: string,
  dateSuffix: string = new Date().toISOString().split("T")[0]
): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.setAttribute("href", url)
  link.setAttribute("download", `${filename}_${dateSuffix}.csv`)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL?.(url)
}

export function triggerShopInvoicePrint(elementId: string): void {
  if (typeof document === "undefined" || typeof window === "undefined") return
  const target = document.getElementById(elementId)
  document.body.setAttribute("data-shop-printing", "true")
  target?.setAttribute("data-shop-invoice-print-target", "true")

  const cleanup = () => {
    document.body.removeAttribute("data-shop-printing")
    target?.removeAttribute("data-shop-invoice-print-target")
    window.removeEventListener("afterprint", cleanup)
  }

  window.addEventListener("afterprint", cleanup, { once: true })
  try {
    window.print?.()
  } finally {
    setTimeout(cleanup, 300)
  }
}
