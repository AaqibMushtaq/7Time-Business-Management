import { Link, useLocation } from "react-router-dom"
import { Store, ShoppingCart, PackagePlus, Package, Users, Handshake, Wallet, ReceiptText, Lock } from "lucide-react"
import { cn } from "@/lib/utils"

interface ShopTabDef {
  label: string
  href: string
  icon: typeof Store
  locked?: boolean
  isMatch: (pathname: string, search: string) => boolean
}

const TABS: ShopTabDef[] = [
  {
    label: "Shop Overview",
    href: "/shop",
    icon: Store,
    isMatch: (pathname) => pathname === "/shop",
  },
  {
    label: "Buy & Add Stock",
    href: "/shop/purchases",
    icon: PackagePlus,
    isMatch: (pathname, search) =>
      pathname === "/shop/purchases" && !search.toUpperCase().includes("VIEW=DEALERS"),
  },
  {
    label: "Shop Inventory",
    href: "/shop/inventory",
    icon: Package,
    isMatch: (pathname) => pathname.startsWith("/shop/inventory"),
  },
  {
    label: "Sales (Retail & Wholesale)",
    href: "/shop/sales",
    icon: ShoppingCart,
    isMatch: (pathname, search) =>
      pathname.startsWith("/shop/sales") &&
      !pathname.startsWith("/shop/sales-history") &&
      !pathname.startsWith("/shop/sales/customers") &&
      !search.toUpperCase().includes("VIEW=CUSTOMERS"),
  },
  {
    label: "Sales History",
    href: "/shop/sales-history",
    icon: ReceiptText,
    isMatch: (pathname) => pathname.startsWith("/shop/sales-history"),
  },
  {
    label: "All Shop Sales",
    href: "/shop/all-sales",
    icon: ReceiptText,
    locked: true,
    isMatch: (pathname) => pathname.startsWith("/shop/all-sales"),
  },
  {
    label: "Buying Dealers",
    href: "/shop/buying-dealers",
    icon: Users,
    isMatch: (pathname, search) =>
      pathname.startsWith("/shop/buying-dealers") ||
      (pathname === "/shop/purchases" && search.toUpperCase().includes("VIEW=DEALERS")),
  },
  {
    label: "Resell Dealers",
    href: "/shop/resell-dealers",
    icon: Handshake,
    isMatch: (pathname, search) =>
      pathname.startsWith("/shop/resell-dealers") ||
      pathname.startsWith("/shop/customers") ||
      pathname.startsWith("/shop/sales/customers") ||
      (pathname.startsWith("/shop/sales") && search.toUpperCase().includes("VIEW=CUSTOMERS")),
  },
  {
    label: "Expenses & Partners",
    href: "/shop/expenses",
    icon: Wallet,
    isMatch: (pathname) => pathname.startsWith("/shop/expenses") || pathname.startsWith("/shop/investors"),
  },
]

export function ShopSubNav() {
  const { pathname, search } = useLocation()

  return (
    <div
      className="flex lg:hidden items-center gap-1.5 overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex-wrap md:overflow-visible pb-2 border-b border-[#D9E0E8]"
      role="navigation"
      aria-label="Shop Management tabs"
    >
      {TABS.map((tab) => {
        const active = tab.isMatch(pathname, search)
        const Icon = tab.icon
        return (
          <Link
            key={tab.href}
            to={tab.href}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full text-[11px] xl:text-xs font-semibold whitespace-nowrap transition-colors border shrink-0 snap-start",
              active
                ? "bg-[#2563EB] text-white border-[#2563EB] shadow-2xs"
                : "bg-white text-[#52627A] border-[#D9E0E8] hover:bg-slate-50 hover:text-[#172B4D]"
            )}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{tab.label}</span>
            {tab.locked && (
              <Lock
                className={cn(
                  "w-3 h-3 shrink-0",
                  active ? "text-blue-100" : "text-amber-600"
                )}
                aria-label="Password protected"
              />
            )}
          </Link>
        )
      })}
    </div>
  )
}
