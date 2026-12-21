import { AlertCircle, Database, Lock, RotateCcw, WifiOff, Building2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  classifyShopError,
  SHOP_BLOCKED_CAPABILITIES,
  SHOP_READONLY_MASTER_TABLES,
  type ShopErrorDiagnostics,
} from "@/services/shopService"

export interface ShopErrorStateProps {
  title: string
  error: unknown
  capability?: string
  onRetry?: () => void
}

function getCategoryMeta(diag: ShopErrorDiagnostics | null) {
  switch (diag?.category) {
    case "MISSING_TABLE":
      return {
        badge: "Database Table Unavailable",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
        icon: Database,
      }
    case "MISSING_RPC":
      return {
        badge: "Database Function Unavailable",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
        icon: Database,
      }
    case "PERMISSION_DENIED":
      return {
        badge: "Permission Denied",
        badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
        icon: Lock,
      }
    case "MISSING_WORKSPACE":
      return {
        badge: "Business Workspace Required",
        badgeClass: "bg-blue-50 text-blue-800 border-blue-200",
        icon: Building2,
      }
    case "NETWORK_FAILURE":
      return {
        badge: "Network / Connectivity Error",
        badgeClass: "bg-slate-100 text-slate-800 border-slate-300",
        icon: WifiOff,
      }
    default:
      return {
        badge: "Shop Data Error",
        badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
        icon: AlertCircle,
      }
  }
}

export function ShopErrorState({ title, error, capability, onRetry }: ShopErrorStateProps) {
  const diagnostics = classifyShopError(error)
  const meta = getCategoryMeta(diagnostics)
  const Icon = meta.icon
  const isSchemaMissing =
    diagnostics?.category === "MISSING_TABLE" || diagnostics?.category === "MISSING_RPC"
  const rawMessage = diagnostics?.message || "Unable to load Shop data."
  const summaryMessage =
    isSchemaMissing && diagnostics?.originalMessage
      ? rawMessage.replace(/\s*Original error:[\s\S]*$/i, "").trim()
      : rawMessage
  const showNonSchemaDiagnostic =
    !isSchemaMissing &&
    Boolean(diagnostics?.originalMessage) &&
    !summaryMessage.toLowerCase().includes(diagnostics!.originalMessage.toLowerCase())

  return (
    <div className="bg-white rounded-2xl border border-rose-200 p-6 sm:p-8 max-w-2xl mx-auto shadow-2xs space-y-5">
      <div className="flex flex-col items-center text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-[#FDECEC] text-[#B42318] flex items-center justify-center shadow-xs">
          <Icon className="h-6 w-6" />
        </div>
        <span
          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border ${meta.badgeClass}`}
        >
          {meta.badge}
        </span>
        <h3 className="text-base sm:text-lg font-bold text-[#172B4D]">{title}</h3>
        <p className="text-xs sm:text-sm text-[#52627A] max-w-xl leading-relaxed">{summaryMessage}</p>
      </div>

      {isSchemaMissing && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 text-xs text-slate-700 space-y-2.5">
          {capability && (
            <div>
              <span className="font-bold text-[#172B4D]">Blocked capability:</span> {capability}
            </div>
          )}
          <div>
            <span className="font-bold text-[#172B4D]">Why blocked:</span>{" "}
            The 8 lightweight Shop tables from{" "}
            <code className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono text-[11px]">
              20261208000000_shop_management_schema.sql
            </code>{" "}
            are not present in the connected Supabase database (only shared catalog/supplier references{" "}
            <code className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono text-[11px]">
              {SHOP_READONLY_MASTER_TABLES.join(", ")}
            </code>{" "}
            exist). Shop refuses to fall back to wholesale stock, personal ledgers, or local storage.
          </div>
          <div>
            <span className="font-bold text-[#172B4D]">Affected workflows:</span>{" "}
            {SHOP_BLOCKED_CAPABILITIES.join(" • ")}
          </div>
          {diagnostics?.originalMessage && (
            <div className="pt-1.5 border-t border-slate-200 font-mono text-[11px] text-slate-600 break-words">
              Diagnostic{diagnostics.code ? ` [${diagnostics.code}]` : ""}: {diagnostics.originalMessage}
            </div>
          )}
        </div>
      )}

      {showNonSchemaDiagnostic && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-600 break-words text-center">
          Diagnostic{diagnostics?.code ? ` [${diagnostics.code}]` : ""}: {diagnostics.originalMessage}
        </div>
      )}

      {diagnostics?.retryable && onRetry && (
        <div className="flex justify-center pt-1">
          <Button
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="border-[#D9E0E8] text-[#172B4D] hover:bg-[#F1F4F8]"
          >
            <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
            Retry
          </Button>
        </div>
      )}
    </div>
  )
}
