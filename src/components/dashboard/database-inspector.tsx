"use client";

import { useMemo, type ReactNode } from "react";
import { CalendarRange, Database, History, Layers, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { cn } from "@/components/ui/utils";
import { getDatabaseSummary } from "@/lib/sqlite/queries";
import { useLanguage } from "./language";
import { formatUtcTimestamp, type Language } from "./messages";
import { useSqlite } from "./sqlite-context";

function formatStreamName(streamKey: string, language: Language): string {
  if (streamKey === "timeline") {
    return language === "zh" ? "X · 本人发帖" : "X · Authored Timeline";
  }
  if (streamKey === "mentions") {
    return language === "zh" ? "X · @提及" : "X · Mentions";
  }
  if (streamKey.startsWith("replies:")) {
    const id = streamKey.slice("replies:".length);
    return language === "zh" ? `X · 回复 · ${id}` : `X · Replies · ${id}`;
  }
  if (streamKey.startsWith("quotes:")) {
    const id = streamKey.slice("quotes:".length);
    return language === "zh" ? `X · 引用 · ${id}` : `X · Quotes · ${id}`;
  }
  if (streamKey.startsWith("xhs:search:")) {
    const kw = streamKey.slice("xhs:search:".length);
    return language === "zh" ? `小红书 · 关键词「${kw}」` : `RedNote · Keyword "${kw}"`;
  }
  return streamKey;
}

export function DatabaseInspectorPage() {
  const { t, language } = useLanguage();
  const { state } = useSqlite();

  const summary = useMemo(() => {
    if (state.status !== "ready") return null;
    return getDatabaseSummary(state.db);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (state.status !== "ready" || !summary) return null;

  return (
    <div className="space-y-6">
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="signal-dot" aria-hidden="true" />
            DATA COVERAGE · SYNC STATUS
          </p>
          <h1>{t("Data Coverage & Sync History")}</h1>
          <p className="mt-2.5 max-w-2xl text-sm leading-6 text-slate-400">
            {t("Overview of archived posts, collection streams, and recent sync runs.")}
          </p>
        </div>
        {summary.lastUpdatedAt && (
          <Badge tone="teal" className="px-3 py-1 font-mono tabular-nums">
            {formatUtcTimestamp(summary.lastUpdatedAt)}
          </Badge>
        )}
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatBox
          label={t("Total Posts")}
          value={summary.counts.totalPosts}
          detail={`X ${summary.counts.xPosts} · ${t("RedNote")} ${summary.counts.xhsNotes + summary.counts.xhsComments}`}
          icon={<Database className="size-4" />}
          orbClass="border-cyan-400/35 bg-cyan-400/15 text-cyan-300"
        />
        <StatBox
          label={t("Participants")}
          value={summary.counts.totalUsers}
          detail={`@${summary.target.username ?? "satyanadella"} · ${t("RedNote")}`}
          icon={<Users className="size-4" />}
          orbClass="border-indigo-400/35 bg-indigo-400/15 text-indigo-300"
        />
        <StatBox
          label={t("Collection Streams")}
          value={summary.cursors.length}
          detail={`${summary.counts.xhsNotes} ${t("notes")} · ${summary.counts.xhsComments} ${t("comments")}`}
          icon={<Layers className="size-4" />}
          orbClass="border-emerald-400/35 bg-emerald-400/15 text-emerald-300"
        />
        <StatBox
          label={t("Date Span (UTC)")}
          value={summary.earliestPostAt ? summary.earliestPostAt.slice(0, 10) : "—"}
          detail={summary.latestPostAt ? `→ ${summary.latestPostAt.slice(0, 10)}` : "—"}
          icon={<CalendarRange className="size-4" />}
          orbClass="border-violet-400/35 bg-violet-400/15 text-violet-300"
        />
      </div>

      {/* Collection Streams Table */}
      <Card className="overflow-hidden">
        <CardHeader className="items-center">
          <div className="flex items-center gap-3">
            <span className="flex size-8 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-300">
              <Layers className="size-4" />
            </span>
            <h2 className="section-title">{t("Collection Streams")}</h2>
          </div>
          <Badge tone="teal" className="font-mono tabular-nums">
            {summary.cursors.length}
          </Badge>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-white/[0.03] font-mono text-[10px] tracking-wider text-slate-400 uppercase">
              <tr>
                <th className="px-5 py-3 font-medium">{t("Stream")}</th>
                <th className="px-5 py-3 font-medium">{t("Latest Checkpoint")}</th>
                <th className="px-5 py-3 font-medium">{t("Tracked Count")}</th>
                <th className="px-5 py-3 font-medium">{t("Status")}</th>
                <th className="px-5 py-3 font-medium">{t("Last Updated")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {summary.cursors.map((cur) => (
                <tr key={cur.streamKey} className="transition hover:bg-white/[0.025]">
                  <td className="px-5 py-3 font-medium text-slate-100">
                    {formatStreamName(cur.streamKey, language)}
                  </td>
                  <td className="px-5 py-3 font-mono text-slate-400 tabular-nums">
                    {cur.sinceId ?? "—"}
                  </td>
                  <td className="px-5 py-3 font-mono text-slate-200 tabular-nums">
                    {cur.lastKnownCount ?? "—"}
                  </td>
                  <td className="px-5 py-3">
                    <Badge
                      tone={
                        cur.status === "complete"
                          ? "emerald"
                          : cur.status === "error"
                            ? "rose"
                            : "amber"
                      }
                    >
                      {cur.status}
                    </Badge>
                  </td>
                  <td className="px-5 py-3 font-mono text-slate-400 tabular-nums">
                    {formatUtcTimestamp(cur.lastSyncedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Recent Sync History Table */}
      <Card className="overflow-hidden">
        <CardHeader className="items-center">
          <div className="flex items-center gap-3">
            <span className="flex size-8 items-center justify-center rounded-lg border border-indigo-400/25 bg-indigo-400/10 text-indigo-300">
              <History className="size-4" />
            </span>
            <h2 className="section-title">{t("Recent Sync History")}</h2>
          </div>
          <Badge tone="indigo" className="font-mono tabular-nums">
            {summary.recentRuns.length}
          </Badge>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-white/[0.03] font-mono text-[10px] tracking-wider text-slate-400 uppercase">
              <tr>
                <th className="px-5 py-3 font-medium">#</th>
                <th className="px-5 py-3 font-medium">{t("Mode")}</th>
                <th className="px-5 py-3 font-medium">{t("Status")}</th>
                <th className="px-5 py-3 font-medium">{t("Posts Updated")}</th>
                <th className="px-5 py-3 font-medium">{t("Users Updated")}</th>
                <th className="px-5 py-3 font-medium">{t("Completed At")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {summary.recentRuns.map((run) => (
                <tr key={run.id} className="transition hover:bg-white/[0.025]">
                  <td className="px-5 py-3 font-mono text-slate-400 tabular-nums">#{run.id}</td>
                  <td className="px-5 py-3 font-medium text-slate-200">{run.mode}</td>
                  <td className="px-5 py-3">
                    <Badge
                      tone={
                        run.status === "succeeded"
                          ? "emerald"
                          : run.status === "failed"
                            ? "rose"
                            : "amber"
                      }
                    >
                      {run.status}
                    </Badge>
                  </td>
                  <td className="px-5 py-3 font-mono text-slate-200 tabular-nums">
                    {run.postsSaved}
                  </td>
                  <td className="px-5 py-3 font-mono text-slate-200 tabular-nums">
                    {run.usersSaved}
                  </td>
                  <td className="px-5 py-3 font-mono text-slate-400 tabular-nums">
                    {formatUtcTimestamp(run.finishedAt ?? run.startedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function StatBox({
  label,
  value,
  detail,
  icon,
  orbClass,
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: ReactNode;
  orbClass: string;
}) {
  return (
    <Card className="transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.16]">
      <CardContent className="py-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-400">{label}</p>
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-lg border",
              orbClass,
            )}
          >
            {icon}
          </span>
        </div>
        <p className="mt-3 font-mono text-2xl font-semibold tracking-tight text-white tabular-nums">
          {value}
        </p>
        <p className="mt-1.5 truncate font-mono text-[11px] text-slate-400">{detail}</p>
      </CardContent>
    </Card>
  );
}
