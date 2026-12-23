import { useState, useEffect, useMemo, useContext } from "react"
import { Link, Navigate, Outlet, useLocation } from "react-router-dom"
import { useAuth } from "../auth/useAuth"
import { RealtimeSyncContext } from "../realtime/RealtimeSyncContext"
import { useModuleAccess } from "@/hooks/useModuleAccess"
import type { ModuleKey } from "@/types/auth"
import { 
  LayoutDashboard, 
  Package, 
  ShoppingCart, 
  Users, 
  Truck, 
  Settings, 
  LogOut, 
  Wallet, 
  FileText, 
  DatabaseBackup, 
  ShieldAlert, 
  Menu, 
  X, 
  RefreshCw, 
  Sparkles, 
  Coins,
  UserCog,
  Store,
  PackagePlus,
  Handshake,
  ReceiptText,
  Lock,
  ExternalLink
} from "lucide-react"
import { Button } from "../ui/button"
import { UpdateNotificationBanner } from "../common/UpdateNotificationBanner"
import { getCurrentAppVersion, forceAppReload } from "@/lib/versionManager"
import { WorkspaceSelector } from "@/components/workspace/WorkspaceSelector"
import { UserProfileDropdown } from "./UserProfileDropdown"

interface NavItemDef {
  name: string
  href: string
  icon: any
  module?: ModuleKey
  adminOnly?: boolean
  locked?: boolean
  isActiveMatch?: (pathname: string, search: string) => boolean
}

interface NavGroupDef {
  name: string
  items: NavItemDef[]
}

const rawNavGroups: NavGroupDef[] = [
  {
    name: "",
    items: [
      { name: "Dashboard", href: "/", icon: LayoutDashboard },
      { name: "AI Assistant", href: "/assistant", icon: Sparkles, module: "ai_assistant" },
    ]
  },
  {
    name: "SHOP",
    items: [
      {
        name: "Shop Overview",
        href: "/shop",
        icon: Store,
        module: "shop_management",
        isActiveMatch: (pathname) => pathname === "/shop",
      },
      {
        name: "Buy & Add Stock",
        href: "/shop/purchases",
        icon: PackagePlus,
        module: "shop_management",
        isActiveMatch: (pathname, search) =>
          pathname === "/shop/purchases" && !search.toUpperCase().includes("VIEW=DEALERS"),
      },
      {
        name: "Shop Inventory",
        href: "/shop/inventory",
        icon: Package,
        module: "shop_management",
      },
      {
        name: "Sales (Retail & Wholesale)",
        href: "/shop/sales",
        icon: ShoppingCart,
        module: "shop_management",
        isActiveMatch: (pathname, search) =>
          pathname.startsWith("/shop/sales") &&
          !pathname.startsWith("/shop/sales-history") &&
          !pathname.startsWith("/shop/sales/customers") &&
          !search.toUpperCase().includes("VIEW=CUSTOMERS"),
      },
      {
        name: "Sales History",
        href: "/shop/sales-history",
        icon: ReceiptText,
        module: "shop_management",
        isActiveMatch: (pathname) => pathname.startsWith("/shop/sales-history"),
      },
      {
        name: "All Shop Sales",
        href: "/shop/all-sales",
        icon: ReceiptText,
        module: "shop_management",
        locked: true,
        isActiveMatch: (pathname) => pathname.startsWith("/shop/all-sales"),
      },
      {
        name: "Buying Dealers",
        href: "/shop/buying-dealers",
        icon: Users,
        module: "shop_management",
        isActiveMatch: (pathname, search) =>
          pathname.startsWith("/shop/buying-dealers") ||
          (pathname === "/shop/purchases" && search.toUpperCase().includes("VIEW=DEALERS")),
      },
      {
        name: "Resell Dealers",
        href: "/shop/resell-dealers",
        icon: Handshake,
        module: "shop_management",
        isActiveMatch: (pathname, search) =>
          pathname.startsWith("/shop/resell-dealers") ||
          pathname.startsWith("/shop/customers") ||
          pathname.startsWith("/shop/sales/customers") ||
          (pathname.startsWith("/shop/sales") && search.toUpperCase().includes("VIEW=CUSTOMERS")),
      },
      {
        name: "Expenses & Partners",
        href: "/shop/expenses",
        icon: Wallet,
        module: "shop_management",
        isActiveMatch: (pathname) =>
          pathname.startsWith("/shop/expenses") || pathname.startsWith("/shop/investors"),
      },
    ]
  },
  {
    name: "PERSONAL",
    items: [
      { name: "Personal Ledger", href: "/local-customers", icon: Users, module: "personal_ledger" },
      { name: "Zakat Tracker", href: "/zakat", icon: Coins, module: "zakat_tracker" },
    ]
  },
  {
    name: "Deliveries",
    items: [
      { name: "General Daily Delivery", href: "/general-deliveries", icon: Truck, module: "deliveries" },
      { name: "NAEEM Uncle", href: "/naeem", icon: Truck, module: "deliveries" },
    ]
  },
  {
    name: "REPORTS",
    items: [
      { name: "Reports", href: "/reports", icon: FileText, module: "reports" },
    ]
  },
  {
    name: "SYSTEM",
    items: [
      { name: "Accounts & Users", href: "/settings/accounts", icon: UserCog, adminOnly: true },
      { name: "Settings", href: "/settings", icon: Settings, adminOnly: true },
      { name: "Backup & Data", href: "/backup", icon: DatabaseBackup, adminOnly: true },
      { name: "Audit Log", href: "/audit", icon: ShieldAlert, adminOnly: true },
    ]
  }
]

interface SidebarContentProps {
  user: any
  profile: any
  isAdmin: boolean
  isRetailCounterOnly: boolean
  hasModule: (key: ModuleKey) => boolean
  signOut: () => Promise<void>
  pathname: string
  search: string
  onClose: () => void
}

function SidebarContent({ user, profile, isAdmin, isRetailCounterOnly, hasModule, signOut, pathname, search, onClose }: SidebarContentProps) {
  // Dynamically filter navigation groups based on active entitlements
  const filteredGroups = useMemo(() => {
    if (isRetailCounterOnly) {
      return [
        {
          name: "RETAIL COUNTER",
          items: [
            {
              name: "Daily Retail Sales",
              href: "/shop/sales",
              icon: ShoppingCart,
              isActiveMatch: (p: string) => p === "/shop/sales",
            },
            {
              name: "Sales History",
              href: "/shop/sales-history",
              icon: ReceiptText,
              isActiveMatch: (p: string) => p.startsWith("/shop/sales-history"),
            },
          ],
        },
      ]
    }
    return rawNavGroups
      .map((group) => {
        const visibleItems = group.items.filter((item) => {
          if (item.adminOnly && !isAdmin) return false
          if (item.module && !hasModule(item.module)) return false

          // Special case for Dashboard: only show if admin or if user has any commercial business module
          if (item.name === "Dashboard") {
            const hasCommercial =
              isAdmin ||
              hasModule("dealers") ||
              hasModule("products") ||
              hasModule("purchases") ||
              hasModule("wholesale_sales") ||
              hasModule("dealer_payments") ||
              hasModule("inventory") ||
              hasModule("shop_management") ||
              hasModule("deliveries")
            return hasCommercial
          }

          return true
        })

        return {
          name: group.name,
          items: visibleItems,
        }
      })
      .filter((group) => group.items.length > 0)
  }, [isAdmin, hasModule, isRetailCounterOnly])

  const userDisplayName = profile?.full_name || user?.email || "Manager"
  const userRoleLabel = isAdmin ? "Enterprise Admin" : "Standard User"

  return (
    <>
      {/* Brand Header */}
      <div className="h-16 flex items-center justify-between px-5 border-b border-slate-200/80 bg-white shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-100 p-1 flex items-center justify-center shrink-0 shadow-2xs">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="7TIME Logo" className="w-7 h-7 rounded-lg shrink-0 object-contain" />
          </div>
          <div className="min-w-0">
            <span className="text-slate-900 font-black text-sm sm:text-base tracking-tight block leading-tight">7TIME MANAGER</span>
            <span className="text-[10px] text-blue-600 font-bold tracking-wider uppercase block">Your All-in-One Hub</span>
          </div>
        </div>
        <button 
          className="lg:hidden text-slate-500 hover:text-slate-900 hover:bg-slate-100 p-2 rounded-xl cursor-pointer transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-hidden"
          onClick={onClose}
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      
      {/* Navigation Groups */}
      <div className="flex-1 py-4 overflow-y-auto bg-white">
        <nav className="space-y-5 px-3">
          {filteredGroups.map((group) => (
            <div key={group.name || "main"}>
              {group.name && (
                <h3 className="px-3 text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                  {group.name}
                </h3>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const isActive = item.isActiveMatch
                    ? item.isActiveMatch(pathname, search)
                    : item.href === "/" || item.href === "/shop"
                      ? pathname === item.href
                      : pathname === item.href || pathname.startsWith(item.href + "/")

                  return (
                    <Link
                      key={item.name}
                      to={item.href}
                      onClick={onClose}
                      className={`
                        flex items-center px-3 py-2.5 text-xs sm:text-sm font-medium rounded-xl transition-all duration-150 group min-h-[40px] focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-hidden
                        ${isActive
                          ? "bg-blue-50/90 text-blue-600 font-bold border-l-[3px] border-blue-600 shadow-2xs"
                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium"
                        }
                      `}
                    >
                      <item.icon className={`mr-3 flex-shrink-0 h-4 w-4 transition-colors ${isActive ? "text-blue-600" : "text-slate-400 group-hover:text-slate-700"}`} aria-hidden="true" />
                      <span className="truncate">{item.name}</span>
                      {item.locked && (
                        <Lock
                          className={`ml-auto h-3.5 w-3.5 shrink-0 ${isActive ? "text-blue-500" : "text-amber-500"}`}
                          aria-label="Password protected"
                        />
                      )}
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>
      
      {/* Workspace Context Switcher (static badge for Retail Counter staff) */}
      <div className="px-4 py-2.5 border-t border-slate-200/80 bg-slate-50/40">
        {isRetailCounterOnly ? (
          <div className="px-3 py-2 rounded-xl bg-blue-50/80 border border-blue-200 text-xs font-bold text-blue-800 flex items-center gap-2">
            <Store className="h-3.5 w-3.5 text-blue-600 shrink-0" />
            <span className="truncate">7TIME Primary Enterprise</span>
          </div>
        ) : (
          <WorkspaceSelector variant="sidebar" />
        )}
      </div>

      {/* User & Version Footer */}
      <div className="p-4 border-t border-slate-200/80 bg-slate-50/60 shrink-0 space-y-3">
        <Link
          to="/settings/profile"
          onClick={onClose}
          className="flex items-center text-sm p-2 rounded-xl bg-white border border-slate-200/80 shadow-2xs hover:border-blue-300 hover:bg-blue-50/40 transition-all group cursor-pointer focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-hidden"
          title="Manage your profile & security"
        >
          <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-700 font-extrabold border border-blue-200 flex items-center justify-center mr-2.5 text-xs shrink-0 group-hover:bg-blue-100 transition-colors">
            {user?.email?.charAt(0).toUpperCase() || "A"}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-bold text-slate-900 leading-tight group-hover:text-blue-600 transition-colors">{userDisplayName}</div>
            <div className="text-[10px] text-slate-500 font-medium">{userRoleLabel} • Manage Profile</div>
          </div>
        </Link>
        <Button 
          variant="ghost" 
          className="w-full justify-start text-xs font-semibold text-slate-600 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors h-10 focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:outline-hidden"
          onClick={signOut}
        >
          <LogOut className="mr-2.5 h-4 w-4" />
          Sign Out
        </Button>
        <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500 font-medium">
          <span className="text-[11px] font-mono text-slate-400">v{getCurrentAppVersion()}</span>
          <button
            type="button"
            onClick={() => forceAppReload()}
            className="hover:text-slate-900 text-[11px] font-semibold flex items-center gap-1.5 transition-colors px-2 py-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-hidden"
            title="Purge cache and reload latest version"
          >
            <RefreshCw className="h-3 w-3 text-blue-600" />
            <span>Check Updates</span>
          </button>
        </div>
      </div>
    </>
  )
}

function getPageTitle(pathname: string, search = "", isRetailCounterOnly = false): string {
  const viewParam = new URLSearchParams(search).get("view")?.toUpperCase() || ""
  if (pathname === "/") return "Executive Business Dashboard"
  if (pathname.startsWith("/assistant")) return "AI Assistant"
  if (pathname.startsWith("/dealers")) return "Dealers & Suppliers"
  if (pathname.startsWith("/dealer-payments")) return "Dealer Payments"
  if (pathname.startsWith("/products")) return "Product Catalog"
  if (pathname.startsWith("/inventory")) return "Inventory Valuation"
  if (pathname.startsWith("/purchases")) return "Purchases Ledger"
  if (pathname.startsWith("/local-customers") || pathname.startsWith("/resellers") || pathname.startsWith("/personal-ledger")) return "Personal Ledger"
  if (pathname.startsWith("/wholesale")) return "Wholesale Sales"
  if (pathname.startsWith("/shop")) {
    if (pathname === "/shop") return "Shop Overview"
    if (
      pathname.startsWith("/shop/resell-dealers") ||
      pathname.startsWith("/shop/sales/customers") ||
      pathname.startsWith("/shop/customers") ||
      (pathname.startsWith("/shop/sales") && viewParam === "CUSTOMERS")
    ) {
      return "Resell Dealers"
    }
    if (pathname.startsWith("/shop/buying-dealers") || (pathname.startsWith("/shop/purchases") && viewParam === "DEALERS")) {
      return "Buying Dealers"
    }
    if (pathname.startsWith("/shop/all-sales")) return "All Shop Sales"
    if (pathname.startsWith("/shop/sales-history")) return isRetailCounterOnly ? "Sales History" : "Retail Sales History"
    if (pathname.startsWith("/shop/sales")) return isRetailCounterOnly ? "Daily Retail Sales" : "Sales (Retail & Wholesale)"
    if (pathname.startsWith("/shop/purchases")) return "Buy & Add Stock"
    if (pathname.startsWith("/shop/inventory")) return "Shop Inventory"
    if (pathname.startsWith("/shop/expenses") || pathname.startsWith("/shop/investors")) return "Expenses & Partners"
    return "Shop Management"
  }
  if (pathname.startsWith("/general-deliveries")) return "General Daily Delivery"
  if (pathname.startsWith("/naeem")) return "NAEEM Dedicated Route"
  if (pathname.startsWith("/reports")) return "Business Reports"
  if (pathname.startsWith("/zakat")) return "Zakat Tracker"
  if (pathname.startsWith("/settings/profile")) return "My Account & Profile"
  if (pathname.startsWith("/settings/accounts")) return "Account & Module Management"
  if (pathname.startsWith("/settings")) return "System Settings"
  if (pathname.startsWith("/backup")) return "Data Backup"
  if (pathname.startsWith("/audit")) return "Security Audit Log"
  return "7TIME Manager"
}

export function AppLayout() {
  const { signOut, user, profile, currentWorkspace } = useAuth()
  const { isConnected } = useContext(RealtimeSyncContext)
  const { hasModule, isAdmin, isRetailCounterOnly } = useModuleAccess()
  const location = useLocation()
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const [prevPathname, setPrevPathname] = useState(location.pathname)
  const isStandalone = useMemo(() => {
    return new URLSearchParams(location.search).get("standalone") === "1"
  }, [location.search])

  // Close mobile menu on route change without cascading effect render
  if (location.pathname !== prevPathname) {
    setPrevPathname(location.pathname)
    setIsMobileMenuOpen(false)
  }

  // Automatically close mobile menu when expanding to desktop viewport
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setIsMobileMenuOpen(false)
      }
    }
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [])

  // Close mobile menu on Escape key press
  useEffect(() => {
    if (!isMobileMenuOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMobileMenuOpen(false)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isMobileMenuOpen])

  // Prevent background scrolling when mobile menu drawer is open
  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = "hidden"
    } else {
      document.body.style.overflow = ""
    }
    return () => {
      document.body.style.overflow = ""
    }
  }, [isMobileMenuOpen])

  // Strict 2-route lock for Retail Sales Counter accounts
  if (
    isRetailCounterOnly &&
    location.pathname !== "/shop/sales" &&
    !location.pathname.startsWith("/shop/sales-history")
  ) {
    return <Navigate to="/shop/sales" replace />
  }

  // Standalone pop-out window mode (?standalone=1) hides app chrome
  if (isStandalone && location.pathname.startsWith("/shop/sales-history")) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-slate-900 p-3 sm:p-5">
        <div className="w-full max-w-[1400px] mx-auto min-w-0">
          <Outlet />
        </div>
      </div>
    )
  }

  const openHistoryPopout = () => {
    const base = `${window.location.origin}${window.location.pathname}`
    window.open(`${base}#/shop/sales-history?standalone=1`, "_blank", "noopener,noreferrer")
  }

  return (
    <div className="flex h-screen bg-[#F8FAFC] text-slate-900 overflow-hidden">
      {/* Mobile Menu Overlay */}
      {isMobileMenuOpen && (
        <div 
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar - Desktop (Static) & Mobile (Slide-in) */}
      <aside
        id="application-sidebar"
        className={`
          fixed inset-y-0 left-0 z-50 w-64 sm:w-72 lg:w-60 xl:w-64 bg-white text-slate-900 flex flex-col border-r border-slate-200/80 shadow-lg lg:shadow-xs
          transform transition-transform duration-200 ease-in-out lg:static lg:translate-x-0 shrink-0
          ${isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"}
        `}
        aria-label="Application sidebar"
        aria-modal={isMobileMenuOpen ? "true" : undefined}
        role={isMobileMenuOpen ? "dialog" : undefined}
      >
        <SidebarContent 
          user={user} 
          profile={profile}
          isAdmin={isAdmin}
          isRetailCounterOnly={isRetailCounterOnly}
          hasModule={hasModule}
          signOut={signOut} 
          pathname={location.pathname}
          search={location.search}
          onClose={() => setIsMobileMenuOpen(false)} 
        />
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[#F8FAFC]">
        {/* Real-time Update Notification Banner */}
        <UpdateNotificationBanner />

        {/* Desktop Header */}
        <header className="hidden lg:flex items-center justify-between h-14 px-5 xl:px-6 bg-white/90 backdrop-blur-xs border-b border-slate-200/80 shrink-0 sticky top-0 z-30 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-sm font-bold text-slate-900 tracking-tight truncate">
              {getPageTitle(location.pathname, location.search, isRetailCounterOnly)}
            </span>
            <div className="h-4 w-px bg-slate-200 hidden md:block shrink-0" />
            {isRetailCounterOnly ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800 shrink-0">
                <Store className="h-3 w-3 text-blue-600" />
                {currentWorkspace?.workspace_type === "BUSINESS"
                  ? currentWorkspace.name
                  : "7TIME Primary Enterprise"}
              </span>
            ) : (
              <WorkspaceSelector variant="header" />
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isRetailCounterOnly && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  isConnected
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-amber-50 text-amber-700 border-amber-200"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isConnected ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                  }`}
                />
                {isConnected ? "Live Sync" : "Reconnecting..."}
              </span>
            )}
            {/* Version & Sync Status */}
            <button
              type="button"
              onClick={() => forceAppReload()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 bg-white rounded-lg transition-colors border border-slate-200 shrink-0 cursor-pointer shadow-2xs focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-hidden"
              title="Tap to refresh app and clear cached update"
            >
              <RefreshCw className="h-3 w-3 text-blue-600" />
              <span>v{getCurrentAppVersion()}</span>
            </button>

            {/* User Profile Dropdown */}
            <div className="pl-3 border-l border-slate-200">
              <UserProfileDropdown
                userEmail={user?.email}
                newEmail={(user as any)?.new_email}
                profile={profile}
                isAdmin={isAdmin}
                signOut={signOut}
              />
            </div>
          </div>
        </header>

        {/* Mobile Header */}
        {isRetailCounterOnly ? (
          <header className="lg:hidden bg-white border-b border-slate-200/80 shrink-0 sticky top-0 z-30">
            <div className="flex items-center justify-between h-12 px-3">
              <div className="flex items-center gap-2 min-w-0">
                <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="7TIME Logo" className="w-6 h-6 rounded-md shrink-0" />
                <span className="font-bold text-xs text-slate-900 truncate">Retail Sales • Live</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={openHistoryPopout}
                  aria-label="Open Sales History in new window"
                  className="inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={signOut}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-rose-600 cursor-pointer"
                >
                  <LogOut className="h-3 w-3" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1 px-3 pb-2">
              <Link
                to="/shop/sales"
                className={`text-center py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  location.pathname === "/shop/sales"
                    ? "bg-[#2563EB] text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                New Bill
              </Link>
              <Link
                to="/shop/sales-history"
                className={`text-center py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  location.pathname.startsWith("/shop/sales-history")
                    ? "bg-[#2563EB] text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                Sales History
              </Link>
            </div>
          </header>
        ) : (
        <header className="lg:hidden flex items-center justify-between h-16 px-4 bg-white/95 backdrop-blur-xs border-b border-slate-200/80 shrink-0 sticky top-0 z-30">
          <div className="flex items-center min-w-0">
            <button
              className="p-2 -ml-2 mr-2 text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-hidden"
              onClick={() => setIsMobileMenuOpen(true)}
              aria-expanded={isMobileMenuOpen}
              aria-controls="application-sidebar"
              aria-label="Open mobile navigation menu"
            >
              <Menu className="h-6 w-6" />
            </button>
            <div className="flex items-center gap-2.5 min-w-0">
              <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="7TIME Logo" className="w-7 h-7 rounded-lg shrink-0 object-contain drop-shadow-xs" />
              <div className="min-w-0">
                <span className="font-black text-sm text-slate-900 tracking-tight truncate block leading-tight">7TIME MANAGER</span>
                <span className="text-[9px] text-blue-600 font-bold tracking-wider uppercase block truncate">Your All-in-One Hub</span>
              </div>
            </div>
          </div>

          {/* Mobile Force Reload / Version Indicator */}
          <button
            type="button"
            onClick={() => forceAppReload()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 bg-slate-50 rounded-lg transition-colors border border-slate-200 shrink-0 cursor-pointer shadow-2xs min-h-[36px] focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-hidden"
            title="Tap to refresh app and clear cached update"
          >
            <RefreshCw className="h-3.5 w-3.5 text-blue-600" />
            <span>v{getCurrentAppVersion()}</span>
          </button>
        </header>
        )}

        <main className="flex-1 w-full min-w-0 overflow-y-auto p-3.5 sm:p-5 lg:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] bg-[#F8FAFC]">
          <div className="w-full max-w-[1600px] mx-auto min-w-0">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
