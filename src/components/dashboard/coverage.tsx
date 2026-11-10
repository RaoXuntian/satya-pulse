"use client";

import { useLanguage } from "./language";

import { Activity, ChevronDown, CircleDot } from "lucide-react";
import type { CoverageDto } from "@/lib/contracts/read-models";
import { Badge } from "@/components/ui/badge";

export function incompleteCoverage(coverage: CoverageDto) {
  return coverage.streams.length === 0 || coverage.streams.some((stream) => stream.status !== "complete" || stream.truncated || stream.reasons.length > 0) ||
    coverage.pendingAncestorCount > 0 || coverage.beyondDepthCount > 0 || coverage.unvisitedRootCount > 0 ||
    coverage.openAncestorLookupCount > 0 || coverage.analysisBacklogCount > 0 ||
    (coverage.errors?.length ?? 0) > 0 || (coverage.jobStatus !== undefined && coverage.jobStatus !== "succeeded");
}

export function timestamp(value: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Invalid source timestamp" : `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function CoveragePanel({ coverage }: { coverage: CoverageDto }) {
  const { t, label: localizeLabel } = useLanguage();
  const incomplete = incompleteCoverage(coverage);
  return (
    <details className="group rounded-xl border border-border bg-card" open={coverage.streams.length === 0 || undefined}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-5 py-4 text-sm">
        <Activity className="size-4 text-teal-700" />
        <span className="font-medium">{t("Collection & coverage")}</span>
        <Badge tone={incomplete ? "amber" : "teal"}>
          <CircleDot className="size-3" />
          {coverage.streams.length === 0 ? t("Not run") : incomplete ? t("Partial / unverified") : t("Bounded snapshot")}
        </Badge>
        {coverage.jobStatus && <span className="text-muted-foreground">{t("Job: {status}", { status: localizeLabel(coverage.jobStatus) })}</span>}
        <ChevronDown className="ml-auto size-4 text-slate-400 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border px-5 py-4">
        <p className="mb-4 text-xs leading-5 text-muted-foreground">{t("Even a succeeded job is not full coverage. Search capability, historical completeness, quality, and deletion detection remain unverified.")}</p>
        <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-5">
          {[
            [t("Pending ancestry"), coverage.pendingAncestorCount],
            [t("Beyond depth cap"), coverage.beyondDepthCount],
            [t("Unvisited roots"), coverage.unvisitedRootCount],
            [t("Open parent lookups"), coverage.openAncestorLookupCount],
            [t("Analysis backlog"), coverage.analysisBacklogCount],
          ].map(([label, value]) => <div key={label} className="rounded-md bg-slate-50 p-3"><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 font-mono text-lg">{value}</dd></div>)}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">{t("Oldest analysis backlog: {time}. Diagnostic dimensions may overlap; do not add them together.", { time: t(timestamp(coverage.oldestAnalysisBacklogAt)) })}</p>
        {coverage.streams.length === 0 ? (
          <p className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{t("No stream coverage reported. Not run is not zero replies.")}</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <caption className="sr-only">{t("Per-stream collection coverage and reasons")}</caption>
              <thead className="border-b border-border text-muted-foreground"><tr>{[t("Stream / root"), t("Status"), t("Collected"), t("Last completed"), t("Reasons")].map((heading) => <th key={heading} className="px-2 py-2 font-medium">{heading}</th>)}</tr></thead>
              <tbody>{coverage.streams.map((stream) => (
                <tr key={`${stream.stream}:${stream.rootExternalId}`} className="border-b border-slate-100 align-top">
                  <th scope="row" className="max-w-56 break-all px-2 py-3 font-mono font-normal">{stream.stream}<span className="block text-slate-500">{stream.rootExternalId ?? t("Target stream")}</span></th>
                  <td className="px-2 py-3">{localizeLabel(stream.status)}{stream.truncated ? ` · ${t("truncated")}` : ""}</td>
                  <td className="px-2 py-3 font-mono">{stream.status === "not_run" ? t("Not collected") : stream.collectedCount}</td>
                  <td className="px-2 py-3">{t(timestamp(stream.lastCompletedAt))}</td>
                  <td className="px-2 py-3">{stream.reasons.map((reason) => localizeLabel(reason.code)).join(", ") || t("None reported")}</td>
                </tr>
              ))}</tbody>
            </table>
            {coverage.streams.map((stream) => (
              <p key={`window:${stream.stream}:${stream.rootExternalId}`} className="mt-2 break-all font-mono text-[11px] text-muted-foreground">
                {t("{stream} · window {window} · lower {lower} → completed {completed} · attempted {attempted}", { stream: stream.stream, window: stream.windowId ?? t("not reported"), lower: stream.lowerBound?.value ?? t("unknown"), completed: stream.completedThrough?.value ?? t("unknown"), attempted: t(timestamp(stream.lastAttemptAt)) })}
              </p>
            ))}
          </div>
        )}
        {coverage.errors?.map((error, index) => <p role="status" key={index} className="mt-2 text-sm text-rose-800">{t("Collection issue: {reason}", { reason: localizeLabel(error.code) })}</p>)}
      </div>
    </details>
  );
}
