import { useMemo, useState } from "react"

export function useShopPagination<T>(items: T[], pageSize = 25) {
  const [page, setPage] = useState(1)
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize))
  const currentPage = Math.min(page, totalPages)

  const pageItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return items.slice(start, start + pageSize)
  }, [items, currentPage, pageSize])

  return {
    page: currentPage,
    setPage,
    totalPages,
    totalItems: items.length,
    pageSize,
    pageItems,
  }
}
