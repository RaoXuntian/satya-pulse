import { isPostId } from "./post-links.ts";

export interface Observation {
  id: string;
  user: string;
  via: string;
  met: (number | null)[]; // replies, reposts, likes, impressions, bookmarks
  seen?: boolean;
  reply?: boolean;
  recipient?: boolean;
  more?: boolean;
  quote?: string | null;
}

/** Only public card metadata is retained, even when an older checkpoint has extra fields. */
export function parseObservation(value: unknown): Observation {
  const row = value as Observation | null;
  const count = (n: unknown) => n === null || (typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
  if (!row || typeof row.id !== "string" || !isPostId(row.id) ||
    typeof row.user !== "string" || !/^\w{1,15}$/.test(row.user) ||
    typeof row.via !== "string" || !/^(?:profile|live|history|msft|radar|(?:conv|quotes)-\d{19})$/.test(row.via) ||
    !Array.isArray(row.met) || row.met.length !== 5 || !row.met.every(count) ||
    [row.seen, row.reply, row.recipient, row.more].some(v => v != null && typeof v !== "boolean") ||
    (row.quote != null && (typeof row.quote !== "string" || !isPostId(row.quote) || BigInt(row.quote) >= BigInt(row.id)))) {
    throw new Error("Invalid public observation. Check ID strings, handle, source and counts.");
  }
  const { id, user, via, met, seen, reply, recipient, more, quote } = row;
  if (via.startsWith("quotes-") && quote !== via.slice(7)) {
    throw new Error("Check the nested quote against the original post.");
  }
  if (via.startsWith("conv-") && BigInt(via.slice(5)) >= BigInt(id)) {
    throw new Error("A reply must be newer than its conversation root.");
  }
  return { id, user, via, met, seen, reply, recipient, more, quote };
}
