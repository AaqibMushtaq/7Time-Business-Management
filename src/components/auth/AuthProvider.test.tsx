import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, act } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AuthProvider } from "./AuthProvider"
import { sanitizeAuthTokensFromUrl } from "./authUtils"
import { useAuth } from "./useAuth"

const { authStateListeners, mockAuth, mockFrom } = vi.hoisted(() => {
  const listeners = new Set<(event: string, session: any) => void>()
  return {
    authStateListeners: listeners,
    mockAuth: {
      getSession: vi.fn(),
      signOut: vi.fn(),
      onAuthStateChange: vi.fn((cb: (event: string, session: any) => void) => {
        listeners.add(cb)
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                listeners.delete(cb)
              },
            },
          },
        }
      }),
    },
    mockFrom: vi.fn(),
  }
})

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: mockAuth,
    from: mockFrom,
  },
}))

function AuthConsumerProbe() {
  const { user, profile, isAdmin, currentWorkspace, loading, signOut } = useAuth()
  return (
    <div>
      <div data-testid="loading">{String(loading)}</div>
      <div data-testid="user-email">{user?.email || "none"}</div>
      <div data-testid="role">{profile?.system_role || "none"}</div>
      <div data-testid="is-admin">{String(isAdmin)}</div>
      <div data-testid="workspace-id">{currentWorkspace?.id || "none"}</div>
      <button type="button" onClick={() => void signOut()}>
        Sign Out
      </button>
    </div>
  )
}

function setupSupabaseTableMocks(usersConfig: Record<string, {
  system_role: "SUPER_ADMIN" | "ADMIN" | "USER"
  is_active?: boolean
  workspaces: Array<{ id: string; name: string; workspace_type: "BUSINESS" | "PERSONAL"; owner_id: string }>
  entitlements?: Array<{ module_id: string; is_enabled: boolean }>
}>) {
  mockFrom.mockImplementation((table: string) => ({
    update: () => ({
      eq: () => ({
        eq: () => ({
          eq: async () => ({ error: null }),
        }),
      }),
    }),
    select: () => ({
      eq: (_col: string, userId: string) => {
        const cfg = usersConfig[userId]
        if (table === "profiles") {
          return {
            maybeSingle: async () => ({
              data: cfg
                ? {
                    id: userId,
                    email: `${userId}@7time.com`,
                    full_name: userId,
                    system_role: cfg.system_role,
                    is_active: cfg.is_active ?? true,
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                  }
                : null,
              error: null,
            }),
          }
        }
        if (table === "user_module_entitlements") {
          return Promise.resolve({
            data: cfg?.entitlements || [],
            error: null,
          })
        }
        if (table === "workspace_members") {
          return {
            eq: async () => ({
              data: (cfg?.workspaces || []).map((ws) => ({
                workspace_id: ws.id,
                role: "OWNER",
                is_active: true,
                workspaces: { ...ws, is_active: true },
              })),
              error: null,
            }),
          }
        }
        return Promise.resolve({ data: [], error: null })
      },
    }),
  }))
}

describe("AuthProvider Independent Session Isolation", () => {
  let queryClient: QueryClient
  const originalHref = window.location.href

  beforeEach(() => {
    vi.clearAllMocks()
    authStateListeners.clear()
    localStorage.clear()
    queryClient = new QueryClient()
    mockAuth.signOut.mockResolvedValue({ error: null })
  })

  afterEach(() => {
    window.history.replaceState(null, "", originalHref)
  })

  it("initializes as unauthenticated when no local device session exists", async () => {
    mockAuth.getSession.mockResolvedValue({ data: { session: null } })

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthConsumerProbe />
        </AuthProvider>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false")
    })
    expect(screen.getByTestId("user-email").textContent).toBe("none")
    expect(screen.getByTestId("is-admin").textContent).toBe("false")
  })

  it("strips accidental auth token params from shareable URLs without disturbing HashRouter paths", () => {
    window.history.replaceState(
      null,
      "",
      "/7Time-Business-Management/?access_token=secret123&refresh_token=ref456&keep=1#/zakat"
    )

    sanitizeAuthTokensFromUrl()

    expect(window.location.search).toBe("?keep=1")
    expect(window.location.hash).toBe("#/zakat")

    window.history.replaceState(
      null,
      "",
      "/7Time-Business-Management/#access_token=secret123&refresh_token=ref456"
    )

    sanitizeAuthTokensFromUrl()

    expect(window.location.hash).toBe("#/")
  })

  it("uses local-scoped signOut so logging out on one device never revokes another device session", async () => {
    setupSupabaseTableMocks({
      "user-admin": {
        system_role: "SUPER_ADMIN",
        workspaces: [{ id: "ws-biz", name: "7TIME", workspace_type: "BUSINESS", owner_id: "user-admin" }],
      },
    })
    mockAuth.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "tok-1",
          user: { id: "user-admin", email: "user-admin@7time.com" },
        },
      },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthConsumerProbe />
        </AuthProvider>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId("user-email").textContent).toBe("user-admin@7time.com")
      expect(screen.getByTestId("is-admin").textContent).toBe("true")
    })

    queryClient.setQueryData(["sensitive-cache"], { secret: true })

    await act(async () => {
      screen.getByRole("button", { name: /sign out/i }).click()
    })

    expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: "local" })
    expect(screen.getByTestId("user-email").textContent).toBe("none")
    expect(screen.getByTestId("is-admin").textContent).toBe("false")
    expect(queryClient.getQueryData(["sensitive-cache"])).toBeUndefined()
    expect(localStorage.getItem("7time_active_workspace_id_user-admin")).toBeNull()
  })

  it("isolates React Query cache and workspace selection when switching accounts locally", async () => {
    setupSupabaseTableMocks({
      "user-a": {
        system_role: "SUPER_ADMIN",
        workspaces: [{ id: "ws-a", name: "Workspace A", workspace_type: "BUSINESS", owner_id: "user-a" }],
      },
      "user-b": {
        system_role: "USER",
        workspaces: [{ id: "ws-b", name: "Workspace B", workspace_type: "PERSONAL", owner_id: "user-b" }],
      },
    })

    mockAuth.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: "tok-a",
          user: { id: "user-a", email: "user-a@7time.com" },
        },
      },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthConsumerProbe />
        </AuthProvider>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId("workspace-id").textContent).toBe("ws-a")
      expect(screen.getByTestId("is-admin").textContent).toBe("true")
    })

    queryClient.setQueryData(["dashboardStats"], { totalRevenue: 99999 })

    await act(async () => {
      for (const listener of authStateListeners) {
        listener("SIGNED_IN", {
          access_token: "tok-b",
          user: { id: "user-b", email: "user-b@7time.com" },
        })
      }
    })

    await waitFor(() => {
      expect(screen.getByTestId("user-email").textContent).toBe("user-b@7time.com")
      expect(screen.getByTestId("is-admin").textContent).toBe("false")
      expect(screen.getByTestId("workspace-id").textContent).toBe("ws-b")
    })

    expect(queryClient.getQueryData(["dashboardStats"])).toBeUndefined()
    expect(localStorage.getItem("7time_active_workspace_id_user-b")).toBe("ws-b")
  })
})
