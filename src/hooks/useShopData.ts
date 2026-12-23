import { useCallback, useMemo } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/components/auth/useAuth"
import {
  ShopDatabaseError,
  classifyShopError,
  deleteShopExpense,
  deleteShopPurchase,
  deleteShopRecord,
  deleteShopSale,
  getShopWorkspaceBundle,
  isRetryableShopError,
} from "@/services/shopService"

export interface UseShopWorkspaceBundleOptions {
  enabled?: boolean
}

export function useShopWorkspaceBundle(options?: UseShopWorkspaceBundleOptions) {
  const { currentWorkspace, profile, entitlements, loading: authLoading } = useAuth()
  const workspaceId = currentWorkspace?.id || ""
  const queryClient = useQueryClient()

  const isPersonalWorkspace = currentWorkspace?.workspace_type === "PERSONAL"
  const isSuperAdmin = profile?.system_role === "SUPER_ADMIN"
  const workspaceRole = currentWorkspace?.role
  const hasFullShopModule = isSuperAdmin || entitlements?.shop_management !== false
  const hasCounterModule = Boolean(entitlements?.shop_sales_counter)
  const hasShopModule = hasFullShopModule || hasCounterModule
  const isRetailCounterOnly = !isSuperAdmin && !hasFullShopModule && hasCounterModule
  const callerEnabled = options?.enabled ?? true
  const canWriteShop =
    profile?.is_active !== false &&
    Boolean(workspaceId) &&
    !isPersonalWorkspace &&
    hasFullShopModule &&
    (isSuperAdmin || !workspaceRole || workspaceRole !== "VIEWER")
  const canWriteRetailCounter =
    profile?.is_active !== false &&
    Boolean(workspaceId) &&
    !isPersonalWorkspace &&
    (hasFullShopModule || hasCounterModule) &&
    (isSuperAdmin || !workspaceRole || workspaceRole !== "VIEWER")

  const invalidWorkspaceError = useMemo(() => {
    if (authLoading) return null
    if (!workspaceId) {
      return new ShopDatabaseError({
        category: "MISSING_WORKSPACE",
        originalMessage: "No active business workspace selected.",
        message:
          "No active Business workspace selected. Choose or assign a Business workspace to load Shop data.",
        retryable: false,
      })
    }
    if (isPersonalWorkspace) {
      return new ShopDatabaseError({
        category: "MISSING_WORKSPACE",
        originalMessage: "Active workspace type is PERSONAL.",
        message:
          "Shop Management requires an active BUSINESS workspace (Personal workspace is currently selected). Switch to a Business workspace to load Shop data.",
        retryable: false,
      })
    }
    return null
  }, [authLoading, workspaceId, isPersonalWorkspace])

  const query = useQuery({
    queryKey: ["shopWorkspace", workspaceId],
    queryFn: () => getShopWorkspaceBundle(workspaceId),
    enabled: callerEnabled && Boolean(workspaceId) && !isPersonalWorkspace,
    refetchOnMount: (q) => q.state.status !== "error" || isRetryableShopError(q.state.error),
    refetchOnWindowFocus: false,
    retryDelay: 400,
    retry: (failureCount, err) => {
      if (!isRetryableShopError(err)) return false
      return failureCount < 1
    },
  })

  const invalidateShop = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["shopWorkspace", workspaceId] })
    queryClient.invalidateQueries({ queryKey: ["shopWorkspace"] })
  }, [queryClient, workspaceId])

  const effectiveError = query.error || invalidWorkspaceError
  const errorDiagnostics = useMemo(() => classifyShopError(effectiveError), [effectiveError])
  const canRetry = Boolean(effectiveError) && Boolean(errorDiagnostics?.retryable)

  return {
    ...query,
    isLoading: authLoading || query.isLoading,
    isError: query.isError || Boolean(invalidWorkspaceError),
    error: effectiveError,
    errorDiagnostics,
    errorCategory: errorDiagnostics?.category ?? null,
    canRetry,
    canWriteShop,
    canWriteRetailCounter,
    hasShopModule,
    isRetailCounterOnly,
    workspaceId,
    workspaceName: currentWorkspace?.name || "Business Workspace",
    invalidateShop,
  }
}

function useShopDeleteMutation(
  workspaceId: string,
  deleteFn: (workspaceId: string, entryId: string) => Promise<void>
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (entryId: string) => deleteFn(workspaceId, entryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shopWorkspace", workspaceId] })
      queryClient.invalidateQueries({ queryKey: ["shopWorkspace"] })
    },
  })
}

export function useDeleteShopSale(workspaceId: string) {
  return useShopDeleteMutation(workspaceId, deleteShopSale)
}

export function useDeleteShopPurchase(workspaceId: string) {
  return useShopDeleteMutation(workspaceId, deleteShopPurchase)
}

export function useDeleteShopExpense(workspaceId: string) {
  return useShopDeleteMutation(workspaceId, deleteShopExpense)
}

export function useDeleteShopRecord(workspaceId: string) {
  return useShopDeleteMutation(workspaceId, deleteShopRecord)
}
