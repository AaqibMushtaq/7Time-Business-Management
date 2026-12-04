import { describe, it, expect, vi, beforeEach } from "vitest"
import { 
  getResellerPayments, 
  getResellerPaymentsByCustomer, 
  createResellerPayment,
  updateResellerPayment,
  deleteResellerPayment
} from "./resellerPayments"
import { supabase } from "@/lib/supabase"

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn()
  }
}))

describe("Reseller Payments Service", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("getResellerPayments queries all payments ordered by payment_date desc", async () => {
    const mockPayments = [
      { id: "p1", customer_id: "c1", payment_date: "2026-10-10", amount: 500, payment_method: "CASH" }
    ]

    const queryBuilder: any = {
      select: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: mockPayments, error: null })
    }

    ;(supabase.from as any).mockReturnValue(queryBuilder)

    const result = await getResellerPayments()
    expect(supabase.from).toHaveBeenCalledWith("reseller_payments")
    expect(queryBuilder.order).toHaveBeenCalledWith("payment_date", { ascending: false })
    expect(result).toEqual(mockPayments)
  })

  it("getResellerPaymentsByCustomer queries payments filtered by customer_id", async () => {
    const mockPayments = [
      { id: "p2", customer_id: "c-target", payment_date: "2026-10-11", amount: 1200, payment_method: "UPI" }
    ]

    const queryBuilder: any = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: mockPayments, error: null })
    }

    ;(supabase.from as any).mockReturnValue(queryBuilder)

    const result = await getResellerPaymentsByCustomer("c-target")
    expect(supabase.from).toHaveBeenCalledWith("reseller_payments")
    expect(queryBuilder.eq).toHaveBeenCalledWith("customer_id", "c-target")
    expect(queryBuilder.order).toHaveBeenCalledWith("payment_date", { ascending: false })
    expect(result).toEqual(mockPayments)
  })

  it("createResellerPayment inserts new payment record into reseller_payments", async () => {
    const paymentPayload = {
      customer_id: "c1",
      payment_date: "2026-10-11",
      amount: 750,
      payment_method: "BANK_TRANSFER",
      reference: "UTR-88219",
      notes: "Advance payment"
    }

    const savedPayment = {
      id: "p-new",
      ...paymentPayload,
      created_at: "2026-10-11T12:00:00Z"
    }

    const queryBuilder: any = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: savedPayment, error: null })
    }

    ;(supabase.from as any).mockReturnValue(queryBuilder)

    const result = await createResellerPayment(paymentPayload)
    expect(supabase.from).toHaveBeenCalledWith("reseller_payments")
    expect(queryBuilder.insert).toHaveBeenCalledWith([paymentPayload])
    expect(result).toEqual(savedPayment)
  })

  it("updateResellerPayment executes atomic RPC, normalizes 'null' creditId, merges duplicates, and avoids REST writes", async () => {
    const updatedPayment = {
      id: "p-1",
      workspace_id: "ws-1",
      customer_id: "c1",
      payment_date: "2026-10-12",
      amount: 1000,
      payment_method: "CASH",
      reference: null,
      notes: "Corrected note"
    }

    ;(supabase as any).rpc.mockResolvedValueOnce({ data: updatedPayment, error: null })

    const result = await updateResellerPayment(
      "p-1",
      { amount: 1000, reference: null, notes: " Corrected note ", workspace_id: "ws-hijack" as any },
      [
        { creditId: "null" as any, amount: 250, notes: "Opening balance" },
        { creditId: null, amount: 150, notes: "Additional opening balance" },
        { creditId: "cred-1", amount: 600, notes: "Credit settlement" }
      ]
    )

    expect(result).toEqual(updatedPayment)
    expect((supabase as any).rpc).toHaveBeenCalledWith(
      "update_reseller_payment_with_allocations",
      {
        p_payment_id: "p-1",
        p_amount: 1000,
        p_payment_date: null,
        p_payment_method: null,
        p_reference: null,
        p_notes: "Corrected note",
        p_clear_reference: true,
        p_clear_notes: false,
        p_replace_allocations: true,
        p_allocations: [
          {
            credit_id: null,
            amount: 400,
            notes: "Opening balance"
          },
          {
            credit_id: "cred-1",
            amount: 600,
            notes: "Credit settlement"
          }
        ]
      }
    )
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("updateResellerPayment rejects over-allocation before calling RPC or REST mutations", async () => {
    await expect(
      updateResellerPayment("p-1", { amount: 500 }, [{ creditId: "cred-1", amount: 700 }])
    ).rejects.toThrow("Total allocated amount exceeds settlement amount.")
    expect((supabase as any).rpc).not.toHaveBeenCalled()
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("updateResellerPayment propagates RPC cross-workspace and balance errors without REST fallback", async () => {
    ;(supabase as any).rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Cross-workspace allocation rejected" }
    })

    await expect(
      updateResellerPayment("p-1", { amount: 500 }, [{ creditId: "cred-other-ws", amount: 500 }])
    ).rejects.toThrow("Cross-workspace allocation rejected")
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("updateResellerPayment preserves existing allocations and metadata when omitted and throws if RPC returns null", async () => {
    ;(supabase as any).rpc.mockResolvedValueOnce({
      data: { id: "p-meta", amount: 750, notes: null },
      error: null
    })

    const res = await updateResellerPayment("p-meta", { payment_method: "UPI" })
    expect(res).toEqual({ id: "p-meta", amount: 750, notes: null })
    expect((supabase as any).rpc).toHaveBeenCalledWith(
      "update_reseller_payment_with_allocations",
      expect.objectContaining({
        p_payment_id: "p-meta",
        p_payment_method: "UPI",
        p_clear_reference: false,
        p_clear_notes: false,
        p_replace_allocations: false,
        p_allocations: []
      })
    )

    ;(supabase as any).rpc.mockResolvedValueOnce({ data: null, error: null })
    await expect(updateResellerPayment("p-meta", { amount: 750 })).rejects.toThrow(
      "Settlement update RPC returned no payment record."
    )
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("deleteResellerPayment deletes payment record atomically via delete_reseller_payment_safe RPC", async () => {
    ;(supabase as any).rpc.mockResolvedValueOnce({ data: null, error: null })

    await deleteResellerPayment("pay-del-1")
    expect((supabase as any).rpc).toHaveBeenCalledWith(
      "delete_reseller_payment_safe",
      { p_payment_id: "pay-del-1" }
    )
    expect(supabase.from).not.toHaveBeenCalled()

    ;(supabase as any).rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Access denied" }
    })
    await expect(deleteResellerPayment("pay-del-1")).rejects.toThrow("Access denied")
    expect(supabase.from).not.toHaveBeenCalled()
  })
})
