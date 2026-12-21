export function ShopPaginationBar({
  page,
  totalPages,
  totalItems,
  onPageChange,
}: {
  page: number
  totalPages: number
  totalItems: number
  onPageChange: (nextPage: number) => void
}) {
  if (totalPages <= 1) return null

  return (
    <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs text-[#52627A]">
      <span>
        Page <strong className="text-[#172B4D]">{page}</strong> of{" "}
        <strong className="text-[#172B4D]">{totalPages}</strong> ({totalItems} records)
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="px-2.5 py-1 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-50 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed font-medium"
        >
          Previous
        </button>
        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          className="px-2.5 py-1 rounded-lg border border-[#D9E0E8] bg-white hover:bg-slate-50 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed font-medium"
        >
          Next
        </button>
      </div>
    </div>
  )
}
