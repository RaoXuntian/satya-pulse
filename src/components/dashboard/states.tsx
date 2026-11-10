"use client";

import { useLanguage } from "./language";

import { AlertCircle, ArrowRight, Database, RefreshCw, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ApiReadError, errorDescription } from "./api";

export function LoadingState({ label = "Loading the latest snapshot" }: { label?: string }) {
  const { t } = useLanguage();
  return (
    <Card aria-busy="true" aria-label={t(label)} className="p-6">
      <p role="status" className="mb-6 flex items-center gap-2 text-sm text-muted-foreground"><RefreshCw className="size-4 motion-safe:animate-spin" />{t(label)}…</p>
      <div className="grid gap-4 sm:grid-cols-3" aria-hidden="true">
        {[1, 2, 3].map((item) => <div key={item} className="h-24 rounded-lg bg-slate-100 motion-safe:animate-pulse" />)}
      </div>
      <div aria-hidden="true" className="mt-5 h-52 rounded-lg bg-slate-50 motion-safe:animate-pulse" />
    </Card>
  );
}

export function ErrorState({ error, retry, live = false }: { error: ApiReadError; retry?: () => void; live?: boolean }) {
  const { t } = useLanguage();
  return (
    <Card className="border-rose-200">
      <CardContent className="py-10">
        <div role="alert" className="mx-auto max-w-lg text-center">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-rose-50 text-rose-700"><ShieldAlert className="size-6" /></div>
          <h2 className="text-xl font-semibold">{live ? t("Live data unavailable") : t("We couldn’t load this view")}</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{t(errorDescription(error.code) ?? "The request failed. The view is unavailable; this does not mean there are no posts.")}</p>
          <p className="mt-3 font-mono text-xs text-rose-800">{error.status ? `HTTP ${error.status} · ` : ""}{error.code.replace(/[^a-z0-9_]/gi, "").slice(0, 64)}</p>
        </div>
        {retry && <div className="mt-6 text-center"><Button variant="outline" onClick={retry}><RefreshCw />{t("Retry read")}</Button></div>}
      </CardContent>
    </Card>
  );
}

export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-4 rounded-full border border-dashed border-slate-300 p-4 text-slate-400"><Database className="size-6" /></div>
      <h2 className="text-lg font-medium">{title}</h2>
      <div className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">{children}</div>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Notice({ children, title }: { title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-950">
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <div><p className="font-medium">{title}</p><div className="mt-1 leading-5 text-amber-900">{children}</div></div>
    </div>
  );
}

export function TextLink({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center gap-1 text-sm font-medium text-teal-800">{children}<ArrowRight className="size-3.5" /></span>;
}
