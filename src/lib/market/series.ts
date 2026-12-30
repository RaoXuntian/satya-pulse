import { summarizeReactions, type Reaction } from "../analyze/engagement.ts";
import type { SqlExecutor } from "../sqlite/schema.ts";

export interface MarketSnapshot {
  symbol: string;
  currency: string;
  source: string;
  asOf: string;
  sessions: { date: string; close: number }[];
  intraday: { date: string; price: number } | null;
}

const timeZone = "America/New_York";
const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit",
});
const easternHour = new Intl.DateTimeFormat("en-US", {
  timeZone, hour: "numeric", hourCycle: "h23",
});
const DAY = 86_400_000;

export const marketDay = (timestamp: string) => eastern.format(new Date(timestamp));

export function isMarketDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Compute each local midnight independently for 23- and 25-hour trading time zone days. */
export function marketBounds(day: string): [string, string] {
  if (!isMarketDay(day)) return ["", ""];
  const utc = Date.parse(day + "T00:00:00Z");
  const midnight = (value: number) => {
    const offset = 24 - Number(easternHour.format(value));
    return new Date(value + offset * 3_600_000).toISOString();
  };
  return [midnight(utc), midnight(utc + DAY)];
}

export function isMsftPost(text: string): boolean {
  const stripped = text.replace(/https?:\/\/\S+|pic\.(twitter|x)\.com\/\S+/gi, " ").trim();
  if (!/\$MSFT\b/i.test(stripped)) return false;
  const symbols = new Set(stripped.toUpperCase().match(/\$[A-Z]{1,6}\b/g));
  if (symbols.size > 3 && !/\bMicrosoft\b|微软/i.test(stripped)) return false;
  return /[a-z]{3,}|[\u3400-\u9fff]{2,}/i.test(stripped.replace(/[$#@][a-z\d_]+/gi, ""));
}

export interface MarketRow {
  date: string;
  price: number | null;
  provisional: boolean;
  change: number | null;
  sentiment: number | null;
  total: number;
  scored: number;
  belowSearchThreshold: number;
}

export function loadMarketSeries(db: SqlExecutor, snapshot: MarketSnapshot): MarketRow[] {
  const rows = db.queryAll<{
    created_at: string; sentiment: Reaction["sentiment"]; analysis_validity: Reaction["analysisValidity"];
    like_count: number | null; bookmark_count: number | null; repost_count: number | null;
    reply_count: number | null; quote_count: number | null;
  }>(`SELECT created_at, sentiment, analysis_validity, like_count, bookmark_count, repost_count, reply_count, quote_count
      FROM posts WHERE source='x' AND search_keyword='$MSFT' AND availability='available'
        AND is_repost=0 AND created_at IS NOT NULL ORDER BY created_at`);
  const samples = new Map<string, Reaction[]>();
  for (const row of rows) {
    if (!Number.isFinite(Date.parse(row.created_at))) continue;
    const day = marketDay(row.created_at);
    const group = samples.get(day) ?? [];
    group.push({
      sentiment: row.sentiment,
      analysisValidity: row.analysis_validity,
      metrics: {
        likeCount: row.like_count,
        bookmarkCount: row.bookmark_count,
        repostCount: row.repost_count,
        replyCount: row.reply_count,
        quoteCount: row.quote_count,
      },
    });
    samples.set(day, group);
  }

  if (snapshot.symbol !== "MSFT" || snapshot.currency !== "USD" || !Array.isArray(snapshot.sessions)) return [];
  const validQuote = (day: string, price: number) => isMarketDay(day) && Number.isFinite(price) && price > 0;
  const closes = new Map<string, number>();
  for (const session of snapshot.sessions) {
    if (validQuote(session.date, session.close)) closes.set(session.date, session.close);
  }
  const tradingDays = [...closes.keys()].sort();
  if (!tradingDays.length) return [];
  const latestClose = tradingDays.at(-1)!;
  const tick = snapshot.intraday;
  const live = tick && validQuote(tick.date, tick.price) && tick.date > latestClose ? tick : null;
  const sampleDays = [...samples.keys()].sort();
  // The price source includes earlier sessions. Keep the previous close for the
  // first day's return without presenting those earlier dates as empty samples.
  const first = sampleDays[0] ?? tradingDays[0];
  const last = [live?.date ?? latestClose, sampleDays.at(-1) ?? first].sort()[1];
  let previous: number | undefined;
  for (const day of tradingDays) {
    if (day >= first) break;
    previous = closes.get(day);
  }

  const result: MarketRow[] = [];
  const lastMs = Date.parse(last);
  for (let t = Date.parse(first); t <= lastMs; t += DAY) {
    const date = new Date(t).toISOString().slice(0, 10);
    const current = live?.date === date ? live : null;
    const price = current?.price ?? closes.get(date) ?? null;
    const change: number | null = price !== null && previous !== undefined
      ? (price / previous - 1) * 100
      : null;
    const group = samples.get(date) ?? [];
    const { net, scored, total } = summarizeReactions(group);
    const belowSearchThreshold = group.filter(({ metrics }) =>
      metrics.likeCount != null && metrics.likeCount < 20,
    ).length;
    result.push({ date, price, provisional: !!current, change, sentiment: net, total, scored, belowSearchThreshold });
    if (!current && price !== null) previous = price;
  }
  return result;
}
