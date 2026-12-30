import type { PostItem } from "../sqlite/schema.ts";
import type { Sentiment, ThemeKey } from "./analyzer.ts";

export const THREAD_LIMIT = 50;
export const NET_BAND = 5;
export type ScoredSentiment = Exclude<Sentiment, "uncertain">;
export type InteractionCounts = Partial<PostItem["metrics"]>;

function count(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Views measure exposure, not an explicit interaction. */
export function heat(m: InteractionCounts): number {
  return count(m.likeCount) + count(m.replyCount) +
    2 * (count(m.bookmarkCount) + count(m.repostCount) + count(m.quoteCount));
}

export function engagementWeight(m: InteractionCounts): number {
  return 1 + Math.log1p(heat(m));
}

export interface Reaction {
  readonly metrics: InteractionCounts;
  readonly sentiment: Sentiment;
  readonly analysisValidity: PostItem["analysisValidity"];
  readonly themes?: readonly ThemeKey[];
}

export function summarizeReactions(rows: readonly Reaction[]) {
  const counts = { positive: 0, neutral: 0, negative: 0 };
  const weights = { ...counts };
  const topicMass = new Map<ThemeKey, number>();
  let withInteractions = 0;
  for (const row of rows) {
    if (row.analysisValidity !== "ok" || row.sentiment === "uncertain") continue;
    const weight = engagementWeight(row.metrics);
    counts[row.sentiment]++;
    weights[row.sentiment] += weight;
    if (weight > 1) withInteractions++;
    for (const key of row.themes ?? []) {
      if (key !== "general") topicMass.set(key, (topicMass.get(key) ?? 0) + weight);
    }
  }
  const scored = counts.positive + counts.negative + counts.neutral;
  const mass = weights.positive + weights.negative + weights.neutral;
  const share = (key: ScoredSentiment) => mass > 0 ? 100 * weights[key] / mass : 0;
  const shares = { positive: share("positive"), neutral: share("neutral"), negative: share("negative") };
  const net = scored ? shares.positive - shares.negative : null;
  const unweightedNet = scored ? 100 * (counts.positive - counts.negative) / scored : null;
  const lean: Sentiment = net === null ? "uncertain" : net >= NET_BAND ? "positive" : net <= -NET_BAND ? "negative" : "neutral";
  const topics = [...topicMass.entries()].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0,2).map(([key]) => key);
  return { total: rows.length, scored, excluded: rows.length - scored, withInteractions, counts, shares, net, unweightedNet, lean, topics };
}
export type ReactionSummary = ReturnType<typeof summarizeReactions>;
