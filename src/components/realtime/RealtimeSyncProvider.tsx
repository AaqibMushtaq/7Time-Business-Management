import { useEffect, useState, useRef, useCallback, useMemo } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/components/auth/useAuth"
import { RealtimeSyncContext } from "./RealtimeSyncContext"

/**
 * RealtimeSyncProvider
 * Manages a single authoritative channel for Supabase Realtime synchronization.
 * Prevents duplicate channel subscriptions across route transitions.
 */
export function RealtimeSyncProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const { user, currentWorkspace } = useAuth()
  const activeWorkspaceId = currentWorkspace?.id || ""
  const [isConnected, setIsConnected] = useState(false)
  const [lastEventTime, setLastEventTime] = useState<Date | null>(null)

  const pendingKeysRef = useRef<Set<string>>(new Set())
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const scheduleInvalidation = useCallback((keys: string[]) => {
    keys.forEach(k => pendingKeysRef.current.add(k))
    setLastEventTime(new Date())

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
    }

    debounceTimerRef.current = setTimeout(() => {
      const keysToInvalidate = Array.from(pendingKeysRef.current)
      pendingKeysRef.current.clear()

      keysToInvalidate.forEach(key => {
        queryClient.invalidateQueries({ queryKey: [key] })
      })
    }, 250)
  }, [queryClient])

  const refetchAll = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["dashboardStats"] })
    queryClient.invalidateQueries({ queryKey: ["dealers"] })
    queryClient.invalidateQueries({ queryKey: ["purchases"] })
    queryClient.invalidateQueries({ queryKey: ["dealerPayments"] })
    queryClient.invalidateQueries({ queryKey: ["wholesaleSales"] })
    queryClient.invalidateQueries({ queryKey: ["resellerSales"] })
    queryClient.invalidateQueries({ queryKey: ["resellers"] })
    queryClient.invalidateQueries({ queryKey: ["reseller"] })
    queryClient.invalidateQueries({ queryKey: ["customerCredits"] })
    queryClient.invalidateQueries({ queryKey: ["resellerPaymentsHistory"] })
    queryClient.invalidateQueries({ queryKey: ["resellerPayments"] })
    queryClient.invalidateQueries({ queryKey: ["receivables"] })
    queryClient.invalidateQueries({ queryKey: ["generalDailyRecords"] })
    queryClient.invalidateQueries({ queryKey: ["naeemRecords"] })
    queryClient.invalidateQueries({ queryKey: ["naeemPayments"] })
    queryClient.invalidateQueries({ queryKey: ["naeemMonthlyBalance"] })
    queryClient.invalidateQueries({ queryKey: ["products"] })
    queryClient.invalidateQueries({ queryKey: ["shopWorkspace"] })
  }, [queryClient])

  const userId = user?.id

  useEffect(() => {
    if (!userId || !supabase || typeof supabase.channel !== "function") {
      return
    }

    let isDisposed = false
    let hasDisconnected = false
    const pendingKeys = pendingKeysRef.current
    const channelName = activeWorkspaceId
      ? `realtime-7time-core-sync-${activeWorkspaceId}`
      : "realtime-7time-core-sync"
    const channel = supabase.channel(channelName)
    const shopFilter = activeWorkspaceId ? `workspace_id=eq.${activeWorkspaceId}` : undefined

    const handleShopChange = () => {
      scheduleInvalidation(["shopWorkspace", "dashboardStats"])
    }

    const shopTables = [
      "shop_sales",
      "shop_sale_items",
      "shop_inventory",
      "shop_customers",
      "shop_purchases",
      "shop_records",
      "shop_expenses",
    ]
    for (const tbl of shopTables) {
      channel.on(
        "postgres_changes",
        shopFilter
          ? { event: "*", schema: "public", table: tbl, filter: shopFilter }
          : { event: "*", schema: "public", table: tbl },
        handleShopChange
      )
    }

    // Table mappings to query invalidation keys
    channel
      .on("postgres_changes", { event: "*", schema: "public", table: "purchases" }, () => {
        scheduleInvalidation(["purchases", "dealers", "products", "inventory_page", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "dealers" }, () => {
        scheduleInvalidation(["dealers", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "dealer_payments" }, () => {
        scheduleInvalidation(["dealers", "dealerPayments", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => {
        scheduleInvalidation(["products", "inventory_page", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "wholesale_sales" }, () => {
        scheduleInvalidation(["wholesaleSales", "resellerSales", "resellers", "reseller", "products", "inventory_page", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "reseller_customers" }, () => {
        scheduleInvalidation(["resellers", "reseller", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "reseller_payments" }, () => {
        scheduleInvalidation(["resellers", "reseller", "wholesaleSales", "resellerSales", "resellerPayments", "dashboardStats", "customerCredits", "resellerPaymentsHistory", "receivables"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "customer_credits" }, () => {
        scheduleInvalidation(["customerCredits", "resellers", "reseller", "dashboardStats", "receivables"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "customer_payment_allocations" }, () => {
        scheduleInvalidation(["customerCredits", "resellerPaymentsHistory", "resellers", "reseller", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "general_daily_records" }, () => {
        scheduleInvalidation(["generalDailyRecords", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "general_delivery_entries" }, () => {
        scheduleInvalidation(["generalDailyRecords", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "naeem_daily_records" }, () => {
        scheduleInvalidation(["naeemRecords", "naeemMonthlyBalance", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "naeem_payments" }, () => {
        scheduleInvalidation(["naeemPayments", "naeemMonthlyBalance", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "naeem_payment_allocations" }, () => {
        scheduleInvalidation(["naeemPayments", "naeemMonthlyBalance", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "naeem_monthly_balances" }, () => {
        scheduleInvalidation(["naeemMonthlyBalance", "dashboardStats"])
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "naeem_routes" }, () => {
        scheduleInvalidation(["naeemRoutes"])
      })

    channel.subscribe((status) => {
      if (isDisposed) return

      if (status === "SUBSCRIBED") {
        setIsConnected(true)
        if (hasDisconnected) {
          hasDisconnected = false
          refetchAll()
        }
      } else if (status === "CLOSED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        hasDisconnected = true
        setIsConnected(false)
      }
    })

    const handleVisibilityOrOnline = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      refetchAll()
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", handleVisibilityOrOnline)
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityOrOnline)
    }

    return () => {
      isDisposed = true
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleVisibilityOrOnline)
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityOrOnline)
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      pendingKeys.clear()
      try {
        supabase.removeChannel(channel)
      } catch {
        // Safe disposal
      }
      setIsConnected(false)
    }
  }, [userId, activeWorkspaceId, scheduleInvalidation, refetchAll])

  const value = useMemo(
    () => ({
      isConnected,
      lastEventTime,
      refetchAll,
    }),
    [isConnected, lastEventTime, refetchAll]
  )

  return (
    <RealtimeSyncContext.Provider value={value}>
      {children}
    </RealtimeSyncContext.Provider>
  )
}
