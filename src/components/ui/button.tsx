import * as React from "react";
import { cn } from "@/lib/utils";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "ghost" | "outline";
  size?: "sm" | "md";
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        "inline-flex items-center justify-center rounded-lg font-medium transition-colors cursor-pointer",
        variant === "default" && "bg-[rgba(167,139,250,.08)] text-[#d6d2e8] border border-[rgba(150,128,222,.14)] hover:bg-[rgba(167,139,250,.16)]",
        variant === "ghost" && "text-[rgba(207,205,218,.60)] hover:text-[#d6d2e8] hover:bg-[rgba(167,139,250,.06)]",
        variant === "outline" && "border border-[rgba(150,128,222,.14)] text-[#d6d2e8] hover:border-[rgba(167,139,250,.30)]",
        size === "sm" && "text-[11px] px-3 py-1",
        size === "md" && "text-xs px-4 py-1.5",
        className
      )}
      {...props}
    />
  )
);
Button.displayName = "Button";

export { Button };
