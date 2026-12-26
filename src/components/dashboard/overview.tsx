"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Database,
  MessageSquare,
  PenLine,
  Search,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { getOverviewStats, type DailyBucket } from "@/lib/sqlite/queries";
import { DatePicker, QuickDateRanges } from "./date-picker";
import { useLanguage } from "./language";
import { formatCompactNumber } from "./messages";
import { PostCard } from "./post-card";
import { useSqlite } from "./sqlite-context";

export function OverviewPage() {
  const { t, tTheme, language } = useLanguage();
  const { state } = useSqlite();
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [search, setSearch] = useState("");

  const stats = useMemo(() => {
    if (state.status !== "ready") return null;
    return getOverviewStats(state.db, { from, through, search });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, from, through, search]);

  if (state.status !== "ready" || !stats) return null;

  const { feedbackSentiment } = stats;
  const polarizedTotal = feedbackSentiment.positive + feedbackSentiment.negative;
  const positiveRatio =
    polarizedTotal > 0 ? Math.round((feedbackSentiment.positive / polarizedTotal) * 100) : null;
  const totalFeedbackSentiments =
    feedbackSentiment.positive +
    feedbackSentiment.neutral +
    feedbackSentiment.negative +
    feedbackSentiment.uncertain;

  const sortedThemes = Object.entries(stats.themeCounts).sort((a, b) => b[1] - a[1]);
  const maxThemeCount = Math.max(1, ...sortedThemes.map(([, c]) => c));
  const hasFilter = Boolean(from || through || search.trim());

  return (
    <div className="space-y-6">
      <div className="page-heading">
        <div>
          <p className="eyebrow">SATYA NADELLA · X OBSERVATORY</p>
          <h1>{language === "zh" ? "Satya Nadella 推文与社区舆情总览" : "Satya Nadella Conversation Overview"}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {language === "zh"
              ? "汇总 @satyanadella 的本人发帖、提及、会话回复与引用转发。"
              : "Overview of @satyanadella's authored posts, mentions, reply threads, and quote posts."}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/feed/">
            {t("Explore full feed")}
            <ArrowUpRight className="size-3.5" />
          </Link>
        </Button>
      </div>

      {/* Filter Bar */}
      <div className="filter-bar">
        <QuickDateRanges
          from={from}
          through={through}
          onSelectRange={(nextFrom, nextThrough) => {
            setFrom(nextFrom);
            setThrough(nextThrough);
          }}
        />
        <DatePicker
          label={t("From (UTC)")}
          value={from}
          max={through || undefined}
          onChange={setFrom}
        />
        <DatePicker
          label={t("Through (UTC)")}
          value={through}
          min={from || undefined}
          onChange={setThrough}
        />
        <label className="filter-field min-w-48 flex-1">
          <span>{t("Search")}</span>
          <span className="relative block">
            <Search className="pointer-events-none absolute top-3 left-3 size-4 text-slate-400" />
            <input
              type="search"
              className="input w-full pl-9"
              placeholder={t("Search tweet text, @handle, or author…")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </span>
        </label>
        {hasFilter && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setFrom("");
              setThrough("");
              setSearch("");
            }}
          >
            <X className="size-3.5" />
            {t("Reset")}
          </Button>
        )}
      </div>

      {/* KPI Metric Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title={t("Satya's Posts")}
          value={formatCompactNumber(stats.authoredCount, language)}
          subtitle={`${formatCompactNumber(stats.authoredLikesTotal, language)} ${t("Likes")} · ${formatCompactNumber(stats.authoredRepostsTotal, language)} ${t("Reposts")}`}
          icon={<PenLine className="size-4" />}
          href="/feed/?role=authored"
          accent
        />
        <KpiCard
          title={t("Community Feedback")}
          value={formatCompactNumber(stats.feedbackCount, language)}
          subtitle={`${stats.replyCount} ${t("Replies")} · ${stats.quoteCount} ${t("Quotes")} · ${stats.mentionCount} ${t("Mentions")}`}
          icon={<MessageSquare className="size-4" />}
          href="/feed/?role=feedback"
        />
        <KpiCard
          title={t("Sentiment Balance")}
          value={positiveRatio !== null ? `${positiveRatio}%` : "—"}
          subtitle={`${t("Positive")} ${feedbackSentiment.positive} / ${t("Negative")} ${feedbackSentiment.negative}${feedbackSentiment.averageScore !== null ? ` (${feedbackSentiment.averageScore >= 0 ? "+" : ""}${feedbackSentiment.averageScore})` : ""}`}
          icon={<TrendingUp className="size-4" />}
          href="/feed/?role=feedback&sentiment=positive"
        />
        <KpiCard
          title={t("Total Posts")}
          value={formatCompactNumber(stats.totalPosts, language)}
          subtitle={`@${stats.target.username ?? "satyanadella"}`}
          icon={<Database className="size-4" />}
          href="/database/"
        />
      </div>

      {/* Daily Trend Chart */}
      <Card>
        <CardHeader>
          <div>
            <h2 className="section-title">{t("Daily Conversation & Sentiment")}</h2>
            <p className="section-caption">
              {t("UTC daily distribution of Satya's posts and community reactions")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-teal-600" />
              {t("Positive")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-slate-400" />
              {t("Neutral")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-rose-400" />
              {t("Negative")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-amber-500" />
              {t("Satya's Posts")}
            </span>
          </div>
        </CardHeader>
        <CardContent>
          {stats.dailyVolume.length === 0 ? (
            <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-muted-foreground">
              {t("No posts match the current filters.")}
            </p>
          ) : (
            <DailyStackedChart buckets={stats.dailyVolume} />
          )}
        </CardContent>
      </Card>

      {/* Sentiment & Themes Row */}
      <div className="grid gap-5 lg:grid-cols-[1fr_1.15fr]">
        <Card>
          <CardHeader>
            <div>
              <h2 className="section-title">{t("Community Sentiment")}</h2>
              <p className="section-caption">{t("Lexical & phrase heuristic score (-1 to +1)")}</p>
            </div>
            <Sparkles className="size-4 text-teal-700" />
          </CardHeader>
          <CardContent>
            {totalFeedbackSentiments === 0 ? (
              <p className="rounded-lg bg-slate-50 p-5 text-sm text-muted-foreground">
                {t("No posts match the current filters.")}
              </p>
            ) : (
              <>
                <div className="mb-5 flex h-3.5 overflow-hidden rounded-full bg-slate-100">
                  {(
                    [
                      ["positive", "bg-teal-600"],
                      ["neutral", "bg-slate-400"],
                      ["negative", "bg-rose-400"],
                      ["uncertain", "bg-amber-400"],
                    ] as const
                  ).map(([key, colorClass]) => {
                    const count = feedbackSentiment[key];
                    if (count === 0) return null;
                    return (
                      <div
                        key={key}
                        className={colorClass}
                        style={{ width: `${(count / totalFeedbackSentiments) * 100}%` }}
                      />
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(
                    [
                      ["positive", t("Positive"), "bg-teal-600"],
                      ["neutral", t("Neutral"), "bg-slate-400"],
                      ["negative", t("Negative"), "bg-rose-400"],
                      ["uncertain", t("Uncertain"), "bg-amber-400"],
                    ] as const
                  ).map(([key, label, dot]) => {
                    const count = feedbackSentiment[key];
                    const pct = ((count / totalFeedbackSentiments) * 100).toFixed(1);
                    return (
                      <Link
                        key={key}
                        href={`/feed/?role=feedback&sentiment=${key}`}
                        className="rounded-lg border border-border p-3 transition hover:border-teal-300 hover:bg-teal-50/30"
                      >
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span className={`size-2 rounded-full ${dot}`} />
                          {label}
                        </div>
                        <p className="mt-2 font-mono text-xl font-semibold">
                          {pct}
                          <span className="text-xs font-normal text-muted-foreground">%</span>
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                          {count} {t("posts")}
                        </p>
                      </Link>
                    );
                  })}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <h2 className="section-title">{t("Conversation Themes")}</h2>
              <p className="section-caption">
                {t("Multi-label Microsoft & tech topic tagging")}
              </p>
            </div>
            <Badge tone="teal">{sortedThemes.length}</Badge>
          </CardHeader>
          <CardContent>
            {sortedThemes.length === 0 ? (
              <p className="rounded-lg bg-slate-50 p-5 text-sm text-muted-foreground">
                {t("No posts match the current filters.")}
              </p>
            ) : (
              <ul className="space-y-3">
                {sortedThemes.slice(0, 9).map(([theme, count]) => (
                  <li key={theme}>
                    <Link href={`/feed/?theme=${encodeURIComponent(theme)}`} className="group block">
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <span className="font-medium group-hover:text-teal-800">
                          {tTheme(theme)}
                        </span>
                        <span className="font-mono text-muted-foreground">
                          {count}
                          <ArrowUpRight className="ml-1 inline size-3 text-slate-400" />
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-teal-600/75 transition-all group-hover:bg-teal-700"
                          style={{ width: `${(count / maxThemeCount) * 100}%` }}
                        />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top Authored Posts & Top Community Feedback */}
      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <h2 className="section-title">{t("Top Engaged Satya Posts")}</h2>
              <p className="section-caption">
                {t("Most liked & reposted posts by @satyanadella")}
              </p>
            </div>
            <Link href="/feed/?role=authored&sort=engagement" className="text-xs font-medium text-teal-800 hover:underline">
              {t("Authored")} →
            </Link>
          </CardHeader>
          <div className="divide-y divide-border">
            {stats.topAuthoredPosts.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                {t("No posts match the current filters.")}
              </p>
            ) : (
              stats.topAuthoredPosts.map((post) => <PostCard key={post.id} post={post} />)
            )}
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <h2 className="section-title">{t("Notable Community Reactions")}</h2>
              <p className="section-caption">
                {t("Most engaged mentions, replies, and quotes")}
              </p>
            </div>
            <Link href="/feed/?role=feedback&sort=engagement" className="text-xs font-medium text-teal-800 hover:underline">
              {t("All Feedback")} →
            </Link>
          </CardHeader>
          <div className="divide-y divide-border">
            {stats.topFeedbackPosts.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                {t("No posts match the current filters.")}
              </p>
            ) : (
              stats.topFeedbackPosts.map((post) => <PostCard key={post.id} post={post} />)
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

function KpiCard({
  title,
  value,
  subtitle,
  icon,
  href,
  accent = false,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
  href: string;
  accent?: boolean;
}) {
  return (
    <Card className={accent ? "border-teal-200 bg-gradient-to-br from-white to-teal-50/60" : ""}>
      <CardContent className="pt-5">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>{title}</span>
          <span className={accent ? "text-teal-700" : "text-slate-400"}>{icon}</span>
        </div>
        <p className="mt-3 font-mono text-3xl font-semibold tracking-tight">{value}</p>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
          <Link
            href={href}
            aria-label={title}
            className="rounded p-1 text-teal-800 hover:bg-teal-50"
          >
            <ArrowUpRight className="size-4" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

function DailyStackedChart({ buckets }: { buckets: readonly DailyBucket[] }) {
  // Show up to the most recent 28 active days so bars stay legible even on 60-day timelines.
  const visible = buckets.slice(-28);
  const maxDayTotal = Math.max(
    1,
    ...visible.map((b) => b.feedbackCount + b.authoredCount),
  );
  const chartHeight = 180;
  const baselineY = 212;
  const leftPad = 46;
  const usableWidth = 884;
  const step = usableWidth / Math.max(1, visible.length);
  const barWidth = Math.max(6, Math.min(28, step * 0.62));

  return (
    <figure className="chart-grid overflow-x-auto">
      <svg viewBox="0 0 960 250" role="img" aria-label="Daily conversation chart" className="min-h-48 w-full">
        {[0, 1, 2, 3].map((idx) => {
          const y = 32 + idx * (chartHeight / 3);
          const labelVal = Math.round(maxDayTotal * (1 - idx / 3));
          return (
            <g key={idx}>
              <line x1={leftPad} x2={934} y1={y} y2={y} stroke="#e2e8f0" strokeDasharray="3 5" />
              <text
                x={leftPad - 8}
                y={y + 4}
                textAnchor="end"
                fill="#64748b"
                fontSize="10"
                fontFamily="IBM Plex Mono"
              >
                {labelVal}
              </text>
            </g>
          );
        })}

        {visible.map((b, i) => {
          const cx = leftPad + step * i + step / 2;
          const bx = cx - barWidth / 2;
          const posH = (b.positiveCount / maxDayTotal) * chartHeight;
          const neuH = (b.neutralCount / maxDayTotal) * chartHeight;
          const negH = (b.negativeCount / maxDayTotal) * chartHeight;
          const otherFb = Math.max(
            0,
            b.feedbackCount - b.positiveCount - b.neutralCount - b.negativeCount,
          );
          const uncH = (otherFb / maxDayTotal) * chartHeight;

          const posY = baselineY - posH;
          const neuY = posY - neuH;
          const negY = neuY - negH;
          const uncY = negY - uncH;
          const showLabel =
            i === 0 ||
            i === visible.length - 1 ||
            i % Math.max(1, Math.ceil(visible.length / 8)) === 0;

          return (
            <g key={b.utcDay}>
              <title>{`${b.utcDay}: Satya=${b.authoredCount}, Feedback=${b.feedbackCount} (+${b.positiveCount} / =${b.neutralCount} / -${b.negativeCount})`}</title>
              {posH > 0 && <rect x={bx} y={posY} width={barWidth} height={posH} fill="#0d9488" rx="1.5" />}
              {neuH > 0 && <rect x={bx} y={neuY} width={barWidth} height={neuH} fill="#94a3b8" />}
              {negH > 0 && <rect x={bx} y={negY} width={barWidth} height={negH} fill="#fb7185" />}
              {uncH > 0 && <rect x={bx} y={uncY} width={barWidth} height={uncH} fill="#fbbf24" />}
              {b.authoredCount > 0 && (
                <circle
                  cx={cx}
                  cy={Math.max(18, uncY - 9)}
                  r={Math.min(7, 3.5 + b.authoredCount)}
                  fill="#f59e0b"
                  stroke="#fff"
                  strokeWidth="1.5"
                />
              )}
              {showLabel && (
                <text
                  x={cx}
                  y="236"
                  fill="#64748b"
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="IBM Plex Mono"
                >
                  {b.utcDay.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
