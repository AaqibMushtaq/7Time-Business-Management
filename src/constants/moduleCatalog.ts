import type { ComponentType } from "react"
import type { ModuleKey } from "@/types/auth"
import {
  Users,
  Coins,
  Package,
  ShoppingCart,
  Wallet,
  Truck,
  FileText,
  Sparkles,
  Calculator,
  Store,
} from "lucide-react"

export interface ModuleMeta {
  id: ModuleKey
  name: string
  category: "PERSONAL" | "BUSINESS" | "OTHER"
  description: string
  icon: ComponentType<{ className?: string }>
}

export const MODULE_CATALOG: ModuleMeta[] = [
  {
    id: "personal_ledger",
    name: "Personal Ledger",
    category: "PERSONAL",
    description: "Personal debts, cash loans & repayments with contact ledger.",
    icon: Users,
  },
  {
    id: "zakat_tracker",
    name: "Zakat Tracker",
    category: "PERSONAL",
    description: "Hanafi wealth calculation & live metal benchmark tracking.",
    icon: Coins,
  },
  {
    id: "dealers",
    name: "Dealers & Suppliers",
    category: "BUSINESS",
    description: "Supplier directory & outstanding balance tracking.",
    icon: Users,
  },
  {
    id: "products",
    name: "Product Catalog",
    category: "BUSINESS",
    description: "Product catalog, buying rates & pricing defaults.",
    icon: Package,
  },
  {
    id: "price_calculator",
    name: "Price Calculator",
    category: "BUSINESS",
    description: "Wholesale & retail pricing and margin calculations.",
    icon: Calculator,
  },
  {
    id: "purchases",
    name: "Purchases Ledger",
    category: "BUSINESS",
    description: "Procurement records, bills & inward supplier stock.",
    icon: ShoppingCart,
  },
  {
    id: "dealer_payments",
    name: "Dealer Payments",
    category: "BUSINESS",
    description: "Direct settlements and recorded supplier payments.",
    icon: Wallet,
  },
  {
    id: "inventory",
    name: "Inventory Valuation",
    category: "BUSINESS",
    description: "Current inventory counts & valuation metrics.",
    icon: Package,
  },
  {
    id: "wholesale_sales",
    name: "Wholesale Sales",
    category: "BUSINESS",
    description: "Wholesale customer billing, invoices & settlements.",
    icon: ShoppingCart,
  },
  {
    id: "shop_management",
    name: "Shop Management",
    category: "BUSINESS",
    description: "Unified Shop Retail & Wholesale sales, weighted-avg inventory, expenses & 70/30 investor profit.",
    icon: Store,
  },
  {
    id: "shop_sales_counter",
    name: "Daily Retail Sales Counter",
    category: "BUSINESS",
    description: "Retail-only sales counter billing and live Retail sales history (no cost, profit, wholesale, or edit/delete access).",
    icon: ShoppingCart,
  },
  {
    id: "deliveries",
    name: "Deliveries",
    category: "BUSINESS",
    description: "General daily deliveries & dedicated contract driver ledgers.",
    icon: Truck,
  },
  {
    id: "reports",
    name: "Business Reports",
    category: "BUSINESS",
    description: "Consolidated operational CSV reports & financial summaries.",
    icon: FileText,
  },
  {
    id: "ai_assistant",
    name: "AI Assistant",
    category: "OTHER",
    description: "Conversational assistant for real-time inventory lookups.",
    icon: Sparkles,
  },
]
