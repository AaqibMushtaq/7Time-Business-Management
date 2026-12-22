export type QuantityWeightUnit = "g" | "Kg"

export const MAX_DEFAULT_QUANTITY_DECIMALS = 6

export function sanitizeQuantityDecimal(raw: string, maxDecimals = MAX_DEFAULT_QUANTITY_DECIMALS): string {
  const cleaned = raw.replace(/[^0-9.]/g, "")
  if (!cleaned) return ""
  const firstDot = cleaned.indexOf(".")
  if (firstDot === -1) {
    return cleaned.length > 1 && cleaned.startsWith("0") ? cleaned.replace(/^0+/, "") || "0" : cleaned
  }
  const intPart = cleaned.slice(0, firstDot) || "0"
  const normInt = intPart.length > 1 && intPart.startsWith("0") ? intPart.replace(/^0+/, "") || "0" : intPart
  const decPart = cleaned.slice(firstDot + 1).replace(/\./g, "").slice(0, Math.max(0, maxDecimals))
  return `${normInt}.${decPart}`
}

export function normalizeQuantityOnBlur(raw: string, maxDecimals = MAX_DEFAULT_QUANTITY_DECIMALS): string {
  const sanitized = sanitizeQuantityDecimal(raw, maxDecimals)
  if (!sanitized) return ""
  if (sanitized.startsWith(".")) return `0${sanitized}`
  if (sanitized.endsWith(".")) return sanitized.slice(0, -1)
  return sanitized
}

export function formatExactQuantityDecimal(value: number, maxDecimals = MAX_DEFAULT_QUANTITY_DECIMALS): string {
  if (!Number.isFinite(value) || value < 0) return "0"
  const factor = Math.pow(10, maxDecimals)
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor
  if (Object.is(rounded, -0) || rounded === 0) return "0"
  return rounded.toFixed(maxDecimals).replace(/\.?0+$/, "")
}

export function convertWeightQuantityString(
  rawValue: string,
  fromUnit: QuantityWeightUnit,
  toUnit: QuantityWeightUnit,
  maxDecimals = MAX_DEFAULT_QUANTITY_DECIMALS
): string {
  if (fromUnit === toUnit) return rawValue
  const trimmed = rawValue.trim()
  if (!trimmed || trimmed === ".") return ""
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return ""
  const converted = fromUnit === "Kg" ? num * 1000 : num / 1000
  return formatExactQuantityDecimal(converted, maxDecimals)
}
