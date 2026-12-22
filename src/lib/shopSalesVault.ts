import { supabase } from "@/lib/supabase"

export const SHOP_SALES_VAULT_META_KEYS = {
  hash: "shop_sales_vault_hash",
  salt: "shop_sales_vault_salt",
  algo: "shop_sales_vault_algo",
  iterations: "shop_sales_vault_iters",
} as const

export const SHOP_SALES_VAULT_ALGO = "PBKDF2-SHA256"
export const SHOP_SALES_VAULT_ITERATIONS = 100_000
export const SHOP_SALES_VAULT_MIN_LENGTH = 6
export const SHOP_SALES_VAULT_MAX_ATTEMPTS = 5
export const SHOP_SALES_VAULT_LOCKOUT_MS = 30_000

export interface ShopSalesVaultConfig {
  hash: string
  salt: string
  algo: string
  iterations: number
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase()
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error("Invalid vault salt format.")
  }
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const left = a.trim().toLowerCase()
  const right = b.trim().toLowerCase()
  if (left.length !== right.length || left.length === 0) return false
  let diff = 0
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i)
  }
  return diff === 0
}

export function getRandomSaltHex(byteLength = 16): string {
  const buf = new Uint8Array(byteLength)
  globalThis.crypto.getRandomValues(buf)
  return bytesToHex(buf)
}

export async function deriveVaultPasswordHash(
  password: string,
  saltHex: string,
  iterations = SHOP_SALES_VAULT_ITERATIONS
): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error("Secure Web Crypto API is not available in this browser.")
  }
  const encoder = new TextEncoder()
  const keyMaterial = await subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  )
  const saltBytes = hexToBytes(saltHex)
  const derived = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  )
  return bytesToHex(new Uint8Array(derived))
}

export async function createVaultConfig(password: string): Promise<ShopSalesVaultConfig> {
  if (password.length < SHOP_SALES_VAULT_MIN_LENGTH) {
    throw new Error(`Password must be at least ${SHOP_SALES_VAULT_MIN_LENGTH} characters.`)
  }
  const salt = getRandomSaltHex(16)
  const hash = await deriveVaultPasswordHash(password, salt, SHOP_SALES_VAULT_ITERATIONS)
  return {
    hash,
    salt,
    algo: SHOP_SALES_VAULT_ALGO,
    iterations: SHOP_SALES_VAULT_ITERATIONS,
  }
}

export async function verifyVaultPassword(
  password: string,
  config: ShopSalesVaultConfig
): Promise<boolean> {
  if (!password || !config?.hash || !config?.salt) return false
  try {
    const iterations =
      Number.isFinite(config.iterations) && config.iterations > 0
        ? config.iterations
        : SHOP_SALES_VAULT_ITERATIONS
    const candidateHash = await deriveVaultPasswordHash(password, config.salt, iterations)
    return timingSafeEqualHex(candidateHash, config.hash)
  } catch {
    return false
  }
}

export function readVaultConfigFromUserMetadata(
  userMetadata: Record<string, unknown> | null | undefined
): ShopSalesVaultConfig | null {
  if (!userMetadata || typeof userMetadata !== "object") return null
  const hash = userMetadata[SHOP_SALES_VAULT_META_KEYS.hash]
  const salt = userMetadata[SHOP_SALES_VAULT_META_KEYS.salt]
  if (typeof hash !== "string" || !hash.trim() || typeof salt !== "string" || !salt.trim()) {
    return null
  }
  const algoRaw = userMetadata[SHOP_SALES_VAULT_META_KEYS.algo]
  const itersRaw = userMetadata[SHOP_SALES_VAULT_META_KEYS.iterations]
  const iterations =
    typeof itersRaw === "number" && Number.isFinite(itersRaw) && itersRaw > 0
      ? itersRaw
      : SHOP_SALES_VAULT_ITERATIONS
  return {
    hash: hash.trim(),
    salt: salt.trim(),
    algo: typeof algoRaw === "string" && algoRaw.trim() ? algoRaw.trim() : SHOP_SALES_VAULT_ALGO,
    iterations,
  }
}

/**
 * Persists ONLY the salted PBKDF2-SHA256 hash and salt to Supabase auth user_metadata.
 * Zero plain-text password storage and zero SQL schema migrations required.
 */
export async function saveVaultConfigToSupabaseUser(
  config: ShopSalesVaultConfig
): Promise<void> {
  const { error } = await supabase.auth.updateUser({
    data: {
      [SHOP_SALES_VAULT_META_KEYS.hash]: config.hash,
      [SHOP_SALES_VAULT_META_KEYS.salt]: config.salt,
      [SHOP_SALES_VAULT_META_KEYS.algo]: config.algo,
      [SHOP_SALES_VAULT_META_KEYS.iterations]: config.iterations,
    },
  })
  if (error) {
    throw new Error(error.message || "Failed to save vault password. Please try again.")
  }
}

/**
 * Re-authenticates the currently signed-in owner using their real Supabase account password.
 */
export async function verifyAccountLoginPassword(
  email: string,
  accountPassword: string
): Promise<boolean> {
  const cleanEmail = email.trim()
  if (!cleanEmail || !accountPassword) return false
  const { error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password: accountPassword,
  })
  return !error
}
