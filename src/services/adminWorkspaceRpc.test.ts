import { beforeEach, describe, expect, it, vi } from "vitest"

const mockRpc = vi.fn()
const mockInvoke = vi.fn()

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: any[]) => mockRpc(...args),
    functions: {
      invoke: (...args: any[]) => mockInvoke(...args),
    },
  },
}))

import {
  assignUserWorkspace,
  listManagedUsers,
  removeUserWorkspace,
  setUserAccessPreset,
} from "./adminService"

describe("adminService workspace RPCs", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("assignUserWorkspace invokes admin_set_workspace_membership with p_remove=false", async () => {
    mockRpc.mockResolvedValue({ data: { success: true }, error: null })
    const res = await assignUserWorkspace("user-1", "biz-ws-1", "MEMBER")
    expect(res).toEqual({ success: true })
    expect(mockRpc).toHaveBeenCalledWith("admin_set_workspace_membership", {
      p_user_id: "user-1",
      p_workspace_id: "biz-ws-1",
      p_role: "MEMBER",
      p_remove: false,
    })
    expect(mockInvoke).not.toHaveBeenCalled()
  })

  it("removeUserWorkspace invokes admin_set_workspace_membership with p_remove=true", async () => {
    mockRpc.mockResolvedValue({ data: { success: true, removed: true }, error: null })
    const res = await removeUserWorkspace("user-1", "biz-ws-1")
    expect(res).toEqual({ success: true })
    expect(mockRpc).toHaveBeenCalledWith("admin_set_workspace_membership", {
      p_user_id: "user-1",
      p_workspace_id: "biz-ws-1",
      p_role: "MEMBER",
      p_remove: true,
    })
  })

  it("setUserAccessPreset invokes admin_set_access_preset", async () => {
    mockRpc.mockResolvedValue({ data: { success: true }, error: null })
    const res = await setUserAccessPreset("user-1", "SALES_COUNTER", "biz-ws-1")
    expect(res).toEqual({ success: true })
    expect(mockRpc).toHaveBeenCalledWith("admin_set_access_preset", {
      p_user_id: "user-1",
      p_preset: "SALES_COUNTER",
      p_business_workspace_id: "biz-ws-1",
    })
  })

  it("listManagedUsers merges assigned BUSINESS workspace memberships from RPC (1 -> 2 workspaces)", async () => {
    mockInvoke.mockResolvedValue({
      data: {
        users: [
          {
            id: "user-1",
            email: "counter@7time.test",
            full_name: "Counter Staff",
            system_role: "USER",
            is_active: true,
            created_at: "2026-12-23T00:00:00Z",
            entitlements: [{ module_id: "shop_sales_counter", is_enabled: true }],
            workspaces: [
              {
                id: "personal-ws-1",
                name: "Counter Staff's Workspace",
                workspace_type: "PERSONAL",
                owner_id: "user-1",
              },
            ],
          },
        ],
      },
      error: null,
    })

    mockRpc.mockResolvedValue({
      data: [
        {
          user_id: "user-1",
          workspace_id: "personal-ws-1",
          name: "Counter Staff's Workspace",
          workspace_type: "PERSONAL",
          owner_id: "user-1",
          role: "OWNER",
        },
        {
          user_id: "user-1",
          workspace_id: "biz-ws-1",
          name: "7TIME Primary Enterprise",
          workspace_type: "BUSINESS",
          owner_id: "admin-1",
          role: "MEMBER",
        },
      ],
      error: null,
    })

    const users = await listManagedUsers()
    expect(users[0].workspaces).toHaveLength(2)
    expect(users[0].workspaces.find((w) => w.id === "biz-ws-1")).toMatchObject({
      name: "7TIME Primary Enterprise",
      workspace_type: "BUSINESS",
      role: "MEMBER",
    })
  })
})
