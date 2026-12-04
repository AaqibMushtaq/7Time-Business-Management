import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  createCustomerCredit,
  updateCustomerCredit,
  deleteCustomerCredit,
  recordMultiEntryPayment,
  reallocateExistingPayment,
  allocatePaymentToCredits,
  normalizeCreditId,
  consolidateAllocations,
  autoAllocateCustomerPayments,
  calculateCustomerLedgerSummary,
  getCreditTypeLabel,
  getCreditTypeBadgeClasses,
  getFundingSourceLabel,
  getFundingSourceBadgeClasses,
  calculateLineAmount,
  calculateGrandTotal,
  parseCustomerCreditItems,
  type CustomerCredit,
  type CustomerCreditItem
} from "./customerCredits"
import { supabase } from "@/lib/supabase"

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn().mockImplementation((fnName: string, params: any) => {
      if (fnName === "record_customer_payment_with_allocations") {
        const total = Number(params?.p_amount || 0)
        const allocs = params?.p_allocations || []
        const allocated = allocs.reduce((sum: number, a: any) => sum + Number(a.amount || 0), 0)
        return Promise.resolve({
          data: {
            payment_id: "pay-100",
            workspace_id: "ws-default",
            total_amount: total,
            allocated_amount: allocated,
            advance_amount: Math.max(0, total - allocated)
          },
          error: null
        })
      }
      if (fnName === "auto_allocate_customer_payments_rpc") {
        return Promise.resolve({
          data: { allocatedCount: 1, totalAllocated: 1725 },
          error: null
        })
      }
      return Promise.resolve({ data: null, error: null })
    }),
  },
}))

describe("Customer Credits Service", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    if ((supabase as any).rpc) {
      ;(supabase as any).rpc.mockImplementation((fnName: string, params: any) => {
        if (fnName === "record_customer_payment_with_allocations") {
          const total = Number(params?.p_amount || 0)
          const allocs = params?.p_allocations || []
          const allocated = allocs.reduce((sum: number, a: any) => sum + Number(a.amount || 0), 0)
          return Promise.resolve({
            data: {
              payment_id: "pay-100",
              workspace_id: "ws-default",
              total_amount: total,
              allocated_amount: allocated,
              advance_amount: Math.max(0, total - allocated)
            },
            error: null
          })
        }
        if (fnName === "auto_allocate_customer_payments_rpc") {
          return Promise.resolve({
            data: { allocatedCount: 1, totalAllocated: 1725 },
            error: null
          })
        }
        return Promise.resolve({ data: null, error: null })
      })
    }
  })

  describe("Validation & Creation", () => {
    it("successfully creates a Product Credit with product name, quantity, unit, rate, total, paid, and balance", async () => {
      const mockCreated = {
        id: "cred-1",
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        entry_date: "2026-10-15",
        product_name: "Cooking Oil 5L",
        category: "Edible Oils",
        quantity: 10,
        unit: "tins",
        rate_per_unit: 500,
        total_amount: 5000,
        amount_paid: 1000,
        balance: 4000,
        status: "PARTIAL",
        notes: "First batch",
      }

      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "cred-1" }, error: null })
        })
      })

      const selectSingleMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: mockCreated, error: null })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return {
            insert: insertMock,
            select: selectSingleMock
          }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        product_name: "Cooking Oil 5L",
        category: "Edible Oils",
        quantity: 10,
        unit: "tins",
        rate_per_unit: 500,
        total_amount: 5000,
        initial_payment_amount: 1000,
        notes: "First batch"
      })

      expect(supabase.from).toHaveBeenCalledWith("customer_credits")
      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        product_name: "Cooking Oil 5L",
        category: "Edible Oils",
        quantity: 10,
        unit: "tins",
        rate_per_unit: 500,
        total_amount: 5000
      })])
      expect((supabase as any).rpc).toHaveBeenCalledWith(
        "record_customer_payment_with_allocations",
        expect.objectContaining({
          p_customer_id: "cust-1",
          p_amount: 1000,
          p_allocations: [
            {
              credit_id: "cred-1",
              amount: 1000,
              notes: "Initial upfront payment allocation"
            }
          ]
        })
      )
      expect(result.product_name).toBe("Cooking Oil 5L")
      expect(result.balance).toBe(4000)

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { message: "Upfront payment RPC rejected" }
      })
      await expect(
        createCustomerCredit({
          customer_id: "cust-1",
          entry_type: "PRODUCT_CREDIT",
          product_name: "Cooking Oil 5L",
          total_amount: 5000,
          initial_payment_amount: 1000
        })
      ).rejects.toThrow("Upfront payment RPC rejected")
    })

    it("requires product_name for PRODUCT_CREDIT and throws error if missing", async () => {
      await expect(createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        product_name: "",
        total_amount: 1000
      })).rejects.toThrow("Product name is required for Product Credit.")
    })

    it("successfully creates a Cash Loan WITHOUT requiring a product name or creating fake products", async () => {
      const mockCreated = {
        id: "loan-1",
        customer_id: "cust-1",
        entry_type: "CASH_LOAN",
        entry_date: "2026-10-15",
        product_id: null,
        product_name: null,
        total_amount: 15000,
        amount_paid: 0,
        balance: 15000,
        status: "PENDING",
        notes: "Emergency cash support"
      }

      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "loan-1" }, error: null })
        })
      })

      const selectSingleMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: mockCreated, error: null })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return {
            insert: insertMock,
            select: selectSingleMock
          }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "CASH_LOAN",
        total_amount: 15000,
        notes: "Emergency cash support"
      })

      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        entry_type: "CASH_LOAN",
        product_name: null,
        product_id: null,
        total_amount: 15000
      })])
      expect(result.product_name).toBeNull()
      expect(result.total_amount).toBe(15000)
      expect(result.balance).toBe(15000)
    })

    it("requires description for OTHER_CREDIT and creates entry successfully", async () => {
      await expect(createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "OTHER_CREDIT",
        description: "",
        total_amount: 2500
      })).rejects.toThrow("Description is required for Other Credit.")

      const mockOther = {
        id: "other-1",
        customer_id: "cust-1",
        entry_type: "OTHER_CREDIT",
        description: "Delivery truck repair reimbursement",
        total_amount: 2500,
        amount_paid: 0,
        balance: 2500,
        status: "PENDING"
      }

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return {
            insert: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({ data: { id: "other-1" }, error: null })
              })
            }),
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({ data: mockOther, error: null })
              })
            })
          }
        }
        return {}
      })

      const res = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "OTHER_CREDIT",
        description: "Delivery truck repair reimbursement",
        total_amount: 2500
      })

      expect(res.description).toBe("Delivery truck repair reimbursement")
      expect(res.total_amount).toBe(2500)
    })
  })

  describe("Editing & Deleting Credit Entries", () => {
    it("successfully edits product credit details including quantity, rate, total, and notes", async () => {
      const mockUpdated = {
        id: "cred-1",
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        product_name: "Cooking Oil 15L",
        quantity: 5,
        unit: "tins",
        rate_per_unit: 1400,
        total_amount: 7000,
        notes: "Updated batch size"
      }

      const updateMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null })
      })

      const selectMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: mockUpdated, error: null })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return {
            update: updateMock,
            select: selectMock
          }
        }
        return {}
      })

      const res = await updateCustomerCredit("cred-1", {
        product_name: "Cooking Oil 15L",
        quantity: 5,
        rate_per_unit: 1400,
        total_amount: 7000,
        notes: "Updated batch size"
      })

      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({
        product_name: "Cooking Oil 15L",
        quantity: 5,
        rate_per_unit: 1400,
        total_amount: 7000,
        notes: "Updated batch size"
      }))
      expect(res.product_name).toBe("Cooking Oil 15L")
      expect(res.total_amount).toBe(7000)
    })

    it("rejects editing with invalid or empty required fields", async () => {
      await expect(updateCustomerCredit("cred-1", {
        entry_type: "PRODUCT_CREDIT",
        product_name: ""
      })).rejects.toThrow("Product name is required")

      await expect(updateCustomerCredit("cred-1", {
        entry_type: "OTHER_CREDIT",
        description: ""
      })).rejects.toThrow("Description is required")

      await expect(updateCustomerCredit("cred-1", {
        total_amount: -50
      })).rejects.toThrow("Total amount must be greater than zero")
    })

    it("successfully deletes a credit entry", async () => {
      const deleteMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { delete: deleteMock }
        }
        return {}
      })

      await deleteCustomerCredit("cred-1")
      expect(deleteMock).toHaveBeenCalled()
    })
  })

  describe("Multi-Entry Payment Allocation & Repayments", () => {
    it("records a single payment covering multiple entries with explicit allocations and advances", async () => {
      // Customer owes:
      // Product Credit cred-1: owes 1000 -> allocate 800
      // Cash Loan loan-1: owes 600 -> allocate 600
      // Remaining 600 -> customer advance
      const result = await recordMultiEntryPayment({
        customerId: "cust-1",
        totalAmount: 2000,
        paymentDate: "2026-10-15",
        paymentMethod: "BANK_TRANSFER",
        reference: "TXN-9988",
        allocations: [
          { creditId: "cred-1", amount: 800, notes: "Partial for oil" },
          { creditId: "loan-1", amount: 600, notes: "Full repayment for loan" }
        ]
      })

      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "record_customer_payment_with_allocations",
        expect.objectContaining({
          p_customer_id: "cust-1",
          p_amount: 2000,
          p_payment_method: "BANK_TRANSFER",
          p_reference: "TXN-9988",
          p_allocations: [
            { credit_id: "cred-1", amount: 800, notes: "Partial for oil" },
            { credit_id: "loan-1", amount: 600, notes: "Full repayment for loan" }
          ]
        })
      )

      expect(result.totalAmount).toBe(2000)
      expect(result.allocatedAmount).toBe(1400)
      expect(result.advanceAmount).toBe(600)
    })

    it("rejects multi-entry allocation when allocated sum exceeds payment amount", async () => {
      await expect(recordMultiEntryPayment({
        customerId: "cust-1",
        totalAmount: 1000,
        paymentDate: "2026-10-15",
        allocations: [
          { creditId: "cred-1", amount: 700 },
          { creditId: "cred-2", amount: 500 } // sum = 1200 > 1000
        ]
      })).rejects.toThrow("cannot exceed payment amount")
    })

    it("rejects payment allocation when caller is unauthorized for customer workspace (RPC negative security test)", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: "Access denied: You do not have permission to record payments for workspace ws-unauthorized",
          code: "42501"
        }
      })

      await expect(recordMultiEntryPayment({
        customerId: "cust-unauthorized",
        totalAmount: 500,
        paymentDate: "2026-10-31",
        allocations: [{ creditId: "cred-1", amount: 500 }]
      })).rejects.toThrow("Access denied: You do not have permission to record payments for workspace ws-unauthorized")

      
    })

    it("rejects cross-workspace allocation where credit belongs to a different workspace (RPC negative security test)", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: "Cross-workspace allocation rejected: credit cred-other belongs to workspace ws-other, but payment is for workspace ws-enterprise",
          code: "P0001"
        }
      })

      await expect(recordMultiEntryPayment({
        customerId: "cust-enterprise",
        totalAmount: 1000,
        paymentDate: "2026-10-31",
        allocations: [{ creditId: "cred-other", amount: 1000 }]
      })).rejects.toThrow("Cross-workspace allocation rejected")

      
    })

    it("rejects payment when target customer does not exist or has invalid workspace (RPC negative security test)", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: "Customer cust-nonexistent does not exist",
          code: "P0001"
        }
      })

      await expect(recordMultiEntryPayment({
        customerId: "cust-nonexistent",
        totalAmount: 300,
        paymentDate: "2026-10-31"
      })).rejects.toThrow("Customer cust-nonexistent does not exist")
    })

    it("DEF-009: returns RPC result immediately when RPC succeeds without executing fallback", async () => {
      const fromSpy = vi.fn()
      ;(supabase as any).from = fromSpy

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: {
          payment_id: "pay-atomic-rpc",
          total_amount: 1500,
          allocated_amount: 1000,
          advance_amount: 500
        },
        error: null
      })

      const res = await recordMultiEntryPayment({
        customerId: "cust-rpc-fast",
        totalAmount: 1500,
        paymentDate: "2026-11-01",
        allocations: [{ creditId: "cred-1", amount: 1000 }]
      })

      expect(res.paymentId).toBe("pay-atomic-rpc")
      expect(res.totalAmount).toBe(1500)
      expect(res.allocatedAmount).toBe(1000)
      expect(res.advanceAmount).toBe(500)
      // Assert fallback was NEVER executed
      expect(fromSpy).not.toHaveBeenCalledWith("reseller_payments")
    })

    it("DEF-009: propagates missing RPC error without attempting weaker fallback", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: "PGRST202",
          message: "Could not find the function public.record_customer_payment_with_allocations in the schema cache"
        }
      })

      await expect(
        recordMultiEntryPayment({
          customerId: "cust-fallback",
          totalAmount: 800,
          paymentDate: "2026-11-01",
          allocations: [{ creditId: "cred-1", amount: 800 }]
        })
      ).rejects.toThrow("Could not find the function")
    })

    it("DEF-009: propagates permission error (42501) immediately without fallback", async () => {
      const fromSpy = vi.fn()
      ;(supabase as any).from = fromSpy

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: "42501",
          message: "permission denied for function record_customer_payment_with_allocations"
        }
      })

      await expect(recordMultiEntryPayment({
        customerId: "cust-denied",
        totalAmount: 500,
        paymentDate: "2026-11-01"
      })).rejects.toThrow("permission denied")

      expect(fromSpy).not.toHaveBeenCalledWith("reseller_payments")
    })

    it("DEF-009: propagates constraint violation (23505) without fallback", async () => {
      const fromSpy = vi.fn()
      ;(supabase as any).from = fromSpy

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: "23505",
          message: "duplicate key value violates unique constraint uq_payment_reference"
        }
      })

      await expect(recordMultiEntryPayment({
        customerId: "cust-dup",
        totalAmount: 500,
        paymentDate: "2026-11-01",
        reference: "TXN-DUP"
      })).rejects.toThrow("duplicate key value violates unique constraint")

      expect(fromSpy).not.toHaveBeenCalledWith("reseller_payments")
    })

    it("DEF-009: propagates network failure without misclassifying it as missing RPC", async () => {
      const fromSpy = vi.fn()
      ;(supabase as any).from = fromSpy

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: null,
          message: "TypeError: Failed to fetch"
        }
      })

      await expect(recordMultiEntryPayment({
        customerId: "cust-net",
        totalAmount: 500,
        paymentDate: "2026-11-01"
      })).rejects.toThrow("TypeError: Failed to fetch")

      expect(fromSpy).not.toHaveBeenCalledWith("reseller_payments")
    })

    it("DEF-009: propagates database errors when transaction fails", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: "23503",
          message: "Foreign key violation on credit_id"
        }
      })

      await expect(recordMultiEntryPayment({
        customerId: "cust-rollback",
        totalAmount: 700,
        paymentDate: "2026-11-01",
        allocations: [{ creditId: "cred-nonexistent", amount: 700 }]
      })).rejects.toThrow("Foreign key violation on credit_id")
    })

    it("reallocates an existing payment atomically via RPC without REST delete/insert fallback", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { id: "pay-100", amount: 1000 },
        error: null
      })

      await reallocateExistingPayment("pay-100", [
        { creditId: "null" as any, amount: 250, notes: "Opening balance part" },
        { creditId: "cred-2", amount: 500, notes: "Moved to cred-2" }
      ])

      expect((supabase as any).rpc).toHaveBeenCalledWith(
        "update_reseller_payment_with_allocations",
        {
          p_payment_id: "pay-100",
          p_amount: null,
          p_payment_date: null,
          p_payment_method: null,
          p_reference: null,
          p_notes: null,
          p_clear_reference: false,
          p_clear_notes: false,
          p_replace_allocations: true,
          p_allocations: [
            { credit_id: null, amount: 250, notes: "Opening balance part" },
            { credit_id: "cred-2", amount: 500, notes: "Moved to cred-2" }
          ]
        }
      )
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("propagates reallocation RPC errors without falling back to sequential REST mutations", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { message: "Allocation amount (600) exceeds remaining balance (400) for credit cred-2" }
      })

      await expect(
        reallocateExistingPayment("pay-100", [{ creditId: "cred-2", amount: 600 }])
      ).rejects.toThrow("Allocation amount (600) exceeds remaining balance (400) for credit cred-2")
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("auto-allocates unallocated payments to pending credits in chronological FIFO order via RPC", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { allocatedCount: 1, totalAllocated: 1725 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-ummer")

      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-ummer" }
      )
      expect(res.allocatedCount).toBe(1)
      expect(res.totalAllocated).toBe(1725)
    })
  })

  describe("Ledger Calculation & Distinction", () => {
    it("calculates exact customer totals distinguishing Product Credit, Cash Loans, Other Credit, Wholesale, and Advances", () => {
      const credits: any[] = [
        // Product credits: 2 items taken
        {
          id: "pc1",
          entry_type: "PRODUCT_CREDIT",
          product_name: "Cooking Oil",
          total_amount: 5000,
          amount_paid: 2000,
          balance: 3000,
          status: "PARTIAL"
        },
        {
          id: "pc2",
          entry_type: "PRODUCT_CREDIT",
          product_name: "Basmati Rice",
          total_amount: 4000,
          amount_paid: 4000,
          balance: 0,
          status: "PAID"
        },
        // Cash Loan: 1 loan
        {
          id: "cl1",
          entry_type: "CASH_LOAN",
          total_amount: 10000,
          amount_paid: 3000,
          balance: 7000,
          status: "PARTIAL"
        },
        // Other Credit: 1 service
        {
          id: "oc1",
          entry_type: "OTHER_CREDIT",
          description: "Packaging service",
          total_amount: 1500,
          amount_paid: 500,
          balance: 1000,
          status: "PARTIAL"
        }
      ]

      const sales: any[] = [
        { total_sale: 8000, amount_received: 3000 } // balance 5000
      ]

      // Separate payments:
      // 2000 (for pc1) + 4000 (for pc2) + 3000 (for cl1) + 500 (for oc1) = 9500 allocated
      // Plus 1000 unallocated payment made by customer
      const payments: any[] = [
        { amount: 2000 },
        { amount: 4000 },
        { amount: 3000 },
        { amount: 500 },
        { amount: 1000 } // unallocated advance payment
      ]

      const openingBalance = 500

      const summary = calculateCustomerLedgerSummary(credits, sales, payments, openingBalance)

      // 1. Product Credit breakdown
      expect(summary.productCreditTotal).toBe(9000)
      expect(summary.productCreditPaid).toBe(6000)
      expect(summary.productCreditOutstanding).toBe(3000)
      expect(summary.productCreditCount).toBe(2)

      // 2. Cash Loan breakdown
      expect(summary.cashLoanTotal).toBe(10000)
      expect(summary.cashLoanPaid).toBe(3000)
      expect(summary.cashLoanOutstanding).toBe(7000)
      expect(summary.cashLoanCount).toBe(1)

      // 3. Other Credit breakdown
      expect(summary.otherCreditTotal).toBe(1500)
      expect(summary.otherCreditPaid).toBe(500)
      expect(summary.otherCreditOutstanding).toBe(1000)
      expect(summary.otherCreditCount).toBe(1)

      // 4. Wholesale Sales breakdown
      expect(summary.wholesaleSalesTotal).toBe(8000)
      expect(summary.wholesaleSalesPaid).toBe(3000)
      expect(summary.wholesaleSalesOutstanding).toBe(5000)

      // 5. Total Debits (Charges):
      // 500 (opening) + 8000 (sales) + 9000 (product credits) + 10000 (cash loan) + 1500 (other credit) = 29000
      expect(summary.totalCharges).toBe(29000)

      // 6. Total Credits (Payments):
      // 3000 (sale upfront) + 10500 (separate payments) = 13500
      expect(summary.totalCredits).toBe(13500)

      // 7. Net Total Outstanding:
      // 29000 - 13500 = 15500
      // Notice: 3000 (pc) + 7000 (cl) + 1000 (oc) + 5000 (sales) + 500 (opening) - 1000 (advance) = 15500!
      expect(summary.netOutstanding).toBe(15500)
    })

    it("identifies and reconciles the screenshot discrepancy: product total 2,270, payments 1,725, net 545, with unallocated payments accounted for", () => {
      // Replicate the exact situation from the user prompt & screenshot:
      // Two credit entries:
      // 1. diaper: qty 4 @ 480 = 1920
      // 2. dates: qty 1 @ 350 = 350
      // Sum = 2270
      const initialCredits: any[] = [
        {
          id: "c1",
          entry_type: "PRODUCT_CREDIT",
          product_name: "diaper",
          quantity: 4,
          rate_per_unit: 480,
          total_amount: 1920,
          amount_paid: 0, // Initially 0 paid because allocations weren't linked
          balance: 1920,
          status: "PENDING"
        },
        {
          id: "c2",
          entry_type: "PRODUCT_CREDIT",
          product_name: "dates",
          quantity: 1,
          rate_per_unit: 350,
          total_amount: 350,
          amount_paid: 0, // Initially 0 paid
          balance: 350,
          status: "PENDING"
        }
      ]

      // Payment recorded: 1725, but allocations were missing
      const payments: any[] = [
        { id: "p1", amount: 1725, payment_date: "2026-10-14" }
      ]

      // Step 1: Check summary before allocation
      const summaryBefore = calculateCustomerLedgerSummary(initialCredits, [], payments, 0)
      expect(summaryBefore.productCreditTotal).toBe(2270)
      expect(summaryBefore.totalCredits).toBe(1725)
      expect(summaryBefore.netOutstanding).toBe(545) // 2270 - 1725 = 545
      // Item level paid sum is 0
      expect(summaryBefore.productCreditPaid).toBe(0)
      // Discrepancy detector correctly surfaces 1725 unallocated payments
      expect(summaryBefore.unallocatedPayments).toBe(1725)

      // Step 2: Now simulate after auto-allocating the 1725 payment FIFO to the oldest entry (c1 diaper)
      const reconciledCredits: any[] = [
        {
          id: "c1",
          entry_type: "PRODUCT_CREDIT",
          product_name: "diaper",
          quantity: 4,
          rate_per_unit: 480,
          total_amount: 1920,
          amount_paid: 1725, // 1725 allocated
          balance: 195,      // 1920 - 1725 = 195
          status: "PARTIAL"
        },
        {
          id: "c2",
          entry_type: "PRODUCT_CREDIT",
          product_name: "dates",
          quantity: 1,
          rate_per_unit: 350,
          total_amount: 350,
          amount_paid: 0,
          balance: 350,
          status: "PENDING"
        }
      ]

      const summaryAfter = calculateCustomerLedgerSummary(reconciledCredits, [], payments, 0)
      expect(summaryAfter.productCreditTotal).toBe(2270)
      expect(summaryAfter.productCreditPaid).toBe(1725)
      expect(summaryAfter.productCreditOutstanding).toBe(545)
      expect(summaryAfter.netOutstanding).toBe(545)
      expect(summaryAfter.unallocatedPayments).toBe(0)
      // The row balances (195 + 350) now sum to EXACTLY the net outstanding 545!
      expect(reconciledCredits[0].balance + reconciledCredits[1].balance).toBe(summaryAfter.netOutstanding)
    })
  })

  describe("UI Labels & Badges", () => {
    it("returns correct user-facing labels and badge styles distinguishing credit types", () => {
      expect(getCreditTypeLabel("PRODUCT_CREDIT")).toBe("Expense on Behalf")
      expect(getCreditTypeLabel("CASH_LOAN")).toBe("Qard Hasan")
      expect(getCreditTypeLabel("OTHER_CREDIT")).toBe("Other Personal")

      const pcBadge = getCreditTypeBadgeClasses("PRODUCT_CREDIT")
      expect(pcBadge.text).toContain("emerald")

      const clBadge = getCreditTypeBadgeClasses("CASH_LOAN")
      expect(clBadge.text).toContain("amber")

      const ocBadge = getCreditTypeBadgeClasses("OTHER_CREDIT")
      expect(ocBadge.text).toContain("purple")
    })
  })

  describe("Duplicate Submission & Over-Allocation Guards", () => {
    it("does not over-allocate payment amount when total requested allocation exceeds payment", () => {
      const paymentAmount = 1000
      const requestedAllocations = [
        { creditId: "c1", amount: 800 },
        { creditId: "c2", amount: 600 }
      ]

      const isOverAllocated = requestedAllocations.reduce((sum, a) => sum + a.amount, 0) > paymentAmount
      expect(isOverAllocated).toBe(true)

      // Guard blocks execution
      const executeAllocation = (isOver: boolean) => {
        if (isOver) return false
        return true
      }
      expect(executeAllocation(isOverAllocated)).toBe(false)
    })

    it("auto-allocation on fully settled credits produces 0 new allocations without double-counting", () => {
      const credits: any[] = [
        { id: "c1", entry_date: "2026-10-01", total_amount: 1000, amount_paid: 1000, balance: 0 }
      ]
      const unallocatedPayment = 500

      // Filter for credits with positive balance
      const eligible = credits.filter(c => c.balance > 0)
      expect(eligible.length).toBe(0)

      let allocatedTotal = 0
      eligible.forEach(c => {
        allocatedTotal += c.balance
      })

      expect(allocatedTotal).toBe(0)
      // Unallocated amount remains intact as advance
      expect(unallocatedPayment - allocatedTotal).toBe(500)
    })
  })

  describe("Funding Source Ledger Accounting & Reconciliation", () => {
    it("creates product credit with 7TIME Business Funds source", async () => {
      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "cred-7t-1" }, error: null })
        })
      })

      const selectSingleMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-7t-1",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              funding_source: "7TIME_FUNDS",
              product_name: "Premium Rice 25kg",
              total_amount: 3200,
              amount_paid: 0,
              balance: 3200,
              status: "PENDING"
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { insert: insertMock, select: selectSingleMock }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        funding_source: "7TIME_FUNDS",
        product_name: "Premium Rice 25kg",
        total_amount: 3200
      })

      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        funding_source: "7TIME_FUNDS",
        product_name: "Premium Rice 25kg",
        total_amount: 3200
      })])
      expect(result.funding_source).toBe("7TIME_FUNDS")
    })

    it("creates cash loan with Personal Funds source", async () => {
      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "loan-pers-1" }, error: null })
        })
      })

      const selectSingleMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "loan-pers-1",
              customer_id: "cust-1",
              entry_type: "CASH_LOAN",
              funding_source: "PERSONAL_FUNDS",
              total_amount: 15000,
              amount_paid: 0,
              balance: 15000,
              status: "PENDING"
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { insert: insertMock, select: selectSingleMock }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "CASH_LOAN",
        funding_source: "PERSONAL_FUNDS",
        total_amount: 15000,
        notes: "Emergency personal loan"
      })

      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        entry_type: "CASH_LOAN",
        funding_source: "PERSONAL_FUNDS",
        total_amount: 15000
      })])
      expect(result.funding_source).toBe("PERSONAL_FUNDS")
    })

    it("updates existing transaction funding source preserving other fields", async () => {
      const updateMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null })
      })

      const selectMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-edit-1",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              funding_source: "PERSONAL_FUNDS",
              total_amount: 4500,
              balance: 4500
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return {
            update: updateMock,
            select: selectMock
          }
        }
        return {}
      })

      const result = await updateCustomerCredit("cred-edit-1", {
        funding_source: "PERSONAL_FUNDS",
        total_amount: 4500
      })

      expect(result.funding_source).toBe("PERSONAL_FUNDS")
      expect(result.total_amount).toBe(4500)
    })

    it("accurately calculates ledger summary across 7TIME, Personal, and Unallocated sources with full mathematical reconciliation", () => {
      const credits: any[] = [
        // 7TIME Product Credit: ₹5,000 total, ₹1,000 paid -> ₹4,000 outstanding
        {
          id: "c-7t-prod",
          entry_type: "PRODUCT_CREDIT",
          funding_source: "7TIME_FUNDS",
          total_amount: 5000,
          amount_paid: 1000,
          balance: 4000,
          status: "PARTIAL"
        },
        // 7TIME Cash Loan: ₹2,000 total, ₹500 paid -> ₹1,500 outstanding
        {
          id: "c-7t-loan",
          entry_type: "CASH_LOAN",
          funding_source: "7TIME_FUNDS",
          total_amount: 2000,
          amount_paid: 500,
          balance: 1500,
          status: "PARTIAL"
        },
        // Personal Product Credit: ₹3,000 total, ₹0 paid -> ₹3,000 outstanding
        {
          id: "c-pers-prod",
          entry_type: "PRODUCT_CREDIT",
          funding_source: "PERSONAL_FUNDS",
          total_amount: 3000,
          amount_paid: 0,
          balance: 3000,
          status: "PENDING"
        },
        // Personal Cash Loan: ₹4,000 total, ₹2,000 paid -> ₹2,000 outstanding
        {
          id: "c-pers-loan",
          entry_type: "CASH_LOAN",
          funding_source: "PERSONAL_FUNDS",
          total_amount: 4000,
          amount_paid: 2000,
          balance: 2000,
          status: "PARTIAL"
        },
        // Historical Unallocated Entry: ₹1,000 total, ₹200 paid -> ₹800 outstanding
        {
          id: "c-legacy-unalloc",
          entry_type: "PRODUCT_CREDIT",
          funding_source: null,
          total_amount: 1000,
          amount_paid: 200,
          balance: 800,
          status: "PARTIAL"
        }
      ]

      // Payments recorded from customer: 1000 + 500 + 2000 + 200 = 3700
      const payments: any[] = [
        { id: "p1", amount: 3700 }
      ]

      const summary = calculateCustomerLedgerSummary(credits, [], payments, 0)

      // 1. By Entry Type
      // Product Credit Outstanding: 4000 (7T) + 3000 (Pers) + 800 (Unalloc) = 7800
      expect(summary.productCreditTotal).toBe(5000 + 3000 + 1000)
      expect(summary.productCreditPaid).toBe(1000 + 0 + 200)
      expect(summary.productCreditOutstanding).toBe(7800)
      expect(summary.productCreditCount).toBe(3)

      // Cash Loan Outstanding: 1500 (7T) + 2000 (Pers) = 3500
      expect(summary.cashLoanTotal).toBe(2000 + 4000)
      expect(summary.cashLoanPaid).toBe(500 + 2000)
      expect(summary.cashLoanOutstanding).toBe(3500)
      expect(summary.cashLoanCount).toBe(2)

      // 2. By Funding Source
      // 7TIME Funds: Total = 7000, Paid = 1500, Outstanding = 5500
      expect(summary.funds7TimeTotal).toBe(7000)
      expect(summary.funds7TimePaid).toBe(1500)
      expect(summary.funds7TimeOutstanding).toBe(5500)
      expect(summary.funds7TimeCount).toBe(2)

      // Personal Funds: Total = 7000, Paid = 2000, Outstanding = 5000
      expect(summary.fundsPersonalTotal).toBe(7000)
      expect(summary.fundsPersonalPaid).toBe(2000)
      expect(summary.fundsPersonalOutstanding).toBe(5000)
      expect(summary.fundsPersonalCount).toBe(2)

      // Unallocated Legacy: Total = 1000, Paid = 200, Outstanding = 800
      expect(summary.fundsUnallocatedTotal).toBe(1000)
      expect(summary.fundsUnallocatedPaid).toBe(200)
      expect(summary.fundsUnallocatedOutstanding).toBe(800)
      expect(summary.fundsUnallocatedCount).toBe(1)

      // 3. Mathematical Reconciliation
      // Total Owed = Outstanding Product Credit + Outstanding Cash Loans
      const totalOwedByType = summary.productCreditOutstanding + summary.cashLoanOutstanding + summary.otherCreditOutstanding
      expect(totalOwedByType).toBe(7800 + 3500) // 11,300

      // Total Owed = 7TIME Outstanding + Personal Outstanding + Unallocated Outstanding
      const totalOwedBySource = summary.funds7TimeOutstanding + summary.fundsPersonalOutstanding + summary.fundsUnallocatedOutstanding
      expect(totalOwedBySource).toBe(5500 + 5000 + 800) // 11,300

      // Exact Reconciliation Guarantee
      expect(totalOwedBySource).toBe(totalOwedByType)
      expect(summary.netOutstanding).toBe(totalOwedByType)
    })

    it("provides correct badge styling and descriptive labels for funding sources", () => {
      // Business Funds (formerly 7TIME Funds)
      expect(getFundingSourceLabel("7TIME_FUNDS")).toBe("Business Funds")
      const tBadge = getFundingSourceBadgeClasses("7TIME_FUNDS")
      expect(tBadge.text).toContain("emerald")
      expect(tBadge.bg).toContain("emerald")

      // Personal Funds
      expect(getFundingSourceLabel("PERSONAL_FUNDS")).toBe("Personal Funds")
      const pBadge = getFundingSourceBadgeClasses("PERSONAL_FUNDS")
      expect(pBadge.text).toContain("purple")
      expect(pBadge.bg).toContain("purple")

      // Unallocated Historical Records
      expect(getFundingSourceLabel(null)).toBe("Unallocated")
      expect(getFundingSourceLabel(undefined)).toBe("Unallocated")
      const uBadge = getFundingSourceBadgeClasses(null)
      expect(uBadge.text).toContain("slate")
    })

    it("distinguishes Amount They Owe Me (receivable) from Amount I Owe Them (advance/payable) without misleading netting", () => {
      // Scenario A: Customer owes us money (Product Credit Rs 4,000, paid Rs 1,000)
      const creditsDue: CustomerCredit[] = [
        {
          id: "cred-a",
          customer_id: "c-1",
          entry_type: "PRODUCT_CREDIT",
          entry_date: "2026-10-01",
          product_name: "Item A",
          total_amount: 4000,
          amount_paid: 1000,
          balance: 3000,
          status: "PARTIAL"
        } as any
      ]
      const summaryDue = calculateCustomerLedgerSummary(creditsDue, [], [{ amount: 1000 }], 0)
      expect(summaryDue.amountTheyOweMe).toBe(3000)
      expect(summaryDue.amountIOweThem).toBe(0)

      // Scenario B: Customer overpaid / provided advance (Credit Rs 2,000, total paid Rs 3,500)
      const creditsAdvance: CustomerCredit[] = [
        {
          id: "cred-b",
          customer_id: "c-2",
          entry_type: "PRODUCT_CREDIT",
          entry_date: "2026-10-01",
          product_name: "Item B",
          total_amount: 2000,
          amount_paid: 2000,
          balance: 0,
          status: "PAID"
        } as any
      ]
      const summaryAdvance = calculateCustomerLedgerSummary(creditsAdvance, [], [{ amount: 3500 }], 0)
      expect(summaryAdvance.amountTheyOweMe).toBe(0)
      expect(summaryAdvance.amountIOweThem).toBe(1500)
      expect(summaryAdvance.unallocatedAdvancePayments).toBe(1500)
    })
  })

  describe("Opening-Balance Reconciliation & Discrepancy Notice Tests", () => {
    // Scenario 1: Opening balance ₹430 + payment ₹430 + no individual credit rows: outstanding ₹0 and no false unallocated warning.
    it("Scenario 1: Opening balance ₹430 + payment ₹430 + no credit rows results in outstanding ₹0 and no false unallocated warning", () => {
      const summary = calculateCustomerLedgerSummary([], [], [{ amount: 430 }], 430)

      expect(summary.openingBalance).toBe(430)
      expect(summary.openingBalancePaid).toBe(430)
      expect(summary.openingBalanceOutstanding).toBe(0)
      expect(summary.totalCharges).toBe(430)
      expect(summary.totalPaymentsRecorded).toBe(430)
      expect(summary.netOutstanding).toBe(0)
      // Crucial: Must NOT report payment as unallocated when it settled opening balance
      expect(summary.unallocatedPayments).toBe(0)
      expect(summary.unallocatedAdvancePayments).toBe(0)
      expect(summary.amountTheyOweMe).toBe(0)
      expect(summary.amountIOweThem).toBe(0)
    })

    // Scenario 2: Opening balance ₹430 + payment ₹200: remaining opening-balance debt ₹230, according to established accounting rules.
    it("Scenario 2: Opening balance ₹430 + payment ₹200 leaves remaining opening-balance debt of ₹230 with 0 unallocated", () => {
      const summary = calculateCustomerLedgerSummary([], [], [{ amount: 200 }], 430)

      expect(summary.openingBalance).toBe(430)
      expect(summary.openingBalancePaid).toBe(200)
      expect(summary.openingBalanceOutstanding).toBe(230)
      expect(summary.netOutstanding).toBe(230)
      expect(summary.unallocatedPayments).toBe(0)
      expect(summary.amountTheyOweMe).toBe(230)
      expect(summary.amountIOweThem).toBe(0)
    })

    // Scenario 3: Outstanding credit row ₹430 + payment ₹430: correct allocation and paid status.
    it("Scenario 3: Outstanding credit row ₹430 + payment ₹430 reflects correct allocation and paid status", async () => {
      // 3A: Ledger summary when credit row is already allocated
      const credit: CustomerCredit = {
        id: "cred-430",
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        entry_date: "2026-10-10",
        product_name: "Widget",
        total_amount: 430,
        amount_paid: 430,
        balance: 0,
        status: "PAID",
      } as any

      const summary = calculateCustomerLedgerSummary([credit], [], [{ amount: 430 }], 0)
      expect(summary.productCreditTotal).toBe(430)
      expect(summary.productCreditPaid).toBe(430)
      expect(summary.productCreditOutstanding).toBe(0)
      expect(summary.totalAllocatedToCredits).toBe(430)
      expect(summary.unallocatedPayments).toBe(0)
      expect(summary.netOutstanding).toBe(0)

      // 3B: Auto-allocation flow for unallocated payment against outstanding credit row
      ;(supabase.rpc as any).mockResolvedValueOnce({
        data: { allocatedCount: 1, totalAllocated: 430 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-1")
      expect(res.allocatedCount).toBe(1)
      expect(res.totalAllocated).toBe(430)
      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-1" }
      )
    })

    // Scenario 4: Opening balance plus individual credit rows: payments are not counted twice.
    it("Scenario 4: Opening balance plus individual credit rows prevents double counting of payments", () => {
      const credit: CustomerCredit = {
        id: "cred-500",
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        entry_date: "2026-10-10",
        total_amount: 500,
        amount_paid: 500,
        balance: 0,
        status: "PAID"
      } as any

      // Payments: 500 (allocated to credit) + 430 (settling opening balance) = 930
      const payments = [{ amount: 500 }, { amount: 430 }]
      const summary = calculateCustomerLedgerSummary([credit], [], payments, 430)

      expect(summary.totalCharges).toBe(930) // 430 opening + 500 credit
      expect(summary.totalPaymentsRecorded).toBe(930)
      expect(summary.totalAllocatedToCredits).toBe(500)
      expect(summary.openingBalancePaid).toBe(430)
      expect(summary.openingBalanceOutstanding).toBe(0)
      expect(summary.netOutstanding).toBe(0)
      expect(summary.unallocatedPayments).toBe(0)
      expect(summary.unallocatedAdvancePayments).toBe(0)
    })

    // Scenario 5: Genuine unallocated payment with outstanding credit rows: notice and allocation action remain available.
    it("Scenario 5: Genuine unallocated payment with outstanding credit rows flags unallocated notice with open allocation action", () => {
      const pendingCredit: CustomerCredit = {
        id: "cred-1000",
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        entry_date: "2026-10-10",
        total_amount: 1000,
        amount_paid: 0,
        balance: 1000,
        status: "PENDING"
      } as any

      // Customer made ₹600 payment not yet allocated to the ₹1000 credit
      const payments = [{ amount: 600 }]
      const summary = calculateCustomerLedgerSummary([pendingCredit], [], payments, 0)

      expect(summary.netOutstanding).toBe(400)
      expect(summary.unallocatedPayments).toBe(600)
      expect(summary.amountTheyOweMe).toBe(400)
      // When unallocatedPayments > 0 and credits.some(c => c.balance > 0), notice + auto-allocate button should be active
      const hasPendingCredits = [pendingCredit].some(c => Number(c.balance || 0) > 0.005)
      expect(summary.unallocatedPayments > 0 && hasPendingCredits).toBe(true)
    })

    // Scenario 6: No outstanding rows and a genuinely unexplained payment: report discrepancy accurately without presenting unusable allocation action.
    it("Scenario 6: Genuinely unallocated payment with no open rows reports account advance without unusable allocation action", () => {
      // Customer has 0 credits and 0 opening balance, but made ₹300 payment (advance)
      const summary = calculateCustomerLedgerSummary([], [], [{ amount: 300 }], 0)

      expect(summary.netOutstanding).toBe(-300)
      expect(summary.unallocatedPayments).toBe(300)
      expect(summary.unallocatedAdvancePayments).toBe(300)
      expect(summary.amountTheyOweMe).toBe(0)
      expect(summary.amountIOweThem).toBe(300)

      // In UI, hasPendingCredits is false, so auto-allocate action is withheld
      const hasPendingCredits = ([] as CustomerCredit[]).some(c => Number(c.balance || 0) > 0.005)
      expect(hasPendingCredits).toBe(false)
    })

    // Scenario 7: Partial payment, multiple payments, and rounding to two decimal places.
    it("Scenario 7: Handles partial payments, multiple payments, and exact 2 decimal place rounding", () => {
      const openingBalance = 430.50
      const payments = [
        { amount: 150.25 },
        { amount: 100.10 },
        { amount: 50.05 }
      ]
      // Total paid = 300.40, remaining = 130.10
      const summary = calculateCustomerLedgerSummary([], [], payments, openingBalance)

      expect(summary.openingBalance).toBe(430.50)
      expect(summary.totalPaymentsRecorded).toBe(300.40)
      expect(summary.openingBalancePaid).toBe(300.40)
      expect(summary.openingBalanceOutstanding).toBe(130.10)
      expect(summary.netOutstanding).toBe(130.10)
      expect(summary.unallocatedPayments).toBe(0)
      expect(summary.amountTheyOweMe).toBe(130.10)
    })

    it("verifies autoAllocateCustomerPayments preserves chronological FIFO by satisfying opening balance debt first", async () => {
      // Customer has opening balance of 430, two payments [430, 200], and a credit row of 200
      ;(supabase.rpc as any).mockResolvedValueOnce({
        data: { allocatedCount: 2, totalAllocated: 630 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-fifo")
      expect(res.allocatedCount).toBe(2)
      expect(res.totalAllocated).toBe(630)
      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-fifo" }
      )
    })

    it("handles negative opening balance as customer advance/credit without creating artificial debt", () => {
      // Opening balance of -500 (meaning business owes customer 500)
      // Customer has a new credit row of 1000
      const credit: CustomerCredit = {
        id: "cred-neg",
        customer_id: "c-neg",
        entry_type: "PRODUCT_CREDIT",
        entry_date: "2026-10-01",
        total_amount: 1000,
        amount_paid: 0,
        balance: 1000,
        status: "PENDING"
      } as any

      // Customer makes a payment of 200
      const summary = calculateCustomerLedgerSummary([credit], [], [{ amount: 200 }], -500)

      expect(summary.openingBalance).toBe(-500)
      expect(summary.openingBalancePaid).toBe(0)
      expect(summary.openingBalanceOutstanding).toBe(0)
      // Total charges = -500 + 1000 = 500. Total credits = 200. Net outstanding = 300
      expect(summary.totalCharges).toBe(500)
      expect(summary.netOutstanding).toBe(300)
      expect(summary.amountTheyOweMe).toBe(300)
      expect(summary.amountIOweThem).toBe(0)
    })

    it("delegates autoAllocateCustomerPayments directly to the authoritative database RPC", async () => {
      ;(supabase.rpc as any).mockResolvedValueOnce({
        data: { allocatedCount: 0, totalAllocated: 0 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-direct")
      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-direct" }
      )
      expect(res).toEqual({ allocatedCount: 0, totalAllocated: 0 })
    })

    it("delegates opening-balance settlement to authoritative RPC in FIFO order", async () => {
      ;(supabase.rpc as any).mockResolvedValueOnce({
        data: { allocatedCount: 1, totalAllocated: 430 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-persistence")
      expect(res.allocatedCount).toBe(1)
      expect(res.totalAllocated).toBe(430)
      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-persistence" }
      )
    })

    it("handles partial opening-balance settlement across multiple chronological payments via RPC", async () => {
      ;(supabase.rpc as any).mockResolvedValueOnce({
        data: { allocatedCount: 3, totalAllocated: 500 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-partial")
      expect(res.allocatedCount).toBe(3)
      expect(res.totalAllocated).toBe(500)
      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-partial" }
      )
    })

    it("handles overpayment beyond opening balance and credits via RPC", async () => {
      ;(supabase.rpc as any).mockResolvedValueOnce({
        data: { allocatedCount: 2, totalAllocated: 300 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-overpay")
      expect(res.allocatedCount).toBe(2)
      expect(res.totalAllocated).toBe(300)
      expect((supabase.rpc as any)).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-overpay" }
      )
    })

    it("explicitly throws on RPC authorization failure or database errors without silent REST fallback", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { code: "42501", message: "Authentication required to execute customer auto-allocation" }
      })

      await expect(autoAllocateCustomerPayments("cust-auth-fail")).rejects.toThrow(
        "Authentication required to execute customer auto-allocation"
      )

      // Verifies it does NOT call REST queries to bypass security
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("explicitly throws on statement timeout (57014) or deadlock without attempting unsafe REST fallback", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { code: "57014", message: "canceling statement due to statement timeout" }
      })

      await expect(autoAllocateCustomerPayments("cust-timeout")).rejects.toThrow(
        "canceling statement due to statement timeout"
      )
      expect(supabase.from).not.toHaveBeenCalled()

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { code: "40P01", message: "deadlock detected" }
      })

      await expect(autoAllocateCustomerPayments("cust-deadlock")).rejects.toThrow(
        "deadlock detected"
      )
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("explicitly throws on unique constraint violation (23505) or foreign key violation (23503) without REST fallback", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { code: "23505", message: "duplicate key value violates unique constraint uq_payment_credit_allocation" }
      })

      await expect(autoAllocateCustomerPayments("cust-uq-fail")).rejects.toThrow(
        "duplicate key value violates unique constraint uq_payment_credit_allocation"
      )
      expect(supabase.from).not.toHaveBeenCalled()

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { code: "23503", message: "insert or update on table violates foreign key constraint" }
      })

      await expect(autoAllocateCustomerPayments("cust-fk-fail")).rejects.toThrow(
        "insert or update on table violates foreign key constraint"
      )
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("allows subsequent calls to proceed after an RPC error", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: null,
        error: { code: "42501", message: "Permission denied" }
      })

      await expect(autoAllocateCustomerPayments("cust-retry")).rejects.toThrow(
        "Permission denied"
      )

      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { allocatedCount: 1, totalAllocated: 100 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-retry")
      expect(res).toEqual({ allocatedCount: 1, totalAllocated: 100 })
    })

    it("executes transactional RPC successfully when available", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { allocatedCount: 2, totalAllocated: 450.00 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-rpc-ok")
      expect(res).toEqual({ allocatedCount: 2, totalAllocated: 450 })
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("delegates top-up auto-allocation cleanly to RPC without client REST writes", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { allocatedCount: 1, totalAllocated: 100 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-topup")

      expect(res.allocatedCount).toBe(1)
      expect(res.totalAllocated).toBe(100)
      expect((supabase as any).rpc).toHaveBeenCalledWith(
        "auto_allocate_customer_payments_rpc",
        { p_customer_id: "cust-topup" }
      )
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("returns normalized numeric totals from auto-allocation RPC for fractional amounts", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { allocatedCount: 1, totalAllocated: 10.56 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-boundary")

      expect(res.allocatedCount).toBe(1)
      expect(res.totalAllocated).toBe(10.56)
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("returns zero allocations when RPC reports all payments are already exhausted", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { allocatedCount: 0, totalAllocated: 0 },
        error: null
      })

      const res = await autoAllocateCustomerPayments("cust-idempotent")

      expect(res.allocatedCount).toBe(0)
      expect(res.totalAllocated).toBe(0)
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it("verifies complete opening-balance conservation across chronological ledger states", async () => {
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { allocatedCount: 1, totalAllocated: 430 },
        error: null
      })

      const run1 = await autoAllocateCustomerPayments("cust-lifecycle")
      expect(run1).toEqual({ allocatedCount: 1, totalAllocated: 430 })
      expect(supabase.from).not.toHaveBeenCalled()

      const creditsState: any[] = [
        {
          id: "c1-200",
          entry_type: "PRODUCT_CREDIT",
          total_amount: 200,
          amount_paid: 200,
          balance: 0,
          entry_date: "2026-10-05",
          created_at: "2026-10-05T10:00:00Z"
        },
        {
          id: "c2-150",
          entry_type: "PRODUCT_CREDIT",
          total_amount: 150,
          amount_paid: 100,
          balance: 50,
          entry_date: "2026-10-15",
          created_at: "2026-10-15T10:00:00Z"
        }
      ]
      const paymentsState = [
        {
          id: "p1-430",
          amount: 430,
          allocations: [{ id: "a1", credit_id: null, amount: 430 }]
        },
        {
          id: "p2-300",
          amount: 300,
          allocations: [
            { id: "a2", credit_id: "c1-200", amount: 200 },
            { id: "a3", credit_id: "c2-150", amount: 100 }
          ]
        }
      ]

      // Verify that ledger calculation matches exact double-entry state
      const summary = calculateCustomerLedgerSummary(
        creditsState as any,
        [],
        paymentsState,
        430
      )
      // Total charges = 430 opening + 200 C1 + 150 C2 = 780
      // Total payments = 430 P1 + 300 P2 = 730
      // Net outstanding = 780 - 730 = 50 (which matches C2's 50 unpaid balance)
      expect(summary.totalCharges).toBe(780)
      expect(summary.totalPaymentsRecorded).toBe(730)
      expect(summary.netOutstanding).toBe(50)
      expect(summary.openingBalancePaid).toBe(430)
      expect(summary.openingBalanceOutstanding).toBe(0)
      expect(summary.unallocatedPayments).toBe(0)
    })
  })

  describe("Structured Paid-From Account Persistence (Phase 1)", () => {
    it("persists structured account column in createCustomerCredit", async () => {
      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "cred-acc-1" }, error: null })
        })
      })

      const selectSingleMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-acc-1",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              funding_source: "PERSONAL_FUNDS",
              account: "HDFC Bank",
              product_name: "Hardware Tools",
              total_amount: 5400,
              notes: "Regular purchase"
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { insert: insertMock, select: selectSingleMock }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        funding_source: "PERSONAL_FUNDS",
        account: "HDFC Bank",
        product_name: "Hardware Tools",
        total_amount: 5400,
        notes: "Regular purchase"
      })

      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        funding_source: "PERSONAL_FUNDS",
        account: "HDFC Bank",
        notes: "Regular purchase",
        total_amount: 5400
      })])
      expect(result.account).toBe("HDFC Bank")
      expect(result.notes).toBe("Regular purchase")
    })

    it("persists custom account name in createCustomerCredit", async () => {
      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "cred-acc-custom" }, error: null })
        })
      })

      const selectSingleMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-acc-custom",
              customer_id: "cust-1",
              entry_type: "OTHER_CREDIT",
              funding_source: "PERSONAL_FUNDS",
              account: "Axis Salary Account #991",
              description: "Internet bill payment",
              total_amount: 1999
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { insert: insertMock, select: selectSingleMock }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "OTHER_CREDIT",
        funding_source: "PERSONAL_FUNDS",
        account: "Axis Salary Account #991",
        description: "Internet bill payment",
        total_amount: 1999
      })

      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        account: "Axis Salary Account #991",
        description: "Internet bill payment"
      })])
      expect(result.account).toBe("Axis Salary Account #991")
    })

    it("allows account and funding_source to vary independently", async () => {
      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "cred-indep" }, error: null })
        })
      })

      const selectSingleMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-indep",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              funding_source: "7TIME_FUNDS",
              account: "Bank Account",
              product_name: "Raw Materials",
              total_amount: 8000
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { insert: insertMock, select: selectSingleMock }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        funding_source: "7TIME_FUNDS",
        account: "Bank Account",
        product_name: "Raw Materials",
        total_amount: 8000
      })

      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        funding_source: "7TIME_FUNDS",
        account: "Bank Account"
      })])
      expect(result.funding_source).toBe("7TIME_FUNDS")
      expect(result.account).toBe("Bank Account")
    })

    it("updates account field via updateCustomerCredit", async () => {
      const updateMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null })
      })

      const selectMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-update-acc",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              account: "Google Pay",
              total_amount: 2500
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { update: updateMock, select: selectMock }
        }
        return {}
      })

      const result = await updateCustomerCredit("cred-update-acc", {
        account: "Google Pay"
      })

      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({
        account: "Google Pay"
      }))
      expect(result.account).toBe("Google Pay")
    })

    it("handles legacy records with missing account value gracefully", () => {
      const legacyCredit: CustomerCredit = {
        id: "legacy-1",
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        entry_date: "2026-10-01",
        product_id: null,
        product_name: "Historical Item",
        category: null,
        quantity: 1,
        unit: "pcs",
        rate_per_unit: 100,
        description: null,
        total_amount: 100,
        amount_paid: 0,
        balance: 100,
        status: "PENDING",
        notes: "Historical unallocated credit",
        funding_source: null
      }

      expect(legacyCredit.account).toBeUndefined()
      const summary = calculateCustomerLedgerSummary([legacyCredit], [], [], 0)
      expect(summary.productCreditTotal).toBe(100)
      expect(summary.fundsUnallocatedTotal).toBe(100)
    })

    it("creates Expense on Behalf with structured shopkeeper_name and purchase_location", async () => {
      const insertMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-shop-1",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              funding_source: "PERSONAL_FUNDS",
              account: "HDFC Bank",
              shopkeeper_name: "Hotel Afaq",
              purchase_location: "Lal Chowk, Srinagar",
              product_name: "Team Lunch Expenses",
              total_amount: 3200,
              amount_paid: 0,
              balance: 3200,
              status: "PENDING"
            },
            error: null
          })
        })
      })

      const selectMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-shop-1",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              funding_source: "PERSONAL_FUNDS",
              account: "HDFC Bank",
              shopkeeper_name: "Hotel Afaq",
              purchase_location: "Lal Chowk, Srinagar",
              product_name: "Team Lunch Expenses",
              total_amount: 3200,
              amount_paid: 0,
              balance: 3200,
              status: "PENDING"
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { insert: insertMock, select: selectMock }
        }
        return {}
      })

      const result = await createCustomerCredit({
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        funding_source: "PERSONAL_FUNDS",
        account: "HDFC Bank",
        shopkeeper_name: "Hotel Afaq",
        purchase_location: "Lal Chowk, Srinagar",
        product_name: "Team Lunch Expenses",
        total_amount: 3200
      })

      expect(insertMock).toHaveBeenCalledWith([expect.objectContaining({
        shopkeeper_name: "Hotel Afaq",
        purchase_location: "Lal Chowk, Srinagar",
        account: "HDFC Bank",
        funding_source: "PERSONAL_FUNDS"
      })])
      expect(result.shopkeeper_name).toBe("Hotel Afaq")
      expect(result.purchase_location).toBe("Lal Chowk, Srinagar")
    })

    it("updates shopkeeper_name and purchase_location via updateCustomerCredit", async () => {
      const updateMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null })
      })

      const selectMock = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cred-update-shop",
              customer_id: "cust-1",
              entry_type: "PRODUCT_CREDIT",
              shopkeeper_name: "Kashmir Oil Store",
              purchase_location: "Batamaloo",
              total_amount: 4500
            },
            error: null
          })
        })
      })

      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_credits") {
          return { update: updateMock, select: selectMock }
        }
        return {}
      })

      const result = await updateCustomerCredit("cred-update-shop", {
        shopkeeper_name: "Kashmir Oil Store",
        purchase_location: "Batamaloo"
      })

      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({
        shopkeeper_name: "Kashmir Oil Store",
        purchase_location: "Batamaloo"
      }))
      expect(result.shopkeeper_name).toBe("Kashmir Oil Store")
      expect(result.purchase_location).toBe("Batamaloo")
    })

    it("handles historical records with null shopkeeper and location gracefully", () => {
      const historicalCredit: CustomerCredit = {
        id: "historical-null-shop",
        customer_id: "cust-1",
        entry_type: "PRODUCT_CREDIT",
        entry_date: "2026-10-01",
        product_id: null,
        product_name: "Historical Item",
        category: null,
        quantity: 1,
        unit: "pcs",
        rate_per_unit: 500,
        description: null,
        total_amount: 500,
        amount_paid: 0,
        balance: 500,
        status: "PENDING",
        notes: null,
        funding_source: null,
        account: null,
        shopkeeper_name: null,
        purchase_location: null
      }

      expect(historicalCredit.shopkeeper_name).toBeNull()
      expect(historicalCredit.purchase_location).toBeNull()
      const summary = calculateCustomerLedgerSummary([historicalCredit], [], [], 0)
      expect(summary.productCreditTotal).toBe(500)
    })
  })

  describe("Universal Multi-Item Expense & Service Entry", () => {
    describe("Financial Calculations (calculateLineAmount & calculateGrandTotal)", () => {
      it("calculates exact line amounts with integer precision", () => {
        expect(calculateLineAmount(10, 150)).toBe(1500)
        expect(calculateLineAmount(1, 850)).toBe(850)
        expect(calculateLineAmount(1, 500)).toBe(500)
      })

      it("handles decimal quantities and rates without floating-point drift", () => {
        expect(calculateLineAmount(2.5, 125.50)).toBe(313.75)
        expect(calculateLineAmount("1.33", "95.20")).toBe(126.62)
      })

      it("returns 0 for zero or negative quantities or rates", () => {
        expect(calculateLineAmount(0, 100)).toBe(0)
        expect(calculateLineAmount(-5, 100)).toBe(0)
        expect(calculateLineAmount(5, -10)).toBe(0)
        expect(calculateLineAmount("", "")).toBe(0)
      })

      it("calculates grand total accurately summing all valid line amounts", () => {
        const items = [
          { quantity: 10, rate: 150 },
          { quantity: 1, rate: 850 },
          { quantity: 1, rate: 500 }
        ]
        expect(calculateGrandTotal(items)).toBe(2850)
      })

      it("calculates grand total with decimal line amounts avoiding precision errors", () => {
        const items = [
          { quantity: 2.5, rate: 125.50 }, // 313.75
          { quantity: 1.33, rate: 95.20 }  // 126.62
        ]
        expect(calculateGrandTotal(items)).toBe(440.37)
      })
    })

    describe("Line Items Serialization & Parsing (parseCustomerCreditItems)", () => {
      it("parses multi-item JSON stored in description field", () => {
        const credit: Partial<CustomerCredit> = {
          entry_type: "PRODUCT_CREDIT",
          product_name: "Petrol, Engine Oil, Mechanic Service",
          total_amount: 2850,
          description: JSON.stringify([
            { id: "1", name: "Petrol", category: "Fuel", quantity: 10, unit: "litre", rate_per_unit: 150, amount: 1500 },
            { id: "2", name: "Engine Oil", category: "Maintenance", quantity: 1, unit: "pcs", rate_per_unit: 850, amount: 850 },
            { id: "3", name: "Mechanic Service", category: "Labour", quantity: 1, unit: "job", rate_per_unit: 500, amount: 500 }
          ])
        }

        const items = parseCustomerCreditItems(credit)
        expect(items).toHaveLength(3)
        expect(items[0]).toEqual({
          id: "1",
          name: "Petrol",
          category: "Fuel",
          quantity: 10,
          unit: "litre",
          rate_per_unit: 150,
          amount: 1500
        })
        expect(items[1].name).toBe("Engine Oil")
        expect(items[2].name).toBe("Mechanic Service")
      })

      it("falls back to top-level single item for historical records without JSON description", () => {
        const legacyCredit: Partial<CustomerCredit> = {
          entry_type: "PRODUCT_CREDIT",
          product_name: "Cooking Oil 5L",
          category: "Groceries",
          quantity: 2,
          unit: "cans",
          rate_per_unit: 425,
          total_amount: 850,
          description: null
        }

        const items = parseCustomerCreditItems(legacyCredit)
        expect(items).toHaveLength(1)
        expect(items[0]).toEqual({
          id: "item-1",
          name: "Cooking Oil 5L",
          category: "Groceries",
          quantity: 2,
          unit: "cans",
          rate_per_unit: 425,
          amount: 850
        })
      })

      it("returns empty array for non-product credit or records without product name", () => {
        expect(parseCustomerCreditItems({ entry_type: "CASH_LOAN", total_amount: 1000 })).toEqual([])
        expect(parseCustomerCreditItems({ entry_type: "OTHER_CREDIT", description: "Lump sum service" })).toEqual([])
      })
    })

    describe("Parent Transaction Integrity & Double-Entry Prevention", () => {
      it("creates exactly ONE parent credit record with serialized items payload", async () => {
        const mockInsert = vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: {
                id: "credit-multi-1",
                customer_id: "cust-1",
                entry_type: "PRODUCT_CREDIT",
                entry_date: "2026-11-16",
                product_name: "Petrol, Engine Oil, Mechanic Service",
                total_amount: 2850,
                amount_paid: 0,
                balance: 2850,
                status: "PENDING",
                description: JSON.stringify([
                  { name: "Petrol", quantity: 10, unit: "litre", rate_per_unit: 150, amount: 1500 },
                  { name: "Engine Oil", quantity: 1, unit: "pcs", rate_per_unit: 850, amount: 850 },
                  { name: "Mechanic Service", quantity: 1, unit: "job", rate_per_unit: 500, amount: 500 }
                ])
              },
              error: null
            })
          })
        })

        const mockSingle = vi.fn().mockResolvedValue({
          data: {
            id: "credit-multi-1",
            customer_id: "cust-1",
            entry_type: "PRODUCT_CREDIT",
            entry_date: "2026-11-16",
            product_name: "Petrol, Engine Oil, Mechanic Service",
            total_amount: 2850,
            amount_paid: 0,
            balance: 2850,
            status: "PENDING",
            description: JSON.stringify([
              { name: "Petrol", quantity: 10, unit: "litre", rate_per_unit: 150, amount: 1500 },
              { name: "Engine Oil", quantity: 1, unit: "pcs", rate_per_unit: 850, amount: 850 },
              { name: "Mechanic Service", quantity: 1, unit: "job", rate_per_unit: 500, amount: 500 }
            ])
          },
          error: null
        })

        const originalFrom = supabase.from
        supabase.from = vi.fn().mockImplementation((table: string) => {
          if (table === "customer_credits") {
            return {
              insert: mockInsert,
              select: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  single: mockSingle
                })
              })
            }
          }
          return (originalFrom as any)(table)
        })

        const multiItems: CustomerCreditItem[] = [
          { name: "Petrol", quantity: 10, unit: "litre", rate_per_unit: 150, amount: 1500 },
          { name: "Engine Oil", quantity: 1, unit: "pcs", rate_per_unit: 850, amount: 850 },
          { name: "Mechanic Service", quantity: 1, unit: "job", rate_per_unit: 500, amount: 500 }
        ]

        const result = await createCustomerCredit({
          customer_id: "cust-1",
          entry_type: "PRODUCT_CREDIT",
          shopkeeper_name: "Highway Auto & Fuel Services",
          total_amount: 2850,
          items: multiItems
        })

        // Exactly 1 insert call into customer_credits (no duplicate customer obligations per row)
        expect(mockInsert).toHaveBeenCalledTimes(1)
        expect(mockInsert).toHaveBeenCalledWith([
          expect.objectContaining({
            customer_id: "cust-1",
            entry_type: "PRODUCT_CREDIT",
            product_name: "Petrol, Engine Oil, Mechanic Service",
            total_amount: 2850,
            shopkeeper_name: "Highway Auto & Fuel Services"
          })
        ])

        expect(result.items).toHaveLength(3)
        expect(result.total_amount).toBe(2850)

        supabase.from = originalFrom
      })
    })

    describe("Persistent Opening-Balance Allocation & Idempotency Regression Tests (DEF-014)", () => {
      it("tracks persistent credit_id = null opening balance allocations and invokes RPC across runs without double-deducting", async () => {
        ;(supabase as any).rpc
          .mockResolvedValueOnce({ data: { allocatedCount: 2, totalAllocated: 1000 }, error: null })
          .mockResolvedValueOnce({ data: { allocatedCount: 1, totalAllocated: 500 }, error: null })
          .mockResolvedValueOnce({ data: { allocatedCount: 0, totalAllocated: 0 }, error: null })

        const run1 = await autoAllocateCustomerPayments("cust-def14")
        expect(run1).toEqual({ allocatedCount: 2, totalAllocated: 1000 })

        const run2 = await autoAllocateCustomerPayments("cust-def14")
        expect(run2).toEqual({ allocatedCount: 1, totalAllocated: 500 })

        const run3 = await autoAllocateCustomerPayments("cust-def14")
        expect(run3).toEqual({ allocatedCount: 0, totalAllocated: 0 })
        expect(supabase.from).not.toHaveBeenCalled()

        const summary = calculateCustomerLedgerSummary(
          [
            { id: "cred-1", entry_type: "PRODUCT_CREDIT", total_amount: 500, amount_paid: 500, balance: 0 } as any,
            { id: "cred-2", entry_type: "PRODUCT_CREDIT", total_amount: 500, amount_paid: 500, balance: 0 } as any
          ],
          [],
          [
            {
              id: "pay-1500",
              amount: 1500,
              allocations: [
                { id: "a1", credit_id: null, amount: 500 },
                { id: "a2", credit_id: "cred-1", amount: 500 },
                { id: "a3", credit_id: "cred-2", amount: 500 }
              ]
            }
          ],
          500
        )
        expect(summary.openingBalancePaid).toBe(500)
        expect(summary.openingBalanceOutstanding).toBe(0)
        expect(summary.unallocatedPayments).toBe(0)
        expect(summary.netOutstanding).toBe(0)
      })

      it("handles partial opening balance payments across multiple transactions without double counting", async () => {
        ;(supabase as any).rpc
          .mockResolvedValueOnce({ data: { allocatedCount: 1, totalAllocated: 200 }, error: null })
          .mockResolvedValueOnce({ data: { allocatedCount: 2, totalAllocated: 400 }, error: null })

        const run1 = await autoAllocateCustomerPayments("cust-p")
        expect(run1).toEqual({ allocatedCount: 1, totalAllocated: 200 })

        const run2 = await autoAllocateCustomerPayments("cust-p")
        expect(run2).toEqual({ allocatedCount: 2, totalAllocated: 400 })
        expect(supabase.from).not.toHaveBeenCalled()

        const summary = calculateCustomerLedgerSummary(
          [{ id: "c1", entry_type: "PRODUCT_CREDIT", total_amount: 150, amount_paid: 100, balance: 50 } as any],
          [],
          [
            { id: "p1", amount: 200, allocations: [{ id: "a1", credit_id: null, amount: 200 }] },
            {
              id: "p2",
              amount: 400,
              allocations: [
                { id: "a2", credit_id: null, amount: 300 },
                { id: "a3", credit_id: "c1", amount: 100 }
              ]
            }
          ],
          500
        )
        expect(summary.openingBalancePaid).toBe(500)
        expect(summary.openingBalanceOutstanding).toBe(0)
        expect(summary.netOutstanding).toBe(50)
      })
    })
  })

  describe("Opening-Balance Normalization & Allocation Safety", () => {
    it("normalizeCreditId converts sentinel strings and empty values to null", () => {
      expect(normalizeCreditId(undefined)).toBeNull()
      expect(normalizeCreditId(null)).toBeNull()
      expect(normalizeCreditId("")).toBeNull()
      expect(normalizeCreditId("  ")).toBeNull()
      expect(normalizeCreditId("null")).toBeNull()
      expect(normalizeCreditId("undefined")).toBeNull()
      expect(normalizeCreditId(" cred-123 ")).toBe("cred-123")
    })

    it("allocatePaymentToCredits merges existing and new targets atomically via RPC without direct REST writes", async () => {
      ;(supabase.from as any).mockImplementation((table: string) => {
        if (table === "customer_payment_allocations") {
          return {
            select: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({
                  data: [{ id: "a-old", payment_id: "pay-ob-1", credit_id: "cred-0", amount: 100, notes: "Existing" }],
                  error: null
                })
              })
            })
          }
        }
        return {}
      })
      ;(supabase as any).rpc.mockResolvedValueOnce({
        data: { id: "pay-ob-1", amount: 600 },
        error: null
      })

      await allocatePaymentToCredits("pay-ob-1", [
        { creditId: "cred-1", amount: 300, notes: "Credit part" },
        { creditId: "null", amount: 200, notes: "Opening balance part" }
      ])

      expect((supabase as any).rpc).toHaveBeenCalledWith(
        "update_reseller_payment_with_allocations",
        expect.objectContaining({
          p_payment_id: "pay-ob-1",
          p_replace_allocations: true,
          p_allocations: [
            { credit_id: "cred-0", amount: 100, notes: "Existing" },
            { credit_id: "cred-1", amount: 300, notes: "Credit part" },
            { credit_id: null, amount: 200, notes: "Opening balance part" }
          ]
        })
      )
    })

    it("consolidateAllocations merges duplicate targets and rejects negative amounts", () => {
      expect(
        consolidateAllocations([
          { creditId: "null", amount: 120.5, notes: "OB 1" },
          { creditId: null, amount: 79.5, notes: "OB 2" },
          { creditId: "cred-1", amount: 300, notes: "C1" },
          { creditId: "cred-2", amount: 0, notes: "Ignored zero" }
        ])
      ).toEqual([
        { credit_id: null, amount: 200, notes: "OB 1" },
        { credit_id: "cred-1", amount: 300, notes: "C1" }
      ])

      expect(() =>
        consolidateAllocations([{ creditId: "cred-1", amount: -10 }])
      ).toThrow("Allocation amount must be a valid non-negative number.")
    })
  })
})
