import type { Boundary, Mode } from "@/lib/contracts/domain";
import type { FailureDto } from "@/lib/contracts/errors";
import type {
  CoverageDto, DetailData, FeedData, ModeReadSuccessDto, OverviewData, TargetPostDto,
  TargetDto, TargetsData, SyncJobData,
} from "@/lib/contracts/read-models";

export type TargetSummary = TargetDto;
export type TargetsPayload = TargetsData;
export type SyncPayload = SyncJobData;

export class ApiReadError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly jobId?: FailureDto["jobId"],
  ) {
    super(code);
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const nullableString = (value: unknown) => value === null || typeof value === "string";
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const counts = (value: unknown) => record(value) && Object.values(value).every(count);
const stringEnum = (value: unknown, allowed: readonly string[]): value is string =>
  typeof value === "string" && allowed.includes(value);

function nullableBoundary(value: unknown): value is Boundary | null {
  return value === null || (record(value) &&
    stringEnum(value.kind, ["snowflake", "time"]) && nullableString(value.value));
}

function utcDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function coverage(value: unknown): value is CoverageDto {
  return record(value) && Array.isArray(value.streams) &&
    value.streams.every((stream) => record(stream) && typeof stream.stream === "string" &&
      nullableString(stream.rootExternalId) &&
      stringEnum(stream.status, ["not_run", "in_progress", "complete", "truncated", "failed", "recovery_required"]) &&
      Array.isArray(stream.reasons) && stream.reasons.every((reason) => record(reason) && typeof reason.code === "string") &&
      count(stream.collectedCount) && typeof stream.truncated === "boolean" &&
      nullableString(stream.windowId) && nullableBoundary(stream.lowerBound) &&
      nullableBoundary(stream.completedThrough) &&
      nullableString(stream.lastAttemptAt) && nullableString(stream.lastCompletedAt)) &&
    ["pendingAncestorCount", "beyondDepthCount", "unvisitedRootCount", "openAncestorLookupCount", "analysisBacklogCount"].every((key) => count(value[key])) &&
    nullableString(value.oldestAnalysisBacklogAt) &&
    (value.jobStatus === undefined || stringEnum(value.jobStatus, ["running", "succeeded", "partial", "failed", "interrupted"])) &&
    (value.errors === undefined || (Array.isArray(value.errors) && value.errors.every((error) => record(error) && typeof error.code === "string")));
}

export const isTargets = (value: unknown): value is TargetsPayload =>
  record(value) && Array.isArray(value.targets) && value.targets.every((target) => record(target) &&
    typeof target.id === "string" && typeof target.handle === "string" && nullableString(target.externalId) &&
    typeof target.displayName === "string" && typeof target.enabled === "boolean");

export const isOverview = (value: unknown): value is OverviewData =>
  record(value) && typeof value.targetId === "string" &&
  ["authoredCount", "feedbackCount", "unknownIdentityCount", "feedbackWithoutTimestampCount"].every((key) => count(value[key])) &&
  counts(value.unscoredCounts) &&
  ["withheld", "unknown_availability", "missing", "empty", "unsupported_lang", "low_confidence", "invalid_analysis"].every((key) => count((value.unscoredCounts as Record<string, unknown>)[key])) &&
  counts(value.sentimentCounts) && ["positive", "neutral", "negative"].every((key) => count((value.sentimentCounts as Record<string, unknown>)[key])) &&
  counts(value.themeCounts) && Array.isArray(value.dailyFeedback) &&
  value.dailyFeedback.every((bucket) => record(bucket) && utcDay(bucket.utcDay) && count(bucket.count));

function post(value: unknown): value is TargetPostDto {
  return record(value) && typeof value.id === "string" && typeof value.externalId === "string" &&
    (value.source === undefined || (record(value.source) && nullableString(value.source.authorName) && nullableString(value.source.authorHandle))) &&
    stringEnum(value.authorIdentity, ["target", "other", "unknown"]) &&
    stringEnum(value.availability, ["available", "unavailable", "deleted", "unknown"]) &&
    nullableString(value.text) && nullableString(value.postedAt) &&
    strings(value.relations) && value.relations.every((relation) => ["authored", "mention", "reply", "quote"].includes(relation)) &&
    record(value.metrics) && ["likeCount", "replyCount", "quoteCount", "repostCount"].every((key) => (value.metrics as Record<string, unknown>)[key] === null || count((value.metrics as Record<string, unknown>)[key])) &&
    Array.isArray(value.references) && value.references.every((reference) => record(reference) && typeof reference.externalId === "string" && stringEnum(reference.type, ["replied_to", "quoted", "retweeted"])) &&
    (value.attribution === undefined || stringEnum(value.attribution, ["in_focal", "pending_ancestor", "beyond_depth"])) &&
    (value.effectiveAnalysis === null || (record(value.effectiveAnalysis) &&
      stringEnum(value.effectiveAnalysis.sentiment, ["positive", "neutral", "negative", "uncertain"]) &&
      stringEnum(value.effectiveAnalysis.validity, ["ok", "low_confidence", "unsupported_lang", "empty"]) &&
      strings(value.effectiveAnalysis.themes) && typeof value.effectiveAnalysis.analyzerVersion === "string"));
}

export const isFeed = (value: unknown): value is FeedData =>
  record(value) && typeof value.targetId === "string" && count(value.unknownIdentityCount) &&
  Array.isArray(value.posts) && value.posts.length <= 20 && value.posts.every(post);

export const isDetail = (value: unknown): value is DetailData =>
  record(value) && typeof value.targetId === "string" && count(value.unknownIdentityCount) &&
  count(value.collectedReplyCount) && count(value.collectedQuoteCount) && post(value.post) &&
  Array.isArray(value.thread) && value.thread.length <= 20 && value.thread.every(post) &&
  Array.isArray(value.scopedEdges) && value.scopedEdges.every((edge) => record(edge) &&
    ["fromExternalId", "toExternalId", "rootExternalId"].every((key) => typeof edge[key] === "string") &&
    stringEnum(edge.type, ["replied_to", "quoted"]) &&
    stringEnum(edge.attribution, ["in_focal", "pending_ancestor", "beyond_depth"]) &&
    (edge.depth === null || count(edge.depth)));

export const isJob = (value: unknown): value is SyncPayload =>
  record(value) && typeof value.jobId === "string" && value.jobId.length > 0 &&
  stringEnum(value.status, ["running", "succeeded", "partial", "failed", "interrupted"]);

export async function readApi<T>(
  path: string,
  mode: Mode,
  validate: (value: unknown) => value is T,
  options: RequestInit = {},
): Promise<ModeReadSuccessDto<T>> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json", ...options.headers } });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiReadError("transport_error", 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = record(body) && record(body.error) && typeof body.error.code === "string"
      ? body.error.code : response.status === 404 ? "route_unavailable" : "request_failed";
    throw new ApiReadError(code, response.status, record(body) && typeof body.jobId === "string" ? body.jobId : undefined);
  }
  if (!record(body) || body.mode !== mode || body.usedSampleData !== (mode === "demo") ||
    !coverage(body.coverage) || !validate(body.data) ||
    (body.nextCursor !== undefined && !nullableString(body.nextCursor))) {
    throw new ApiReadError("invalid_response", response.status);
  }
  return {
    data: body.data,
    coverage: body.coverage,
    nextCursor: typeof body.nextCursor === "string" ? body.nextCursor : null,
    ...(mode === "demo" ? { mode: "demo", usedSampleData: true } as const : { mode: "live", usedSampleData: false } as const),
  };
}

const errorMessages: Readonly<Record<string, string>> = {
  route_unavailable: "This product API is not connected yet. No sample results have been substituted.",
  live_unavailable: "Live dependencies or authorization are not enabled. No sample data is substituted.",
  database_unavailable: "The data store is unavailable. This is not an empty result.",
  permission_denied: "Permission was denied. Collection coverage is unknown, not zero.",
  unauthenticated: "Sign-in is required before this resource can be read.",
  unauthorized: "This operation is not authorized.",
  rate_limited: "Refresh is rate limited. Cached data remains available; try again later.",
  x_credits_exhausted: "X credits are exhausted. Collection stopped; cached data remains available.",
  read_budget_exhausted: "The shared API read budget is exhausted. Cached data remains available.",
  active_lease: "A collection task already owns the active lease. Check admin progress or its persisted job status; no second sync was started.",
  transport_error: "The server could not be reached. Try refreshing the read.",
  invalid_response: "The API response did not match the shared contract or runtime mode. Results were withheld.",
  invalid_input: "The API rejected these filters or this cursor. Reset filters and try again.",
  target_unavailable: "No enabled Satya target was returned. Configure the shared target API before loading observations.",
};

export function errorDescription(code: string): string | undefined {
  return Object.hasOwn(errorMessages, code) ? errorMessages[code] : undefined;
}
