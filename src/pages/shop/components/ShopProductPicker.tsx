import { useMemo, useState } from "react"
import { AppDropdown, type AppDropdownOption } from "@/components/ui/AppDropdown"
import { getProductCategory } from "@/lib/productCategories"
import {
  formatINR,
  formatStockQuantityShort,
  getDefaultSellingRate,
  normalizePurchaseUnitLabel,
} from "@/lib/shopAccounting"
import type { ShopProductOption } from "@/services/shopService"
import type { ShopSaleType } from "@/types/shop"
import { ShopProductImage } from "./ShopProductImage"

export interface ShopProductPickerProps {
  lineIndex: number
  products: ShopProductOption[]
  inventoryMap: Map<string, { qty: number; costPrice: number }>
  saleType: ShopSaleType
  selectedProductId: string
  editingBonusQtyByProduct?: Map<string, number>
  open: boolean
  onOpenChange: (nextOpen: boolean) => void
  onSelectProduct: (productId: string) => void
  onNavigateBuyStock?: (productId: string) => void
  hideTrigger?: boolean
}

/**
 * Searchable Shop product picker wrapping Portal-rendered <AppDropdown variant="rich" />
 * with In-Stock-First filtering, Out-of-Stock toggle, + Buy Stock action,
 * keyboard navigation, and responsive Bottom Sheet on Mobile.
 */
export function ShopProductPicker({
  lineIndex,
  products,
  inventoryMap,
  saleType,
  selectedProductId,
  editingBonusQtyByProduct,
  open,
  onOpenChange,
  onSelectProduct,
  onNavigateBuyStock,
  hideTrigger = false,
}: ShopProductPickerProps) {
  const [showOutOfStock, setShowOutOfStock] = useState(false)

  const enriched = useMemo(() => {
    return products
      .map((p) => {
        const inv = inventoryMap.get(p.id)
        const bonus = editingBonusQtyByProduct?.get(p.id) || 0
        const availQty = (inv?.qty ?? 0) + bonus
        const costPrice = inv?.costPrice ?? p.buying_cost ?? 0
        const sellingRate = getDefaultSellingRate(p, saleType, costPrice)
        const unitLabel = normalizePurchaseUnitLabel(p.unit)
        const catName = getProductCategory({ name: p.name, category: p.category }).name
        const skuText = (p as { sku?: string | null }).sku || ""
        return {
          product: p,
          availQty,
          sellingRate,
          unitLabel,
          catName,
          skuText,
        }
      })
      .sort((a, b) => {
        const aIn = a.availQty > 0 ? 1 : 0
        const bIn = b.availQty > 0 ? 1 : 0
        if (aIn !== bIn) return bIn - aIn
        return a.product.name.localeCompare(b.product.name)
      })
  }, [products, inventoryMap, editingBonusQtyByProduct, saleType])

  const totalInStockCount = useMemo(
    () => enriched.filter((entry) => entry.availQty > 0).length,
    [enriched]
  )
  const totalOutOfStockCount = enriched.length - totalInStockCount

  const dropdownOptions = useMemo<AppDropdownOption<string>[]>(() => {
    const inStockOpts: AppDropdownOption<string>[] = enriched
      .filter((e) => e.availQty > 0)
      .map((entry) => ({
        value: entry.product.id,
        label: entry.product.name,
        subtitle: entry.catName,
        imageUrl: entry.product.image_url,
        keywords: `${entry.unitLabel} ${entry.skuText}`,
        stockText: `${formatStockQuantityShort(entry.availQty, entry.product.unit)} in stock`,
        stockTone: "emerald",
        rateText: formatINR(entry.sellingRate).replace(/\.00$/, ""),
        rateSubtext: `${saleType === "WHOLESALE" ? "Wholesale" : "Retail"} / ${entry.unitLabel}`,
        group: "primary",
      }))

    if (!showOutOfStock) {
      return inStockOpts
    }

    const outOfStockOpts: AppDropdownOption<string>[] = enriched
      .filter((e) => e.availQty <= 0)
      .map((entry) => ({
        value: entry.product.id,
        label: entry.product.name,
        subtitle: entry.catName,
        imageUrl: entry.product.image_url,
        keywords: `${entry.unitLabel} ${entry.skuText}`,
        stockText: "Out of Stock",
        stockTone: "rose",
        group: "secondary",
        disabled: true,
        disabledActionLabel: onNavigateBuyStock ? "+ Buy Stock" : undefined,
        onDisabledAction: onNavigateBuyStock
          ? () => {
              onOpenChange(false)
              onNavigateBuyStock(entry.product.id)
            }
          : undefined,
      }))

    return [...inStockOpts, ...outOfStockOpts]
  }, [enriched, showOutOfStock, saleType, onNavigateBuyStock, onOpenChange])

  return (
    <AppDropdown<string>
      variant="rich"
      density="comfortable"
      ariaLabel={`Product line ${lineIndex + 1}`}
      listboxAriaLabel={`Product options line ${lineIndex + 1}`}
      searchAriaLabel={`Search product line ${lineIndex + 1}`}
      mobileTitle={`Select Product (Item #${lineIndex + 1})`}
      placeholder="Search or click to pick a product (In-Stock first)..."
      searchPlaceholder="Type product name, category, or SKU..."
      emptyMessage="No in-stock products match your search."
      options={dropdownOptions}
      value={selectedProductId}
      onValueChange={(pid) => onSelectProduct(pid)}
      open={open}
      onOpenChange={onOpenChange}
      hideTrigger={hideTrigger}
      minMenuWidth={360}
      filterChips={[
        { id: "IN_STOCK", label: `In Stock Only (${totalInStockCount})`, activeTone: "blue" },
        { id: "OUT_OF_STOCK", label: `Show Out of Stock (${totalOutOfStockCount})`, activeTone: "dark" },
      ]}
      activeFilterId={showOutOfStock ? "OUT_OF_STOCK" : "IN_STOCK"}
      onFilterChange={(chipId) => {
        if (chipId === "IN_STOCK") {
          setShowOutOfStock(false)
        } else {
          setShowOutOfStock((v) => !v)
        }
      }}
      groupHeaders={{
        primary: { label: "IN SHOP STOCK (READY TO SELL)", tone: "emerald" },
        secondary: showOutOfStock
          ? { label: "OUT OF STOCK (CANNOT SELL)", tone: "rose" }
          : undefined,
      }}
      emptySecondaryFallbackAction={
        !showOutOfStock && totalOutOfStockCount > 0
          ? {
              label: `Show ${totalOutOfStockCount} out-of-stock item(s)`,
              onClick: () => setShowOutOfStock(true),
            }
          : undefined
      }
      renderOptionThumb={(opt) => (
        <ShopProductImage
          name={opt.label}
          imageUrl={opt.imageUrl}
          category={opt.subtitle}
          className={`w-10 h-10 rounded-lg border border-[#E2E8F0] shrink-0 ${opt.disabled ? "grayscale" : ""}`}
          fallbackClassName="w-8 h-8"
        />
      )}
    />
  )
}
