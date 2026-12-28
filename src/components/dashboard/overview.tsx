"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  Database,
  Flame,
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
import { cn } from "@/components/ui/utils";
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
      {/* Hero Header */}
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="signal-dot" aria-hidden="true" />
            SATYA NADELLA · X OBSERVATORY
          </p>
          <h1>
            {language === "zh"
              ? "Satya Nadella 推文与社区舆情总览"
              : "Satya Nadella Conversation Overview"}
          </h1>
          <p className="mt-2.5 max-w-2xl text-sm leading-6 text-slate-400">
            {language === "zh"
              ? "实时聚合 @satyanadella 的本人发帖、提及、会话回复与引用转发。"
              : "Unified intelligence stream across @satyanadella's authored posts, mentions, reply threads, and quote posts."}
          </p>
        </div>
        <Button asChild size="sm" className="h-9 rounded-full px-4">
          <Link href="/feed/">
            {t("Explore full feed")}
            <ArrowUpRight className="size-3.5" />
          </Link>
        </Button>
      </div>

      {/* Filter Dock */}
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
        <label className="filter-field min-w-52 flex-1">
          <span>{t("Search")}</span>
          <span className="relative block">
            <Search className="pointer-events-none absolute top-3 left-3.5 size-4 text-slate-500" />
            <input
              type="search"
              className="input w-full pl-10"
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

      {/* Bento KPI Metric Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title={t("Satya's Posts")}
          value={formatCompactNumber(stats.authoredCount, language)}
          subtitle={`${formatCompactNumber(stats.authoredLikesTotal, language)} ${t("Likes")} · ${formatCompactNumber(stats.authoredRepostsTotal, language)} ${t("Reposts")}`}
          icon={<PenLine className="size-4" />}
          href="/feed/?role=authored"
          orbClass="border-cyan-400/35 bg-cyan-400/15 text-cyan-300 shadow-[0_0_20px_-6px_rgba(34,211,238,0.65)]"
          accent
        />
        <KpiCard
          title={t("Community Feedback")}
          value={formatCompactNumber(stats.feedbackCount, language)}
          subtitle={`${stats.replyCount} ${t("Replies")} · ${stats.quoteCount} ${t("Quotes")} · ${stats.mentionCount} ${t("Mentions")}`}
          icon={<MessageSquare className="size-4" />}
          href="/feed/?role=feedback"
          orbClass="border-indigo-400/35 bg-indigo-400/15 text-indigo-300 shadow-[0_0_20px_-6px_rgba(99,102,241,0.55)]"
        />
        <KpiCard
          title={t("Sentiment Balance")}
          value={positiveRatio !== null ? `${positiveRatio}%` : "—"}
          subtitle={`${t("Positive")} ${feedbackSentiment.positive} / ${t("Negative")} ${feedbackSentiment.negative}${feedbackSentiment.averageScore !== null ? ` (${feedbackSentiment.averageScore >= 0 ? "+" : ""}${feedbackSentiment.averageScore})` : ""}`}
          icon={<TrendingUp className="size-4" />}
          href="/feed/?role=feedback&sentiment=positive"
          orbClass="border-emerald-400/35 bg-emerald-400/15 text-emerald-300 shadow-[0_0_20px_-6px_rgba(52,211,153,0.55)]"
        />
        <KpiCard
          title={t("Total Posts")}
          value={formatCompactNumber(stats.totalPosts, language)}
          subtitle={`@${stats.target.username ?? "satyanadella"}`}
          icon={<Database className="size-4" />}
          href="/database/"
          orbClass="border-violet-400/35 bg-violet-400/15 text-violet-300 shadow-[0_0_20px_-6px_rgba(167,139,250,0.5)]"
        />
      </div>

      {/* Daily Telemetry Chart */}
      <Card>
        <CardHeader className="flex-wrap">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-300">
              <Activity className="size-4" />
            </span>
            <div>
              <h2 className="section-title">{t("Daily Conversation & Sentiment")}</h2>
              <p className="section-caption">
                {t("UTC daily distribution of Satya's posts and community reactions")}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3.5 py-1.5 text-[11px] text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]" />
              {t("Positive")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-slate-400" />
              {t("Neutral")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.65)]" />
              {t("Negative")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]" />
              {t("Uncertain")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]" />
              {t("Satya's Posts")}
            </span>
          </div>
        </CardHeader>
        <CardContent>
          {stats.dailyVolume.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] p-8 text-center text-sm text-slate-400">
              {t("No posts match the current filters.")}
            </p>
          ) : (
            <DailyStackedChart buckets={stats.dailyVolume} />
          )}
        </CardContent>
      </Card>

      {/* Sentiment & Themes Row */}
      <div className="grid gap-5 lg:grid-cols-[1fr_1.15fr] lg:items-start">
        <Card>
          <CardHeader>
            <div>
              <h2 className="section-title">{t("Community Sentiment")}</h2>
              <p className="section-caption">{t("Lexical & phrase heuristic score (-1 to +1)")}</p>
            </div>
            <span className="flex size-8 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-300">
              <Sparkles className="size-4" />
            </span>
          </CardHeader>
          <CardContent>
            {totalFeedbackSentiments === 0 ? (
              <p className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] p-6 text-sm text-slate-400">
                {t("No posts match the current filters.")}
              </p>
            ) : (
              <>
                <div className="mb-5 flex h-3.5 gap-1 overflow-hidden rounded-full bg-slate-950/70 p-0.5 ring-1 ring-white/[0.07]">
                  {(
                    [
                      ["positive", "bg-gradient-to-r from-emerald-500 to-teal-400 shadow-[0_0_12px_rgba(52,211,153,0.45)]"],
                      ["neutral", "bg-slate-400/75"],
                      ["negative", "bg-gradient-to-r from-rose-500 to-pink-400 shadow-[0_0_12px_rgba(251,113,133,0.4)]"],
                      ["uncertain", "bg-gradient-to-r from-amber-500 to-yellow-400 shadow-[0_0_12px_rgba(251,191,36,0.4)]"],
                    ] as const
                  ).map(([key, colorClass]) => {
                    const count = feedbackSentiment[key];
                    if (count === 0) return null;
                    return (
                      <div
                        key={key}
                        className={cn("h-full rounded-full transition-all duration-300", colorClass)}
                        style={{ width: `${(count / totalFeedbackSentiments) * 100}%` }}
                      />
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(
                    [
                      ["positive", t("Positive"), "bg-emerald-400", "hover:border-emerald-400/40 hover:bg-emerald-400/[0.06]"],
                      ["neutral", t("Neutral"), "bg-slate-400", "hover:border-slate-400/40 hover:bg-slate-400/[0.06]"],
                      ["negative", t("Negative"), "bg-rose-400", "hover:border-rose-400/40 hover:bg-rose-400/[0.06]"],
                      ["uncertain", t("Uncertain"), "bg-amber-400", "hover:border-amber-400/40 hover:bg-amber-400/[0.06]"],
                    ] as const
                  ).map(([key, label, dot, hoverClass]) => {
                    const count = feedbackSentiment[key];
                    const pct = ((count / totalFeedbackSentiments) * 100).toFixed(1);
                    return (
                      <Link
                        key={key}
                        href={`/feed/?role=feedback&sentiment=${key}`}
                        className={cn(
                          "group rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5 transition-all duration-150",
                          hoverClass,
                        )}
                      >
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 group-hover:text-slate-200">
                          <span className={cn("size-2 rounded-full", dot)} />
                          {label}
                        </div>
                        <p className="mt-2.5 font-mono text-2xl font-semibold tracking-tight text-white tabular-nums">
                          {pct}
                          <span className="ml-0.5 text-xs font-normal text-slate-500">%</span>
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                          {count} {t("posts")}
                        </p>
                      </Link>
                    );
                  })}
                </div>

                {/* Score & Balance Telemetry Sub-Panel */}
                <div className="mt-4 grid gap-3 border-t border-white/[0.06] pt-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-white/[0.07] bg-slate-950/45 p-3.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">
                        {language === "zh" ? "情感均值 (-1 ~ +1)" : "Average Score (-1 to +1)"}
                      </span>
                      <span
                        className={cn(
                          "font-mono font-semibold tabular-nums",
                          feedbackSentiment.averageScore === null
                            ? "text-slate-500"
                            : feedbackSentiment.averageScore > 0
                              ? "text-emerald-300"
                              : feedbackSentiment.averageScore < 0
                                ? "text-rose-300"
                                : "text-slate-200",
                        )}
                      >
                        {feedbackSentiment.averageScore !== null
                          ? `${feedbackSentiment.averageScore >= 0 ? "+" : ""}${feedbackSentiment.averageScore}`
                          : "—"}
                      </span>
                    </div>
                    <div className="relative mt-3 h-2 rounded-full bg-gradient-to-r from-rose-500/35 via-slate-500/25 to-emerald-500/35">
                      <span
                        aria-hidden="true"
                        className="absolute top-1/2 left-1/2 h-3.5 w-px -translate-x-1/2 -translate-y-1/2 bg-white/30"
                      />
                      {feedbackSentiment.averageScore !== null && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-950 bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.85)]"
                          style={{
                            left: `${Math.max(0, Math.min(100, ((feedbackSentiment.averageScore + 1) / 2) * 100))}%`,
                          }}
                        />
                      )}
                    </div>
                    <div className="mt-1.5 flex justify-between font-mono text-[9.5px] text-slate-500 tabular-nums">
                      <span>-1.0</span>
                      <span>0.0</span>
                      <span>+1.0</span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-white/[0.07] bg-slate-950/45 p-3.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">
                        {language === "zh" ? "正负情感占比" : "Positive vs Negative"}
                      </span>
                      <span className="font-mono font-semibold text-white tabular-nums">
                        {positiveRatio !== null ? `${positiveRatio}%` : "—"}
                      </span>
                    </div>
                    <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full bg-white/[0.06]">
                      {polarizedTotal > 0 ? (
                        <>
                          <div
                            className="h-full rounded-l-full bg-gradient-to-r from-emerald-500 to-teal-400"
                            style={{ width: `${(feedbackSentiment.positive / polarizedTotal) * 100}%` }}
                          />
                          <div
                            className="h-full rounded-r-full bg-gradient-to-r from-rose-500 to-pink-400"
                            style={{ width: `${(feedbackSentiment.negative / polarizedTotal) * 100}%` }}
                          />
                        </>
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex justify-between font-mono text-[10px] tabular-nums">
                      <span className="text-emerald-300">
                        {t("Positive")} {feedbackSentiment.positive}
                      </span>
                      <span className="text-rose-300">
                        {t("Negative")} {feedbackSentiment.negative}
                      </span>
                    </div>
                  </div>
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
            <Badge tone="teal" className="font-mono tabular-nums">
              {sortedThemes.length}
            </Badge>
          </CardHeader>
          <CardContent>
            {sortedThemes.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] p-6 text-sm text-slate-400">
                {t("No posts match the current filters.")}
              </p>
            ) : (
              <ul className="space-y-3.5">
                {sortedThemes.slice(0, 9).map(([theme, count], idx) => (
                  <li key={theme}>
                    <Link href={`/feed/?theme=${encodeURIComponent(theme)}`} className="group block">
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 font-medium text-slate-200 transition group-hover:text-cyan-300">
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <span>{tTheme(theme)}</span>
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums transition group-hover:text-cyan-200">
                          {count}
                          <ArrowUpRight className="ml-1 inline size-3 text-slate-500 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-cyan-300" />
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-indigo-500 transition-all duration-300 group-hover:brightness-125 group-hover:shadow-[0_0_12px_rgba(34,211,238,0.55)]"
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
        <Card className="overflow-hidden">
          <CardHeader>
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-300">
                <Flame className="size-4" />
              </span>
              <div>
                <h2 className="section-title">{t("Top Engaged Satya Posts")}</h2>
                <p className="section-caption">
                  {t("Most liked & reposted posts by @satyanadella")}
                </p>
              </div>
            </div>
            <Link
              href="/feed/?role=authored&sort=engagement"
              className="shrink-0 font-mono text-xs font-medium text-cyan-300 transition hover:text-cyan-200"
            >
              {t("Authored")} →
            </Link>
          </CardHeader>
          <div className="divide-y divide-white/[0.06]">
            {stats.topAuthoredPosts.length === 0 ? (
              <p className="p-6 text-sm text-slate-400">
                {t("No posts match the current filters.")}
              </p>
            ) : (
              stats.topAuthoredPosts.map((post) => <PostCard key={post.id} post={post} />)
            )}
          </div>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader>
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-indigo-400/25 bg-indigo-400/10 text-indigo-300">
                <MessageSquare className="size-4" />
              </span>
              <div>
                <h2 className="section-title">{t("Notable Community Reactions")}</h2>
                <p className="section-caption">
                  {t("Most engaged mentions, replies, and quotes")}
                </p>
              </div>
            </div>
            <Link
              href="/feed/?role=feedback&sort=engagement"
              className="shrink-0 font-mono text-xs font-medium text-cyan-300 transition hover:text-cyan-200"
            >
              {t("All Feedback")} →
            </Link>
          </CardHeader>
          <div className="divide-y divide-white/[0.06]">
            {stats.topFeedbackPosts.length === 0 ? (
              <p className="p-6 text-sm text-slate-400">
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
  orbClass,
  accent = false,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: ReactNode;
  href: string;
  orbClass: string;
  accent?: boolean;
}) {
  return (
    <Card
      className={cn(
        "group relative overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.16]",
        accent && "border-cyan-400/28 bg-[#0c1526]/85",
      )}
    >
      {accent && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -right-12 size-36 rounded-full bg-cyan-400/15 blur-2xl"
        />
      )}
      <CardContent className="relative py-5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-slate-400">{title}</span>
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-lg border transition-transform duration-200 group-hover:scale-105",
              orbClass,
            )}
          >
            {icon}
          </span>
        </div>
        <p className="mt-3 font-mono text-3xl font-semibold tracking-tight text-white tabular-nums sm:text-[34px]">
          {value}
        </p>
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
          <p className="truncate font-mono text-[11px] text-slate-400">{subtitle}</p>
          <Link
            href={href}
            aria-label={title}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-cyan-400/15 hover:text-cyan-300"
          >
            <ArrowUpRight className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

function DailyStackedChart({ buckets }: { buckets: readonly DailyBucket[] }) {
  const { t, language } = useLanguage();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  // Show up to the most recent 28 active days so bars stay legible even on 60-day timelines.
  const visible = buckets.slice(-28);
  const maxDayTotal = Math.max(
    1,
    ...visible.map((b) => b.feedbackCount + b.authoredCount),
  );
  const chartHeight = 186;
  const baselineY = 216;
  const leftPad = 46;
  const usableWidth = 888;
  const step = usableWidth / Math.max(1, visible.length);
  const barWidth = Math.max(7, Math.min(26, step * 0.58));

  const hovered = hoveredIndex !== null ? visible[hoveredIndex] : null;
  const hoveredPct = hoveredIndex !== null ? ((hoveredIndex + 0.5) / visible.length) * 100 : 0;

  return (
    <figure className="chart-grid overflow-x-auto p-2 sm:p-3">
      <div className="relative min-w-[620px]">
        <svg
          viewBox="0 0 960 250"
          role="img"
          aria-label="Daily conversation chart"
          className="min-h-52 w-full"
          onMouseLeave={() => setHoveredIndex(null)}
        >
          <defs>
            <linearGradient id="sp-pos-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34d399" stopOpacity="0.98" />
              <stop offset="100%" stopColor="#059669" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id="sp-neu-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.78" />
              <stop offset="100%" stopColor="#475569" stopOpacity="0.58" />
            </linearGradient>
            <linearGradient id="sp-neg-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fb7185" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#e11d48" stopOpacity="0.7" />
            </linearGradient>
            <linearGradient id="sp-unc-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#d97706" stopOpacity="0.65" />
            </linearGradient>
            <radialGradient id="sp-satya-orb" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#a5f3fc" />
              <stop offset="55%" stopColor="#22d3ee" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
            </radialGradient>
          </defs>

          {[0, 1, 2, 3].map((idx) => {
            const y = 30 + idx * (chartHeight / 3);
            const labelVal = Math.round(maxDayTotal * (1 - idx / 3));
            return (
              <g key={idx}>
                <line
                  x1={leftPad}
                  x2={934}
                  y1={y}
                  y2={y}
                  stroke={idx === 3 ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.09)"}
                  strokeDasharray={idx === 3 ? undefined : "3 6"}
                />
                <text
                  x={leftPad - 10}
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
            const isHovered = hoveredIndex === i;
            const showLabel =
              i === 0 ||
              i === visible.length - 1 ||
              i % Math.max(1, Math.ceil(visible.length / 8)) === 0;

            return (
              <g
                key={b.utcDay}
                className="cursor-pointer outline-none"
                tabIndex={0}
                onMouseEnter={() => setHoveredIndex(i)}
                onFocus={() => setHoveredIndex(i)}
                onBlur={() => setHoveredIndex(null)}
              >
                <title>{`${b.utcDay}: Satya=${b.authoredCount}, Feedback=${b.feedbackCount} (+${b.positiveCount} / =${b.neutralCount} / -${b.negativeCount})`}</title>

                {/* Invisible hit target & hover highlight column */}
                <rect
                  x={cx - step / 2}
                  y={14}
                  width={step}
                  height={baselineY - 14}
                  fill={isHovered ? "rgba(34, 211, 238, 0.08)" : "transparent"}
                  rx="6"
                />

                {posH > 0 && (
                  <rect
                    x={bx}
                    y={posY}
                    width={barWidth}
                    height={posH}
                    fill="url(#sp-pos-grad)"
                    rx="2"
                    opacity={hoveredIndex === null || isHovered ? 1 : 0.45}
                  />
                )}
                {neuH > 0 && (
                  <rect
                    x={bx}
                    y={neuY}
                    width={barWidth}
                    height={neuH}
                    fill="url(#sp-neu-grad)"
                    opacity={hoveredIndex === null || isHovered ? 1 : 0.45}
                  />
                )}
                {negH > 0 && (
                  <rect
                    x={bx}
                    y={negY}
                    width={barWidth}
                    height={negH}
                    fill="url(#sp-neg-grad)"
                    opacity={hoveredIndex === null || isHovered ? 1 : 0.45}
                  />
                )}
                {uncH > 0 && (
                  <rect
                    x={bx}
                    y={uncY}
                    width={barWidth}
                    height={uncH}
                    fill="url(#sp-unc-grad)"
                    rx="2"
                    opacity={hoveredIndex === null || isHovered ? 1 : 0.45}
                  />
                )}

                {b.authoredCount > 0 && (
                  <g>
                    <circle
                      cx={cx}
                      cy={Math.max(18, uncY - 10)}
                      r={Math.min(13, 8 + b.authoredCount)}
                      fill="url(#sp-satya-orb)"
                      opacity={isHovered ? 0.95 : 0.55}
                    />
                    <circle
                      cx={cx}
                      cy={Math.max(18, uncY - 10)}
                      r={Math.min(6.5, 3.2 + b.authoredCount * 0.7)}
                      fill="#22d3ee"
                      stroke="#060911"
                      strokeWidth="1.5"
                    />
                  </g>
                )}

                {showLabel && (
                  <text
                    x={cx}
                    y="238"
                    fill={isHovered ? "#67e8f9" : "#64748b"}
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

        {hovered && (
          <div
            role="status"
            className="pointer-events-none absolute top-3 z-20 w-56 rounded-xl border border-cyan-400/30 bg-[#0b1222]/95 p-3 shadow-[0_18px_40px_-10px_rgba(0,0,0,0.9)] backdrop-blur-xl"
            style={
              hoveredPct > 55
                ? { right: `max(12px, calc(${100 - hoveredPct}% + 12px))` }
                : { left: `max(12px, calc(${hoveredPct}% + 12px))` }
            }
          >
            <p className="font-mono text-[11px] font-semibold text-cyan-300">{hovered.utcDay} UTC</p>
            <div className="mt-2 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="size-2 rounded-full bg-cyan-400" />
                  {t("Satya's Posts")}
                </span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  {hovered.authoredCount}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-300">
                  {language === "zh" ? "社区反馈" : "Feedback"}
                </span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  {hovered.feedbackCount}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1 border-t border-white/[0.08] pt-1.5 font-mono text-[10px] tabular-nums">
                <span className="text-emerald-300">+{hovered.positiveCount}</span>
                <span className="text-center text-slate-400">={hovered.neutralCount}</span>
                <span className="text-center text-rose-300">-{hovered.negativeCount}</span>
                <span className="text-right text-amber-300">
                  ?{Math.max(0, hovered.feedbackCount - hovered.positiveCount - hovered.neutralCount - hovered.negativeCount)}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </figure>
  );
}
