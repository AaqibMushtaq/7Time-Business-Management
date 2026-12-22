import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronDown, Package, Search, X } from "lucide-react"
import { cn } from "@/lib/utils"

export type AppDropdownVariant = "simple" | "entity" | "rich"
export type AppDropdownDensity = "compact" | "comfortable"
export type AppDropdownBadgeTone =
  | "indigo"
  | "blue"
  | "sky"
  | "emerald"
  | "amber"
  | "rose"
  | "neutral"

export interface AppDropdownBadge {
  label: string
  tone?: AppDropdownBadgeTone
}

export interface AppDropdownOption<T extends string = string> {
  value: T
  label: string
  subtitle?: string
  description?: string
  icon?: React.ReactNode
  imageUrl?: string | null
  badges?: AppDropdownBadge[]
  meta?: string
  metaTone?: "amber" | "emerald" | "rose" | "blue" | "indigo" | "neutral"
  rateText?: string
  rateSubtext?: string
  stockText?: string
  stockTone?: "emerald" | "amber" | "rose" | "neutral"
  keywords?: string
  group?: "primary" | "secondary"
  disabled?: boolean
  disabledActionLabel?: string
  onDisabledAction?: () => void
}

export interface AppDropdownFilterChip {
  id: string
  label: string
  activeTone?: "blue" | "dark"
}

export interface AppDropdownGroupHeaders {
  primary?: { label: string; tone?: "emerald" | "neutral" }
  secondary?: { label: string; tone?: "rose" | "neutral" }
}

export interface AppDropdownFooterAction {
  label: string
  icon?: React.ReactNode
  onClick: () => void
  closeOnClick?: boolean
}

export interface AppDropdownProps<T extends string = string> {
  id?: string
  ariaLabel?: string
  listboxAriaLabel?: string
  mobileTitle?: string
  dataTestId?: string
  variant?: AppDropdownVariant
  density?: AppDropdownDensity
  options: AppDropdownOption<T>[]
  value?: T
  onValueChange?: (value: T) => void
  multiSelect?: boolean
  values?: T[]
  onValuesChange?: (values: T[]) => void
  maxVisibleTags?: number
  placeholder?: string
  searchable?: boolean
  searchPlaceholder?: string
  searchAriaLabel?: string
  emptyMessage?: string
  clearable?: boolean
  clearValue?: T
  onClear?: () => void
  disabled?: boolean
  open?: boolean
  onOpenChange?: (nextOpen: boolean) => void
  hideTrigger?: boolean
  minMenuWidth?: number
  align?: "left" | "right"
  triggerClassName?: string
  menuClassName?: string
  filterChips?: AppDropdownFilterChip[]
  activeFilterId?: string
  onFilterChange?: (filterId: string) => void
  groupHeaders?: AppDropdownGroupHeaders
  emptySecondaryFallbackAction?: { label: string; onClick: () => void }
  footerAction?: AppDropdownFooterAction
  renderOptionThumb?: (option: AppDropdownOption<T>) => React.ReactNode
}

const BADGE_CLASSES: Record<AppDropdownBadgeTone, string> = {
  indigo: "bg-indigo-50 text-indigo-700 border-indigo-200",
  blue: "bg-blue-50 text-[#2563EB] border-blue-200",
  sky: "bg-sky-50 text-sky-700 border-sky-200",
  emerald: "bg-emerald-50 text-emerald-800 border-emerald-200",
  amber: "bg-amber-50 text-amber-800 border-amber-200",
  rose: "bg-rose-50 text-rose-700 border-rose-200",
  neutral: "bg-slate-100 text-[#52627A] border-slate-200",
}

const META_CLASSES: Record<NonNullable<AppDropdownOption["metaTone"]>, string> = {
  amber: "text-amber-700 font-semibold",
  emerald: "text-emerald-700 font-semibold",
  rose: "text-rose-700 font-semibold",
  blue: "text-[#2563EB] font-semibold",
  indigo: "text-indigo-700 font-semibold",
  neutral: "text-[#66758A]",
}

const STOCK_PILL_CLASSES: Record<NonNullable<AppDropdownOption["stockTone"]>, string> = {
  emerald: "bg-emerald-50 border-emerald-200 text-emerald-800",
  amber: "bg-amber-50 border-amber-200 text-amber-800",
  rose: "bg-rose-50 border-rose-200 text-rose-700",
  neutral: "bg-slate-100 border-slate-200 text-[#52627A]",
}

interface MenuPosition {
  top?: number
  bottom?: number
  left: number
  width: number
  maxHeight: number
  placement: "top" | "bottom"
}

const EMPTY_VALUES: never[] = []

function isSameMenuPos(a: MenuPosition, b: MenuPosition): boolean {
  return (
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.left === b.left &&
    a.width === b.width &&
    a.maxHeight === b.maxHeight &&
    a.placement === b.placement
  )
}

export function AppDropdown<T extends string = string>({
  id,
  ariaLabel,
  listboxAriaLabel,
  mobileTitle,
  dataTestId,
  variant = "simple",
  density = "comfortable",
  options,
  value,
  onValueChange,
  multiSelect = false,
  values = EMPTY_VALUES as T[],
  onValuesChange,
  maxVisibleTags = 2,
  placeholder = "Select option...",
  searchable,
  searchPlaceholder,
  searchAriaLabel,
  emptyMessage = "No matching options found.",
  clearable = false,
  clearValue = "" as T,
  onClear,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  minMenuWidth,
  align = "left",
  triggerClassName,
  menuClassName,
  filterChips,
  activeFilterId,
  onFilterChange,
  groupHeaders,
  emptySecondaryFallbackAction,
  footerAction,
  renderOptionThumb,
}: AppDropdownProps<T>) {
  const generatedId = useId()
  const triggerId = id || `app-dd-${generatedId}`
  const listboxId = `app-dd-list-${generatedId}`

  const isControlledOpen = controlledOpen !== undefined
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isOpen = isControlledOpen ? Boolean(controlledOpen) : uncontrolledOpen

  const [search, setSearch] = useState("")
  const [highlightedIdx, setHighlightedIdx] = useState(0)
  const [draftMultiValues, setDraftMultiValues] = useState<T[]>(values)
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth < 768 : false
  )
  const [menuPos, setMenuPos] = useState<MenuPosition>({
    top: 0,
    left: 16,
    width: minMenuWidth || 260,
    maxHeight: 360,
    placement: "bottom",
  })

  const containerRef = useRef<HTMLDivElement | null>(null)
  const comboboxRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const onOpenChangeRef = useRef(onOpenChange)
  const valuesRef = useRef(values)

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])

  useEffect(() => {
    valuesRef.current = values
  }, [values])

  const resolvedSearchable = searchable ?? (variant === "entity" || variant === "rich")
  const resolvedMinWidth =
    minMenuWidth ?? (variant === "rich" ? 340 : variant === "entity" ? 300 : 220)

  const updateViewportAndPosition = useCallback(() => {
    if (typeof window === "undefined") return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const mobile = vw > 0 && vw < 768
    setIsMobileViewport((prev) => (prev === mobile ? prev : mobile))
    if (mobile) return

    const anchorEl = !hideTrigger && comboboxRef.current ? comboboxRef.current : containerRef.current
    const rect = anchorEl?.getBoundingClientRect()
    const maxAllowedWidth = Math.max(200, vw - 32)
    let nextPos: MenuPosition
    if (!rect || (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.bottom === 0)) {
      nextPos = {
        top: 0,
        left: 16,
        width: Math.min(maxAllowedWidth, resolvedMinWidth),
        maxHeight: 380,
        placement: "bottom",
      }
    } else {
      const desiredWidth = Math.min(maxAllowedWidth, Math.max(rect.width, resolvedMinWidth))
      const rawLeft = align === "right" ? rect.right - desiredWidth : rect.left
      const clampedLeft = Math.min(Math.max(16, rawLeft), Math.max(16, vw - desiredWidth - 16))
      const spaceBelow = vh - rect.bottom - 16
      const spaceAbove = rect.top - 16
      const flipUp = spaceBelow < 280 && spaceAbove > spaceBelow

      nextPos = flipUp
        ? {
            bottom: Math.max(16, vh - rect.top + 6),
            left: clampedLeft,
            width: desiredWidth,
            maxHeight: Math.max(180, Math.min(420, spaceAbove)),
            placement: "top",
          }
        : {
            top: rect.bottom + 6,
            left: clampedLeft,
            width: desiredWidth,
            maxHeight: Math.max(180, Math.min(420, spaceBelow > 0 ? spaceBelow : 380)),
            placement: "bottom",
          }
    }
    setMenuPos((prev) => (isSameMenuPos(prev, nextPos) ? prev : nextPos))
  }, [align, hideTrigger, resolvedMinWidth])

  const setOpenState = useCallback(
    (nextOpen: boolean) => {
      if (disabled && nextOpen) return
      if (nextOpen) {
        setSearch("")
        setHighlightedIdx(0)
        if (multiSelect) {
          setDraftMultiValues(valuesRef.current)
        }
        updateViewportAndPosition()
      }
      if (!isControlledOpen) {
        setUncontrolledOpen(nextOpen)
      }
      onOpenChangeRef.current?.(nextOpen)
    },
    [disabled, multiSelect, isControlledOpen, updateViewportAndPosition]
  )

  useEffect(() => {
    if (!isOpen) return
    const focusTimer = requestAnimationFrame(() => {
      updateViewportAndPosition()
      if (resolvedSearchable) {
        searchInputRef.current?.focus()
      }
    })
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      const insideTrigger = Boolean(containerRef.current?.contains(target))
      const insideMenu = Boolean(menuRef.current?.contains(target))
      if (!insideTrigger && !insideMenu) {
        setOpenState(false)
      }
    }
    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation()
        setOpenState(false)
        comboboxRef.current?.focus()
      }
    }
    document.addEventListener("mousedown", handlePointerDown)
    window.addEventListener("keydown", handleWindowKeyDown)
    window.addEventListener("scroll", updateViewportAndPosition, true)
    window.addEventListener("resize", updateViewportAndPosition)
    return () => {
      cancelAnimationFrame(focusTimer)
      document.removeEventListener("mousedown", handlePointerDown)
      window.removeEventListener("keydown", handleWindowKeyDown)
      window.removeEventListener("scroll", updateViewportAndPosition, true)
      window.removeEventListener("resize", updateViewportAndPosition)
    }
  }, [isOpen, resolvedSearchable, setOpenState, updateViewportAndPosition])

  useEffect(() => {
    if (!isOpen || !isMobileViewport || typeof document === "undefined") return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [isOpen, isMobileViewport])

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return options
    return options.filter((opt) => {
      const badgeText = (opt.badges || []).map((b) => b.label).join(" ")
      const hay = `${opt.label} ${opt.subtitle || ""} ${opt.description || ""} ${opt.meta || ""} ${opt.keywords || ""} ${badgeText}`.toLowerCase()
      return hay.includes(q)
    })
  }, [options, search])

  const selectableOptions = useMemo(
    () => filteredOptions.filter((opt) => !opt.disabled),
    [filteredOptions]
  )

  const primaryOptions = useMemo(
    () => filteredOptions.filter((opt) => opt.group !== "secondary"),
    [filteredOptions]
  )
  const secondaryOptions = useMemo(
    () => filteredOptions.filter((opt) => opt.group === "secondary"),
    [filteredOptions]
  )

  const safeHighlightIdx =
    selectableOptions.length > 0 ? Math.min(highlightedIdx, selectableOptions.length - 1) : -1
  const highlightedValue =
    safeHighlightIdx >= 0 ? selectableOptions[safeHighlightIdx]?.value : undefined

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  )

  const selectedMultiOptions = useMemo(() => {
    if (!multiSelect) return []
    const set = new Set(values)
    return options.filter((opt) => set.has(opt.value))
  }, [multiSelect, options, values])

  const hasClearableSelection = clearable
    ? multiSelect
      ? values.length > 0
      : value !== undefined && value !== clearValue
    : false

  const handleSelectSingle = (opt: AppDropdownOption<T>) => {
    if (opt.disabled) return
    onValueChange?.(opt.value)
    setOpenState(false)
    comboboxRef.current?.focus()
  }

  const handleToggleMulti = (opt: AppDropdownOption<T>) => {
    if (opt.disabled) return
    setDraftMultiValues((prev) =>
      prev.includes(opt.value) ? prev.filter((v) => v !== opt.value) : [...prev, opt.value]
    )
  }

  const handleApplyMulti = () => {
    onValuesChange?.(draftMultiValues)
    setOpenState(false)
    comboboxRef.current?.focus()
  }

  const handleClearClick = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation()
    e.preventDefault()
    if (disabled) return
    if (multiSelect) {
      setDraftMultiValues([])
      onValuesChange?.([])
    } else {
      onValueChange?.(clearValue)
    }
    onClear?.()
  }

  const handleTriggerOrMenuKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        setOpenState(true)
      } else if (e.key === "Backspace" && multiSelect && values.length > 0) {
        e.preventDefault()
        onValuesChange?.(values.slice(0, -1))
      }
      return
    }

    if (e.key === "ArrowDown") {
      e.preventDefault()
      if (selectableOptions.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % selectableOptions.length)
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      if (selectableOptions.length > 0) {
        setHighlightedIdx((prev) => (prev - 1 + selectableOptions.length) % selectableOptions.length)
      }
    } else if (e.key === "Enter") {
      e.preventDefault()
      if (safeHighlightIdx >= 0 && selectableOptions[safeHighlightIdx]) {
        const picked = selectableOptions[safeHighlightIdx]
        if (multiSelect) {
          handleToggleMulti(picked)
        } else {
          handleSelectSingle(picked)
        }
      }
    } else if (e.key === "Escape") {
      e.preventDefault()
      setOpenState(false)
      comboboxRef.current?.focus()
    } else if (
      e.key === "Backspace" &&
      multiSelect &&
      search === "" &&
      draftMultiValues.length > 0 &&
      typeof document !== "undefined" &&
      document.activeElement === searchInputRef.current
    ) {
      e.preventDefault()
      setDraftMultiValues((prev) => prev.slice(0, -1))
    }
  }

  const rowDensityClass =
    density === "compact"
      ? "min-h-[52px] md:min-h-[44px] lg:min-h-[34px] py-1.5 lg:py-1"
      : "min-h-[52px] md:min-h-[48px] py-2"

  const renderThumbNode = (opt: AppDropdownOption<T>) => {
    if (renderOptionThumb) return renderOptionThumb(opt)
    if (opt.icon) return opt.icon
    if (opt.imageUrl) {
      return (
        <img
          src={opt.imageUrl}
          alt={opt.label}
          className="w-9 h-9 rounded-lg object-cover border border-[#E2E8F0] shrink-0"
        />
      )
    }
    return (
      <span className="w-9 h-9 rounded-lg border border-[#E2E8F0] bg-slate-50 text-[#66758A] flex items-center justify-center shrink-0">
        <Package className="w-4 h-4" />
      </span>
    )
  }

  const renderOptionRow = (opt: AppDropdownOption<T>) => {
    const isSelected = multiSelect ? draftMultiValues.includes(opt.value) : opt.value === value
    const isHighlighted = !opt.disabled && opt.value === highlightedValue

    if (opt.disabled) {
      return (
        <div
          key={opt.value}
          role="option"
          aria-disabled="true"
          aria-selected="false"
          data-value={opt.value}
          className={cn(
            "w-full px-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 opacity-80 flex items-center justify-between gap-2.5",
            rowDensityClass
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {variant === "rich" && renderThumbNode(opt)}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#52627A] truncate">{opt.label}</div>
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                {opt.stockText && (
                  <span
                    className={cn(
                      "inline-flex items-center px-1.5 py-0.5 rounded-full border text-[10px] font-semibold",
                      STOCK_PILL_CLASSES[opt.stockTone || "rose"]
                    )}
                  >
                    {opt.stockText}
                  </span>
                )}
                {opt.subtitle && <span className="text-[10px] text-[#66758A] truncate">{opt.subtitle}</span>}
              </div>
            </div>
          </div>

          {opt.disabledActionLabel && opt.onDisabledAction && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setOpenState(false)
                opt.onDisabledAction?.()
              }}
              className="shrink-0 min-h-[36px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[#2563EB] hover:bg-blue-50 text-[11px] font-semibold cursor-pointer"
            >
              {opt.disabledActionLabel}
            </button>
          )}
        </div>
      )
    }

    return (
      <button
        key={opt.value}
        type="button"
        role="option"
        aria-selected={isSelected}
        data-value={opt.value}
        data-highlighted={isHighlighted || undefined}
        onMouseEnter={() => {
          const nextIdx = selectableOptions.findIndex((s) => s.value === opt.value)
          if (nextIdx >= 0) setHighlightedIdx(nextIdx)
        }}
        onClick={() => {
          if (multiSelect) {
            handleToggleMulti(opt)
          } else {
            handleSelectSingle(opt)
          }
        }}
        className={cn(
          "w-full px-2.5 rounded-xl border text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer",
          rowDensityClass,
          isHighlighted
            ? "border-blue-300 bg-blue-50/85"
            : isSelected
              ? "border-blue-200 bg-blue-50/45"
              : "border-transparent hover:bg-slate-50"
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {multiSelect && (
            <span
              aria-hidden="true"
              className={cn(
                "w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors",
                isSelected
                  ? "bg-[#2563EB] border-[#2563EB] text-white"
                  : "border-[#CBD5E1] bg-white"
              )}
            >
              {isSelected && <Check className="w-3 h-3" />}
            </span>
          )}

          {variant === "rich" ? renderThumbNode(opt) : opt.icon ? <span className="shrink-0">{opt.icon}</span> : null}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn("text-xs truncate", isSelected ? "font-bold text-[#172B4D]" : "font-semibold text-[#172B4D]")}>
                {opt.label}
              </span>
              {(opt.badges || []).map((badge) => (
                <span
                  key={`${opt.value}-${badge.label}`}
                  className={cn(
                    "px-1.5 py-0.5 rounded-full border text-[10px] font-bold uppercase leading-none",
                    BADGE_CLASSES[badge.tone || "neutral"]
                  )}
                >
                  {badge.label}
                </span>
              ))}
            </div>

            {(opt.subtitle || opt.stockText || opt.description) && (
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                {opt.subtitle && (
                  <span className="text-[10px] text-[#66758A] truncate">{opt.subtitle}</span>
                )}
                {opt.stockText && (
                  <span
                    className={cn(
                      "inline-flex items-center px-1.5 py-0.5 rounded-full border text-[10px] font-semibold tabular-nums leading-none",
                      STOCK_PILL_CLASSES[opt.stockTone || "emerald"]
                    )}
                  >
                    {opt.stockText}
                  </span>
                )}
                {opt.description && (
                  <span className="text-[10px] text-[#66758A] truncate">{opt.description}</span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-right">
          {variant === "rich" && opt.rateText && (
            <div>
              <div className="text-xs font-mono font-bold text-[#172B4D] tabular-nums">
                {opt.rateText}
              </div>
              {opt.rateSubtext && (
                <div className="text-[10px] text-[#66758A]">{opt.rateSubtext}</div>
              )}
            </div>
          )}

          {opt.meta && (
            <span className={cn("text-[11px] font-mono tabular-nums whitespace-nowrap", META_CLASSES[opt.metaTone || "neutral"])}>
              {opt.meta}
            </span>
          )}

          {!multiSelect && isSelected && (
            <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
          )}
        </div>
      </button>
    )
  }

  const resolvedTitle = mobileTitle || ariaLabel || placeholder || "Select Option"

  const menuContent = (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      aria-label={listboxAriaLabel || (ariaLabel ? `${ariaLabel} options` : "Dropdown options")}
      aria-multiselectable={multiSelect || undefined}
      data-placement={isMobileViewport ? "sheet" : menuPos.placement}
      data-density={density}
      data-variant={variant}
      onKeyDown={handleTriggerOrMenuKeyDown}
      style={
        isMobileViewport
          ? undefined
          : {
              position: "fixed",
              top: menuPos.top,
              bottom: menuPos.bottom,
              left: menuPos.left,
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
              zIndex: 9999,
            }
      }
      className={cn(
        isMobileViewport
          ? "fixed inset-x-0 bottom-0 z-[9999] max-h-[88vh] rounded-t-2xl bg-white border-t border-[#CBD5E1] shadow-2xl flex flex-col overflow-hidden"
          : "bg-white rounded-2xl border border-[#CBD5E1] shadow-2xl flex flex-col overflow-hidden",
        menuClassName
      )}
    >
      {/* Mobile Drag Handle & Header (< 768px) */}
      {isMobileViewport && (
        <div className="px-4 pt-2 pb-3 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-2.5" aria-hidden="true" />
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-extrabold text-[#172B4D] truncate">{resolvedTitle}</h4>
            <button
              type="button"
              aria-label={`Close ${resolvedTitle}`}
              onClick={() => {
                setOpenState(false)
                comboboxRef.current?.focus()
              }}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[#D9E0E8] bg-white text-[#52627A] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Sticky Search, Filter Chips & Multi-Select Toolbar */}
      {(resolvedSearchable || (filterChips && filterChips.length > 0) || multiSelect) && (
        <div className="p-2.5 border-b border-slate-200 bg-slate-50/75 space-y-2 shrink-0">
          {resolvedSearchable && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#66758A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setHighlightedIdx(0)
                }}
                aria-label={searchAriaLabel || (ariaLabel ? `Search ${ariaLabel}` : "Search options")}
                placeholder={searchPlaceholder || "Search..."}
                className="w-full min-h-[44px] md:min-h-[36px] pl-8 pr-8 py-1.5 text-xs border border-[#D9E0E8] rounded-xl bg-white focus:outline-none focus:border-[#2563EB]"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearch("")
                    setHighlightedIdx(0)
                    searchInputRef.current?.focus()
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#66758A] hover:text-[#172B4D] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {filterChips && filterChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter options">
              {filterChips.map((chip) => {
                const active = activeFilterId === chip.id
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onFilterChange?.(chip.id)}
                    className={cn(
                      "min-h-[36px] md:min-h-0 px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-colors border",
                      active
                        ? chip.activeTone === "dark"
                          ? "bg-[#172B4D] text-white border-[#172B4D]"
                          : "bg-[#2563EB] text-white border-[#2563EB]"
                        : "bg-white text-[#52627A] border-[#D9E0E8] hover:bg-slate-50"
                    )}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>
          )}

          {multiSelect && (
            <div className="flex items-center justify-between text-[11px] px-0.5">
              <button
                type="button"
                onClick={() =>
                  setDraftMultiValues(options.filter((o) => !o.disabled).map((o) => o.value))
                }
                className="font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setDraftMultiValues([])}
                className="font-semibold text-[#52627A] hover:text-rose-600 hover:underline cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      )}

      {/* Scrollable Options Body */}
      <div className="overflow-y-auto flex-1 p-2 space-y-2.5">
        {groupHeaders?.primary && (
          <div
            className={cn(
              "px-2 pt-0.5 text-[10px] font-extrabold uppercase tracking-wider",
              groupHeaders.primary.tone === "emerald" ? "text-emerald-700" : "text-[#66758A]"
            )}
          >
            {groupHeaders.primary.label}
          </div>
        )}

        {primaryOptions.length === 0 && secondaryOptions.length === 0 ? (
          <div className="px-3 py-4 text-center rounded-xl border border-dashed border-slate-200 text-xs text-[#66758A] space-y-2">
            <p>{emptyMessage}</p>
            {emptySecondaryFallbackAction && (
              <button
                type="button"
                onClick={emptySecondaryFallbackAction.onClick}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                {emptySecondaryFallbackAction.label}
              </button>
            )}
          </div>
        ) : primaryOptions.length === 0 && groupHeaders?.primary ? (
          <div className="px-3 py-3 text-center rounded-xl border border-dashed border-slate-200 text-xs text-[#66758A] space-y-1.5">
            <p>{emptyMessage}</p>
            {emptySecondaryFallbackAction && (
              <button
                type="button"
                onClick={emptySecondaryFallbackAction.onClick}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                {emptySecondaryFallbackAction.label}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1">{primaryOptions.map(renderOptionRow)}</div>
        )}

        {secondaryOptions.length > 0 && (
          <div className="space-y-1">
            {groupHeaders?.secondary && (
              <div
                className={cn(
                  "px-2 pt-1 text-[10px] font-extrabold uppercase tracking-wider",
                  groupHeaders.secondary.tone === "rose" ? "text-rose-700" : "text-[#66758A]"
                )}
              >
                {groupHeaders.secondary.label}
              </div>
            )}
            <div className="space-y-1">{secondaryOptions.map(renderOptionRow)}</div>
          </div>
        )}
      </div>

      {/* Sticky Footer (Multi-Select Apply OR Sticky CTA) */}
      {(multiSelect || footerAction) && (
        <div className="p-2.5 border-t border-slate-200 bg-slate-50/90 flex items-center justify-between gap-2 shrink-0">
          {multiSelect ? (
            <>
              <span className="text-[11px] font-semibold text-[#52627A] tabular-nums">
                {draftMultiValues.length} selected
              </span>
              <button
                type="button"
                onClick={handleApplyMulti}
                className="min-h-[38px] md:min-h-[32px] px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
              >
                Apply
              </button>
            </>
          ) : (
            footerAction && (
              <button
                type="button"
                onClick={() => {
                  if (footerAction.closeOnClick !== false) {
                    setOpenState(false)
                  }
                  footerAction.onClick()
                }}
                className="w-full min-h-[40px] md:min-h-[34px] px-3 py-1.5 rounded-xl bg-white hover:bg-blue-50 border border-blue-200 text-[#2563EB] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {footerAction.icon}
                <span>{footerAction.label}</span>
              </button>
            )
          )}
        </div>
      )}
    </div>
  )

  const visibleTags = multiSelect ? selectedMultiOptions.slice(0, maxVisibleTags) : []
  const hiddenTagCount = multiSelect ? Math.max(0, selectedMultiOptions.length - visibleTags.length) : 0

  return (
    <div ref={containerRef} className="relative min-w-0">
      {!hideTrigger && (
        <div
          className={cn(
            "w-full flex items-center gap-1 rounded-xl border bg-white text-xs transition-colors",
            density === "compact"
              ? "min-h-[34px] px-2.5 py-1"
              : "min-h-[38px] px-3 py-1.5",
            disabled
              ? "bg-slate-50 border-[#E2E8F0] opacity-60 cursor-not-allowed"
              : isOpen
                ? "border-[#2563EB] ring-2 ring-blue-100"
                : "border-[#D9E0E8] hover:border-blue-300",
            triggerClassName
          )}
        >
          {multiSelect && visibleTags.length > 0 && (
            <div className="flex items-center flex-wrap gap-1 py-0.5 shrink-0 max-w-[78%]">
              {visibleTags.map((opt) => (
                <span
                  key={opt.value}
                  className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[#2563EB] text-[11px] font-semibold max-w-[130px]"
                >
                  <span className="truncate">{opt.label}</span>
                  {!disabled && (
                    <button
                      type="button"
                      aria-label={`Remove ${opt.label}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onValuesChange?.(values.filter((v) => v !== opt.value))
                      }}
                      className="rounded-full hover:bg-blue-100 p-0.5 cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </span>
              ))}
              {hiddenTagCount > 0 && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[#52627A] text-[10px] font-bold">
                  +{hiddenTagCount} more
                </span>
              )}
            </div>
          )}

          <button
            ref={comboboxRef}
            id={triggerId}
            type="button"
            role="combobox"
            disabled={disabled}
            aria-expanded={isOpen}
            aria-haspopup="listbox"
            aria-controls={isOpen ? listboxId : undefined}
            aria-label={ariaLabel}
            data-testid={dataTestId}
            data-value={multiSelect ? values.join(",") : (value ?? "")}
            onClick={() => setOpenState(!isOpen)}
            onKeyDown={handleTriggerOrMenuKeyDown}
            className={cn(
              "flex-1 min-w-0 text-left flex items-center justify-between gap-2 focus:outline-none",
              disabled ? "cursor-not-allowed" : "cursor-pointer"
            )}
          >
            {multiSelect ? (
              <span className={cn("truncate", values.length > 0 ? "text-transparent select-none w-2" : "text-[#66758A]")}>
                {values.length > 0 ? "" : placeholder}
              </span>
            ) : selectedOption ? (
              <span className="flex items-center gap-1.5 min-w-0 flex-1">
                {variant === "rich" && selectedOption.imageUrl && (
                  <img
                    src={selectedOption.imageUrl}
                    alt={selectedOption.label}
                    className="w-5 h-5 rounded object-cover border border-[#E2E8F0] shrink-0"
                  />
                )}
                {selectedOption.icon && variant !== "rich" && (
                  <span className="shrink-0">{selectedOption.icon}</span>
                )}
                <span className="font-semibold text-[#172B4D] truncate">{selectedOption.label}</span>
                {selectedOption.badges && selectedOption.badges[0] && (
                  <span
                    className={cn(
                      "hidden sm:inline-flex px-1.5 py-0.5 rounded-full border text-[9px] font-bold uppercase shrink-0",
                      BADGE_CLASSES[selectedOption.badges[0].tone || "neutral"]
                    )}
                  >
                    {selectedOption.badges[0].label}
                  </span>
                )}
                {selectedOption.meta && (
                  <span className={cn("hidden sm:inline text-[10px] font-mono shrink-0", META_CLASSES[selectedOption.metaTone || "neutral"])}>
                    {selectedOption.meta}
                  </span>
                )}
              </span>
            ) : (
              <span className="text-[#66758A] truncate">{placeholder}</span>
            )}
          </button>

          {hasClearableSelection && (
            <button
              type="button"
              aria-label={ariaLabel ? `Clear ${ariaLabel}` : "Clear selection"}
              onMouseDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
              }}
              onClick={handleClearClick}
              className="min-h-[24px] min-w-[24px] md:min-h-[24px] inline-flex items-center justify-center rounded-md text-[#66758A] hover:text-[#172B4D] hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            disabled={disabled}
            onClick={() => setOpenState(!isOpen)}
            className={cn(
              "inline-flex items-center justify-center text-[#66758A] shrink-0",
              disabled ? "cursor-not-allowed" : "cursor-pointer"
            )}
          >
            <ChevronDown className={cn("w-4 h-4 transition-transform", isOpen && "rotate-180")} />
          </button>
        </div>
      )}

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            {isMobileViewport && (
              <div
                aria-hidden="true"
                data-testid="app-dropdown-backdrop"
                className="fixed inset-0 z-[9998] bg-slate-900/50 backdrop-blur-xs"
                onClick={() => {
                  setOpenState(false)
                  comboboxRef.current?.focus()
                }}
              />
            )}
            {menuContent}
          </>,
          document.body
        )}
    </div>
  )
}
