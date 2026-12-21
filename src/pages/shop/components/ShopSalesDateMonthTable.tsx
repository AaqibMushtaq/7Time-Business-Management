import { formatINR } from "@/lib/shopAccounting"
import type { ShopSalesDateRow, ShopSalesMonthRow } from "@/services/shopService"

interface ShopSalesDateTableProps {
  rows: ShopSalesDateRow[]
  onSelectDate?: (date: string) => void
}

export function ShopSalesDateTable({ rows, onSelectDate }: ShopSalesDateTableProps) {
  if (rows.length === 0) {
    return <p className="text-xs text-[#66758A]">No sales recorded for any date in this filter.</p>
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-[#66758A] font-semibold">
          <tr>
            <th className="text-left px-3 py-2">Date</th>
            <th className="text-right px-3 py-2">Sales</th>
            <th className="text-right px-3 py-2">Retail</th>
            <th className="text-right px-3 py-2">Wholesale</th>
            <th className="text-right px-3 py-2">Total Sales</th>
            <th className="text-right px-3 py-2">Cost</th>
            <th className="text-right px-3 py-2">Profit</th>
            <th className="text-right px-3 py-2">Paid</th>
            <th className="text-right px-3 py-2">Due</th>
            {onSelectDate && <th className="text-right px-3 py-2">Action</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.date} className="hover:bg-slate-50/70">
              <td className="px-3 py-2 font-mono font-semibold text-[#172B4D]">{r.date}</td>
              <td className="px-3 py-2 text-right font-mono">{r.salesCount}</td>
              <td className="px-3 py-2 text-right font-mono text-[#52627A]">{formatINR(r.retailSales)}</td>
              <td className="px-3 py-2 text-right font-mono text-[#52627A]">{formatINR(r.wholesaleSales)}</td>
              <td className="px-3 py-2 text-right font-mono font-bold text-[#172B4D]">{formatINR(r.totalSales)}</td>
              <td className="px-3 py-2 text-right font-mono text-[#52627A]">{formatINR(r.totalCost)}</td>
              <td className={`px-3 py-2 text-right font-mono font-bold ${r.grossProfit < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {formatINR(r.grossProfit)}
              </td>
              <td className="px-3 py-2 text-right font-mono">{formatINR(r.amountPaid)}</td>
              <td className={`px-3 py-2 text-right font-mono font-semibold ${r.balanceDue > 0 ? "text-rose-600" : "text-[#52627A]"}`}>
                {formatINR(r.balanceDue)}
              </td>
              {onSelectDate && (
                <td className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => onSelectDate(r.date)}
                    className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    View Day
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface ShopSalesMonthTableProps {
  rows: ShopSalesMonthRow[]
  onSelectMonth?: (month: string) => void
}

export function ShopSalesMonthTable({ rows, onSelectMonth }: ShopSalesMonthTableProps) {
  if (rows.length === 0) {
    return <p className="text-xs text-[#66758A]">No monthly sales data in this filter.</p>
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-[#66758A] font-semibold">
          <tr>
            <th className="text-left px-3 py-2">Month</th>
            <th className="text-right px-3 py-2">Sales</th>
            <th className="text-right px-3 py-2">Retail</th>
            <th className="text-right px-3 py-2">Wholesale</th>
            <th className="text-right px-3 py-2">Total Sales</th>
            <th className="text-right px-3 py-2">Gross Profit</th>
            <th className="text-right px-3 py-2">Expenses</th>
            <th className="text-right px-3 py-2">Net Profit</th>
            <th className="text-right px-3 py-2">Due</th>
            {onSelectMonth && <th className="text-right px-3 py-2">Action</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.month} className="hover:bg-slate-50/70">
              <td className="px-3 py-2 font-semibold text-[#172B4D]">
                <span>{r.label}</span>
                <span className="ml-1.5 text-[10px] font-mono text-[#66758A]">({r.month})</span>
              </td>
              <td className="px-3 py-2 text-right font-mono">{r.salesCount}</td>
              <td className="px-3 py-2 text-right font-mono text-[#52627A]">{formatINR(r.retailSales)}</td>
              <td className="px-3 py-2 text-right font-mono text-[#52627A]">{formatINR(r.wholesaleSales)}</td>
              <td className="px-3 py-2 text-right font-mono font-bold text-[#2563EB]">{formatINR(r.totalSales)}</td>
              <td className={`px-3 py-2 text-right font-mono font-semibold ${r.grossProfit < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {formatINR(r.grossProfit)}
              </td>
              <td className="px-3 py-2 text-right font-mono text-amber-700">{formatINR(r.expensesTotal)}</td>
              <td className={`px-3 py-2 text-right font-mono font-bold ${r.netProfit < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {formatINR(r.netProfit)}
              </td>
              <td className={`px-3 py-2 text-right font-mono font-semibold ${r.balanceDue > 0 ? "text-rose-600" : "text-[#52627A]"}`}>
                {formatINR(r.balanceDue)}
              </td>
              {onSelectMonth && (
                <td className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => onSelectMonth(r.month)}
                    className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    View Month
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
