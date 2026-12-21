import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts"
import { SectionCard } from "@/components/shared"
import { formatINR } from "@/lib/shopAccounting"

interface DailyTrendItem {
  date: string
  sales: number
  netProfit: number
}

interface MonthlyTrendItem {
  month: string
  sales: number
  grossProfit: number
  netProfit: number
}

interface ShopChartsSectionProps {
  dailyTrends: DailyTrendItem[]
  monthlyTrends: MonthlyTrendItem[]
}

export default function ShopChartsSection({
  dailyTrends,
  monthlyTrends,
}: ShopChartsSectionProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <SectionCard
        title="Daily Sales & Net Profit Trend"
        description="Revenue vs Net Distributable Profit"
      >
        <div className="h-64 w-full">
          {dailyTrends.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-[#66758A]">
              No daily transactions in the selected filter.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatINR(Number(val || 0))} />
                <Bar
                  dataKey="sales"
                  name="Sales Revenue"
                  fill="#2563EB"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="netProfit"
                  name="Net Profit"
                  fill="#059669"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </SectionCard>

      <SectionCard
        title="Monthly Sales & Gross Profit"
        description="Month-by-month performance"
      >
        <div className="h-64 w-full">
          {monthlyTrends.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-[#66758A]">
              No monthly data in selected range.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatINR(Number(val || 0))} />
                <Line
                  type="monotone"
                  dataKey="sales"
                  name="Sales"
                  stroke="#2563EB"
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="grossProfit"
                  name="Gross Profit"
                  stroke="#0891B2"
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="netProfit"
                  name="Net Profit"
                  stroke="#059669"
                  strokeWidth={2}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </SectionCard>
    </div>
  )
}
