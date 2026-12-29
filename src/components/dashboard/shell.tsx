"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  Database,
  LayoutDashboard,
  ListFilter,
  Loader2,
  Radio,
  Sparkles,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/components/ui/utils";
import { getSourceCounts } from "@/lib/sqlite/queries";
import { LanguageToggle, useLanguage } from "./language";
import { formatCompactNumber, formatUtcTimestamp } from "./messages";
import { SourceSwitcher, useSource } from "./source-context";
import { useSqlite } from "./sqlite-context";

export function DashboardShell({ children }: { children: ReactNode }) {
  const { t, language } = useLanguage();
  const { source } = useSource();
  const pathname = usePathname() ?? "/";
  const { state } = useSqlite();

  const target = state.status === "ready" ? state.target : null;
  const sourceCounts = useMemo(() => {
    if (state.status !== "ready") return undefined;
    return getSourceCounts(state.db);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const navItems = [
    { href: "/", label: t("Overview"), icon: LayoutDashboard, match: (p: string) => p === "/" },
    {
      href: "/feed/",
      label: t("Feed"),
      icon: ListFilter,
      match: (p: string) => p.startsWith("/feed") || p.startsWith("/post"),
    },
    {
      href: "/database/",
      label: t("Data & Sync"),
      icon: Database,
      match: (p: string) => p.startsWith("/database"),
    },
  ];

  return (
    <>
      <div className="app-backdrop" aria-hidden="true" />
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>

      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-inner">
            {/* Brand */}
            <Link href="/" className="brand" aria-label="Satya Pulse home">
              <span className="brand-mark">
                <Activity className="size-[18px]" strokeWidth={2.2} />
              </span>
              <span className="flex items-baseline">
                <span className="tracking-tight text-white">satya</span>
                <span className="font-normal text-slate-400">pulse</span>
                <span className={cn("ml-0.5", source === "xhs" ? "text-rose-400" : "text-cyan-400")}>.</span>
              </span>
            </Link>

            {/* Desktop Center Segmented Navigation */}
            <nav aria-label="Main navigation" className="nav-pill-group hidden md:inline-flex">
              {navItems.map(({ href, label, icon: Icon, match }) => {
                const active = match(pathname);
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn("nav-pill", active && "active")}
                  >
                    <Icon className={cn("size-[15px] shrink-0", active ? "text-cyan-300" : "text-slate-400")} />
                    <span>{label}</span>
                    {active && <span className="ml-0.5 size-1.5 rounded-full bg-cyan-300 shadow-[0_0_8px_#22d3ee]" />}
                  </Link>
                );
              })}
            </nav>

            {/* Right Source Switcher, Target Pill & Language Toggle */}
            <div className="flex items-center gap-2.5">
              <SourceSwitcher counts={sourceCounts} compact className="hidden lg:inline-flex" />

              <div className="hidden items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] py-1 pr-3 pl-1.5 xl:flex">
                {source === "xhs" ? (
                  <>
                    <span className="flex size-6 items-center justify-center rounded-full bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/45">
                      <Sparkles className="size-3.5" />
                    </span>
                    <span className="font-mono text-xs font-medium text-rose-100">
                      {language === "zh" ? "小红书 · 微软生态" : "RedNote · Microsoft"}
                    </span>
                  </>
                ) : (
                  <>
                    {target?.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={target.avatarUrl}
                        alt={target.name ?? "Satya Nadella"}
                        className="size-6 rounded-full object-cover ring-1 ring-cyan-400/50"
                      />
                    ) : (
                      <span className="flex size-6 items-center justify-center rounded-full bg-cyan-400/15 font-mono text-[10px] font-semibold text-cyan-200 ring-1 ring-cyan-400/40">
                        SN
                      </span>
                    )}
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-medium text-slate-200">
                        @{target?.username ?? "satyanadella"}
                      </span>
                      {target?.followersCount ? (
                        <span className="font-mono text-[11px] text-slate-400">
                          · {formatCompactNumber(target.followersCount, language)}
                        </span>
                      ) : null}
                    </div>
                  </>
                )}
              </div>

              <LanguageToggle />
            </div>
          </div>

          {/* Mobile & Tablet Navigation + Source Switcher Strip */}
          <div className="flex flex-col gap-2 border-t border-white/[0.06] px-3 py-2 lg:hidden">
            <nav aria-label="Mobile navigation" className="flex items-center gap-1 overflow-x-auto md:hidden">
              {navItems.map(({ href, label, icon: Icon, match }) => {
                const active = match(pathname);
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn("nav-pill flex-1 justify-center", active && "active")}
                  >
                    <Icon className={cn("size-3.5 shrink-0", active ? "text-cyan-300" : "text-slate-400")} />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="flex justify-center">
              <SourceSwitcher counts={sourceCounts} compact />
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="main-content">
          {state.status === "loading" ? (
            <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-sm text-slate-400">
              <div className="relative flex size-12 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 shadow-[0_0_32px_-8px_rgba(34,211,238,0.65)]">
                <Loader2 className="size-5 animate-spin text-cyan-300" />
              </div>
              <p className="font-mono text-xs tracking-wide text-slate-300">{t("Loading data…")}</p>
            </div>
          ) : state.status === "missing" ? (
            <MissingDataState />
          ) : state.status === "error" ? (
            <Card className="mx-auto max-w-xl border-rose-500/30 bg-rose-950/25">
              <CardContent className="py-6">
                <div className="flex items-start gap-3.5">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
                    <AlertTriangle className="size-4" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 className="text-base font-semibold text-rose-100">{t("Unable to load data")}</h2>
                    <p className="text-sm leading-6 text-rose-200/80">
                      {t("Conversation data could not be loaded. Please try again later.")}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : (
            children
          )}
        </main>

        <footer className="workspace-footer">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] text-slate-400">
              <Radio className={cn("size-3.5", source === "xhs" ? "text-rose-400" : "text-cyan-400")} />
              {t("Satya Pulse · Multi-Source")}
            </span>
            {state.status === "ready" && state.lastUpdatedAt && (
              <span className="font-mono text-[11px] text-slate-500">
                · {t("Last synced")}: {formatUtcTimestamp(state.lastUpdatedAt)}
              </span>
            )}
          </div>
          <Link
            href="/database/"
            className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-cyan-300 transition hover:text-cyan-200"
          >
            {t("Data & Sync")} →
          </Link>
        </footer>
      </div>
    </>
  );
}

function MissingDataState() {
  const { t } = useLanguage();
  return (
    <Card className="mx-auto max-w-xl">
      <CardContent className="space-y-2 py-8 text-center">
        <h2 className="text-lg font-semibold text-white">{t("No data available")}</h2>
        <p className="text-sm leading-6 text-slate-400">
          {t("No synced conversation data is available yet.")}
        </p>
      </CardContent>
    </Card>
  );
}
