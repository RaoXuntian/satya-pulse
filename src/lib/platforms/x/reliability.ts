import type { SanitizedProblem } from "../../contracts/errors";

/** Official recent-search window. start_time must fall inside it. */
export const RECENT_SEARCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Safety margin so a start_time at the 7-day boundary is not rejected for clock skew. */
export const RECENT_SEARCH_MARGIN_MS = 5 * 60 * 1000;
/** Extra attempts after the first failure. Each one still spends an existing HTTP permit. */
export const RETRY_LIMIT = 2;

const SAFE_TITLE = /^[A-Za-z][A-Za-z0-9 ]{0,60}$/;
const SAFE_PARAM = /^[a-z_]{1,40}$/;
const PROBLEM_URL = /^https:\/\/api\.(?:twitter|x)\.com\/2\/problems\/([a-z0-9-]{1,64})$/;

export function recentSearchFloorMs(nowMs: number): number {
  return nowMs - RECENT_SEARCH_WINDOW_MS + RECENT_SEARCH_MARGIN_MS;
}

export function recentSearchFloorIso(nowMs: number): string {
  return new Date(recentSearchFloorMs(nowMs)).toISOString();
}

/** Quote-tweet lookup rejects these. Callers filter a snowflake lower bound locally. */
export function omitQuoteWindowParams(query: Record<string, string>): void {
  delete query.since_id;
  delete query.until_id;
  delete query.start_time;
  delete query.end_time;
}

/**
 * Recent search accepts start_time only inside the last 7 days, and never together with since_id.
 * A page token belongs to the start_time that issued it. If that start is already outside the
 * official window, drop the token instead of resuming the stale query.
 * A start that is still inside the official window but inside the safety margin keeps its token.
 */
export function clampRecentSearchQuery(query: Record<string, string>, nowMs: number): void {
  delete query.since_id;
  delete query.until_id;
  delete query.end_time;
  if (!query.start_time) return;
  const startMs = Date.parse(query.start_time);
  const floor = recentSearchFloorMs(nowMs);
  const official = nowMs - RECENT_SEARCH_WINDOW_MS;
  if (!Number.isFinite(startMs) || startMs < official) {
    query.start_time = new Date(floor).toISOString();
    delete query.next_token;
    return;
  }
  if (startMs < floor && query.next_token === undefined) {
    query.start_time = new Date(floor).toISOString();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function problemSlug(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = PROBLEM_URL.exec(value.trim());
  return match?.[1];
}

function safeTitle(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!SAFE_TITLE.test(trimmed) || /\d{5,}/.test(trimmed)) return undefined;
  return trimmed;
}

function parameterNames(error: Record<string, unknown>): string[] {
  const names = new Set<string>();
  if (typeof error.parameter === "string" && SAFE_PARAM.test(error.parameter)) names.add(error.parameter);
  if (isRecord(error.parameters)) {
    for (const key of Object.keys(error.parameters)) if (SAFE_PARAM.test(key)) names.add(key);
  }
  return [...names];
}

/** Keep status, type, title, and parameter names. Drop values, resource ids, and tokens. */
export function sanitizeProblemEntry(error: unknown, httpStatus: number | null): SanitizedProblem | null {
  if (!isRecord(error)) return null;
  const errorTitle = safeTitle(error.title);
  const errorType = problemSlug(error.type);
  const parameters = parameterNames(error);
  if (!errorTitle && !errorType && parameters.length === 0) return null;
  return {
    httpStatus,
    ...(errorType ? { errorType } : {}),
    ...(errorTitle ? { errorTitle } : {}),
    ...(parameters.length ? { parameters } : {}),
  };
}

export function sanitizeResponseProblems(body: unknown, httpStatus: number | null): SanitizedProblem[] {
  if (!isRecord(body)) return [];
  const found: SanitizedProblem[] = [];
  const top = sanitizeProblemEntry(body, httpStatus);
  if (top?.errorTitle || top?.errorType) found.push(top);
  if (!Array.isArray(body.errors)) return found;
  for (const error of body.errors) {
    const problem = sanitizeProblemEntry(error, httpStatus);
    if (problem) found.push(problem);
  }
  return found;
}

export function resourceAvailability(body: unknown): "deleted" | "unavailable" | null {
  if (!isRecord(body)) return null;
  const entries = [body, ...(Array.isArray(body.errors) ? body.errors : [])];
  let deleted = false;
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    if (entry.resource_type !== undefined &&
        (typeof entry.resource_type !== "string" || entry.resource_type.toLowerCase() !== "tweet")) continue;
    const title = typeof entry.title === "string" ? entry.title : "";
    const slug = problemSlug(entry.type) ?? "";
    if (title === "Authorization Error" || slug === "not-authorized-for-resource") return "unavailable";
    if (title === "Not Found Error" || slug === "resource-not-found") deleted = true;
  }
  return deleted ? "deleted" : null;
}

export function errorDetail(error: {
  readonly httpStatus: number | null;
  readonly problem?: SanitizedProblem;
}): SanitizedProblem | undefined {
  const problem = error.problem;
  if (error.httpStatus == null && !problem) return undefined;
  return {
    httpStatus: problem?.httpStatus ?? error.httpStatus,
    ...(problem?.errorType ? { errorType: problem.errorType } : {}),
    ...(problem?.errorTitle ? { errorTitle: problem.errorTitle } : {}),
    ...(problem?.parameters?.length ? { parameters: [...problem.parameters] } : {}),
  };
}

export function sanitizedErrorFields(detail?: SanitizedProblem): {
  readonly httpStatus?: number;
  readonly errorType?: string;
  readonly errorTitle?: string;
  readonly parameters?: readonly string[];
} {
  if (!detail) return {};
  return {
    ...(typeof detail.httpStatus === "number" ? { httpStatus: detail.httpStatus } : {}),
    ...(detail.errorType ? { errorType: detail.errorType } : {}),
    ...(detail.errorTitle ? { errorTitle: detail.errorTitle } : {}),
    ...(detail.parameters?.length ? { parameters: [...detail.parameters] } : {}),
  };
}

function exponentialDelayMs(attempt: number): number {
  return Math.min(2_000, 200 * 2 ** (attempt - 1));
}

function instantMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Unix epoch seconds from x-rate-limit-reset, or null when the header is not that form. */
export function rateLimitResetInstant(header: string | null | undefined): string | null {
  if (!header || !/^\d{1,12}$/.test(header.trim())) return null;
  const ms = Number(header.trim()) * 1000;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Delay before another attempt, or null when the failure is terminal or the wait would
 * pass the caller deadline. 429 prefers x-rate-limit-reset, then Retry-After.
 * 5xx, timeouts, and transport errors use exponential backoff.
 */
export function retryDelayMs(input: {
  readonly code: string;
  readonly nowMs: number;
  readonly attempt: number;
  readonly deadlineMs: number;
  readonly retryAfter?: string | null;
  readonly rateLimitReset?: string | null;
}): number | null {
  if (input.attempt < 1 || input.attempt > RETRY_LIMIT) return null;
  const retryable = input.code === "rate_limited" || input.code === "transient_upstream" ||
    input.code === "request_timeout" || input.code === "transport_error";
  if (!retryable) return null;
  const scheduled = input.code === "rate_limited"
    ? instantMs(input.rateLimitReset) ?? instantMs(input.retryAfter)
    : null;
  const delay = scheduled === null ? exponentialDelayMs(input.attempt) : Math.max(0, scheduled - input.nowMs);
  if (input.nowMs + delay >= input.deadlineMs) return null;
  return delay;
}

export function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}
