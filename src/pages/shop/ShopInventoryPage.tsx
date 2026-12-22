import { useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { useQueryClient } from "@tanstack/react-query"
import {
  AlertTriangle,
  Download,
  LayoutGrid,
  List,
  Package,
  PackagePlus,
  Pencil,
  Search,
  ShieldCheck,
  ShoppingCart,
  X,
} from "lucide-react"
import {
  PageContainer,
  PageHeader,
  SectionCard,
  LoadingState,
} from "@/components/shared"
import { ShopErrorState } from "./components/ShopErrorState"
import { ShopPaginationBar } from "./components/ShopPaginationBar"
import { useShopPagination } from "./components/useShopPagination"
import { ShopSubNav } from "./components/ShopSubNav"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"
import { QuantityInput } from "@/components/ui/QuantityInput"
import {
  ShopBuiltInPriceCalculator,
  type AppliedPriceValues,
} from "./components/ShopBuiltInPriceCalculator"
import {
  ShopImageField,
  ShopProductImage,
} from "./components/ShopProductImage"
import { useShopWorkspaceBundle } from "@/hooks/useShopData"
import {
  buildShopReportCSV,
  updateShopProductCatalog,
  upsertShopInventory,
} from "@/services/shopService"
import {
  formatINR,
  getShopLocalDate,
  roundINR,
  summarizeInventoryMetrics,
} from "@/lib/shopAccounting"
import { BUSINESS_CATEGORIES, getProductCategory } from "@/lib/productCategories"
import { calculateDualProfit } from "@/lib/productPricing"
import { downloadCSV } from "@/lib/utils"

type StockFilter = "ALL" | "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK"
type ViewMode = "CARDS" | "LIST"

const UNIT_OPTIONS = ["pcs", "Kg", "g", "L", "mL", "bottle", "jar", "pack", "box", "tin", "carton", "unit"]

const INV_CATEGORY_DROPDOWN_OPTIONS: AppDropdownOption<string>[] = BUSINESS_CATEGORIES.map((c) => ({
  value: c.name,
  label: c.name,
}))
const INV_UNIT_DROPDOWN_OPTIONS: AppDropdownOption<string>[] = UNIT_OPTIONS.map((u) => ({
  value: u,
  label: u,
}))

interface ShopInventoryCatalogItem {
  key: string
  productId: string
  name: string
  unit: string
  category: string | null
  imageUrl: string | null
  dealerId: string
  supplierName: string
  quantityOnHand: number
  costPrice: number
  retailPrice: number | null
  wholesalePrice: number | null
  lowStockThreshold: number
  notes: string
  stockStatus: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK"
  stockValue: number
}

function getStockBadgeStyle(status: ShopInventoryCatalogItem["stockStatus"]) {
  if (status === "OUT_OF_STOCK") {
    return {
      label: "Out of Stock",
      pillClass: "bg-rose-50/95 text-rose-700 border-rose-200",
      dotClass: "bg-rose-600",
    }
  }
  if (status === "LOW_STOCK") {
    return {
      label: "Low Stock",
      pillClass: "bg-amber-50/95 text-amber-800 border-amber-200",
      dotClass: "bg-amber-500",
    }
  }
  return {
    label: "In Stock",
    pillClass: "bg-emerald-50/95 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-600",
  }
}

export default function ShopInventoryPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: bundle, workspaceId, isLoading, isError, error, canRetry, refetch, invalidateShop } =
    useShopWorkspaceBundle()

  const [searchQuery, setSearchQuery] = useState("")
  const [stockFilter, setStockFilter] = useState<StockFilter>("ALL")
  const [viewMode, setViewMode] = useState<ViewMode>("CARDS")

  // Quick Set / Adjust Shop Stock form state
  const [selectedProdId, setSelectedProdId] = useState("")
  const [qtyInput, setQtyInput] = useState("")
  const [costInput, setCostInput] = useState("")
  const [thresholdInput, setThresholdInput] = useState("2")
  const [notesInput, setNotesInput] = useState("")
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Edit Product + Image + Prices (with Built-in Calculator) + Isolated Stock Modal state
  const [editingItem, setEditingItem] = useState<ShopInventoryCatalogItem | null>(null)
  const [editName, setEditName] = useState("")
  const [editCategory, setEditCategory] = useState("Other Products")
  const [editUnit, setEditUnit] = useState("pcs")
  const [editDealerId, setEditDealerId] = useState("")
  const [editImageUrl, setEditImageUrl] = useState("")
  const [editBuyCost, setEditBuyCost] = useState("0")
  const [editRetailPrice, setEditRetailPrice] = useState("")
  const [editWholesalePrice, setEditWholesalePrice] = useState("")
  const [editQtyOnHand, setEditQtyOnHand] = useState("0")
  const [editThreshold, setEditThreshold] = useState("2")
  const [editNotes, setEditNotes] = useState("")
  const [editCalcTrigger, setEditCalcTrigger] = useState(0)
  const [editError, setEditError] = useState<string | null>(null)
  const [editSaving, setEditSaving] = useState(false)

  const metrics = useMemo(() => {
    if (!bundle) return { totalUnits: 0, totalCostValue: 0, lowStockItems: [] }
    return summarizeInventoryMetrics(bundle.inventory)
  }, [bundle])

  const allCatalogItems = useMemo<ShopInventoryCatalogItem[]>(() => {
    if (!bundle) return []
    const dealerMap = new Map(bundle.dealers.map((d) => [d.id, d.name]))
    const invMap = new Map(bundle.inventory.map((inv) => [inv.product_id, inv]))
    const seenProductIds = new Set<string>()

    const items: ShopInventoryCatalogItem[] = bundle.products.map((prod) => {
      seenProductIds.add(prod.id)
      const inv = invMap.get(prod.id)
      const qty = inv ? Number(inv.quantity_on_hand || 0) : 0
      const cost = inv ? Number(inv.cost_price || 0) : Number(prod.buying_cost || 0)
      const threshold = inv?.low_stock_threshold ?? 2
      const status: ShopInventoryCatalogItem["stockStatus"] =
        qty <= 0 ? "OUT_OF_STOCK" : qty <= threshold ? "LOW_STOCK" : "IN_STOCK"

      return {
        key: inv?.id || prod.id,
        productId: prod.id,
        name: prod.name,
        unit: prod.unit || "pcs",
        category: prod.category ?? null,
        imageUrl: prod.image_url ?? null,
        dealerId: prod.dealer_id,
        supplierName: dealerMap.get(prod.dealer_id) || "Direct Supplier",
        quantityOnHand: qty,
        costPrice: cost,
        retailPrice: prod.retail_price ?? null,
        wholesalePrice: prod.wholesale_price ?? null,
        lowStockThreshold: threshold,
        notes: inv?.notes || "",
        stockStatus: status,
        stockValue: roundINR(qty * cost),
      }
    })

    // Preserve any inventory row whose product wasn't in bundle.products
    for (const inv of bundle.inventory) {
      if (seenProductIds.has(inv.product_id)) continue
      const qty = Number(inv.quantity_on_hand || 0)
      const cost = Number(inv.cost_price || 0)
      const threshold = inv.low_stock_threshold ?? 2
      const status: ShopInventoryCatalogItem["stockStatus"] =
        qty <= 0 ? "OUT_OF_STOCK" : qty <= threshold ? "LOW_STOCK" : "IN_STOCK"
      items.push({
        key: inv.id,
        productId: inv.product_id,
        name: inv.product?.name || "Product",
        unit: inv.product?.unit || "pcs",
        category: inv.product?.category ?? null,
        imageUrl: inv.product?.image_url ?? null,
        dealerId: "",
        supplierName: "Direct Supplier",
        quantityOnHand: qty,
        costPrice: cost,
        retailPrice: inv.product?.retail_price ?? null,
        wholesalePrice: inv.product?.wholesale_price ?? null,
        lowStockThreshold: threshold,
        notes: inv.notes || "",
        stockStatus: status,
        stockValue: roundINR(qty * cost),
      })
    }

    return items
  }, [bundle])

  const stockCounts = useMemo(() => {
    let inStock = 0
    let lowStock = 0
    let outOfStock = 0
    for (const item of allCatalogItems) {
      if (item.stockStatus === "IN_STOCK") inStock += 1
      else if (item.stockStatus === "LOW_STOCK") lowStock += 1
      else outOfStock += 1
    }
    return {
      all: allCatalogItems.length,
      inStock,
      lowStock,
      outOfStock,
      alerts: lowStock + outOfStock,
    }
  }, [allCatalogItems])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return allCatalogItems.filter((item) => {
      if (stockFilter !== "ALL" && item.stockStatus !== stockFilter) return false
      if (q) {
        const hay = `${item.name} ${item.supplierName} ${item.category || ""}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allCatalogItems, searchQuery, stockFilter])

  const stockPagination = useShopPagination(filteredItems, 24)

  const handleSelectProduct = (prodId: string) => {
    setSelectedProdId(prodId)
    const existing = bundle?.inventory.find((i) => i.product_id === prodId)
    const catalogProd = bundle?.products.find((p) => p.id === prodId)
    if (existing) {
      setQtyInput(String(existing.quantity_on_hand))
      setCostInput(String(existing.cost_price))
      setThresholdInput(existing.low_stock_threshold != null ? String(existing.low_stock_threshold) : "2")
      setNotesInput(existing.notes || "")
    } else if (catalogProd) {
      setQtyInput("0")
      setCostInput(String(catalogProd.buying_cost || 0))
      setThresholdInput("2")
      setNotesInput("")
    }
  }

  const openEditModal = (item: ShopInventoryCatalogItem) => {
    setEditingItem(item)
    setEditName(item.name)
    setEditCategory(item.category || getProductCategory({ name: item.name, category: item.category }).name)
    setEditUnit(item.unit || "pcs")
    setEditDealerId(item.dealerId || bundle?.dealers[0]?.id || "")
    setEditImageUrl(item.imageUrl || "")
    setEditBuyCost(String(item.costPrice))
    setEditRetailPrice(item.retailPrice != null ? String(item.retailPrice) : "")
    setEditWholesalePrice(item.wholesalePrice != null ? String(item.wholesalePrice) : "")
    setEditQtyOnHand(String(item.quantityOnHand))
    setEditThreshold(String(item.lowStockThreshold))
    setEditNotes(item.notes || "")
    setEditError(null)
    setEditCalcTrigger((n) => n + 1)
  }

  const handleApplyCalculatorToEdit = (values: AppliedPriceValues) => {
    setEditBuyCost(String(values.landedCost))
    if (values.retailPrice !== null) setEditRetailPrice(String(values.retailPrice))
    if (values.wholesalePrice !== null) setEditWholesalePrice(String(values.wholesalePrice))
  }

  const handleSaveEditModal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingItem || editSaving) return
    setEditError(null)

    const cleanName = editName.trim()
    if (!cleanName) {
      setEditError("Product name is required.")
      return
    }
    const costNum = Number(editBuyCost)
    const retailNum = editRetailPrice.trim() !== "" ? Number(editRetailPrice) : null
    const wholesaleNum = editWholesalePrice.trim() !== "" ? Number(editWholesalePrice) : null
    const qtyNum = Number(editQtyOnHand)
    const thresholdNum = editThreshold.trim() !== "" ? Number(editThreshold) : 2

    if (!Number.isFinite(costNum) || costNum < 0) {
      setEditError("Buy cost must be zero or positive.")
      return
    }
    if (retailNum !== null && (!Number.isFinite(retailNum) || retailNum < 0)) {
      setEditError("Retail price cannot be negative.")
      return
    }
    if (wholesaleNum !== null && (!Number.isFinite(wholesaleNum) || wholesaleNum < 0)) {
      setEditError("Wholesale price cannot be negative.")
      return
    }
    if (!Number.isFinite(qtyNum) || qtyNum < 0) {
      setEditError("Shop stock quantity must be zero or positive.")
      return
    }
    if (!Number.isFinite(thresholdNum) || thresholdNum < 0) {
      setEditError("Low-stock alert threshold must be zero or positive.")
      return
    }

    setEditSaving(true)
    try {
      await updateShopProductCatalog({
        workspace_id: workspaceId,
        product_id: editingItem.productId,
        name: cleanName,
        category: editCategory,
        unit: editUnit,
        ...(editDealerId ? { dealer_id: editDealerId } : {}),
        ...(editImageUrl.trim() || editingItem.imageUrl ? { image_url: editImageUrl.trim() || null } : {}),
        buying_cost: costNum,
        retail_price: retailNum,
        wholesale_price: wholesaleNum,
      })

      await upsertShopInventory({
        workspace_id: workspaceId,
        product_id: editingItem.productId,
        quantity_on_hand: qtyNum,
        cost_price: costNum,
        low_stock_threshold: thresholdNum,
        notes: editNotes,
      })

      setEditingItem(null)
      invalidateShop()
      queryClient.invalidateQueries({ queryKey: ["products"] })
    } catch (err) {
      setEditError((err as Error).message)
    } finally {
      setEditSaving(false)
    }
  }

  const handleSaveInventory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setFormError(null)
    if (!selectedProdId) {
      setFormError("Select a product from the catalog.")
      return
    }
    const qty = Number(qtyInput)
    const cost = Number(costInput)
    const threshold = thresholdInput.trim() !== "" ? Number(thresholdInput) : null
    if (!Number.isFinite(qty) || qty < 0) {
      setFormError("Stock quantity must be zero or positive.")
      return
    }
    if (!Number.isFinite(cost) || cost < 0) {
      setFormError("Cost price must be zero or positive.")
      return
    }
    if (threshold !== null && (!Number.isFinite(threshold) || threshold < 0)) {
      setFormError("Low-stock alert threshold must be zero or positive.")
      return
    }

    setSaving(true)
    try {
      await upsertShopInventory({
        workspace_id: workspaceId,
        product_id: selectedProdId,
        quantity_on_hand: qty,
        cost_price: cost,
        low_stock_threshold: threshold,
        notes: notesInput,
      })
      setSelectedProdId("")
      setQtyInput("")
      setCostInput("")
      setThresholdInput("2")
      setNotesInput("")
      invalidateShop()
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const goRestock = (item: ShopInventoryCatalogItem) => {
    const params = new URLSearchParams({ product: item.productId })
    if (item.dealerId) params.set("dealer", item.dealerId)
    navigate(`/shop/purchases?${params.toString()}`)
  }

  const goSell = (item: ShopInventoryCatalogItem) => {
    if (item.quantityOnHand <= 0) return
    navigate(`/shop/sales?product=${encodeURIComponent(item.productId)}`)
  }

  if (isLoading) {
    return (
      <PageContainer>
        <LoadingState message="Loading Shop inventory..." />
      </PageContainer>
    )
  }

  if (isError || !bundle) {
    return (
      <PageContainer>
        <ShopErrorState
          title="Unable to Load Shop Inventory"
          error={error}
          capability="Shop Inventory (Isolated from Wholesale Stock)"
          onRetry={canRetry ? () => refetch() : undefined}
        />
      </PageContainer>
    )
  }

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title="Shop Inventory"
        badge="Isolated Shop Stock"
        description="All products with isolated Shop quantities, product photos, prices, margins & one-click Restock / Edit / Sell actions."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/shop/purchases")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer shadow-xs"
            >
              <PackagePlus className="w-3.5 h-3.5" /> Buy & Add Stock
            </button>
            <button
              type="button"
              onClick={() => downloadCSV("shop_inventory_valuation", buildShopReportCSV("SHOP_INVENTORY", bundle), getShopLocalDate())}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Inventory CSV
            </button>
          </div>
        }
      />

      <ShopSubNav />

      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-4 shadow-2xs">
          <div className="text-xs font-semibold text-[#66758A]">Total Products</div>
          <div className="text-xl font-bold text-[#172B4D] font-mono mt-1">{stockCounts.all}</div>
          <div className="text-[11px] text-[#66758A] mt-0.5">{stockCounts.inStock} healthy in Shop</div>
        </div>
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-4 shadow-2xs">
          <div className="text-xs font-semibold text-[#66758A]">Total Shop Stock (Units)</div>
          <div className="text-xl font-bold text-[#172B4D] font-mono mt-1">{metrics.totalUnits}</div>
          <div className="text-[11px] text-[#66758A] mt-0.5 flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-emerald-600" /> Isolated Shop Stock
          </div>
        </div>
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-4 shadow-2xs">
          <div className="text-xs font-semibold text-[#66758A]">Inventory Value (₹)</div>
          <div className="text-xl font-bold text-[#2563EB] font-mono mt-1">{formatINR(metrics.totalCostValue)}</div>
          <div className="text-[11px] text-[#66758A] mt-0.5">Cost basis valuation</div>
        </div>
        <button
          type="button"
          onClick={() => setStockFilter((prev) => (prev === "LOW_STOCK" ? "ALL" : "LOW_STOCK"))}
          className="text-left bg-white border border-[#D9E0E8] hover:border-amber-300 rounded-2xl p-4 shadow-2xs transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#66758A]">Low Stock Alerts</span>
            <AlertTriangle className={`w-4 h-4 ${stockCounts.alerts > 0 ? "text-amber-500" : "text-slate-300"}`} />
          </div>
          <div className={`text-xl font-bold font-mono mt-1 ${stockCounts.alerts > 0 ? "text-amber-700" : "text-[#172B4D]"}`}>
            {stockCounts.alerts}
          </div>
          <div className="text-[11px] text-[#66758A] mt-0.5">
            {stockCounts.lowStock} low · {stockCounts.outOfStock} out of stock
          </div>
        </button>
      </div>

      {/* Toolbar: Search, Stock Filter Pills, Cards / List View Toggle */}
      <div className="bg-white border border-[#D9E0E8] rounded-2xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-2xs">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search product or supplier"
            placeholder="Search product or supplier..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#D9E0E8] rounded-xl bg-white focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Stock Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by stock status">
            {(
              [
                { id: "ALL", label: "All", count: stockCounts.all },
                { id: "IN_STOCK", label: "In Stock", count: stockCounts.inStock },
                { id: "LOW_STOCK", label: "Low Stock", count: stockCounts.lowStock },
                { id: "OUT_OF_STOCK", label: "Out of Stock", count: stockCounts.outOfStock },
              ] as Array<{ id: StockFilter; label: string; count: number }>
            ).map((pill) => {
              const active = stockFilter === pill.id
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStockFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                    active
                      ? "bg-[#172B4D] text-white border-[#172B4D]"
                      : "bg-slate-50 text-[#52627A] border-[#D9E0E8] hover:bg-slate-100"
                  }`}
                >
                  <span>{pill.label}</span>{" "}
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                      active ? "bg-white/20 text-white" : "bg-white text-[#172B4D] border border-slate-200"
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Cards / List View Toggle */}
          <div className="inline-flex rounded-xl border border-[#D9E0E8] bg-slate-100 p-0.5" role="group" aria-label="Inventory view mode">
            <button
              type="button"
              onClick={() => setViewMode("CARDS")}
              aria-pressed={viewMode === "CARDS"}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                viewMode === "CARDS" ? "bg-white text-[#2563EB] shadow-2xs" : "text-[#52627A] hover:text-[#172B4D]"
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("LIST")}
              aria-pressed={viewMode === "LIST"}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                viewMode === "LIST" ? "bg-white text-[#2563EB] shadow-2xs" : "text-[#52627A] hover:text-[#172B4D]"
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
          </div>
        </div>
      </div>

      {/* Product Catalog: Cards (3-column grid) or List View */}
      {filteredItems.length === 0 ? (
        <div className="bg-white border border-[#D9E0E8] rounded-2xl p-10 text-center space-y-2">
          <Package className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-[#172B4D]">No matching Shop products</div>
          <p className="text-xs text-[#66758A]">
            Try clearing your search filter or add new stock via Buy & Add Stock.
          </p>
        </div>
      ) : viewMode === "CARDS" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {stockPagination.pageItems.map((item) => {
              const badge = getStockBadgeStyle(item.stockStatus)
              const cat = getProductCategory({ name: item.name, category: item.category })
              const dual = calculateDualProfit(item.costPrice, item.wholesalePrice, item.retailPrice)
              const isOut = item.quantityOnHand <= 0

              return (
                <div
                  key={item.key}
                  className="bg-white border border-[#D9E0E8] rounded-2xl overflow-hidden shadow-2xs hover:shadow-md transition-shadow flex flex-col justify-between"
                >
                  <div>
                    {/* Top Product Photo Banner + Stock Status Pill Overlay */}
                    <div className="relative h-44 bg-slate-50 border-b border-[#E2E8F0]">
                      <ShopProductImage
                        name={item.name}
                        imageUrl={item.imageUrl}
                        category={item.category}
                        className="w-full h-full"
                        imgClassName="w-full h-full object-cover"
                        fallbackClassName="w-16 h-16"
                      />
                      <span
                        className={`absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border backdrop-blur-xs ${cat.badgeClass}`}
                      >
                        {cat.shortName}
                      </span>
                      <span
                        className={`absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shadow-2xs backdrop-blur-xs ${badge.pillClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} />
                        {badge.label}
                      </span>
                    </div>

                    {/* Title & Supplier */}
                    <div className="p-4 space-y-3">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-bold text-[#172B4D] leading-snug line-clamp-2">
                            {item.name}
                          </h3>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-mono font-bold text-[#52627A] shrink-0">
                            {item.unit}
                          </span>
                        </div>
                        <div className="flex items-center flex-wrap gap-1.5 mt-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[10px] font-semibold text-[#2563EB] truncate max-w-[200px]">
                            {item.supplierName}
                          </span>
                        </div>
                      </div>

                      {/* 3-Column Price Strip: Buy Cost, Retail, Wholesale */}
                      <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 border border-[#E2E8F0] p-2.5 text-center">
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold text-[#66758A] uppercase">Buy Cost</div>
                          <div className="text-xs font-mono font-bold text-[#172B4D] truncate mt-0.5">
                            {formatINR(item.costPrice)}
                          </div>
                        </div>
                        <div className="min-w-0 border-x border-slate-200 px-1">
                          <div className="text-[10px] font-bold text-[#66758A] uppercase">Retail</div>
                          <div className="text-xs font-mono font-bold text-[#2563EB] truncate mt-0.5">
                            {item.retailPrice != null ? formatINR(item.retailPrice) : "—"}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold text-[#66758A] uppercase">Wholesale</div>
                          <div className="text-xs font-mono font-bold text-[#172B4D] truncate mt-0.5">
                            {item.wholesalePrice != null ? formatINR(item.wholesalePrice) : "—"}
                          </div>
                        </div>
                      </div>

                      {/* Margins & Isolated Shop Stock */}
                      <div className="space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between text-[#52627A]">
                          <span>Margins (Ret / Whl):</span>
                          <span className="font-mono font-semibold text-[#172B4D]">
                            <span className={dual.retail.isNegative ? "text-rose-600" : dual.retail.isPositive ? "text-emerald-700" : ""}>
                              {dual.retail.isConfigured ? dual.retail.displayPercent : "—"}
                            </span>
                            {" / "}
                            <span className={dual.wholesale.isNegative ? "text-rose-600" : dual.wholesale.isPositive ? "text-emerald-700" : ""}>
                              {dual.wholesale.isConfigured ? dual.wholesale.displayPercent : "—"}
                            </span>
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-blue-50/60 border border-blue-100">
                          <span className="font-semibold text-[#172B4D]">Isolated Shop Stock</span>
                          <span className="font-mono font-bold text-[#2563EB]">
                            {item.quantityOnHand} {item.unit}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* One-click Actions: Restock, Edit, Sell */}
                  <div className="px-4 py-3 bg-slate-50/70 border-t border-[#E2E8F0] grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => goRestock(item)}
                      className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-blue-50 hover:border-blue-200 hover:text-[#2563EB] text-xs font-semibold text-[#172B4D] cursor-pointer transition-colors"
                    >
                      <PackagePlus className="w-3.5 h-3.5" />
                      <span>Restock</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-xl bg-white border border-[#D9E0E8] hover:bg-slate-100 text-xs font-semibold text-[#172B4D] cursor-pointer transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      disabled={isOut}
                      onClick={() => goSell(item)}
                      title={isOut ? "Cannot sell at 0 Shop stock — restock first" : "Open Sales with this product"}
                      className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>Sell</span>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          <ShopPaginationBar
            page={stockPagination.page}
            totalPages={stockPagination.totalPages}
            totalItems={stockPagination.totalItems}
            onPageChange={stockPagination.setPage}
          />
        </div>
      ) : (
        /* List View (Compact Table) */
        <SectionCard
          title="Shop Products List"
          description="Compact table view with product thumbnails, isolated Shop stock, prices & margins"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[#66758A] font-semibold">
                <tr>
                  <th className="text-left px-3 py-2">Product</th>
                  <th className="text-left px-3 py-2">Supplier</th>
                  <th className="text-right px-3 py-2">Isolated Shop Stock</th>
                  <th className="text-right px-3 py-2">Buy Cost</th>
                  <th className="text-right px-3 py-2">Retail</th>
                  <th className="text-right px-3 py-2">Wholesale</th>
                  <th className="text-center px-3 py-2">Status</th>
                  <th className="text-right px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockPagination.pageItems.map((item) => {
                  const badge = getStockBadgeStyle(item.stockStatus)
                  const dual = calculateDualProfit(item.costPrice, item.wholesalePrice, item.retailPrice)
                  const isOut = item.quantityOnHand <= 0

                  return (
                    <tr key={item.key} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <ShopProductImage
                            name={item.name}
                            imageUrl={item.imageUrl}
                            category={item.category}
                            className="w-10 h-10 rounded-xl border border-[#D9E0E8] shrink-0"
                            fallbackClassName="w-7 h-7"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-[#172B4D] truncate">{item.name}</div>
                            <div className="text-[10px] text-[#66758A]">
                              {getProductCategory({ name: item.name, category: item.category }).shortName} • {item.unit}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-[#52627A]">{item.supplierName}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-[#172B4D]">
                        {item.quantityOnHand} {item.unit}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">{formatINR(item.costPrice)}</td>
                      <td className="px-3 py-2.5 text-right font-mono">
                        <div className="font-semibold text-[#2563EB]">
                          {item.retailPrice != null ? formatINR(item.retailPrice) : "—"}
                        </div>
                        {dual.retail.isConfigured && (
                          <div className="text-[10px] text-emerald-700">{dual.retail.displayPercent}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">
                        <div className="font-semibold text-[#172B4D]">
                          {item.wholesalePrice != null ? formatINR(item.wholesalePrice) : "—"}
                        </div>
                        {dual.wholesale.isConfigured && (
                          <div className="text-[10px] text-emerald-700">{dual.wholesale.displayPercent}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.pillClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} />
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => goRestock(item)}
                            className="px-2 py-1 rounded-lg border border-[#D9E0E8] bg-white hover:bg-blue-50 text-[11px] font-semibold text-[#172B4D] cursor-pointer"
                          >
                            Restock
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="px-2 py-1 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-100 text-[11px] font-semibold text-[#172B4D] cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={isOut}
                            onClick={() => goSell(item)}
                            className="px-2 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            Sell
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <ShopPaginationBar
              page={stockPagination.page}
              totalPages={stockPagination.totalPages}
              totalItems={stockPagination.totalItems}
              onPageChange={stockPagination.setPage}
            />
          </div>
        </SectionCard>
      )}

      {/* Set / Adjust Opening & Current Stock Quick Form */}
      <SectionCard
        title="Set / Adjust Shop Stock"
        description="Initialize or adjust isolated Shop stock quantities and unit costs directly (purchases and sales also update stock automatically)"
      >
        <form onSubmit={handleSaveInventory} className="space-y-3 text-xs">
          {bundle.products.length === 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800">
              No products found in this workspace catalog yet. Add products in Buy & Add Stock first.
            </div>
          )}
          {formError && (
            <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
            <div>
              <label htmlFor="inv-prod" className="block font-semibold mb-1">Product</label>
              <AppDropdown<string>
                id="inv-prod"
                variant="rich"
                ariaLabel="Product"
                mobileTitle="Select Product"
                placeholder="Select product..."
                searchPlaceholder="Search product or unit..."
                options={bundle.products.map((p) => {
                  const stockRow = bundle.inventory.find((i) => i.product_id === p.id)
                  const qty = stockRow ? Number(stockRow.quantity_on_hand || 0) : 0
                  return {
                    value: p.id,
                    label: p.name,
                    subtitle: p.category || "Shop Product",
                    imageUrl: p.image_url,
                    stockText: `${qty} ${p.unit} in stock`,
                    stockTone: qty > 0 ? "emerald" : "neutral",
                    keywords: p.unit,
                  }
                })}
                value={selectedProdId}
                onValueChange={(val) => handleSelectProduct(val)}
                clearable
                clearValue=""
                onClear={() => handleSelectProduct("")}
                renderOptionThumb={(opt) => (
                  <ShopProductImage
                    name={opt.label}
                    imageUrl={opt.imageUrl}
                    category={opt.subtitle}
                    className="w-8 h-8 rounded-lg border border-[#E2E8F0] shrink-0"
                    fallbackClassName="w-5 h-5"
                  />
                )}
              />
            </div>
            <div>
              <label htmlFor="inv-qty" className="block font-semibold mb-1">Quantity On Hand</label>
              <QuantityInput
                id="inv-qty"
                compact
                ariaLabel="Quantity On Hand"
                value={qtyInput}
                onValueChange={setQtyInput}
                unit={selectedProdId ? (bundle.products.find((p) => p.id === selectedProdId)?.unit || undefined) : undefined}
                showUnitBadge={Boolean(selectedProdId && bundle.products.find((p) => p.id === selectedProdId)?.unit)}
                maxDecimals={6}
                placeholder="0.50"
                required
              />
            </div>
            <div>
              <label htmlFor="inv-cost" className="block font-semibold mb-1">Unit Cost (₹)</label>
              <input
                id="inv-cost"
                type="number"
                step="0.01"
                min="0"
                value={costInput}
                onChange={(e) => setCostInput(e.target.value)}
                className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl font-mono"
                required
              />
            </div>
            <div>
              <label htmlFor="inv-thresh" className="block font-semibold mb-1">Low-Stock Alert</label>
              <input
                id="inv-thresh"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={thresholdInput}
                onChange={(e) => setThresholdInput(e.target.value)}
                className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Shop Stock"}
            </button>
          </div>
          <div>
            <label htmlFor="inv-notes" className="block font-semibold mb-1">Notes (Optional)</label>
            <input
              id="inv-notes"
              type="text"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              placeholder="e.g. Initial shop shelf count or adjustment reason"
              className="w-full px-3 py-1.5 border border-[#D9E0E8] rounded-xl"
            />
          </div>
        </form>
      </SectionCard>

      {/* Edit Product, Photo, Prices (with Price Calculator) & Isolated Shop Stock Modal */}
      {editingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-shop-prod-title"
        >
          <div className="relative w-full max-w-4xl bg-white rounded-2xl shadow-xl border border-[#D9E0E8] overflow-hidden my-auto max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] shrink-0">
              <div>
                <h2 id="edit-shop-prod-title" className="text-base font-bold text-[#172B4D]">
                  Edit Shop Product & Pricing
                </h2>
                <p className="text-xs text-[#52627A]">
                  Update photo, catalog prices (with built-in calculator), and isolated Shop stock — never alters Wholesale stock.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                aria-label="Close edit product dialog"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-slate-200/70 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleSaveEditModal} className="lg:col-span-7 space-y-3.5 text-xs">
                {editError && (
                  <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                    {editError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="edit-shop-name" className="block font-semibold text-[#172B4D] mb-1">
                      Product Name
                    </label>
                    <input
                      id="edit-shop-name"
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3 py-2 border border-[#D9E0E8] rounded-xl bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-shop-cat" className="block font-semibold text-[#172B4D] mb-1">
                      Category
                    </label>
                    <AppDropdown<string>
                      id="edit-shop-cat"
                      variant="simple"
                      searchable
                      ariaLabel="Category"
                      options={INV_CATEGORY_DROPDOWN_OPTIONS}
                      value={editCategory}
                      onValueChange={(val) => setEditCategory(val)}
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-shop-unit" className="block font-semibold text-[#172B4D] mb-1">
                      Unit
                    </label>
                    <AppDropdown<string>
                      id="edit-shop-unit"
                      variant="simple"
                      density="compact"
                      ariaLabel="Unit"
                      options={
                        UNIT_OPTIONS.includes(editUnit)
                          ? INV_UNIT_DROPDOWN_OPTIONS
                          : [{ value: editUnit, label: editUnit }, ...INV_UNIT_DROPDOWN_OPTIONS]
                      }
                      value={editUnit}
                      onValueChange={(val) => setEditUnit(val)}
                      minMenuWidth={160}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="edit-shop-dealer" className="block font-semibold text-[#172B4D] mb-1">
                      Buying Dealer (Supplier)
                    </label>
                    <AppDropdown<string>
                      id="edit-shop-dealer"
                      variant="entity"
                      ariaLabel="Buying Dealer (Supplier)"
                      placeholder="Select supplier..."
                      searchPlaceholder="Search supplier..."
                      options={bundle.dealers.map((d) => ({
                        value: d.id,
                        label: d.name,
                        subtitle: d.phone || undefined,
                        badges: [{ label: "SUPPLIER", tone: "indigo" }],
                        keywords: `${d.phone || ""} ${d.notes || ""}`,
                      }))}
                      value={editDealerId}
                      onValueChange={(val) => setEditDealerId(val)}
                      clearable
                      clearValue=""
                      onClear={() => setEditDealerId("")}
                    />
                  </div>
                </div>

                <ShopImageField
                  id="edit-shop-image"
                  productName={editName}
                  category={editCategory}
                  value={editImageUrl}
                  onChange={setEditImageUrl}
                  onError={setEditError}
                />

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label htmlFor="edit-shop-buy" className="block font-semibold text-[#172B4D] mb-1">
                      Buy Cost (₹)
                    </label>
                    <input
                      id="edit-shop-buy"
                      type="number"
                      step="0.01"
                      min="0"
                      value={editBuyCost}
                      onChange={(e) => setEditBuyCost(e.target.value)}
                      className="w-full px-2.5 py-2 border border-[#D9E0E8] rounded-xl font-mono bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-shop-retail" className="block font-semibold text-[#172B4D] mb-1">
                      Retail Price (₹)
                    </label>
                    <input
                      id="edit-shop-retail"
                      type="number"
                      step="0.01"
                      min="0"
                      value={editRetailPrice}
                      onChange={(e) => setEditRetailPrice(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-2.5 py-2 border border-[#D9E0E8] rounded-xl font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-shop-wholesale" className="block font-semibold text-[#172B4D] mb-1">
                      Wholesale Price (₹)
                    </label>
                    <input
                      id="edit-shop-wholesale"
                      type="number"
                      step="0.01"
                      min="0"
                      value={editWholesalePrice}
                      onChange={(e) => setEditWholesalePrice(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-2.5 py-2 border border-[#D9E0E8] rounded-xl font-mono bg-white"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-[#D9E0E8] space-y-2.5">
                  <div className="font-bold text-[#172B4D] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Isolated Shop Stock</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="edit-shop-qty" className="block font-semibold text-[#172B4D] mb-1">
                        Shop Stock Qty
                      </label>
                      <QuantityInput
                        id="edit-shop-qty"
                        compact
                        ariaLabel="Shop Stock Qty"
                        value={editQtyOnHand}
                        onValueChange={setEditQtyOnHand}
                        unit={editUnit || undefined}
                        showUnitBadge={Boolean(editUnit)}
                        maxDecimals={6}
                        placeholder="0.50"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-shop-thresh" className="block font-semibold text-[#172B4D] mb-1">
                        Low-Stock Alert
                      </label>
                      <input
                        id="edit-shop-thresh"
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0"
                        value={editThreshold}
                        onChange={(e) => setEditThreshold(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg font-mono bg-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="edit-shop-notes" className="block font-semibold text-[#172B4D] mb-1">
                      Stock Notes
                    </label>
                    <input
                      id="edit-shop-notes"
                      type="text"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#D9E0E8] rounded-lg bg-white"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingItem(null)}
                    disabled={editSaving}
                    className="px-4 py-2 rounded-xl border border-[#D9E0E8] bg-white hover:bg-slate-50 font-semibold text-[#172B4D] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={editSaving}
                    className="px-5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {editSaving ? "Saving..." : "Save Product & Stock"}
                  </button>
                </div>
              </form>

              <div className="lg:col-span-5">
                <ShopBuiltInPriceCalculator
                  title="Price Calculator"
                  targetPrefix="Product"
                  activeLineNumber={1}
                  activeProductName={editName || editingItem.name}
                  activeProductUnit={editUnit}
                  lineQuantity={1}
                  lineUnitCost={editBuyCost || "0"}
                  lineWholesalePrice={editWholesalePrice}
                  lineRetailPrice={editRetailPrice}
                  loadTrigger={editCalcTrigger}
                  applyButtonLabel="Apply Prices"
                  onApplyToProduct={handleApplyCalculatorToEdit}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </PageContainer>
  )
}
