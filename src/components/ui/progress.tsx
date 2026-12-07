import * as React from "react";
import { cn } from "@/lib/utils";

interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: number;
  variant?: "default" | "fail";
}

const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(
  ({ className, value = 0, variant = "default", ...props }, ref) => (
    <div ref={ref} className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-[rgba(167,139,250,.08)]", className)} {...props}>
      <div
        className={cn(
          "h-full rounded-full transition-all duration-500",
          variant === "fail" ? "bg-[#f0457a]" : "bg-gradient-to-r from-[#a78bfa] to-[#d8b4fe]"
        )}
        style={{ width: `${Math.max(2, Math.min(100, value))}%` }}
      />
    </div>
  )
);
Progress.displayName = "Progress";

export { Progress };
