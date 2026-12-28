import type { ComponentProps } from "react";
import { cn } from "./utils";

export type BadgeTone = "slate" | "teal" | "emerald" | "indigo" | "amber" | "rose";

export function Badge({
  tone = "slate",
  className,
  ...props
}: ComponentProps<"span"> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-tight backdrop-blur-sm",
        {
          "border-slate-500/25 bg-slate-500/10 text-slate-300": tone === "slate",
          "border-cyan-400/30 bg-cyan-400/10 text-cyan-200": tone === "teal",
          "border-emerald-400/30 bg-emerald-400/10 text-emerald-200": tone === "emerald",
          "border-indigo-400/30 bg-indigo-400/10 text-indigo-200": tone === "indigo",
          "border-amber-400/30 bg-amber-400/10 text-amber-200": tone === "amber",
          "border-rose-400/30 bg-rose-400/10 text-rose-200": tone === "rose",
        },
        className,
      )}
      {...props}
    />
  );
}
