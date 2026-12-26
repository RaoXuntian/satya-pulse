"use client";

import { useMemo, useState } from "react";
import { Database, Play, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { getDatabaseSummary } from "@/lib/sqlite/queries";
import type { SqlScalar } from "@/lib/sqlite/schema";
import { useLanguage } from "./language";
import { formatUtcTimestamp } from "./messages";
import { useSqlite } from "./sqlite-context";

const DEFAULT_SQL_QUERY = `SELECT
  p.id,
  u.username,
  p.created_day,
  p.sentiment,
  p.like_count,
  substr(replace(p.text, char(10), ' '), 1, 90) AS preview
FROM posts p
LEFT JOIN users u ON u.id = p.author_id
WHERE p.is_target_authored = 1
ORDER BY p.like_count DESC
LIMIT 10;`;

function isReadOnlySql(sql: string): boolean {
  const stripped = sql
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();
  if (!stripped) return false;
  return /^(?:SELECT|WITH|EXPLAIN)\b/i.test(stripped) &&
    !/\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|REPLACE|VACUUM|PRAGMA)\b/i.test(stripped);
}

export function DatabaseInspectorPage() {
  const { t, language } = useLanguage();
  const { state } = useSqlite();
  const [sqlText, setSqlText] = useState(DEFAULT_SQL_QUERY);
  const [queryResult, setQueryResult] = useState<{
    columns: string[];
    rows: Record<string, SqlScalar>[];
    elapsedMs: number;
  } | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);

  const summary = useMemo(() => {
    if (state.status !== "ready") return null;
    return getDatabaseSummary(state.db);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (state.status !== "ready" || !summary) return null;
  const activeDb = state.db;

  function executePlaygroundSql() {
    setQueryError(null);
    if (!isReadOnlySql(sqlText)) {
      setQueryError(t("Only SELECT / WITH / PRAGMA / EXPLAIN queries are permitted in the browser inspector."));
      return;
    }
    try {
      const t0 = performance.now();
      const rows = activeDb.queryAll<Record<string, SqlScalar>>(sqlText);
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      setQueryResult({ columns, rows: rows.slice(0, 200), elapsedMs });
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-6">
      <div className="page-heading">
        <div>
          <p className="eyebrow">LOCAL SQLITE · WASM ENGINE</p>
          <h1>{t("SQLite Tables & Sync History")}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {t(
              "Inspect local database metrics, incremental cursors, sync logs, and run read-only SQL queries directly in your browser.",
            )}
          </p>
        </div>
        <Badge tone="teal">{(state.byteSize / 1024).toFixed(1)} KB</Badge>
      </div>

      {/* Table summary cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatBox
          label="posts (total)"
          value={summary.counts.totalPosts}
          detail={`${summary.counts.authoredPosts} Satya · ${summary.counts.feedbackPosts} feedback`}
        />
        <StatBox
          label="users"
          value={summary.counts.totalUsers}
          detail={`Target ID: ${summary.target.id}`}
        />
        <StatBox
          label="sync_cursors"
          value={summary.cursors.length}
          detail={`${summary.counts.replyPosts} replies · ${summary.counts.quotePosts} quotes`}
        />
        <StatBox
          label={language === "zh" ? "时间跨度" : "Date Span (UTC)"}
          value={summary.earliestPostAt ? summary.earliestPostAt.slice(0, 10) : "—"}
          detail={summary.latestPostAt ? `→ ${summary.latestPostAt.slice(0, 10)}` : "—"}
        />
      </div>

      {/* CLI Sync Usage Hint */}
      <Card className="border-teal-200 bg-teal-50/30">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-5">
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-semibold text-teal-950">
              <Terminal className="size-4 text-teal-700" />
              {language === "zh"
                ? "在终端同步最新 X API v2 推文到本地 SQLite"
                : "Update local SQLite from X API v2 via CLI"}
            </p>
            <p className="text-xs text-muted-foreground">
              {language === "zh"
                ? "基于 sync_cursors 自动使用 since_id 增量拉取，不重复消耗额度；同步完成后点右上角“重载数据库”即可刷新。"
                : "Uses saved since_id cursors to pull only new posts; click 'Reload SQLite' in the top bar after running."}
            </p>
          </div>
          <code className="rounded-md bg-slate-900 px-3.5 py-2 font-mono text-xs text-teal-200">
            npm run sync
          </code>
        </CardContent>
      </Card>

      {/* Read-Only SQL Playground */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Database className="size-4 text-teal-700" />
            <div>
              <h2 className="section-title">{t("Read-Only SQL Playground")}</h2>
              <p className="section-caption">
                Tables: <code>posts</code>, <code>users</code>, <code>sync_cursors</code>,{" "}
                <code>sync_runs</code>, <code>app_meta</code>
              </p>
            </div>
          </div>
          <Button type="button" size="sm" onClick={executePlaygroundSql}>
            <Play className="size-3.5" />
            {t("Run Query")}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <textarea
            aria-label="SQL query"
            rows={6}
            value={sqlText}
            onChange={(e) => setSqlText(e.target.value)}
            className="w-full rounded-lg border border-border bg-slate-950 p-3.5 font-mono text-xs leading-5 text-slate-100 focus:outline-teal-600"
          />
          {queryError && (
            <p role="alert" className="rounded-md bg-rose-50 p-3 font-mono text-xs text-rose-800">
              {queryError}
            </p>
          )}
          {queryResult && (
            <div className="space-y-2">
              <p className="font-mono text-xs text-muted-foreground">
                {queryResult.rows.length} row(s) in {queryResult.elapsedMs} ms
              </p>
              {queryResult.columns.length > 0 && (
                <div className="max-h-80 overflow-auto rounded-lg border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-100 font-mono">
                      <tr>
                        {queryResult.columns.map((col) => (
                          <th key={col} className="px-3 py-2 font-semibold">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border font-mono">
                      {queryResult.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          {queryResult.columns.map((col) => (
                            <td key={col} className="max-w-md truncate px-3 py-1.5">
                              {row[col] === null ? "NULL" : String(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Sync Cursors Table */}
      <Card>
        <CardHeader>
          <h2 className="section-title">{t("Sync Cursors (Incremental Checkpoints)")}</h2>
          <Badge>{summary.cursors.length}</Badge>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-slate-50 font-mono text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">stream_key</th>
                <th className="px-4 py-2.5">since_id</th>
                <th className="px-4 py-2.5">known_count</th>
                <th className="px-4 py-2.5">status</th>
                <th className="px-4 py-2.5">last_synced_at</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border font-mono">
              {summary.cursors.map((cur) => (
                <tr key={cur.streamKey}>
                  <td className="px-4 py-2 font-medium">{cur.streamKey}</td>
                  <td className="px-4 py-2 text-muted-foreground">{cur.sinceId ?? "—"}</td>
                  <td className="px-4 py-2">{cur.lastKnownCount ?? "—"}</td>
                  <td className="px-4 py-2">
                    <Badge tone={cur.status === "complete" ? "teal" : cur.status === "error" ? "rose" : "amber"}>
                      {cur.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {formatUtcTimestamp(cur.lastSyncedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Recent Sync Runs */}
      <Card>
        <CardHeader>
          <h2 className="section-title">{t("Recent Sync Runs")}</h2>
          <Badge>{summary.recentRuns.length}</Badge>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-slate-50 font-mono text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">id</th>
                <th className="px-4 py-2.5">mode</th>
                <th className="px-4 py-2.5">status</th>
                <th className="px-4 py-2.5">requests</th>
                <th className="px-4 py-2.5">posts_saved</th>
                <th className="px-4 py-2.5">users_saved</th>
                <th className="px-4 py-2.5">finished_at</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border font-mono">
              {summary.recentRuns.map((run) => (
                <tr key={run.id}>
                  <td className="px-4 py-2">#{run.id}</td>
                  <td className="px-4 py-2">{run.mode}</td>
                  <td className="px-4 py-2">
                    <Badge tone={run.status === "succeeded" ? "teal" : run.status === "failed" ? "rose" : "amber"}>
                      {run.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-2">{run.httpRequests}</td>
                  <td className="px-4 py-2">{run.postsSaved}</td>
                  <td className="px-4 py-2">{run.usersSaved}</td>
                  <td className="px-4 py-2 text-muted-foreground">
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
        <p className="font-mono text-xs text-muted-foreground">{label}</p>
        <p className="mt-2 font-mono text-2xl font-semibold">{value}</p>
        <p className="mt-1.5 truncate text-xs text-muted-foreground">{detail}</p>
      </CardContent>
    </Card>
  );
}
