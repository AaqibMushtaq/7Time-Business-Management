import { useNavigate } from "react-router-dom"
import { PageContainer, PageHeader } from "@/components/shared"
import { ShopSubNav } from "./components/ShopSubNav"
import ShopExpensesPage from "./ShopExpensesPage"
import ShopInvestorsPage from "./ShopInvestorsPage"

type ExpensesPartnersTab = "EXPENSES" | "PARTNERS"

export default function ShopExpensesPartnersPage({
  initialTab = "EXPENSES",
}: {
  initialTab?: ExpensesPartnersTab
}) {
  const navigate = useNavigate()

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title="Expenses & Partners"
        badge="Shop Operating Costs & 70/30 Profit"
        description="Manage operating expenses, partner capital inflows/withdrawals, and 70/30 profit payouts (Aaqib 70% • Umar Hameed 30%)."
        actions={
          <div className="inline-flex rounded-xl border border-[#D9E0E8] bg-white p-0.5" role="tablist" aria-label="Expenses and Partners switch">
            <button
              type="button"
              role="tab"
              aria-selected={initialTab === "EXPENSES"}
              onClick={() => navigate("/shop/expenses")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                initialTab === "EXPENSES" ? "bg-[#172B4D] text-white" : "text-[#52627A] hover:text-[#172B4D]"
              }`}
            >
              Operating Expenses
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={initialTab === "PARTNERS"}
              onClick={() => navigate("/shop/investors")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                initialTab === "PARTNERS" ? "bg-[#172B4D] text-white" : "text-[#52627A] hover:text-[#172B4D]"
              }`}
            >
              Partners (70/30) & Records
            </button>
          </div>
        }
      />

      <ShopSubNav />

      {initialTab === "EXPENSES" ? (
        <ShopExpensesPage embedded />
      ) : (
        <ShopInvestorsPage embedded />
      )}
    </PageContainer>
  )
}
