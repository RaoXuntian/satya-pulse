"use client";

import { useMemo } from "react";
import { Minus, Sparkles, ThumbsDown, ThumbsUp, TrendingDown, TrendingUp } from "lucide-react";
import { OPINION_TAG_DEFINITIONS, type OpinionTagKey, type Sentiment } from "@/lib/analyze/analyzer";
import type { PostItem } from "@/lib/sqlite/schema";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { useLanguage } from "./language";
import { formatCompactNumber, opinionTagLabel, sentimentLabel } from "./messages";

interface ThreadSentimentSummaryProps {
  note: PostItem;
  comments: readonly PostItem[];
}

function formatScore(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return "—";
  const prefix = score > 0 ? "+" : "";
  return `${prefix}${score.toFixed(2)}`;
}

function sentimentTone(sentiment: Sentiment): BadgeTone {
  switch (sentiment) {
    case "positive":
      return "emerald";
    case "negative":
      return "rose";
    case "neutral":
      return "slate";
    default:
      return "amber";
  }
}

export function ThreadSentimentSummary({ note, comments }: ThreadSentimentSummaryProps) {
  const { t, language } = useLanguage();

  const summary = useMemo(() => {
    const counts = { positive: 0, neutral: 0, negative: 0, uncertain: 0 };
    let commentScoreSum = 0;
    let commentScoredCount = 0;

    const tagCounts = new Map<OpinionTagKey, { polarity: "positive" | "negative"; count: number }>();
    const addTags = (item: PostItem) => {
      for (const tag of item.opinionTags) {
        const def = OPINION_TAG_DEFINITIONS.find((d) => d.key === tag);
        if (!def) continue;
        const prev = tagCounts.get(tag);
        if (prev) prev.count++;
        else tagCounts.set(tag, { polarity: def.polarity, count: 1 });
      }
    };

    addTags(note);

    let topPositive: PostItem | null = null;
    let topNegative: PostItem | null = null;

    for (const c of comments) {
      counts[c.sentiment]++;
      if (c.sentimentScore !== null && Number.isFinite(c.sentimentScore)) {
        commentScoreSum += c.sentimentScore;
        commentScoredCount++;
      }
      addTags(c);

      const textLen = (c.text ?? "").trim().length;
      if (textLen > 0) {
        if (c.sentiment === "positive") {
          const curScore = (topPositive?.metrics.likeCount ?? -1);
          const nextScore = c.metrics.likeCount ?? 0;
          if (!topPositive || nextScore > curScore) topPositive = c;
        } else if (c.sentiment === "negative") {
          const curScore = (topNegative?.metrics.likeCount ?? -1);
          const nextScore = c.metrics.likeCount ?? 0;
          if (!topNegative || nextScore > curScore) topNegative = c;
        }
      }
    }

    const totalComments = comments.length;
    const commentAvg = commentScoredCount > 0 ? commentScoreSum / commentScoredCount : null;
    const noteScore =
      note.sentimentScore !== null && Number.isFinite(note.sentimentScore)
        ? note.sentimentScore
        : null;
    const delta =
      noteScore !== null && commentAvg !== null ? commentAvg - noteScore : null;

    const praiseTags = Array.from(tagCounts.entries())
      .filter(([, v]) => v.polarity === "positive")
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 4)
      .map(([tag, v]) => ({ tag, count: v.count }));

    const painTags = Array.from(tagCounts.entries())
      .filter(([, v]) => v.polarity === "negative")
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 4)
      .map(([tag, v]) => ({ tag, count: v.count }));

    const polarized = counts.positive + counts.negative;
    const positiveShare = polarized > 0 ? Math.round((counts.positive / polarized) * 100) : null;

    let overall: "positive" | "negative" | "mixed" | "neutral" = "neutral";
    if (totalComments === 0) {
      overall =
        note.sentiment === "positive"
          ? "positive"
          : note.sentiment === "negative"
            ? "negative"
            : "neutral";
    } else if (commentAvg !== null && commentAvg >= 0.08 && counts.positive >= counts.negative) {
      overall = "positive";
    } else if (commentAvg !== null && commentAvg <= -0.08 && counts.negative >= counts.positive) {
      overall = "negative";
    } else if (counts.positive >= 2 && counts.negative >= 2) {
      overall = "mixed";
    } else if (note.sentiment === "positive" && counts.negative === 0) {
      overall = "positive";
    } else if (note.sentiment === "negative" && counts.positive === 0) {
      overall = "negative";
    }

    return {
      counts,
      totalComments,
      commentScoredCount,
      commentAvg,
      noteScore,
      delta,
      praiseTags,
      painTags,
      positiveShare,
      overall,
      topPositive,
      topNegative,
    };
  }, [note, comments]);

  const overallBadge = (() => {
    switch (summary.overall) {
      case "positive":
        return { tone: "emerald" as BadgeTone, label: language === "zh" ? "整体偏正面" : "Leaning Positive" };
      case "negative":
        return { tone: "rose" as BadgeTone, label: language === "zh" ? "整体偏负面" : "Leaning Negative" };
      case "mixed":
        return { tone: "amber" as BadgeTone, label: language === "zh" ? "正负分化" : "Mixed Sentiment" };
      default:
        return { tone: "slate" as BadgeTone, label: language === "zh" ? "整体偏中性" : "Mostly Neutral" };
    }
  })();

  const narrative = useMemo(() => {
    const noteText =
      language === "zh"
        ? `主帖倾向${sentimentLabel("zh", note.sentiment)}（${formatScore(summary.noteScore)}）`
        : `The note leans ${sentimentLabel("en", note.sentiment).toLowerCase()} (${formatScore(summary.noteScore)})`;

    if (summary.totalComments === 0) {
      const noReplyTail =
        language === "zh"
          ? "，暂未收录评论区反馈。"
          : "; no comments have been collected yet.";
      const tagPart =
        summary.praiseTags.length > 0 || summary.painTags.length > 0
          ? language === "zh"
            ? ` 命中标签：${[
                ...summary.praiseTags.map((x) => opinionTagLabel("zh", x.tag)),
                ...summary.painTags.map((x) => opinionTagLabel("zh", x.tag)),
              ].join("、")}。`
            : ` Signals: ${[
                ...summary.praiseTags.map((x) => opinionTagLabel("en", x.tag)),
                ...summary.painTags.map((x) => opinionTagLabel("en", x.tag)),
              ].join(", ")}.`
          : "";
      return `${noteText}${noReplyTail}${tagPart}`;
    }

    const posPct = ((summary.counts.positive / summary.totalComments) * 100).toFixed(0);
    const neuPct = ((summary.counts.neutral / summary.totalComments) * 100).toFixed(0);
    const negPct = ((summary.counts.negative / summary.totalComments) * 100).toFixed(0);

    const deltaHint =
      summary.delta === null
        ? ""
        : Math.abs(summary.delta) < 0.05
          ? language === "zh"
            ? "，与主帖态度基本一致"
            : ", broadly aligned with the note"
          : summary.delta > 0
            ? language === "zh"
              ? "，评论区比主帖更温和/偏正向"
              : ", noticeably warmer than the note"
            : language === "zh"
              ? "，评论区比主帖更偏负向"
              : ", cooler than the note";

    const tagParts: string[] = [];
    if (summary.praiseTags.length > 0) {
      const names = summary.praiseTags.slice(0, 3).map((x) => opinionTagLabel(language, x.tag));
      tagParts.push(
        language === "zh" ? `好评集中于「${names.join("、")}」` : `praise centers on ${names.join(", ")}`,
      );
    }
    if (summary.painTags.length > 0) {
      const names = summary.painTags.slice(0, 3).map((x) => opinionTagLabel(language, x.tag));
      tagParts.push(
        language === "zh" ? `槽点集中于「${names.join("、")}」` : `pain points highlight ${names.join(", ")}`,
      );
    }

    if (language === "zh") {
      return `${noteText}；已收录的 ${summary.totalComments} 条评论中正面 ${summary.counts.positive} 条（${posPct}%）、中性 ${summary.counts.neutral} 条（${neuPct}%）、负面 ${summary.counts.negative} 条（${negPct}%），评论均分 ${formatScore(summary.commentAvg)}${deltaHint}。${tagParts.length > 0 ? `${tagParts.join("，")}。` : ""}`;
    }

    return `${noteText}. Across ${summary.totalComments} collected comment(s): ${summary.counts.positive} positive (${posPct}%), ${summary.counts.neutral} neutral (${neuPct}%), and ${summary.counts.negative} negative (${negPct}%), averaging ${formatScore(summary.commentAvg)}${deltaHint}.${tagParts.length > 0 ? ` ${tagParts.join("; ")}.` : ""}`;
  }, [language, note.sentiment, summary]);

  const segTotal = Math.max(1, summary.totalComments);
  const posW = (summary.counts.positive / segTotal) * 100;
  const neuW = (summary.counts.neutral / segTotal) * 100;
  const negW = (summary.counts.negative / segTotal) * 100;
  const uncW = (summary.counts.uncertain / segTotal) * 100;

  return (
    <Card className="overflow-hidden border-fuchsia-400/20 shadow-[0_0_36px_-18px_rgba(217,70,239,0.28)]">
      <CardHeader className="items-center">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-fuchsia-400/25 bg-fuchsia-400/10 text-fuchsia-300">
            <Sparkles className="size-4" />
          </span>
          <div>
            <h2 className="section-title">{t("Note & Comment Sentiment Summary")}</h2>
            <p className="section-caption">
              {language === "zh"
                ? `基于主帖与已收录的 ${summary.totalComments} 条评论实时聚合`
                : `Aggregated from the note and ${summary.totalComments} collected comment(s)`}
            </p>
          </div>
        </div>
        <Badge tone={overallBadge.tone}>{overallBadge.label}</Badge>
      </CardHeader>

      <CardContent className="space-y-4">
        <p className="text-sm leading-6 text-slate-200">{narrative}</p>

        {note.opinionSummary && (
          <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/[0.06] px-4 py-2.5 text-xs leading-5 text-cyan-100">
            <span className="mr-2 font-semibold text-cyan-300">{t("AI Summary")}:</span>
            {note.opinionSummary}
          </div>
        )}

        {/* 3 Compact Metrics */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              {language === "zh" ? "主帖情绪" : "Note Sentiment"}
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              <Badge tone={sentimentTone(note.sentiment)}>
                {sentimentLabel(language, note.sentiment)}
              </Badge>
              <span className="font-mono text-sm font-semibold tabular-nums text-slate-100">
                {formatScore(summary.noteScore)}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              {language === "zh" ? "评论区均分" : "Comments Avg"}
            </p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-lg font-semibold tabular-nums text-slate-100">
                {formatScore(summary.commentAvg)}
              </span>
              <span className="text-[11px] text-slate-400">
                {language === "zh"
                  ? summary.positiveShare !== null
                    ? `正面率 ${summary.positiveShare}%`
                    : `${summary.commentScoredCount} 条已评`
                  : summary.positiveShare !== null
                    ? `${summary.positiveShare}% positive`
                    : `${summary.commentScoredCount} scored`}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              {language === "zh" ? "主帖 vs 评论温差" : "Note → Comment Shift"}
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              {summary.delta !== null && summary.delta >= 0.05 ? (
                <TrendingUp className="size-4 text-emerald-400" />
              ) : summary.delta !== null && summary.delta <= -0.05 ? (
                <TrendingDown className="size-4 text-rose-400" />
              ) : (
                <Minus className="size-4 text-slate-400" />
              )}
              <span className="font-mono text-lg font-semibold tabular-nums text-slate-100">
                {formatScore(summary.delta)}
              </span>
            </div>
          </div>
        </div>

        {/* Comment Sentiment Distribution Bar */}
        {summary.totalComments > 0 && (
          <div className="space-y-2">
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
              {posW > 0 && (
                <div
                  className="bg-emerald-400/90 transition-all"
                  style={{ width: `${posW}%` }}
                />
              )}
              {neuW > 0 && (
                <div
                  className="bg-slate-400/50 transition-all"
                  style={{ width: `${neuW}%` }}
                />
              )}
              {negW > 0 && (
                <div
                  className="bg-rose-400/90 transition-all"
                  style={{ width: `${negW}%` }}
                />
              )}
              {uncW > 0 && (
                <div
                  className="bg-amber-400/80 transition-all"
                  style={{ width: `${uncW}%` }}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-emerald-400" />
                {t("Positive")}: <strong className="font-mono tabular-nums">{summary.counts.positive}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-slate-400/70" />
                {t("Neutral")}: <strong className="font-mono tabular-nums">{summary.counts.neutral}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-rose-400" />
                {t("Negative")}: <strong className="font-mono tabular-nums">{summary.counts.negative}</strong>
              </span>
              {summary.counts.uncertain > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-amber-400" />
                  {t("Uncertain")}: <strong className="font-mono tabular-nums">{summary.counts.uncertain}</strong>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Aggregated Praise & Pain Signals */}
        {(summary.praiseTags.length > 0 || summary.painTags.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {summary.praiseTags.map((item) => (
              <Badge key={item.tag} tone="emerald">
                <span>+ {opinionTagLabel(language, item.tag)}</span>
                <span className="font-mono tabular-nums opacity-80">{item.count}</span>
              </Badge>
            ))}
            {summary.painTags.map((item) => (
              <Badge key={item.tag} tone="rose">
                <span>− {opinionTagLabel(language, item.tag)}</span>
                <span className="font-mono tabular-nums opacity-80">{item.count}</span>
              </Badge>
            ))}
          </div>
        )}

        {/* Representative Top Positive / Negative Comments */}
        {(summary.topPositive || summary.topNegative) && (
          <div className="grid gap-3 pt-1 sm:grid-cols-2">
            {summary.topPositive && (
              <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.04] px-3.5 py-2.5">
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-emerald-300">
                  <span className="inline-flex items-center gap-1.5">
                    <ThumbsUp className="size-3" />
                    {language === "zh" ? "代表正向评论" : "Top Positive Comment"}
                  </span>
                  <span className="font-mono tabular-nums text-emerald-200/80">
                    {formatCompactNumber(summary.topPositive.metrics.likeCount ?? 0, language)} {t("Likes")}
                  </span>
                </div>
                <p className="line-clamp-2 text-xs leading-5 text-slate-200">
                  {summary.topPositive.text}
                </p>
              </div>
            )}
            {summary.topNegative && (
              <div className="rounded-xl border border-rose-400/20 bg-rose-400/[0.04] px-3.5 py-2.5">
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-rose-300">
                  <span className="inline-flex items-center gap-1.5">
                    <ThumbsDown className="size-3" />
                    {language === "zh" ? "代表负向评论" : "Top Negative Comment"}
                  </span>
                  <span className="font-mono tabular-nums text-rose-200/80">
                    {formatCompactNumber(summary.topNegative.metrics.likeCount ?? 0, language)} {t("Likes")}
                  </span>
                </div>
                <p className="line-clamp-2 text-xs leading-5 text-slate-200">
                  {summary.topNegative.text}
                </p>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
