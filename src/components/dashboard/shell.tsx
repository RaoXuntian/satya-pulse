"use client";

import { useLanguage, LanguageToggle } from "./language";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Activity, ArrowUpRight, FlaskConical, LayoutDashboard, ListFilter, LockKeyhole, Radio, RefreshCw, Target, Waves } from "lucide-react";
import type { Mode } from "@/lib/contracts/domain";
import type { RuntimeStatusDto } from "@/lib/runtime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiReadError, isTargets, type TargetSummary, type TargetsPayload } from "./api";
import { useApi, type ReadState } from "./use-api";
import { useSync } from "./use-sync";
import { ErrorState, LoadingState } from "./states";
import { refreshWindowCopy } from "./messages";
import { SyncControl } from "./sync-control";
import { cn } from "@/components/ui/utils";
import { useXLogin, XLoginControl } from "./x-login";

const DashboardContext = createContext<{
  mode: Mode;
  target: TargetSummary | undefined;
  targets: ReadState<TargetsPayload>;
  generation: number;
  refresh: () => void;
  sync: ReturnType<typeof useSync>;
  targetError?: ApiReadError;
  runtimeError?: ApiReadError;
  readOnly: boolean;
  collectionLookbackHours: number;
} | null>(null);

export function useDashboard() {
  const context = useContext(DashboardContext);
  if (!context) throw new Error("Dashboard provider required");
  return context;
}

export function DashboardShell({ status, children }: { status: RuntimeStatusDto; children: ReactNode }) {
  const { t } = useLanguage();
  const pathname = usePathname();
  const params = useSearchParams();
  const [generation, setGeneration] = useState(0);
  const runtimeError = "error" in status ? new ApiReadError(status.error.code, 503) : undefined;
  const login = useXLogin(status.readOnly === true && status.mode === "live" && !runtimeError);
  const { state: targets, refresh: refreshTargets } = useApi(runtimeError ? null : `/api/targets?mode=${status.mode}`, status.mode, isTargets, generation);
  const configured = targets.status === "success" ? targets.response.data.targets.find((item) => item.enabled && item.handle.replace(/^@/, "").toLowerCase() === "satyanadella") : undefined;
  const requested = params.get("targetId");
  const target = configured && (!requested || requested === configured.id) ? configured : undefined;
  const targetError = targets.status === "error" ? targets.error :
    targets.status === "success" && !target ? new ApiReadError(requested ? "invalid_input" : "target_unavailable", 0) : undefined;
  const refresh = useCallback(() => {
    setGeneration((value) => value + 1);
    refreshTargets();
  }, [refreshTargets]);
  const readOnly = status.readOnly === true && !login.signedIn;
  const collectionLookbackHours = status.collectionLookbackHours ?? 24;
  const windowCopy = refreshWindowCopy(collectionLookbackHours);
  const sync = useSync({ mode: status.mode, targetId: target?.id, disabled: !!runtimeError || readOnly, refresh });
  const navigation = [
    { href: "/", label: t("Overview"), icon: LayoutDashboard },
    { href: "/feed", label: t("Feed"), icon: ListFilter },
    { href: "/targets", label: t("Targets"), icon: Target },
  ];

  return (
    <DashboardContext.Provider value={{ mode: status.mode, target, targets, generation, refresh, sync, targetError, runtimeError, readOnly, collectionLookbackHours }}>
      <a className="skip-link" href="#main-content">{t("Skip to content")}</a>
      <div className="dashboard-shell">
        <aside className="sidebar">
          <Link href="/" className="brand" aria-label={t("Satya Pulse home")}>
            <span className="flex size-9 items-center justify-center rounded-lg border border-teal-300/30 bg-teal-300/10 text-teal-200"><Waves className="size-6" /></span>
            <span>satya<span className="font-light text-slate-400">pulse</span><span className="ml-1 text-teal-300">.</span></span>
          </Link>
          <div className="sidebar-section-label">{t("Workspace")}</div>
          <nav aria-label={t("Main navigation")} className="space-y-1">
            {navigation.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href) || (href === "/feed" && pathname.startsWith("/posts/"));
              return <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn("nav-item", active && "active")}><Icon className="size-[18px]" />{label}{active && <span className="ml-auto size-1.5 rounded-full bg-teal-300" />}</Link>;
            })}
          </nav>
          <div className="sidebar-target">
            <div className="sidebar-section-label !px-0 !pt-0">{t("Following")}</div>
            <div className="flex items-center gap-3"><span className="avatar">SN</span><div><p className="text-sm font-medium text-slate-100">Satya Nadella</p><p className="text-xs text-slate-400">@satyanadella</p></div></div>
            <p className="mt-4 flex items-center gap-2 text-xs text-slate-400"><span className="size-1.5 rounded-full bg-teal-300" />{t("Single-target workspace")}</p>
          </div>
          <div className="sidebar-footer">
            <div className="mb-3 flex items-center gap-2 text-xs font-medium text-slate-300"><LockKeyhole className="size-3.5" />{t("Bounded by design")}</div>
            <p className="text-xs leading-5 text-slate-400">{t("Observed conversation.")}<br />{t("Not the whole conversation.")}</p>
            <div className="mt-5 border-t border-slate-700/70 pt-4 font-mono text-[10px] tracking-wide text-slate-500">SATYA PULSE / V0.1</div>
          </div>
        </aside>
        <div className="workspace">
          <header className="workspace-header flex-wrap py-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground"><Radio className="size-4 text-teal-700" /><span>{t("Conversation intelligence")}</span><span className="hidden text-slate-300 sm:inline">/</span><span className="hidden sm:inline">{t("X · public conversation")}</span></div>
            <div className="flex max-w-full flex-wrap items-center gap-3">
              <span className="hidden items-center gap-1 font-mono text-[10px] tracking-wider text-muted-foreground lg:flex"><Activity className="size-3" />{t("COVERAGE ≠ COMPLETENESS")}</span>
              <LanguageToggle />
              {status.readOnly && status.mode === "live" && <XLoginControl login={login} />}
            </div>
          </header>
          <div className={cn("mode-banner", status.mode === "live" && "live")}>
            {status.mode === "demo" ? <FlaskConical className="size-4 shrink-0" /> : <LockKeyhole className="size-4 shrink-0" />}
            <strong>{status.mode === "demo" ? t("Sample Data") : runtimeError ? t("Live unavailable") : t("Live")}</strong>
            <span>{status.mode === "demo" ? t("Synthetic workspace. No real posts or X requests.") : t("No sample fallback. Live access must be explicitly authorized.")}</span>
            <Badge className="ml-auto hidden sm:inline-flex" tone={status.mode === "demo" ? "teal" : "rose"}>{status.mode === "demo" ? t("DEMO") : t("LIVE")}</Badge>
          </div>
          <main id="main-content" tabIndex={-1} className="main-content">
            {params.get("login") === "failed" && <p role="alert" className="mb-4 text-sm text-rose-800">{t("X sign-in failed or expired. No refresh was started.")}</p>}
            {status.mode === "live" && <p className="mb-4 text-xs text-muted-foreground">{t(windowCopy.message, windowCopy.values)}</p>}
            {children}
          </main>
          <footer className="workspace-footer"><span>{t("Heuristic text emotion, not a measure of public opinion.")}</span><a href="/api/status" className="inline-flex items-center gap-1">{t("Runtime status")}<ArrowUpRight className="size-3" /></a></footer>
        </div>
      </div>
    </DashboardContext.Provider>
  );
}

export function PageHeader({ eyebrow, title, description, actions = true }: { eyebrow: string; title: string; description: string; actions?: boolean }) {
  const { t } = useLanguage();
  const { refresh, runtimeError, readOnly } = useDashboard();
  return (
    <div className="page-heading">
      <div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p></div>
      {actions && <div className="flex shrink-0 items-center gap-2"><Button variant="outline" aria-label={t("Refresh snapshot")} onClick={refresh} disabled={!!runtimeError}><RefreshCw /></Button>{readOnly ? <Badge>{t("Public read-only view")}</Badge> : <SyncControl />}</div>}
    </div>
  );
}

export function TargetGate({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const { runtimeError, targetError, target, mode, refresh } = useDashboard();
  if (runtimeError) return <ErrorState live error={runtimeError} />;
  if (targetError) return <ErrorState live={mode === "live"} error={targetError} retry={refresh} />;
  if (!target) return <LoadingState label={t("Loading target configuration")} />;
  return children;
}
