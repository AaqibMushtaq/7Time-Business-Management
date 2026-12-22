import { describe, expect, it, vi, beforeEach } from "vitest"
import {
  SHOP_SALES_VAULT_ALGO,
  SHOP_SALES_VAULT_ITERATIONS,
  createVaultConfig,
  deriveVaultPasswordHash,
  readVaultConfigFromUserMetadata,
  saveVaultConfigToSupabaseUser,
  timingSafeEqualHex,
  verifyAccountLoginPassword,
  verifyVaultPassword,
} from "./shopSalesVault"

const mockUpdateUser = vi.fn()
const mockSignInWithPassword = vi.fn()

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      updateUser: (...args: unknown[]) => mockUpdateUser(...args),
      signInWithPassword: (...args: unknown[]) => mockSignInWithPassword(...args),
    },
  },
}))

describe("shopSalesVault Web Crypto helper", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("creates a salted PBKDF2-SHA256 hash config without storing plain-text password", async () => {
    const cfg = await createVaultConfig("owner123")
    expect(cfg.algo).toBe(SHOP_SALES_VAULT_ALGO)
    expect(cfg.iterations).toBe(SHOP_SALES_VAULT_ITERATIONS)
    expect(cfg.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(cfg.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(cfg.hash).not.toContain("owner123")
    expect(cfg.salt).not.toContain("owner123")

    expect(await verifyVaultPassword("owner123", cfg)).toBe(true)
    expect(await verifyVaultPassword("wrong123", cfg)).toBe(false)
    expect(await verifyVaultPassword("", cfg)).toBe(false)
  })

  it("produces unique salts for the same password and rejects short passwords", async () => {
    const a = await createVaultConfig("secret99")
    const b = await createVaultConfig("secret99")
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
    await expect(createVaultConfig("12345")).rejects.toThrow(/at least 6 characters/i)
  })

  it("derives deterministic hashes for the same password and salt and compares safely", async () => {
    const salt = "0123456789abcdef0123456789abcdef"
    const h1 = await deriveVaultPasswordHash("pass123", salt, 1000)
    const h2 = await deriveVaultPasswordHash("pass123", salt, 1000)
    expect(timingSafeEqualHex(h1, h2)).toBe(true)
    expect(timingSafeEqualHex(h1, h1.slice(0, -1) + (h1.endsWith("0") ? "1" : "0"))).toBe(false)
    expect(timingSafeEqualHex(h1, "abcd")).toBe(false)
  })

  it("reads and persists only hash/salt metadata via supabase.auth.updateUser", async () => {
    mockUpdateUser.mockResolvedValue({ data: { user: {} }, error: null })
    const cfg = await createVaultConfig("vaultpass")
    await saveVaultConfigToSupabaseUser(cfg)

    expect(mockUpdateUser).toHaveBeenCalledWith({
      data: {
        shop_sales_vault_hash: cfg.hash,
        shop_sales_vault_salt: cfg.salt,
        shop_sales_vault_algo: SHOP_SALES_VAULT_ALGO,
        shop_sales_vault_iters: SHOP_SALES_VAULT_ITERATIONS,
      },
    })

    const parsed = readVaultConfigFromUserMetadata({
      shop_sales_vault_hash: cfg.hash,
      shop_sales_vault_salt: cfg.salt,
      shop_sales_vault_algo: cfg.algo,
      shop_sales_vault_iters: cfg.iterations,
    })
    expect(parsed).toEqual(cfg)
    expect(readVaultConfigFromUserMetadata({})).toBeNull()
    expect(readVaultConfigFromUserMetadata(null)).toBeNull()
  })

  it("verifies owner account login password via supabase.auth.signInWithPassword", async () => {
    mockSignInWithPassword.mockResolvedValueOnce({ data: { user: {} }, error: null })
    expect(await verifyAccountLoginPassword("owner@7time.in", "realpass")).toBe(true)
    expect(mockSignInWithPassword).toHaveBeenCalledWith({
      email: "owner@7time.in",
      password: "realpass",
    })

    mockSignInWithPassword.mockResolvedValueOnce({ data: {}, error: { message: "Invalid credentials" } })
    expect(await verifyAccountLoginPassword("owner@7time.in", "badpass")).toBe(false)
  })
})
