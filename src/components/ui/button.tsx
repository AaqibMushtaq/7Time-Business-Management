import * as React from "react"
import { cn } from "@/lib/utils"

const BUTTON_BASE_STYLES =
  "inline-flex items-center justify-center whitespace-nowrap rounded-lg text-sm font-semibold ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer"

const BUTTON_VARIANTS = {
  default: "bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-xs active:scale-[0.99]",
  destructive: "bg-[#B42318] text-white hover:bg-red-700 shadow-xs active:scale-[0.99]",
  outline: "border border-[#D9E0E8] bg-white hover:bg-[#F1F4F8] text-[#172B4D] shadow-xs active:scale-[0.99]",
  secondary: "bg-[#F1F4F8] border border-[#D9E0E8] text-[#172B4D] hover:bg-slate-200 shadow-xs active:scale-[0.99]",
  ghost: "hover:bg-[#F1F4F8] text-[#52627A] hover:text-[#172B4D]",
  link: "text-[#2563EB] hover:text-[#1D4ED8] underline-offset-4 hover:underline",
} as const

const BUTTON_SIZES = {
  default: "h-11 md:h-10 px-4 py-2",
  sm: "h-11 md:h-9 rounded-md px-3",
  lg: "h-12 md:h-11 rounded-md px-8",
  icon: "h-11 w-11 md:h-10 md:w-10",
} as const

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BUTTON_VARIANTS
  size?: keyof typeof BUTTON_SIZES
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", ...props }, ref) => {
    return (
      <button
        className={cn(BUTTON_BASE_STYLES, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className)}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button }
