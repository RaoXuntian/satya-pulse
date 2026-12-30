import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import { MSFT_HISTORY, parsePrices } from "../src/lib/market/prices.ts";
import { isMarketDay, type MarketSnapshot } from "../src/lib/market/series.ts";

const file = "public/data/msft.json";
if (process.env.HTTPS_PROXY || process.env.https_proxy) http.setGlobalProxyFromEnv?.();
const response = await fetch(MSFT_HISTORY, { signal: AbortSignal.timeout(25_000), redirect: "error" });
if (!response.ok) throw new Error(`MSFT history HTTP ${response.status}`);
const now = new Date();
const { closes, intraday } = parsePrices(await response.text(), now);
const previous: MarketSnapshot | null = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
if (previous && (previous.symbol !== "MSFT" || previous.currency !== "USD" || !Array.isArray(previous.sessions))) {
  throw new Error("Unexpected price snapshot. Existing file preserved.");
}
const merged = new Map<string, number>();
for (const { date, close } of previous?.sessions ?? []) {
  if (!isMarketDay(date) || !Number.isFinite(close) || close <= 0) throw new Error("Invalid saved MSFT session");
  merged.set(date, close);
}
const previousClose = [...merged.keys()].sort().at(-1);
if (previousClose && [...closes.keys()].sort().at(-1)! < previousClose) {
  throw new Error("Price source is older than the saved close. Existing file preserved.");
}
for (const [date, close] of closes) merged.set(date, close);
const sessions = [...merged].sort(([a], [b]) => a.localeCompare(b)).map(([date, close]) => ({ date, close }));
const output: MarketSnapshot = {
  symbol: "MSFT", currency: "USD", source: MSFT_HISTORY, asOf: now.toISOString(), sessions, intraday,
};
const temp = `${file}.${process.pid}.tmp`;
writeFileSync(temp, JSON.stringify(output, null, 2) + "\n", { flag: "wx" });
renameSync(temp, file);
console.log(`MSFT · ${sessions.length} sessions through ${sessions.at(-1)?.date} · intraday ${intraday?.date ?? "none"}`);
