"use client";

import { useLanguage } from "./language";

import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { errorDescription } from "./api";
import { refreshActionLabel } from "./messages";
import { useDashboard } from "./shell";

export function SyncControl() {
  const { t, label: localizeLabel } = useLanguage();
  const { target, runtimeError, sync, mode, collectionLookbackHours } = useDashboard();
  const { pending, result, error, jobId, setJobId, expanded, setExpanded, run } = sync;
  const action = refreshActionLabel(mode, collectionLookbackHours);
  return (
    <div className="relative">
      <div className="flex">
        <Button className="rounded-r-none" onClick={() => run()} disabled={pending || !target || !!runtimeError}>
          <RefreshCw className={pending ? "motion-safe:animate-spin" : ""} />{pending ? t("Syncing…") : t(action.message, action.values)}
        </Button>
        <Button className="rounded-l-none border-l border-teal-600 px-2" aria-label={t("Sync status and recovery")} aria-expanded={expanded} aria-controls="sync-status" onClick={() => setExpanded(!expanded)}><ChevronDown /></Button>
      </div>
      {expanded && <section id="sync-status" aria-label={t("Sync status")} className="sync-popover">
        <h2 className="text-sm font-semibold">{t("Manual, bounded sync")}</h2>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">{t("No background worker. Checking status only reads a persisted job and never restarts it.")}</p>
        {pending && <p role="status" className="mt-3 text-sm">{t("Request in progress. Completion is not yet confirmed.")}</p>}
        {error && <div role="alert" className="mt-3 rounded-md bg-rose-50 p-3 text-xs leading-5 text-rose-900">{t(errorDescription(error.code) ?? "Sync was not confirmed. Check the persisted job before retrying.")}<p className="mt-1 font-mono">{error.code.replace(/[^a-z0-9_]/gi, "").slice(0, 64)}</p></div>}
        {result && <div role="status" className="mt-3">
          <Badge tone={result.data.status === "succeeded" ? "teal" : "amber"}>{result.data.status === "succeeded" && <Check className="size-3" />}{t("Job {status}", { status: localizeLabel(result.data.status) })}</Badge>
          <p className="mt-2 text-xs leading-5">{t("A succeeded job is not full coverage.")}{" "}{result.data.status === "partial" ? t("Some work remains incomplete.") : t("Read coverage and reason codes for observed limits.")}</p>
          {result.coverage.errors?.map((item, index) => <p key={index} className="mt-1 text-xs text-rose-800">{localizeLabel(item.code)}</p>)}
          {result.coverage.streams.flatMap((stream) => stream.reasons.map((reason, index) => <p key={`${stream.stream}:${index}`} className="mt-1 text-xs text-amber-900">{stream.stream}: {localizeLabel(reason.code)}</p>))}
        </div>}
        <form className="mt-4" onSubmit={(event) => { event.preventDefault(); void run(true); }}>
          <label htmlFor="job-id" className="mb-1.5 block text-xs font-medium">{t("Persisted job ID")}</label>
          <input id="job-id" className="input w-full font-mono text-xs" placeholder={t("Job ID from a sync response")} value={jobId} onChange={(event) => setJobId(event.target.value)} maxLength={128} />
          <Button type="submit" variant="outline" size="sm" className="mt-2 w-full" disabled={pending || !jobId || !target || !!runtimeError}>{t("Check job status")}</Button>
        </form>
        <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => setExpanded(false)}>{t("Close status")}</Button>
      </section>}
    </div>
  );
}
