"use client";

import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { getDatabaseSummary } from "@/lib/sqlite/queries";
import { useLanguage } from "./language";
import { formatUtcTimestamp, type Language } from "./messages";
import { useSqlite } from "./sqlite-context";

function formatStreamName(streamKey: string, language: Language): string {
  if (streamKey === "timeline") {
    return language === "zh" ? "本人发帖" : "Authored Timeline";
  }
  if (streamKey === "mentions") {
    return language === "zh" ? "@提及" : "Mentions";
  }
  if (streamKey.startsWith("replies:")) {
    const id = streamKey.slice("replies:".length);
    return language === "zh" ? `回复 · ${id}` : `Replies · ${id}`;
  }
  if (streamKey.startsWith("quotes:")) {
    const id = streamKey.slice("quotes:".length);
    return language === "zh" ? `引用 · ${id}` : `Quotes · ${id}`;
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
          <p className="eyebrow">DATA COVERAGE · SYNC STATUS</p>
          <h1>{t("Data Coverage & Sync History")}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {t("Overview of archived posts, collection streams, and recent sync runs.")}
          </p>
        </div>
        {summary.lastUpdatedAt && (
          <Badge tone="teal">{formatUtcTimestamp(summary.lastUpdatedAt)}</Badge>
        )}
      </div>

      {/* Summary cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatBox
          label={t("Total Posts")}
          value={summary.counts.totalPosts}
          detail={`${summary.counts.authoredPosts} ${t("Authored")} · ${summary.counts.feedbackPosts} ${t("All Feedback")}`}
        />
        <StatBox
          label={t("Participants")}
          value={summary.counts.totalUsers}
          detail={`@${summary.target.username ?? "satyanadella"}`}
        />
        <StatBox
          label={t("Collection Streams")}
          value={summary.cursors.length}
          detail={`${summary.counts.replyPosts} ${t("Replies")} · ${summary.counts.quotePosts} ${t("Quotes")}`}
        />
        <StatBox
          label={t("Date Span (UTC)")}
          value={summary.earliestPostAt ? summary.earliestPostAt.slice(0, 10) : "—"}
          detail={summary.latestPostAt ? `→ ${summary.latestPostAt.slice(0, 10)}` : "—"}
        />
      </div>

      {/* Collection Streams Table */}
      <Card>
        <CardHeader>
          <h2 className="section-title">{t("Collection Streams")}</h2>
          <Badge>{summary.cursors.length}</Badge>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-slate-50 text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t("Stream")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Latest Checkpoint")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Tracked Count")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Status")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Last Updated")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {summary.cursors.map((cur) => (
                <tr key={cur.streamKey}>
                  <td className="px-4 py-2 font-medium">{formatStreamName(cur.streamKey, language)}</td>
                  <td className="px-4 py-2 font-mono text-muted-foreground">{cur.sinceId ?? "—"}</td>
                  <td className="px-4 py-2 font-mono">{cur.lastKnownCount ?? "—"}</td>
                  <td className="px-4 py-2">
                    <Badge tone={cur.status === "complete" ? "teal" : cur.status === "error" ? "rose" : "amber"}>
                      {cur.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-2 font-mono text-muted-foreground">
                    {formatUtcTimestamp(cur.lastSyncedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Recent Sync History Table */}
      <Card>
        <CardHeader>
          <h2 className="section-title">{t("Recent Sync History")}</h2>
          <Badge>{summary.recentRuns.length}</Badge>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-slate-50 text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">#</th>
                <th className="px-4 py-2.5 font-medium">{t("Mode")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Status")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Posts Updated")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Users Updated")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Completed At")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {summary.recentRuns.map((run) => (
                <tr key={run.id}>
                  <td className="px-4 py-2 font-mono">#{run.id}</td>
                  <td className="px-4 py-2">{run.mode}</td>
                  <td className="px-4 py-2">
                    <Badge tone={run.status === "succeeded" ? "teal" : run.status === "failed" ? "rose" : "amber"}>
                      {run.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-2 font-mono">{run.postsSaved}</td>
                  <td className="px-4 py-2 font-mono">{run.usersSaved}</td>
                  <td className="px-4 py-2 font-mono text-muted-foreground">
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
}: {
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <Card>
      <CardContent className="pt-5">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="mt-2 font-mono text-2xl font-semibold">{value}</p>
        <p className="mt-1.5 truncate text-xs text-muted-foreground">{detail}</p>
      </CardContent>
    </Card>
  );
}
