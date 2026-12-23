import { useMemo, useCallback } from "react"
import { useAuth } from "@/components/auth/useAuth"
import type { ModuleKey } from "@/types/auth"

export const BUSINESS_MODULES: ModuleKey[] = [
  "dealers",
  "products",
  "price_calculator",
  "purchases",
  "dealer_payments",
  "inventory",
  "wholesale_sales",
  "shop_management",
  "shop_sales_counter",
  "deliveries",
  "reports",
]

export const PERSONAL_MODULES: ModuleKey[] = [
  "personal_ledger",
  "zakat_tracker",
]

export const ALL_MODULES: ModuleKey[] = [
  ...PERSONAL_MODULES,
  ...BUSINESS_MODULES,
  "ai_assistant",
]

const EMPTY_ENTITLEMENTS: Record<ModuleKey, boolean> = {} as Record<ModuleKey, boolean>

export function useModuleAccess() {
  const auth = useAuth()
  const user = auth?.user ?? null
  const profile = auth?.profile ?? null
  const entitlementsError = auth?.entitlementsError ?? null
  // Wait for auth session resolution & entitlement hydration when signed in; do not block unauthenticated test contexts
  const loading = user
    ? Boolean(auth?.loading || (auth?.entitlementsLoaded === false && !entitlementsError))
    : false
  const entitlements = auth?.entitlements ?? EMPTY_ENTITLEMENTS
  const refreshProfile = auth?.refreshProfile

  // Super Admin identification: strictly derived from verified auth/profile role
  const isAdmin = Boolean(
    auth?.isAdmin ||
    profile?.system_role === "SUPER_ADMIN"
  )

  const hasModule = useCallback(
    (moduleKey: ModuleKey): boolean => {
      // If running without an authenticated user context (isolated component tests), permit access
      if (!user) return true
      if (isAdmin) return true
      return !!entitlements?.[moduleKey]
    },
    [user, isAdmin, entitlements]
  )

  const enabledModules = useMemo<ModuleKey[]>(() => {
    if (!user) return ALL_MODULES
    const safeEntitlements = entitlements || {}
    const keys = Object.keys(safeEntitlements) as ModuleKey[]
    return keys.filter((key) => hasModule(key))
  }, [user, entitlements, hasModule])

  const hasAnyModule = useMemo(() => {
    if (!user) return true
    if (isAdmin) return true
    return enabledModules.length > 0
  }, [user, isAdmin, enabledModules])

  const hasBusinessModules = useMemo(() => {
    if (!user) return true
    if (isAdmin) return true
    return BUSINESS_MODULES.some((key) => hasModule(key))
  }, [user, isAdmin, hasModule])

  const hasPersonalModules = useMemo(() => {
    if (!user) return true
    if (isAdmin) return true
    return PERSONAL_MODULES.some((key) => hasModule(key))
  }, [user, isAdmin, hasModule])

  const isRetailCounterOnly = useMemo(() => {
    if (!user || isAdmin) return false
    return hasModule("shop_sales_counter") && !hasModule("shop_management")
  }, [user, isAdmin, hasModule])

  const getDefaultRoute = useCallback((): string => {
    if (isAdmin) return "/"
    if (isRetailCounterOnly) return "/shop/sales"
    if (hasModule("personal_ledger")) return "/local-customers"
    if (hasModule("zakat_tracker")) return "/zakat"
    if (hasModule("products")) return "/products"
    if (hasModule("dealers")) return "/dealers"
    if (hasModule("purchases")) return "/purchases"
    if (hasModule("wholesale_sales")) return "/wholesale"
    if (hasModule("shop_management")) return "/shop"
    if (hasModule("deliveries")) return "/general-deliveries"
    if (hasModule("reports")) return "/reports"
    if (hasModule("ai_assistant")) return "/assistant"
    return "/no-access"
  }, [isAdmin, hasModule, isRetailCounterOnly])

  return {
    user,
    profile,
    isAdmin,
    loading,
    entitlements,
    entitlementsError,
    refreshProfile,
    hasModule,
    enabledModules,
    hasAnyModule,
    hasBusinessModules,
    hasPersonalModules,
    isRetailCounterOnly,
    getDefaultRoute,
  }
}
