import { useState } from "react"
import { supabase } from "@/lib/supabase"
import { parseArithmeticExpression } from "@/lib/arithmeticParser"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Download, Database, ShoppingCart, Users, Truck, Package, Loader2, Lock, Store } from "lucide-react"
import { useModuleAccess } from "@/hooks/useModuleAccess"
import { useAuth } from "@/components/auth/useAuth"
import { getShopWorkspaceBundle, buildShopReportCSV } from "@/services/shopService"
import type { ModuleKey } from "@/types/auth"
import { downloadCSV, escapeCSV } from "@/lib/utils"

const REPORT_MODULE_MAP: Record<string, ModuleKey[]> = {
  PERSONAL_LEDGER: ["personal_ledger"],
  WHOLESALE_SALES: ["wholesale_sales"],
  PURCHASES: ["purchases"],
  INVENTORY: ["inventory", "products"],
  RESELLER_PAYMENTS: ["personal_ledger"],
  DEALER_PAYMENTS: ["dealer_payments", "dealers"],
  GENERAL_DELIVERY: ["deliveries"],
  naeem_UNCLE: ["deliveries"],
  SHOP_SALES: ["shop_management"],
  SHOP_PURCHASES: ["shop_management"],
  SHOP_INVENTORY: ["shop_management"],
  SHOP_EXPENSES: ["shop_management"],
  SHOP_PROFIT_AND_CAPITAL: ["shop_management"],
}

export default function ReportsPage() {
  const { user, isAdmin, hasModule } = useModuleAccess()
  const { currentWorkspace } = useAuth()
  const [loading, setLoading] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)

  const canAccessReport = (reportId: string): boolean => {
    if (!user || isAdmin) return true
    const required = REPORT_MODULE_MAP[reportId]
    return required ? required.some((m) => hasModule(m)) : false
  }

  const handleExport = async (type: string) => {
    if (!canAccessReport(type)) {
      alert("You are not authorized to export this report.")
      return
    }
    setLoading(type)
    setExportError(null)
    try {
      let data: any[] = []
      let csvContent = ""

      if (type === "PURCHASES") {
        let query = supabase.from("purchases").select("*, dealer:dealers(name), product:products(name)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["ID,Date,Dealer,Product,Quantity,Cost,Total Amount,Paid,Balance,Status"]
          .concat(data.map(r => {
            const cost = r.buying_rate ?? r.unit_cost ?? 0
            const status = r.status || (Number(r.amount_paid || 0) >= Number(r.total_amount || 0) ? "PAID" : Number(r.amount_paid || 0) > 0 ? "PARTIAL" : "UNPAID")
            return `${escapeCSV(r.id)},${escapeCSV(r.purchase_date)},${escapeCSV(r.dealer?.name)},${escapeCSV(r.product?.name || r.product_id)},${escapeCSV(r.quantity_bought)},${escapeCSV(cost)},${escapeCSV(r.total_amount)},${escapeCSV(r.amount_paid)},${escapeCSV(r.balance)},${escapeCSV(status)}`
          }))
          .join("\n")
      } 
      else if (type === "WHOLESALE_SALES") {
        let query = supabase.from("wholesale_sales").select("*, customer:reseller_customers(name), product:products(name)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["ID,Date,Wholesale Customer,Product,Quantity,Buying Cost,Wholesale Price,Total Sale,Received,Balance,Profit,Status,Payment Method"]
          .concat(data.map(r => `${escapeCSV(r.id)},${escapeCSV(r.sale_date)},${escapeCSV(r.customer?.name)},${escapeCSV(r.product?.name || r.product_id)},${escapeCSV(r.quantity)},${escapeCSV(r.buying_cost)},${escapeCSV(r.wholesale_price)},${escapeCSV(r.total_sale)},${escapeCSV(r.amount_received)},${escapeCSV(r.balance)},${escapeCSV(r.profit)},${escapeCSV(r.payment_status)},${escapeCSV(r.payment_method)}`))
          .join("\n")
      }
      else if (type === "INVENTORY") {
        let query = supabase.from("products").select("*, dealer:dealers(name)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["ID,Product,Category,Dealer,Stock Quantity,Unit,Buying Cost,Wholesale Price,Total Value,Potential Revenue"]
          .concat(data.map(r => `${escapeCSV(r.id)},${escapeCSV(r.name)},${escapeCSV(r.category)},${escapeCSV(r.dealer?.name)},${escapeCSV(r.stock_quantity)},${escapeCSV(r.unit)},${escapeCSV(r.buying_cost)},${escapeCSV(r.wholesale_price)},${escapeCSV(r.stock_quantity * r.buying_cost)},${escapeCSV(r.stock_quantity * r.wholesale_price)}`))
          .join("\n")
      }
      else if (type === "DEALER_PAYMENTS") {
        let query = supabase.from("dealer_payments").select("*, dealer:dealers(name)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["ID,Date,Dealer,Amount,Method,Reference,Notes"]
          .concat(data.map(r => `${escapeCSV(r.id)},${escapeCSV(r.payment_date)},${escapeCSV(r.dealer?.name || r.dealer_id)},${escapeCSV(r.amount)},${escapeCSV(r.payment_method)},${escapeCSV(r.reference)},${escapeCSV(r.notes)}`))
          .join("\n")
      }
      else if (type === "RESELLER_PAYMENTS") {
        let query = supabase.from("reseller_payments").select("*, customer:reseller_customers(name)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["ID,Date,Person/Customer,Amount,Method,Reference,Notes"]
          .concat(data.map(r => `${escapeCSV(r.id)},${escapeCSV(r.payment_date)},${escapeCSV(r.customer?.name || r.customer_id)},${escapeCSV(r.amount)},${escapeCSV(r.payment_method)},${escapeCSV(r.reference)},${escapeCSV(r.notes)}`))
          .join("\n")
      }
      else if (type === "PERSONAL_LEDGER") {
        let query = supabase.from("customer_credits").select("*, customer:reseller_customers(name)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["ID,Date,Person,Entry Type,Funding Source,Account,Item/Description,Quantity,Unit,Rate,Total Amount,Amount Paid,Balance,Status,Notes,Shopkeeper,Purchase Location"]
          .concat(data.map(r => `${escapeCSV(r.id)},${escapeCSV(r.entry_date)},${escapeCSV(r.customer?.name)},${escapeCSV(r.entry_type === 'PRODUCT_CREDIT' ? 'Expense on Behalf' : r.entry_type === 'CASH_LOAN' ? 'Qard Hasan' : 'Other Personal')},${escapeCSV(r.funding_source || 'Unallocated')},${escapeCSV(r.account || '')},${escapeCSV(r.product_name || r.description)},${escapeCSV(r.quantity)},${escapeCSV(r.unit)},${escapeCSV(r.rate_per_unit)},${escapeCSV(r.total_amount)},${escapeCSV(r.amount_paid)},${escapeCSV(r.balance)},${escapeCSV(r.status)},${escapeCSV(r.notes)},${escapeCSV(r.shopkeeper_name || '')},${escapeCSV(r.purchase_location || '')}`))
          .join("\n")
      }
      else if (type === "GENERAL_DELIVERY") {
        let query = supabase.from("general_daily_records").select("*, entries:general_delivery_entries(*)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["Date,Total Deliveries,Entries Count,Fuel Expenses,Net Total,Remarks"]
          .concat(data.map((r: any) => {
            let allDel = r.entries?.reduce((acc: number, e: any) => acc + (Number(e.amount) || 0), 0) || 0
            if (allDel === 0 && r.delivery_expression) {
              const parsed = parseArithmeticExpression(r.delivery_expression)
              if (parsed.isValid && parsed.value !== null) {
                allDel = parsed.value
              }
            }
            const count = r.entries?.length || (allDel > 0 ? 1 : 0)
            const net = allDel - (r.fuel_expenses || 0)
            return `${escapeCSV(r.record_date)},${escapeCSV(allDel)},${escapeCSV(count)},${escapeCSV(r.fuel_expenses || 0)},${escapeCSV(net)},${escapeCSV(r.remarks)}`
          }))
          .join("\n")
      }
      else if (type === "naeem_UNCLE") {
        let query = supabase.from("naeem_daily_records").select("*, route:naeem_routes!naeem_daily_records_route_id_fkey(name)").limit(999999)
        if (currentWorkspace?.id) query = query.eq("workspace_id", currentWorkspace.id)
        const { data: res } = await query
        data = res || []
        csvContent = ["ID,Date,Route,Standard Fare,Extra Charge,Final Fare,Cash Received,Payment Method,Balance,Status,Notes"]
          .concat(data.map(r => `${escapeCSV(r.id)},${escapeCSV(r.delivery_date)},${escapeCSV(r.route?.name)},${escapeCSV(r.standard_fare)},${escapeCSV(r.extra_charge)},${escapeCSV(r.final_fare)},${escapeCSV(r.cash_received)},${escapeCSV(r.payment_method)},${escapeCSV(r.balance)},${escapeCSV(r.status)},${escapeCSV(r.notes)}`))
          .join("\n")
      }
      else if (type.startsWith("SHOP_")) {
        if (!currentWorkspace?.id || currentWorkspace.workspace_type === "PERSONAL") {
          throw new Error("Shop reports require an active Business workspace.")
        }
        const shopBundle = await getShopWorkspaceBundle(currentWorkspace.id)
        csvContent = buildShopReportCSV(type as any, shopBundle)
      }

      downloadCSV(`7TIME_${type}_REPORT`, csvContent)
    } catch (err) {
      console.error(err)
      setExportError((err as Error)?.message || "Failed to export report.")
    } finally {
      setLoading(null)
    }
  }

  const reports = [
    { id: "PERSONAL_LEDGER", title: "Personal Ledger Entries Report", desc: "Export all expenses on behalf, Qard Hasan, and personal ledger transactions.", icon: Users, color: "text-[#2563EB]", bg: "bg-[#EAF2FD]" },
    { id: "WHOLESALE_SALES", title: "Wholesale Sales Report", desc: "Export all historical wholesale transactions and profit calculations.", icon: ShoppingCart, color: "text-[#2563EB]", bg: "bg-[#EAF2FD]" },
    { id: "PURCHASES", title: "Purchase Report", desc: "Export all historical product purchases from dealers.", icon: Package, color: "text-[#52627A]", bg: "bg-[#F1F4F8]" },
    { id: "INVENTORY", title: "Inventory Report", desc: "Export current stock levels, buying costs, and potential revenue.", icon: Database, color: "text-[#087443]", bg: "bg-[#EAF7EF]" },
    { id: "RESELLER_PAYMENTS", title: "Settlements Received Report", desc: "Export all settlements and payments received on customer & personal accounts.", icon: Users, color: "text-[#2563EB]", bg: "bg-[#EAF2FD]" },
    { id: "DEALER_PAYMENTS", title: "Dealer Payment Report", desc: "Export all payments made to suppliers and dealers.", icon: Users, color: "text-[#92400E]", bg: "bg-[#FFF4D6]" },
    { id: "GENERAL_DELIVERY", title: "General Delivery Report", desc: "Export the daily general delivery & fuel expense ledger.", icon: Truck, color: "text-[#52627A]", bg: "bg-[#F1F4F8]" },
    { id: "naeem_UNCLE", title: "Naeem Uncle Report", desc: "Export Naeem Uncle delivery trips and records.", icon: Truck, color: "text-[#52627A]", bg: "bg-[#F1F4F8]" },
    { id: "SHOP_SALES", title: "Shop Sales Report (Retail & Wholesale)", desc: "Export unified Shop retail & wholesale sales, costs, profit, and payments.", icon: Store, color: "text-[#2563EB]", bg: "bg-[#EAF2FD]" },
    { id: "SHOP_PURCHASES", title: "Shop Purchases & Payables Report", desc: "Export Shop multi-product purchases and supplier payable statuses.", icon: Package, color: "text-[#52627A]", bg: "bg-[#F1F4F8]" },
    { id: "SHOP_INVENTORY", title: "Shop Inventory Valuation Report", desc: "Export Shop stock quantities, unit costs, and asset values.", icon: Database, color: "text-[#087443]", bg: "bg-[#EAF7EF]" },
    { id: "SHOP_EXPENSES", title: "Shop Operating Expenses Report", desc: "Export Shop expenses with dates, categories, and payment statuses.", icon: Store, color: "text-[#92400E]", bg: "bg-[#FFF4D6]" },
    { id: "SHOP_PROFIT_AND_CAPITAL", title: "Shop Profit & 70/30 Partner Report", desc: "Export Shop gross/net profit, Aaqib 70% / Umar 30% share & capital summary.", icon: Store, color: "text-[#087443]", bg: "bg-[#EAF7EF]" },
  ]

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-[#D9E0E8]">
        <h1 className="text-3xl font-extrabold tracking-tight text-[#172B4D]">Business Reports & Export</h1>
        <p className="text-sm text-[#52627A] mt-1">Export your business data to CSV for external analysis, accounting, or backup.</p>
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-900 flex items-start justify-between gap-3"
        >
          <span>{exportError}</span>
          <button
            type="button"
            onClick={() => setExportError(null)}
            className="text-xs font-semibold text-amber-800 hover:underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {(() => {
        const visibleReports = reports.filter(r => canAccessReport(r.id))
        if (visibleReports.length === 0) {
          return (
            <div className="max-w-md mx-auto my-12 p-8 bg-white border border-[#D9E0E8] rounded-2xl text-center space-y-4 shadow-xs">
              <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-500 mx-auto flex items-center justify-center">
                <Lock className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-bold text-[#172B4D]">No Entitled Reports</h2>
              <p className="text-xs text-[#52627A] leading-relaxed">
                There are no exportable reports available for your currently enabled modules.
                Contact your enterprise administrator to request access.
              </p>
            </div>
          )
        }
        return (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {visibleReports.map(report => (
              <Card key={report.id} className="rounded-2xl border border-[#D9E0E8] bg-[#FFFFFF] shadow-xs hover:shadow-md hover:border-[#2563EB]/40 transition-all">
            <CardHeader className="pb-4">
              <div className="flex items-center gap-3">
                <div className={`p-2.5 rounded-xl ${report.bg}`}>
                  <report.icon className={`h-6 w-6 ${report.color}`} />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-[#172B4D]">{report.title}</CardTitle>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <CardDescription className="mb-6 h-10 text-xs text-[#52627A] leading-relaxed">{report.desc}</CardDescription>
              <Button
                variant="outline"
                className="w-full border-[#D9E0E8] bg-white hover:bg-[#F8F7F2] hover:text-[#2563EB] font-semibold text-[#172B4D] rounded-xl transition-colors cursor-pointer shadow-xs"
                onClick={() => handleExport(report.id)}
                disabled={loading === report.id}
              >
                {loading === report.id ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin text-[#2563EB]" />
                ) : (
                  <Download className="h-4 w-4 mr-2 text-[#2563EB]" />
                )}
                Export to CSV
              </Button>
            </CardContent>
          </Card>
        ))}
          </div>
        )
      })()}
    </div>
  )
}
