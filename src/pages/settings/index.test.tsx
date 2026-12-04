import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor, fireEvent } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import SettingsPage from "./index"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/components/auth/useAuth"

vi.mock("@/components/auth/useAuth", () => ({
  useAuth: vi.fn()
}))

vi.mock("./RouteManagement", () => ({
  RouteManagement: () => <div data-testid="route-management" />
}))

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn()
  }
}))

describe("SettingsPage Workspace Switching", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    })
    vi.spyOn(window, "alert").mockImplementation(() => {})
  })

  it("resets settings to defaults without reusing previous row id when switching to a workspace with no settings", async () => {
    ;(useAuth as any).mockReturnValue({
      isAdmin: false,
      currentWorkspace: { id: "ws-a" }
    })

    const upsertMock = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: "set-b",
            workspace_id: "ws-b",
            business_name: "7TIME",
            currency: "INR",
            timezone: "Asia/Kolkata",
            date_format: "DD-MMM-YYYY",
            low_stock_threshold: 2
          },
          error: null
        })
      })
    })

    ;(supabase.from as any).mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockImplementation((_col: string, wsId: string) => ({
          maybeSingle: vi.fn().mockResolvedValue(
            wsId === "ws-a"
              ? {
                  data: {
                    id: "set-a",
                    workspace_id: "ws-a",
                    business_name: "Workspace Alpha",
                    currency: "USD",
                    timezone: "Asia/Kolkata",
                    date_format: "YYYY-MM-DD",
                    low_stock_threshold: 7
                  },
                  error: null
                }
              : { data: null, error: null }
          )
        }))
      }),
      upsert: upsertMock
    }))

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(await screen.findByDisplayValue("Workspace Alpha")).toBeInTheDocument()

    // Switch to Workspace B which has no existing app_settings row
    ;(useAuth as any).mockReturnValue({
      isAdmin: false,
      currentWorkspace: { id: "ws-b" }
    })

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(await screen.findByDisplayValue("7TIME")).toBeInTheDocument()
    expect(screen.queryByDisplayValue("Workspace Alpha")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /save settings/i }))

    await waitFor(() => {
      expect(upsertMock).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace_id: "ws-b",
          business_name: "7TIME"
        }),
        { onConflict: "workspace_id" }
      )
    })

    // Must not carry over set-a from Workspace Alpha
    const savedPayload = upsertMock.mock.calls[0][0]
    expect(savedPayload.id).toBeUndefined()
  })

  it("ignores stale async settings responses resolved after switching to a newer workspace", async () => {
    let resolveSlowWsA!: (val: any) => void
    const slowWsAPromise = new Promise((resolve) => {
      resolveSlowWsA = resolve
    })

    ;(supabase.from as any).mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockImplementation((_col: string, wsId: string) => ({
          maybeSingle: vi.fn().mockImplementation(() => {
            if (wsId === "ws-slow-a") return slowWsAPromise
            return Promise.resolve({
              data: {
                id: "set-fast-b",
                workspace_id: "ws-fast-b",
                business_name: "Fast Workspace B",
                currency: "INR",
                timezone: "Asia/Kolkata",
                date_format: "DD-MMM-YYYY",
                low_stock_threshold: 5
              },
              error: null
            })
          })
        }))
      })
    }))

    ;(useAuth as any).mockReturnValue({
      isAdmin: false,
      currentWorkspace: { id: "ws-slow-a" }
    })

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>
    )

    ;(useAuth as any).mockReturnValue({
      isAdmin: false,
      currentWorkspace: { id: "ws-fast-b" }
    })

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(await screen.findByDisplayValue("Fast Workspace B")).toBeInTheDocument()

    // Resolve slow response from previous workspace after switching
    resolveSlowWsA({
      data: {
        id: "set-slow-a",
        workspace_id: "ws-slow-a",
        business_name: "Stale Workspace A",
        currency: "USD",
        timezone: "Asia/Kolkata",
        date_format: "DD-MMM-YYYY",
        low_stock_threshold: 9
      },
      error: null
    })

    await waitFor(() => {
      expect(screen.getByDisplayValue("Fast Workspace B")).toBeInTheDocument()
      expect(screen.queryByDisplayValue("Stale Workspace A")).not.toBeInTheDocument()
    })
  })
})
