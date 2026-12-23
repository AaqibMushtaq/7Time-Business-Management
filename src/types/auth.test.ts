import { describe, expect, it } from "vitest"
import { isSalesCounterAccount } from "./auth"

describe("isSalesCounterAccount", () => {
  it("returns true only when shop_sales_counter is enabled and shop_management is not", () => {
    expect(
      isSalesCounterAccount({
        system_role: "USER",
        entitlements: [{ module_id: "shop_sales_counter", is_enabled: true }],
      })
    ).toBe(true)

    expect(
      isSalesCounterAccount({
        system_role: "USER",
        entitlements: [
          { module_id: "shop_sales_counter", is_enabled: true },
          { module_id: "shop_management", is_enabled: true },
        ],
      })
    ).toBe(false)

    expect(
      isSalesCounterAccount({
        system_role: "SUPER_ADMIN",
        entitlements: [{ module_id: "shop_sales_counter", is_enabled: true }],
      })
    ).toBe(false)

    expect(
      isSalesCounterAccount({
        system_role: "USER",
        entitlements: [{ module_id: "shop_sales_counter", is_enabled: false }],
      })
    ).toBe(false)
  })
})
