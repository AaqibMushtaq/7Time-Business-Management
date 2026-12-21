import { useRef, useState } from "react"
import { ImagePlus, X } from "lucide-react"
import { getAssetUrl, getProductCategory, getProductImageUrl } from "@/lib/productCategories"
import { ProductIllustration } from "@/pages/calculator/ProductIllustrations"
import { cn } from "@/lib/utils"

interface ShopProductImageProps {
  name: string
  imageUrl?: string | null
  category?: string | null
  alt?: string
  className?: string
  imgClassName?: string
  fallbackClassName?: string
}

/**
 * Displays a product photo (custom image_url, matched product/category photo, or crisp SVG fallback).
 */
export function ShopProductImage({
  name,
  imageUrl,
  category,
  alt,
  className,
  imgClassName,
  fallbackClassName = "w-14 h-14",
}: ShopProductImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const resolved = getProductImageUrl({ name, image_url: imageUrl, category })
  const genericFallback = getAssetUrl("/favicon.svg")
  const hasRealPhoto = Boolean(imageUrl?.trim()) || (Boolean(resolved) && resolved !== genericFallback)
  const showImg = hasRealPhoto && failedSrc !== resolved
  const catInfo = getProductCategory({ name, category })

  if (showImg) {
    return (
      <div className={cn("relative overflow-hidden bg-slate-100 flex items-center justify-center", className)}>
        <img
          src={resolved}
          alt={alt || name}
          loading="lazy"
          onError={() => setFailedSrc(resolved)}
          className={cn("w-full h-full object-cover", imgClassName)}
        />
      </div>
    )
  }

  return (
    <div
      className={cn(
        "relative overflow-hidden bg-gradient-to-br from-slate-50 to-blue-50/60 flex items-center justify-center",
        className
      )}
    >
      <ProductIllustration
        name={name}
        category={catInfo.name}
        className={fallbackClassName}
      />
    </div>
  )
}

interface ShopImageFieldProps {
  id?: string
  productName: string
  category?: string | null
  value: string
  onChange: (nextValue: string) => void
  onError?: (message: string) => void
  compact?: boolean
}

const MAX_IMAGE_BYTES = 250 * 1024

/**
 * Reusable image URL + local file-picker field with live preview for Shop product creation & editing.
 */
export function ShopImageField({
  id = "shop-prod-image",
  productName,
  category,
  value,
  onChange,
  onError,
  compact = false,
}: ShopImageFieldProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    if (!file.type.startsWith("image/")) {
      onError?.("Please select a valid image file (PNG, JPG, WebP).")
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onError?.("Image file must be 250 KB or smaller (or paste an image URL instead).")
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChange(reader.result)
      }
    }
    reader.readAsDataURL(file)
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="block text-[11px] font-semibold text-[#172B4D]">
          Product Photo (URL or Upload)
        </label>
        {value.trim() && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-600 hover:underline cursor-pointer"
          >
            <X className="w-3 h-3" /> Clear Photo
          </button>
        )}
      </div>
      <div className="flex items-center gap-2">
        <ShopProductImage
          name={productName || "Product"}
          imageUrl={value.trim() || null}
          category={category}
          className={cn(
            "shrink-0 rounded-xl border border-[#D9E0E8]",
            compact ? "w-9 h-9" : "w-11 h-11"
          )}
          fallbackClassName={compact ? "w-6 h-6" : "w-8 h-8"}
        />
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="https://... or upload image"
          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-[#D9E0E8] rounded-lg bg-white"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Upload product photo file"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#D9E0E8] hover:bg-slate-50 text-[11px] font-semibold text-[#172B4D] cursor-pointer shrink-0"
        >
          <ImagePlus className="w-3.5 h-3.5 text-[#2563EB]" />
          <span>Upload</span>
        </button>
      </div>
    </div>
  )
}
