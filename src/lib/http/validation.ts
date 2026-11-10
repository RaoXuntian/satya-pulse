import "server-only";
import type { FeedFilter, FeedFilters, Mode, PageRequestDto } from "../contracts";

export class HttpInputError extends Error {}
export function invalid(): never { throw new HttpInputError(); }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export function uuid(value: unknown): string {
  return typeof value === "string" && UUID.test(value) ? value : invalid();
}
export function externalId(value: unknown): string {
  return typeof value === "string" && /^(0|[1-9]\d{0,19})$/u.test(value) ? value : invalid();
}
export function mode(value: unknown): Mode {
  return value === "demo" || value === "live" ? value : invalid();
}
export function parameters(request: Request, allowed: readonly string[]): URLSearchParams {
  const url = new URL(request.url);
  if (url.search.length > 4096) invalid();
  const seen = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (!allowed.includes(key) || seen.has(key)) invalid();
    seen.add(key);
  }
  return url.searchParams;
}
const FILTERS: readonly FeedFilter[] = [
  "all", "authored", "feedback", "unknown_identity", "mention", "reply", "quote",
  "positive", "neutral", "negative", "uncertain", "ok", "low_confidence",
  "unsupported_lang", "empty", "withheld", "unknown_availability", "missing",
];
const THEMES = ["ai/copilot", "windows", "azure/cloud", "security", "layoffs/org",
  "gaming/xbox", "openai", "regulation", "other"] as const;
export const FILTER_KEYS = ["filter", "relation", "sentiment", "theme", "from", "through", "search"] as const;
function enumeration<T extends string>(value: string, values: readonly T[]): T {
  return values.includes(value as T) ? value as T : invalid();
}
export function utcDate(value: string, through: boolean): string {
  const day = /^\d{4}-\d\d-\d\d$/u.test(value);
  if (!day && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(value)) invalid();
  const full = day ? `${value}T${through ? "23:59:59.999" : "00:00:00.000"}Z` : value;
  const timestamp = Date.parse(full);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 19) !== full.slice(0, 19)) invalid();
  return new Date(timestamp).toISOString();
}
export function filters(query: URLSearchParams): FeedFilters {
  const from = query.has("from") ? utcDate(query.get("from")!, false) : undefined;
  const through = query.has("through") ? utcDate(query.get("through")!, true) : undefined;
  if (from && through && from > through) invalid();
  const search = query.get("search");
  if (search !== null && (search.length > 200 || /[\u0000-\u001f\u007f]/u.test(search))) invalid();
  return {
    filter: query.has("filter") ? enumeration(query.get("filter")!, FILTERS) : "all",
    ...(query.has("relation") ? { relation: enumeration(query.get("relation")!, ["authored", "mention", "replied_to", "quoted"] as const) } : {}),
    ...(query.has("sentiment") ? { sentiment: enumeration(query.get("sentiment")!, ["positive", "neutral", "negative", "uncertain"] as const) } : {}),
    ...(query.has("theme") ? { theme: enumeration(query.get("theme")!, THEMES) } : {}),
    ...(from ? { from } : {}), ...(through ? { through } : {}),
    ...(search !== null ? { search } : {}),
  };
}
export function pagination(query: URLSearchParams): PageRequestDto {
  const size = query.get("pageSize") ?? "20";
  if (!/^(?:[1-9]|1\d|20)$/u.test(size)) invalid();
  const cursor = query.get("cursor");
  if (cursor !== null) {
    if (cursor.length > 2048 || !/^[A-Za-z0-9_-]+$/u.test(cursor)) invalid();
    let decoded: unknown;
    try { decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(cursor, "base64url"))); }
    catch { invalid(); }
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) invalid();
    const fields = decoded as Record<string, unknown>;
    if (Object.keys(fields).length !== 3 ||
        typeof fields.identity !== "string" || !/^[0-9a-f]{64}$/u.test(fields.identity)) invalid();
    externalId(fields.externalId);
    if (fields.postedAt !== null) {
      if (typeof fields.postedAt !== "string" || !fields.postedAt.includes("T")) invalid();
      utcDate(fields.postedAt, false);
    }
  }
  return { pageSize: Number(size), cursor };
}

export const MAX_BODY_BYTES = 1024;
export const BODY_TIMEOUT_MS = 5000;
/** Small streamed body, bounded even when Content-Length is absent or dishonest. */
export async function syncBody(request: Request): Promise<{ mode: Mode; targetId: unknown }> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(request.headers.get("content-type") ?? "") ||
      request.headers.has("content-encoding")) invalid();
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/u.test(length) || Number(length) > MAX_BODY_BYTES)) invalid();
  if (!request.body || request.signal.aborted) invalid();
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  request.signal.addEventListener("abort", cancel, { once: true });
  try {
    const body = await Promise.race([
      (async () => {
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_BODY_BYTES) invalid();
          chunks.push(value);
        }
        return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { cancel(); reject(new HttpInputError()); }, BODY_TIMEOUT_MS);
      }),
    ]);
    if (request.signal.aborted) invalid();
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid();
    const keys = Object.keys(parsed);
    // Both values must be strings; this also rejects duplicate JSON property names.
    const exactPairs = /^\s*\{\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/u;
    if (keys.length !== 2 || !keys.includes("mode") || !keys.includes("targetId") || !exactPairs.test(body)) invalid();
    const value = parsed as Record<string, unknown>;
    return { mode: mode(value.mode), targetId: value.targetId };
  } catch {
    throw new HttpInputError();
  } finally {
    if (timer) clearTimeout(timer);
    request.signal.removeEventListener("abort", cancel);
    cancel();
  }
}
