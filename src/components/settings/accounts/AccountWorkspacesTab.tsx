import { useState } from "react"
import type { ManagedUserAccount, WorkspaceRole } from "@/types/auth"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"
import { Briefcase, User, Copy, Check, Layers, Plus, Trash2 } from "lucide-react"

const WORKSPACE_ROLE_OPTIONS: AppDropdownOption<WorkspaceRole>[] = [
  { value: "MEMBER", label: "Member", subtitle: "Can save Retail sales / records" },
  { value: "ADMIN", label: "Admin", subtitle: "Workspace manager" },
  { value: "VIEWER", label: "Viewer", subtitle: "Read-only access" },
]

interface AccountWorkspacesTabProps {
  user: ManagedUserAccount
  availableBusinessWorkspaces?: Array<{ id: string; name: string }>
  onAssignWorkspace?: (userId: string, workspaceId: string, role: WorkspaceRole) => Promise<void>
  onRemoveWorkspace?: (userId: string, workspaceId: string) => Promise<void>
  isUpdating?: boolean
}

export function AccountWorkspacesTab({
  user,
  availableBusinessWorkspaces = [],
  onAssignWorkspace,
  onRemoveWorkspace,
  isUpdating = false,
}: AccountWorkspacesTabProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const handleCopy = (id: string) => {
    navigator.clipboard.writeText(id)
    setCopiedId(id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const workspaces = user.workspaces || []
  const assignedIds = new Set(workspaces.map((w) => w.id))
  const unassignedBusiness = availableBusinessWorkspaces.filter((w) => !assignedIds.has(w.id))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
        <div>
          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Authorized Workspaces ({workspaces.length})
          </span>
          <p className="text-[11px] text-slate-500 font-medium">
            Assign BUSINESS workspace access and manage workspace roles.
          </p>
        </div>

        {onAssignWorkspace && unassignedBusiness.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {unassignedBusiness.map((bw) => (
              <button
                key={bw.id}
                type="button"
                disabled={isUpdating}
                onClick={() => void onAssignWorkspace(user.id, bw.id, "MEMBER")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {`Assign ${bw.name}`}
              </button>
            ))}
          </div>
        )}
      </div>

      {workspaces.length === 0 ? (
        <div className="p-8 text-center bg-slate-50/50 rounded-xl border border-slate-200 space-y-2">
          <Layers className="w-8 h-8 text-slate-300 mx-auto" />
          <h3 className="text-xs font-bold text-slate-700">No Workspaces Found</h3>
          <p className="text-[11px] text-slate-500 max-w-sm mx-auto">
            This user does not currently own or belong to any tenant workspaces.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {workspaces.map((ws) => {
            const isBusiness = ws.workspace_type === "BUSINESS"
            const effectiveRole: WorkspaceRole = ws.role || (ws.owner_id === user.id ? "OWNER" : "MEMBER")
            const isOwner = effectiveRole === "OWNER"
            const isCopied = copiedId === ws.id

            return (
              <div
                key={ws.id}
                className="p-4 rounded-xl border border-slate-200 bg-white shadow-2xs hover:border-slate-300 transition-all flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold shrink-0 border ${
                        isBusiness
                          ? "bg-blue-50 text-blue-700 border-blue-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}
                    >
                      {isBusiness ? (
                        <Briefcase className="w-4 h-4" />
                      ) : (
                        <User className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-xs font-bold text-slate-900 truncate">
                        {ws.name}
                      </h4>
                      <span className="text-[10px] text-slate-500 font-medium capitalize">
                        {`${ws.workspace_type?.toLowerCase()} Workspace • ${effectiveRole}`}
                      </span>
                    </div>
                  </div>

                  {isOwner ? (
                    <span className="text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
                      Owner
                    </span>
                  ) : onAssignWorkspace ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <div className="w-28">
                        <AppDropdown<WorkspaceRole>
                          variant="simple"
                          density="compact"
                          ariaLabel={`Role for ${ws.name}`}
                          options={WORKSPACE_ROLE_OPTIONS}
                          value={effectiveRole}
                          onValueChange={(nextRole) => {
                            void onAssignWorkspace(user.id, ws.id, nextRole)
                          }}
                          disabled={isUpdating}
                        />
                      </div>
                      {onRemoveWorkspace && (
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => void onRemoveWorkspace(user.id, ws.id)}
                          aria-label={`Remove ${ws.name}`}
                          className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                      {effectiveRole}
                    </span>
                  )}
                </div>

                {/* Workspace ID & Copy */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                  <span className="font-mono text-[10px] truncate max-w-[200px]" title={ws.id}>
                    {ws.id}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(ws.id)}
                    className="flex items-center gap-1 text-[10px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                    title="Copy Workspace ID"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy ID</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

