import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { marketDay } from "./series.ts";

export const MSFT_HISTORY = "https://stockanalysis.com/stocks/msft/history/";

function elements(n: Html.Node, tag: string): Html.Element[] {
  if ("tagName" in n && n.tagName === tag) return [n];
  return "childNodes" in n ? n.childNodes.flatMap(c => elements(c, tag)) : [];
}

function plain(n: Html.Node): string {
  if ("value" in n) return n.value;
  if ("tagName" in n && ["style", "script", "noscript", "svg"].includes(n.tagName)) return "";
  return "childNodes" in n ? n.childNodes.map(plain).join(" ").trim() : "";
}

/** Read only the historical table displayed on the MSFT page. Keep live prices separate. */
export function parsePrices(html: string, now: Date) {
  const doc = parse(html);
  const page = plain(doc).replace(/\s+/g, " ");
  const tables = elements(doc, "table").map(table =>
    elements(table, "tr").map(row => row.childNodes.flatMap(n =>
      "tagName" in n && (n.tagName === "td" || n.tagName === "th") ? [plain(n)] : [])),
  );
  const header = (row: string[]) => row[0] === "Date" && row.includes("Close") && row.includes("Open");
  const rows = tables.find(table => table.some(header));
  if (!rows || !/\bMSFT\b/.test(page)) throw new Error("Missing MSFT history table");
  const closeColumn = rows.find(header)!.indexOf("Close");
  const closes = new Map<string, number>();
  const seen = new Set<string>();
  const today = marketDay(now.toISOString());
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit",
  }).format(now));
  const dateLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
  });
  let intraday: { date: string; price: number } | null = null;
  for (const row of rows) {
    if (!/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(row[0] ?? "")) continue;
    const time = Date.parse(row[0] + " 00:00:00 UTC");
    if (!Number.isFinite(time) || dateLabel.format(time) !== row[0]) throw new Error("Invalid trading date");
    const date = new Date(time).toISOString().slice(0, 10);
    const price = Number(row[closeColumn]?.replaceAll(",", ""));
    if (!Number.isFinite(price) || price <= 0 || date > today || seen.has(date)) {
      throw new Error("Invalid or duplicate historical price");
    }
    seen.add(date);
    // On shortened sessions the source can confirm a close before 4 p.m. ET.
    const open = /Market open/i.test(page) || (hour < 16 && !page.includes(`At close: ${row[0]}`));
    if (date === today && open) intraday = { date, price };
    else closes.set(date, price);
  }
  if (!closes.size) throw new Error("No completed MSFT sessions returned");
  return { closes, intraday };
}
