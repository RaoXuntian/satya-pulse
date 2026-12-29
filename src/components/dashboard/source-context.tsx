"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@/components/ui/utils";
import type { SourceFilter } from "@/lib/sqlite/queries";
import { useLanguage } from "./language";

const SOURCE_STORAGE_KEY = "satya-pulse-source";

interface SourceContextValue {
  readonly source: SourceFilter;
  readonly setSource: (next: SourceFilter) => void;
}

const SourceContext = createContext<SourceContextValue | null>(null);

function isValidSource(val: string | null): val is SourceFilter {
  return val === "all" || val === "x" || val === "xhs";
}

export function SourceProvider({ children }: { children: ReactNode }) {
  const [source, updateSource] = useState<SourceFilter>("all");

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlSource = params.get("source");
      if (isValidSource(urlSource)) {
        updateSource(urlSource);
        return;
      }
      const saved = window.localStorage.getItem(SOURCE_STORAGE_KEY);
      if (isValidSource(saved)) {
        updateSource(saved);
      }
    } catch {
      // Ignore URL/storage access issues.
    }
  }, []);

  const setSource = useCallback((next: SourceFilter) => {
    updateSource(next);
    try {
      window.localStorage.setItem(SOURCE_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
  }, []);

  const value = useMemo(() => ({ source, setSource }), [source, setSource]);
  return <SourceContext.Provider value={value}>{children}</SourceContext.Provider>;
}

export function useSource(): SourceContextValue {
  const ctx = useContext(SourceContext);
  if (!ctx) throw new Error("SourceProvider is required");
  return ctx;
}

export function SourceSwitcher({
  counts,
  compact = false,
  className,
}: {
  counts?: { readonly all: number; readonly x: number; readonly xhs: number };
  compact?: boolean;
  className?: string;
}) {
  const { t } = useLanguage();
  const { source, setSource } = useSource();

  const items: readonly { value: SourceFilter; label: string; count?: number; activeClass: string }[] = [
    {
      value: "all",
      label: t("All"),
      count: counts?.all,
      activeClass: "border-cyan-400/35 bg-cyan-400/18 text-cyan-100 shadow-[0_0_12px_-4px_rgba(34,211,238,0.6)]",
    },
    {
      value: "x",
      label: "X",
      count: counts?.x,
      activeClass: "border-slate-300/35 bg-white/[0.12] text-white shadow-[0_0_12px_-4px_rgba(255,255,255,0.3)]",
    },
    {
      value: "xhs",
      label: t("RedNote"),
      count: counts?.xhs,
      activeClass: "border-rose-400/40 bg-rose-500/20 text-rose-100 shadow-[0_0_14px_-4px_rgba(244,63,94,0.65)]",
    },
  ];

  return (
    <div
      role="group"
      aria-label={t("Source")}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full border border-white/[0.12] bg-slate-950/65 p-0.5 backdrop-blur-md",
        className,
      )}
    >
      {items.map((item) => {
        const active = source === item.value;
        return (
          <button
            key={item.value}
            type="button"
            aria-pressed={active}
            onClick={() => setSource(item.value)}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent font-medium transition-all duration-150",
              compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1 text-xs",
              active
                ? item.activeClass
                : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-200",
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span
                className={cn(
                  "font-mono text-[10px] tabular-nums",
                  active ? "opacity-90" : "text-slate-500",
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
