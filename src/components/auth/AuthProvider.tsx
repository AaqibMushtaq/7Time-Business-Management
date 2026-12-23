import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import type { AuthChangeEvent, User, Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { AuthContext } from "./AuthContext";
import type { UserProfile, Workspace, WorkspaceRole, ModuleKey } from "@/types/auth";
import { formatPersonalWorkspaceName } from "@/lib/workspaceUtils";
import { sanitizeAuthTokensFromUrl } from "./authUtils";

const WORKSPACE_STORAGE_PREFIX = "7time_active_workspace_id";

function getWorkspaceStorageKey(userId: string): string {
  return `${WORKSPACE_STORAGE_PREFIX}_${userId}`;
}

function clearWorkspaceStorage(userId?: string | null): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(WORKSPACE_STORAGE_PREFIX);
  if (userId) {
    localStorage.removeItem(getWorkspaceStorageKey(userId));
  }
}

const ALL_MODULES: ModuleKey[] = [
  "personal_ledger",
  "zakat_tracker",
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
  "ai_assistant",
];

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [currentWorkspace, setCurrentWorkspace] = useState<Workspace | null>(null);
  const [entitlements, setEntitlements] = useState<Record<ModuleKey, boolean>>({} as Record<ModuleKey, boolean>);
  const [entitlementsLoaded, setEntitlementsLoaded] = useState(false);
  const [entitlementsError, setEntitlementsError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState<boolean>(true);

  const authSyncSeqRef = useRef(0);
  const activeUserIdRef = useRef<string | null>(null);
  const initialSessionSigRef = useRef<string | null>(null);
  const entitlementsLoadedRef = useRef(false);

  const resetUserScopedData = useCallback(() => {
    setProfile(null);
    setWorkspaces([]);
    setCurrentWorkspace(null);
    setEntitlements({} as Record<ModuleKey, boolean>);
    entitlementsLoadedRef.current = false;
    setEntitlementsLoaded(false);
    setEntitlementsError(null);
    setIsAdmin(false);
  }, []);

  const resetAuthState = useCallback(() => {
    setSession(null);
    setUser(null);
    resetUserScopedData();
  }, [resetUserScopedData]);

  const fetchUserData = useCallback(
    async (currentUser: User, requestSeq: number) => {
      try {
        // 1. Fetch Profile
        const { data: profileData, error: profileErr } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", currentUser.id)
          .maybeSingle();

        if (requestSeq !== authSyncSeqRef.current) return;

        if (profileErr) {
          console.warn("Failed to fetch user profile:", profileErr.message);
        }

        const userProfile = profileData as UserProfile | null;

        // Check account active status
        if (userProfile && userProfile.is_active === false) {
          try {
            await supabase.auth.signOut({ scope: "local" });
          } catch {
            // Best-effort local sign-out
          }
          clearWorkspaceStorage(currentUser.id);
          queryClient.clear();
          activeUserIdRef.current = null;
          resetAuthState();
          alert("Your account has been deactivated by the administrator.");
          return;
        }

        if (!profileErr) {
          setProfile(userProfile);
        }

        const isSuperAdmin = userProfile?.system_role === "SUPER_ADMIN";
        if (!profileErr) {
          setIsAdmin(isSuperAdmin);
        }

        // 2. Fetch User Module Entitlements
        const { data: entData, error: entErr } = await supabase
          .from("user_module_entitlements")
          .select("module_id, is_enabled")
          .eq("user_id", currentUser.id);

        if (requestSeq !== authSyncSeqRef.current) return;

        if (entErr || profileErr) {
          const msg = entErr?.message || profileErr?.message || "Failed to load permissions.";
          console.warn("Failed to fetch entitlements:", msg);
          setEntitlementsError(msg);
          if (!entitlementsLoadedRef.current) {
            setEntitlements({} as Record<ModuleKey, boolean>);
          }
        } else {
          setEntitlementsError(null);
          const entMap: Record<ModuleKey, boolean> = {} as Record<ModuleKey, boolean>;

          // Initialize all modules to false unless SUPER_ADMIN
          for (const m of ALL_MODULES) {
            entMap[m] = isSuperAdmin ? true : false;
          }

          // Apply explicitly configured entitlements
          if (Array.isArray(entData)) {
            for (const item of entData) {
              if (item.module_id) {
                entMap[item.module_id as ModuleKey] = isSuperAdmin ? true : !!item.is_enabled;
              }
            }
          }

          setEntitlements(entMap);
          entitlementsLoadedRef.current = true;
          setEntitlementsLoaded(true);
        }

        // 3. Fetch Enrolled Workspaces
        const { data: memberData, error: memberErr } = await supabase
          .from("workspace_members")
          .select("workspace_id, role, is_active, workspaces(*)")
          .eq("user_id", currentUser.id)
          .eq("is_active", true);

        if (requestSeq !== authSyncSeqRef.current) return;

        if (memberErr) {
          console.warn("Failed to fetch workspaces:", memberErr.message);
        }

        const userWorkspaces: Workspace[] = [];
        if (Array.isArray(memberData)) {
          for (const m of memberData) {
            if (m.workspaces && typeof m.workspaces === "object") {
              const ws: Workspace = {
                ...(m.workspaces as unknown as Workspace),
                role: (m.role as WorkspaceRole | undefined) ?? undefined,
              };
              // Enforce global dynamic personal workspace naming synchronized with owner profile
              if (ws.workspace_type === "PERSONAL" && ws.owner_id === currentUser.id && userProfile) {
                const authoritativeName = formatPersonalWorkspaceName(userProfile.full_name, currentUser.email);
                if (ws.name !== authoritativeName) {
                  // Asynchronously synchronize the authoritative database record via Supabase client
                  supabase
                    .from("workspaces")
                    .update({ name: authoritativeName })
                    .eq("id", ws.id)
                    .eq("owner_id", currentUser.id)
                    .eq("workspace_type", "PERSONAL")
                    .then(({ error: syncErr }) => {
                      if (syncErr) {
                        console.warn("Personal workspace auto-sync notice:", syncErr.message);
                      }
                    });
                  // Update local representation immediately so all consuming components receive the correct name
                  ws.name = authoritativeName;
                }
              }
              userWorkspaces.push(ws);
            }
          }
        }

        let isCounterOnly = false
        if (!entErr && !profileErr) {
          const hasCounter = Array.isArray(entData) && entData.some((i) => i.module_id === "shop_sales_counter" && i.is_enabled)
          const hasFullShop = Array.isArray(entData) && entData.some((i) => i.module_id === "shop_management" && i.is_enabled)
          isCounterOnly = !isSuperAdmin && hasCounter && !hasFullShop
        }

        setWorkspaces(userWorkspaces);
        if (userWorkspaces.length > 0) {
          const userWsKey = getWorkspaceStorageKey(currentUser.id);
          const storedId = typeof localStorage !== "undefined" ? localStorage.getItem(userWsKey) : null;
          const businessWs = userWorkspaces.find((w) => w.workspace_type === "BUSINESS");
          const matched = storedId ? userWorkspaces.find((w) => w.id === storedId) : null;
          const isOnShopRoute =
            typeof window !== "undefined" &&
            (window.location.hash.includes("/shop") || window.location.pathname.includes("/shop"));
          const resolved =
            isCounterOnly && businessWs
              ? businessWs
              : isOnShopRoute && businessWs && (!matched || matched.workspace_type === "PERSONAL")
                ? businessWs
                : matched || businessWs || userWorkspaces[0];
          setCurrentWorkspace(resolved);
          if (typeof localStorage !== "undefined" && resolved) {
            localStorage.setItem(userWsKey, resolved.id);
          }
        } else {
          setCurrentWorkspace(null);
        }
      } catch (err) {
        console.error("Error loading user context:", err);
      }
    },
    [queryClient, resetAuthState]
  );

  const refreshProfile = useCallback(async () => {
    if (user) {
      const seq = ++authSyncSeqRef.current;
      await fetchUserData(user, seq);
      await queryClient.invalidateQueries();
    }
  }, [user, fetchUserData, queryClient]);

  useEffect(() => {
    let isMounted = true;
    sanitizeAuthTokensFromUrl();

    const applySession = async (nextSession: Session | null, event?: AuthChangeEvent) => {
      if (!isMounted) return;

      const nextUser = nextSession?.user ?? null;
      const sig = `${nextUser?.id ?? "anon"}:${nextSession?.access_token ?? "none"}`;

      if (event === "INITIAL_SESSION" && initialSessionSigRef.current === sig) {
        return;
      }
      if (!event) {
        initialSessionSigRef.current = sig;
      }

      const prevUserId = activeUserIdRef.current;

      if (!nextUser) {
        authSyncSeqRef.current += 1;
        activeUserIdRef.current = null;
        if (prevUserId || event === "SIGNED_OUT") {
          clearWorkspaceStorage(prevUserId);
          queryClient.clear();
        }
        resetAuthState();
        setLoading(false);
        return;
      }

      const userChanged = prevUserId !== null && prevUserId !== nextUser.id;
      if (userChanged) {
        queryClient.clear();
        resetUserScopedData();
      }
      activeUserIdRef.current = nextUser.id;

      // Silent JWT refresh for the exact same active user should not flash a loading screen
      if (event === "TOKEN_REFRESHED" && !userChanged) {
        setSession(nextSession);
        setUser(nextUser);
        return;
      }

      const seq = ++authSyncSeqRef.current;
      setLoading(true);
      if (userChanged || !activeUserIdRef.current) {
        entitlementsLoadedRef.current = false;
        setEntitlementsLoaded(false);
        setEntitlementsError(null);
      }
      setSession(nextSession);
      setUser(nextUser);

      await fetchUserData(nextUser, seq);
      if (isMounted && seq === authSyncSeqRef.current) {
        setLoading(false);
      }
    };

    // Get active local session
    supabase.auth
      .getSession()
      .then(({ data: { session: initialSession } }) => applySession(initialSession))
      .catch((err) => {
        console.warn("Session initialization notice:", err);
        if (isMounted) {
          activeUserIdRef.current = null;
          resetAuthState();
          setLoading(false);
        }
      });

    // Listen for local browser auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      void applySession(newSession, event);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [fetchUserData, queryClient, resetAuthState, resetUserScopedData]);

  const handleSetCurrentWorkspace = useCallback(
    async (workspace: Workspace | null) => {
      const currentUserId = activeUserIdRef.current || user?.id;
      if (workspace) {
        const isAuthorized = workspaces.some((w) => w.id === workspace.id) || isAdmin;
        if (!isAuthorized) {
          console.warn("Unauthorized workspace switch rejected:", workspace.id);
          return;
        }
        // Abort in-flight queries from previous workspace to prevent stale data overwrites
        await queryClient.cancelQueries();
        setCurrentWorkspace(workspace);
        if (typeof localStorage !== "undefined" && currentUserId) {
          localStorage.setItem(getWorkspaceStorageKey(currentUserId), workspace.id);
        }
        // Invalidate active query cache to immediately refresh authorized workspace data
        queryClient.invalidateQueries();
      } else {
        await queryClient.cancelQueries();
        setCurrentWorkspace(null);
        if (typeof localStorage !== "undefined" && currentUserId) {
          localStorage.removeItem(getWorkspaceStorageKey(currentUserId));
        }
        queryClient.invalidateQueries();
      }
    },
    [workspaces, isAdmin, user?.id, queryClient]
  );

  const signOut = useCallback(async () => {
    const currentUserId = activeUserIdRef.current || user?.id || null;
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch (err) {
      console.warn("Local sign out notice:", err);
    } finally {
      authSyncSeqRef.current += 1;
      activeUserIdRef.current = null;
      clearWorkspaceStorage(currentUserId);
      queryClient.clear();
      resetAuthState();
      setLoading(false);
    }
  }, [user?.id, queryClient, resetAuthState]);

  const contextValue = useMemo(
    () => ({
      user,
      session,
      profile,
      workspaces,
      currentWorkspace,
      entitlements,
      entitlementsLoaded,
      entitlementsError,
      isAdmin,
      loading,
      signOut,
      refreshProfile,
      setCurrentWorkspace: handleSetCurrentWorkspace,
    }),
    [
      user,
      session,
      profile,
      workspaces,
      currentWorkspace,
      entitlements,
      entitlementsLoaded,
      entitlementsError,
      isAdmin,
      loading,
      signOut,
      refreshProfile,
      handleSetCurrentWorkspace,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}
