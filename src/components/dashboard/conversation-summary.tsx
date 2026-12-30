"use client";

import { Activity, Info } from "lucide-react";
import { Card } from "@/components/ui/card";
import { NET_BAND, type ReactionSummary } from "@/lib/analyze/engagement";
import { useLanguage } from "./language";

const tones = {
  positive: ["bg-emerald-400", "text-emerald-300"],
  neutral: ["bg-slate-500", "text-slate-300"],
  negative: ["bg-rose-400", "text-rose-300"],
  uncertain: ["bg-amber-400", "text-amber-300"],
} as const;
const groups = ["positive", "neutral", "negative"] as const;
export const signed = (n: number) => `${n > 0 ? "+" : ""}${Number(n.toFixed(1))}`;

export function ConversationSummary({ value }: { value: ReactionSummary }) {
  const { language, tSentiment, tTheme } = useLanguage();
  const zh = language === "zh";
  const { total, scored, excluded, counts, shares, net, lean, topics, unweightedNet } = value;
  const heading = zh ? "回复与评论的情感倾向" : "Reply sentiment";
  const topicsLabel = topics.map(tTheme).join(zh ? "、" : " and ");
  const delta = (net ?? 0) - (unweightedNet ?? 0);
  const direction = zh
    ? { positive: "偏正面", negative: "偏负面", neutral: "正负声量接近", uncertain: "暂无结论" }
    : { positive: "Leans positive", negative: "Leans negative", neutral: "Balanced", uncertain: "Unrated" };
  const lead = !shares.positive && !shares.negative ? (zh ? "全部为中性" : "All neutral") : direction[lean];
  const comparison = Math.abs(delta) < 0.1
    ? (zh ? "加权前后的净情绪基本一致。" : "Weighting has little effect on net sentiment.")
    : zh ? `与每条等权相比，热门评论让净情绪${delta > 0 ? "提高" : "降低"}了 ${Math.abs(delta).toFixed(1)} 个百分点。`
    : `Hotter replies shift net sentiment by ${signed(delta)} points versus equal weighting.`;
  return (
    <Card aria-label={heading} className="overflow-hidden border-cyan-400/20">
      <div className="bg-linear-to-br from-cyan-400/[0.065] via-transparent to-indigo-400/[0.04] p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title flex items-center gap-2"><Activity className="size-4 text-cyan-300" />{heading}</h2>
          <span className="text-xs text-slate-400">{zh ? `已收录 ${total} 条 · 有效 ${scored} 条` : `${scored} scored · ${total} collected`}</span>
        </div>
        {net === null ? (
          <p className="mt-4 text-sm text-slate-400">{total === 0
            ? (zh ? "尚未收录这条原帖的回复，暂不计算情感倾向。" : "No replies have been collected for this post yet.")
            : (zh ? "已收录回复暂时没有可可靠评分的文本。" : "None of the collected replies can be scored reliably.")}</p>
        ) : (
          <>
            <div className="mt-5 grid gap-5 lg:grid-cols-[1.1fr_1fr] lg:gap-10">
              <div>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <strong className={`text-2xl font-semibold tracking-tight ${tones[lean][1]}`}>{lead}</strong>
                  <span className="font-mono text-xs text-slate-300">{zh ? "加权净情绪" : "Weighted net"} {signed(net)} {zh ? "点" : "pts"}</span>
                </div>
                <p className="mt-2 text-sm leading-6 text-slate-300">
                  {shares.neutral > 50 && shares.neutral < 100 && (zh ? "中性评论占主要声量。" : "Neutral replies carry most of the weight. ")}
                  {comparison}{" "}
                  {topicsLabel && (zh ? `讨论集中在${topicsLabel}。` : `Leading topics include ${topicsLabel}.`)}
                </p>
                {scored < 5 && <p className="mt-1 text-xs text-amber-300">{zh ? "有效样本不足 5 条，结果仅供参考。" : "Small sample of fewer than five scored replies."}</p>}
              </div>
              <div className="self-center">
                <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                  <span>{zh ? "热度加权占比" : "Engagement-weighted share"}</span>
                  <span>{zh ? "括号内为条数" : "Counts in parentheses"}</span>
                </div>
                <div className="flex h-3 overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
                  {groups.map(k => <span key={k} className={tones[k][0]} style={{ width: `${shares[k]}%` }} />)}
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {groups.map(k => (
                    <div key={k} className="space-y-1">
                      <div className={`text-xs ${tones[k][1]}`}>{tSentiment(k)} <span className="text-slate-400">({counts[k]})</span></div>
                      <div className="font-mono text-base text-white tabular-nums sm:text-lg">{shares[k].toFixed(1)}%</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <details className="mt-4 border-t border-white/[0.07] pt-3 text-xs leading-5 text-slate-400">
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 text-slate-300">
                <Info className="size-3.5 shrink-0 text-cyan-300" />
                {zh ? `计算方法 · ${excluded} 条未评分 · 展开了解` : `How it works · ${excluded} unscored`}
              </summary>
              <p className="mt-2 max-w-4xl">{zh
                ? `统计全部已关联的外部回复和评论，不受榜单上限影响。空文本、低置信度和未支持语言不计入占比。每次点赞、回复计 1 分，收藏、转帖、引用各计 2 分，缺失项不加分。权重为 1 + ln(1 + 热度)，减少单条爆款的影响。净情绪为正面减负面的加权占比，绝对值低于 ${NET_BAND} 个百分点时视为接近。`
                : `All linked external replies count, even beyond the rankings. Empty, unsupported or low-confidence text is excluded. Likes and replies add 1 point each. Bookmarks, reposts and quotes add 2 each. Missing counts add nothing. A weight of 1 + ln(1 + heat) limits outliers. Net is the positive share minus the negative share, balanced within ${NET_BAND} points of zero.`}</p>
            </details>
          </>
        )}
      </div>
    </Card>
  );
}
