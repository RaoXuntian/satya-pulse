import type { ComponentProps } from "react";
import { cn } from "./utils";

export function Badge({
  tone = "slate",
  className,
  ...props
}: ComponentProps<"span"> & { tone?: "slate" | "teal" | "amber" | "rose" }) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium", {
        "border-slate-200 bg-slate-50 text-slate-600": tone === "slate",
        "border-teal-200 bg-teal-50 text-teal-800": tone === "teal",
        "border-amber-200 bg-amber-50 text-amber-900": tone === "amber",
        "border-rose-200 bg-rose-50 text-rose-800": tone === "rose",
      }, className)}
      {...props}
    />
  );
}
