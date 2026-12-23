import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { renderHook, act } from "@testing-library/react"
import { useRealtimeSync } from "./useRealtimeSync"
import { RealtimeSyncProvider } from "@/components/realtime/RealtimeSyncProvider"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import React from "react"
import { supabase } from "@/lib/supabase"
import * as AuthHook from "@/components/auth/useAuth"

vi.mock("@/lib/supabase", () => {
  const listeners: Record<string, Function> = {}
  let subscribeCallback: Function | null = null

  const mockChannel = {
    on: vi.fn((_type: string, filter: any, callback: Function) => {
      listeners[filter.table] = callback
      return mockChannel
    }),
    subscribe: vi.fn((cb: Function) => {
      subscribeCallback = cb
      // Immediately invoke with SUBSCRIBED
      cb("SUBSCRIBED")
      return mockChannel
    }),
  }

  return {
    supabase: {
      channel: vi.fn(() => mockChannel),
      removeChannel: vi.fn(),
      _triggerTableEvent: (table: string, payload: any) => {
        if (listeners[table]) listeners[table](payload)
      },
      _triggerStatus: (status: string) => {
        if (subscribeCallback) subscribeCallback(status)
      },
    },
  }
})

describe("useRealtimeSync hook", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    queryClient = new QueryClient()
    vi.spyOn(AuthHook, "useAuth").mockReturnValue({
      user: { id: "test-user-id", email: "admin@7time.test" } as any,
      session: null,
      loading: false,
      signOut: vi.fn(),
    } as any)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <RealtimeSyncProvider>{children}</RealtimeSyncProvider>
    </QueryClientProvider>
  )

  it("subscribes to core business tables, reports connected status, and does not trigger refetchAll on initial SUBSCRIBED", () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useRealtimeSync(), { wrapper })

    expect(supabase.channel).toHaveBeenCalledWith("realtime-7time-core-sync")
    expect(result.current.isConnected).toBe(true)
    expect(invalidateSpy).not.toHaveBeenCalled()
  })

  it("debounces query invalidation when table change events fire", async () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useRealtimeSync(), { wrapper })

    expect(result.current.isConnected).toBe(true)

    // Trigger purchase event
    act(() => {
      ;(supabase as any)._triggerTableEvent("purchases", { eventType: "INSERT" })
    })

    // Before debounce timer fires (450ms)
    expect(invalidateSpy).not.toHaveBeenCalled()

    // Advance timers past debounce duration
    act(() => {
      vi.advanceTimersByTime(500)
    })

    // Should invalidate core purchase query keys including dashboardStats
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["purchases"] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["dashboardStats"] })
  })

  it("unsubscribes, cleans up channel on unmount, and ignores late status events after disposal", () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const { unmount } = renderHook(() => useRealtimeSync(), { wrapper })

    unmount()

    expect(supabase.removeChannel).toHaveBeenCalled()

    act(() => {
      ;(supabase as any)._triggerStatus("CLOSED")
      ;(supabase as any)._triggerStatus("SUBSCRIBED")
    })

    expect(invalidateSpy).not.toHaveBeenCalled()
  })

  it("handles disconnect statuses safely without refreshing until recovery", () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useRealtimeSync(), { wrapper })

    expect(result.current.isConnected).toBe(true)

    for (const status of ["CHANNEL_ERROR", "CLOSED", "TIMED_OUT"] as const) {
      act(() => {
        ;(supabase as any)._triggerStatus(status)
      })
      expect(result.current.isConnected).toBe(false)
    }

    expect(invalidateSpy).not.toHaveBeenCalled()
  })

  it("triggers refetchAll exactly once upon reconnecting after disconnect and ignores repeated SUBSCRIBED events", () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useRealtimeSync(), { wrapper })

    expect(result.current.isConnected).toBe(true)
    expect(invalidateSpy).not.toHaveBeenCalled()

    act(() => {
      ;(supabase as any)._triggerStatus("CHANNEL_ERROR")
    })
    expect(result.current.isConnected).toBe(false)
    expect(invalidateSpy).not.toHaveBeenCalled()

    // Reconnect: triggers one full refresh (18 query keys)
    act(() => {
      ;(supabase as any)._triggerStatus("SUBSCRIBED")
    })
    expect(result.current.isConnected).toBe(true)
    expect(invalidateSpy).toHaveBeenCalledTimes(18)
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["dashboardStats"] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["customerCredits"] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["resellerPayments"] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["shopWorkspace"] })

    // Repeated SUBSCRIBED must not duplicate refresh
    act(() => {
      ;(supabase as any)._triggerStatus("SUBSCRIBED")
      ;(supabase as any)._triggerStatus("SUBSCRIBED")
    })
    expect(invalidateSpy).toHaveBeenCalledTimes(18)
  })

  it("triggers another refetchAll on a second disconnect/reconnect cycle", () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useRealtimeSync(), { wrapper })

    // Cycle 1: CLOSED -> SUBSCRIBED
    act(() => {
      ;(supabase as any)._triggerStatus("CLOSED")
      ;(supabase as any)._triggerStatus("SUBSCRIBED")
    })
    expect(result.current.isConnected).toBe(true)
    expect(invalidateSpy).toHaveBeenCalledTimes(18)

    // Cycle 2: TIMED_OUT -> CHANNEL_ERROR -> SUBSCRIBED
    act(() => {
      ;(supabase as any)._triggerStatus("TIMED_OUT")
      ;(supabase as any)._triggerStatus("CHANNEL_ERROR")
    })
    expect(result.current.isConnected).toBe(false)
    expect(invalidateSpy).toHaveBeenCalledTimes(18)

    act(() => {
      ;(supabase as any)._triggerStatus("SUBSCRIBED")
    })
    expect(result.current.isConnected).toBe(true)
    expect(invalidateSpy).toHaveBeenCalledTimes(36)
  })

  it("does not trigger spurious refresh when subscription is replaced on user change", () => {
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
    const { rerender } = renderHook(() => useRealtimeSync(), { wrapper })

    expect(invalidateSpy).not.toHaveBeenCalled()

    vi.spyOn(AuthHook, "useAuth").mockReturnValue({
      user: { id: "second-user-id", email: "second@7time.test" } as any,
      session: null,
      loading: false,
      signOut: vi.fn(),
    } as any)

    rerender()

    expect(supabase.removeChannel).toHaveBeenCalledTimes(1)
    expect(supabase.channel).toHaveBeenCalledTimes(2)
    expect(invalidateSpy).not.toHaveBeenCalled()
  })
})
