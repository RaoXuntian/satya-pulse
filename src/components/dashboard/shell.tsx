"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import {
  AlertTriangle,
  Database,
  HardDrive,
  LayoutDashboard,
  ListFilter,
  Loader2,
  RefreshCw,
  Terminal,
  Waves,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/components/ui/utils";
import { LanguageToggle, useLanguage } from "./language";
import { formatCompactNumber, formatUtcTimestamp } from "./messages";
import { useSqlite } from "./sqlite-context";

export function DashboardShell({ children }: { children: ReactNode }) {
  const { t, language } = useLanguage();
  const pathname = usePathname() ?? "/";
  const { state, reloading, reload } = useSqlite();

  const target = state.status === "ready" ? state.target : null;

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
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <div className="dashboard-shell">
        <aside className="sidebar">
          <Link href="/" className="brand" aria-label="Satya Pulse home">
            <span className="flex size-9 items-center justify-center rounded-lg border border-teal-300/30 bg-teal-300/10 text-teal-200">
              <Waves className="size-5" />
            </span>
            <span>
              satya<span className="font-light text-slate-400">pulse</span>
              <span className="ml-0.5 text-teal-300">.</span>
            </span>
          </Link>

          <div className="sidebar-section-label">{t("Workspace")}</div>
          <nav aria-label="Main navigation" className="space-y-1">
            {navItems.map(({ href, label, icon: Icon, match }) => {
              const active = match(pathname);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn("nav-item", active && "active")}
                >
                  <Icon className="size-[18px] shrink-0" />
                  <span>{label}</span>
                  {active && <span className="ml-auto size-1.5 rounded-full bg-teal-300" />}
                </Link>
              );
            })}
          </nav>

          <div className="sidebar-target">
            <div className="sidebar-section-label !px-0 !pt-0">{t("Observing")}</div>
            <div className="flex items-center gap-3">
              {target?.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={target.avatarUrl}
                  alt={target.name ?? "Satya Nadella"}
                  className="size-9 rounded-lg border border-slate-600 object-cover"
                />
              ) : (
                <span className="avatar">SN</span>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-100">
                  {target?.name ?? "Satya Nadella"}
                </p>
                <p className="truncate text-xs text-slate-400">
                  @{target?.username ?? "satyanadella"}
                </p>
              </div>
            </div>
            {target?.followersCount ? (
              <p className="mt-3 font-mono text-[11px] text-slate-400">
                {formatCompactNumber(target.followersCount, language)} {t("Followers")}
              </p>
            ) : null}
          </div>

          <div className="sidebar-footer">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-300">
              <HardDrive className="size-3.5 text-teal-300" />
              {t("Public Observatory")}
            </div>
            <p className="text-xs leading-5 text-slate-400">
              {t("Tracking @satyanadella conversations")}
            </p>
            <div className="mt-4 border-t border-slate-700/70 pt-3 font-mono text-[10px] tracking-wide text-slate-500">
              SATYA PULSE · V0.2
            </div>
          </div>
        </aside>

        <div className="workspace">
          <header className="workspace-header flex-wrap py-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Waves className="size-4 text-teal-700" />
              <span className="font-medium text-foreground">
                @satyanadella
              </span>
              {state.status === "ready" && state.lastUpdatedAt && (
                <span className="hidden text-xs text-muted-foreground md:inline">
                  · {t("Last synced")}: {formatUtcTimestamp(state.lastUpdatedAt)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={reload}
                disabled={reloading || state.status === "loading"}
                title={t("Refresh Data")}
              >
                <RefreshCw className={cn("size-3.5", reloading && "animate-spin")} />
                <span className="hidden sm:inline">{t("Refresh Data")}</span>
              </Button>
              <LanguageToggle />
            </div>
          </header>

          <main id="main-content" tabIndex={-1} className="main-content">
            {state.status === "loading" ? (
              <div className="flex min-h-[45vh] flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                <Loader2 className="size-6 animate-spin text-teal-700" />
                <p>{t("Loading data…")}</p>
              </div>
            ) : state.status === "missing" ? (
              <MissingDatabaseGuide onRetry={reload} />
            ) : state.status === "error" ? (
              <Card className="mx-auto max-w-xl border-rose-200 bg-rose-50/40">
                <CardContent className="pt-6">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-700" />
                    <div className="space-y-3">
                      <h2 className="font-semibold text-rose-950">{t("Database load failed")}</h2>
                      <p className="font-mono text-xs text-rose-800">{state.message}</p>
                      <Button variant="outline" size="sm" onClick={reload}>
                        {t("Retry")}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : (
              children
            )}
          </main>

          <footer className="workspace-footer">
            <span>{t("Satya Pulse · @satyanadella")}</span>
            <Link href="/database/" className="text-teal-800 hover:underline">
              {t("Data & Sync")} →
            </Link>
          </footer>
        </div>
      </div>
    </>
  );
}

function MissingDatabaseGuide({ onRetry }: { onRetry: () => void }) {
  const { t, language } = useLanguage();
  return (
    <Card className="mx-auto max-w-2xl border-teal-200">
      <CardContent className="space-y-4 pt-6">
        <div className="flex items-center gap-2.5 text-teal-800">
          <Terminal className="size-5" />
          <h2 className="text-lg font-semibold">{t("Local SQLite database not found")}</h2>
        </div>
        <p className="text-sm leading-6 text-muted-foreground">
          {language === "zh"
            ? "当前静态网页直接从 public/data/satya.sqlite 读取推文数据。请在项目根目录执行以下命令之一生成数据库，然后点击“重试”："
            : "This static site reads tweets directly from public/data/satya.sqlite. Run one of the commands below in your terminal, then click Retry:"}
        </p>
        <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 font-mono text-xs leading-6 text-slate-100">
          {`# 1. Sync real @satyanadella tweets via X API v2 (uses .env.local X_BEARER_TOKEN)\nnpm run sync\n\n# 2. Or generate offline sample data with zero API calls\nnpm run db:seed`}
        </pre>
        <Button onClick={onRetry} size="sm">
          <RefreshCw className="size-3.5" />
          {t("Retry")}
        </Button>
      </CardContent>
    </Card>
  );
}
