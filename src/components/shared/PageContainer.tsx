import React from "react"
import { cn } from "@/lib/utils"

export interface PageContainerProps {
  children: React.ReactNode
  className?: string
  maxWidth?: "full" | "7xl" | "6xl" | "5xl"
}

export function PageContainer({
  children,
  className,
  maxWidth = "7xl",
}: PageContainerProps) {
  const maxWidthClass = {
    full: "max-w-full",
    "7xl": "max-w-7xl",
    "6xl": "max-w-6xl",
    "5xl": "max-w-5xl",
  }[maxWidth]

  return (
    <div
      className={cn(
        "p-3 sm:p-4 lg:p-6 space-y-4 sm:space-y-5 w-full min-w-0 mx-auto animate-in fade-in-50 duration-200",
        maxWidthClass,
        className
      )}
    >
      {children}
    </div>
  )
}
