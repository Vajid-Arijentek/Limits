import * as React from "react";
import { cn } from "@/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-[rgba(167,139,250,.22)] text-[#a6a0c8] bg-[rgba(167,139,250,.06)]",
        running: "border-[rgba(46,230,160,.35)] text-[#43eca8] bg-[rgba(46,230,160,.06)]",
        done: "border-[rgba(46,230,160,.30)] text-[#38e9a4]",
        failed: "border-[rgba(240,69,122,.40)] text-[#f0457a] bg-[rgba(240,69,122,.08)]",
        queued: "border-[rgba(150,128,222,.10)] text-[rgba(207,205,218,.36)]",
        waiting: "border-[rgba(150,128,222,.08)] text-[rgba(207,205,218,.36)]",
      },
    },
    defaultVariants: { variant: "default" },
  }
);

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
