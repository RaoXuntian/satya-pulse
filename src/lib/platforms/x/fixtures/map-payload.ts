import type { AdapterError, AdapterErrorCode, AdapterResult, SanitizedProblem } from "../../../contracts/errors";
import {
  rateLimitResetInstant,
  resourceAvailability,
  sanitizeProblemEntry,
  sanitizeResponseProblems,
} from "../reliability";
import type {
  Availability,
  Boundary,
  ExternalId,
  Instant,
  NormalizedPage,
  NormalizedPost,
  PostMetrics,
  Reference,
} from "../../../contracts/domain";

/**
 * Transport-shaped input for payload interpretation.
 * This is not a domain DTO, is not persisted, and does not perform I/O.
 * Candidate X field names decoded here are unverified.
 */
export interface CandidateHttpResponse {
  readonly httpStatus: number;
  readonly body: unknown;
  readonly retryAfterHeader: string | null;
  readonly rateLimitResetHeader?: string | null;
}

export interface LookupMapping {
  readonly posts: readonly NormalizedPost[];
  readonly unresolvedIds: readonly ExternalId[];
  readonly excludedPureRepostIds: readonly ExternalId[];
}

export type SparseIdentityMerge =
  | { readonly ok: true; readonly post: NormalizedPost }
  | { readonly ok: false; readonly reason: "external_id_mismatch" | "author_id_conflict" };

const CANONICAL_ID = /^(0|[1-9][0-9]*)$/;

function fail(
  code: AdapterErrorCode,
  httpStatus: number | null,
  retryAfter: string | null = null,
  extra: { readonly rateLimitReset?: string | null; readonly problem?: SanitizedProblem } = {},
): AdapterResult<never> {
  const error: AdapterError = {
    code, httpStatus, retryAfter,
    ...(extra.rateLimitReset ? { rateLimitReset: extra.rateLimitReset } : {}),
    ...(extra.problem ? { problem: extra.problem } : {}),
  };
  return { ok: false, error };
}

function firstProblem(body: unknown, httpStatus: number): SanitizedProblem | undefined {
  return sanitizeResponseProblems(body, httpStatus)[0];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function blankToNull(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function canonicalId(value: unknown): ExternalId | null {
  if (typeof value !== "string" || !CANONICAL_ID.test(value)) {
    return null;
  }
  return value;
}

function compareSnowflake(left: string, right: string): number {
  const a = BigInt(left);
  const b = BigInt(right);
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function maxSnowflake(ids: readonly string[]): string | null {
  let best: string | null = null;
  for (const id of ids) {
    if (best === null || compareSnowflake(id, best) > 0) {
      best = id;
    }
  }
  return best;
}

function parseUtcInstant(value: unknown): Instant | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (match === null) {
    return null;
  }
  const parsed = Date.parse(value);
  const normalized = `${match[1]}.${(match[2] ?? "").padEnd(3, "0")}Z`;
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== normalized) {
    return null;
  }
  return value;
}

function metric(value: unknown): number | null | "invalid" {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return "invalid";
  }
  return value;
}

function metricsOf(value: unknown): PostMetrics | "invalid" | null {
  if (value === undefined) {
    return null;
  }
  if (!isRecord(value)) {
    return "invalid";
  }
  const likeCount = metric(value.like_count);
  const repostCount = metric(value.retweet_count);
  const replyCount = metric(value.reply_count);
  const quoteCount = metric(value.quote_count);
  if (
    likeCount === "invalid" ||
    repostCount === "invalid" ||
    replyCount === "invalid" ||
    quoteCount === "invalid"
  ) {
    return "invalid";
  }
  return { likeCount, repostCount, replyCount, quoteCount };
}

function referencesOf(value: unknown): readonly Reference[] | "invalid" | "absent" {
  if (value === undefined) {
    return "absent";
  }
  if (!Array.isArray(value)) {
    return "invalid";
  }
  const references: Reference[] = [];
  const seen = new Set<string>();
  const seenTypes = new Set<Reference["type"]>();
  for (const entry of value) {
    if (!isRecord(entry)) {
      return "invalid";
    }
    const type = entry.type;
    if (type !== "replied_to" && type !== "quoted" && type !== "retweeted") {
      return "invalid";
    }
    const externalId = canonicalId(entry.id);
    if (externalId === null) {
      return "invalid";
    }
    const key = `${type}:${externalId}`;
    if (seen.has(key)) {
      continue;
    }
    if (seenTypes.has(type)) {
      return "invalid";
    }
    seen.add(key);
    seenTypes.add(type);
    references.push({ type, externalId });
  }
  if (seenTypes.has("retweeted") && references.length !== 1) {
    return "invalid";
  }
  return references;
}

function emptyMetrics(): PostMetrics {
  return {
    likeCount: null,
    repostCount: null,
    replyCount: null,
    quoteCount: null,
  };
}

interface DecodedItem {
  readonly orderingId: ExternalId;
  readonly postedAt: Instant | null;
  readonly pureRepost: boolean;
  readonly post: NormalizedPost | null;
}

function usersById(body: Record<string, unknown>): Map<string, Record<string, unknown>> | "invalid" {
  const includes = body.includes;
  if (includes === undefined) {
    return new Map();
  }
  if (!isRecord(includes)) {
    return "invalid";
  }
  const users = includes.users;
  if (users === undefined) {
    return new Map();
  }
  if (!Array.isArray(users)) {
    return "invalid";
  }
  const byId = new Map<string, Record<string, unknown>>();
  for (const user of users) {
    if (!isRecord(user)) {
      return "invalid";
    }
    const id = canonicalId(user.id);
    if (
      id === null ||
      byId.has(id) ||
      (user.username != null && typeof user.username !== "string") ||
      (user.name != null && typeof user.name !== "string")
    ) {
      return "invalid";
    }
    byId.set(id, user);
  }
  return byId;
}

function itemAvailability(item: Record<string, unknown>): Availability | "invalid" | "default" {
  if ("withheld" in item && !isRecord(item.withheld)) {
    return "invalid";
  }
  if ("deleted" in item) {
    return item.deleted === true ? "deleted" : "invalid";
  }
  if ("withheld" in item) {
    return isRecord(item.withheld) ? "unavailable" : "invalid";
  }
  return "default";
}

function decodeItem(
  item: unknown,
  users: Map<string, Record<string, unknown>>,
  mode: "page" | "lookup",
): DecodedItem | "invalid" {
  if (!isRecord(item)) {
    return "invalid";
  }
  const orderingId = canonicalId(item.id);
  if (orderingId === null) {
    return "invalid";
  }
  const availabilitySignal = itemAvailability(item);
  if (availabilitySignal === "invalid") {
    return "invalid";
  }
  const references = referencesOf(item.referenced_tweets);
  if (references === "invalid") {
    return "invalid";
  }
  const pureRepost = references !== "absent" && references.some((reference) => reference.type === "retweeted");
  const createdAt = item.created_at === undefined ? null : parseUtcInstant(item.created_at);
  if (item.created_at !== undefined && createdAt === null) {
    return "invalid";
  }
  const metrics = metricsOf(item.public_metrics);
  if (metrics === "invalid") {
    return "invalid";
  }
  let authorExternalId: ExternalId | null = null;
  let authorHandle: string | null = null;
  let authorName: string | null = null;
  if (item.author_id !== undefined && item.author_id !== null) {
    authorExternalId = canonicalId(item.author_id);
    if (authorExternalId === null) {
      return "invalid";
    }
    const user = users.get(authorExternalId);
    if (user !== undefined) {
      authorHandle = blankToNull(user.username);
      authorName = blankToNull(user.name);
    }
  }
  let lang: string | null = null;
  if (item.lang !== undefined) {
    lang = blankToNull(item.lang);
    if (item.lang !== null && typeof item.lang !== "string") {
      return "invalid";
    }
  }
  let conversationId: ExternalId | null = null;
  if (item.conversation_id !== undefined) {
    conversationId = canonicalId(item.conversation_id);
    if (conversationId === null) {
      return "invalid";
    }
  }

  if (pureRepost) {
    if (
      (item.text !== undefined && typeof item.text !== "string") ||
      (mode === "page" && (createdAt === null || typeof item.text !== "string"))
    ) {
      return "invalid";
    }
    return { orderingId, postedAt: createdAt, pureRepost: true, post: null };
  }

  const idOnly =
    availabilitySignal === "default" &&
    item.text === undefined &&
    (item.author_id === undefined || item.author_id === null) &&
    item.conversation_id === undefined &&
    item.created_at === undefined &&
    item.lang === undefined &&
    item.public_metrics === undefined &&
    item.referenced_tweets === undefined;

  let availability: Availability;
  if (availabilitySignal === "deleted") {
    availability = "deleted";
  } else if (availabilitySignal === "unavailable") {
    availability = "unavailable";
  } else if (idOnly) {
    if (mode === "page") {
      return "invalid";
    }
    availability = "unknown";
  } else {
    availability = "available";
  }

  const bodyless = availability === "deleted" || availability === "unavailable" || availability === "unknown";
  let text: string | null;
  if (bodyless) {
    text = null;
  } else if (typeof item.text !== "string") {
    return "invalid";
  } else {
    text = item.text;
  }
  if (!bodyless && createdAt === null) {
    return "invalid";
  }
  if (bodyless && mode === "page" && availability !== "unknown" && createdAt === null && item.created_at === undefined) {
    return "invalid";
  }

  return {
    orderingId,
    postedAt: createdAt,
    pureRepost: false,
    post: {
      externalId: orderingId,
      authorExternalId,
      authorHandle,
      authorName,
      text,
      lang,
      url: null,
      postedAt: bodyless && createdAt === null ? null : createdAt,
      conversationId,
      availability,
      references: references === "absent" ? [] : references,
      metrics: metrics ?? emptyMetrics(),
    },
  };
}

type NextTokenResult =
  | { readonly ok: true; readonly token: string | null }
  | { readonly ok: false };

function pageItems(body: Record<string, unknown>): readonly unknown[] | "invalid" {
  if ("data" in body) {
    return Array.isArray(body.data) ? body.data : "invalid";
  }
  // A successful empty window omits `data` and reports meta.result_count 0.
  if (isRecord(body.meta) && body.meta.result_count === 0) {
    return [];
  }
  return "invalid";
}

function nextTokenOf(body: Record<string, unknown>): NextTokenResult {
  const meta = body.meta;
  if (meta === undefined) {
    return { ok: true, token: null };
  }
  if (!isRecord(meta)) {
    return { ok: false };
  }
  if (meta.next_token === undefined || meta.next_token === null) {
    return { ok: true, token: null };
  }
  if (typeof meta.next_token !== "string" || meta.next_token.trim() === "") {
    return { ok: false };
  }
  return { ok: true, token: meta.next_token };
}

function paginationTokenRejected(body: unknown): boolean {
  if (!isRecord(body) || !Array.isArray(body.errors) || body.errors.length === 0) {
    return false;
  }
  return body.errors.every((error) => {
    if (!isRecord(error) || !isRecord(error.parameters)) {
      return false;
    }
    const parameters = error.parameters;
    return Object.keys(parameters).length === 1 &&
      Array.isArray(parameters.pagination_token) &&
      parameters.pagination_token.length > 0 &&
      parameters.pagination_token.every((token: unknown) =>
        typeof token === "string" && token.trim().length > 0);
  });
}

function retryAfter(header: string | null, now: Instant | null): string | null {
  if (header === null) {
    return null;
  }
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    if (now === null || parseUtcInstant(now) === null) {
      return null;
    }
    const retryAt = new Date(Date.parse(now) + Number(trimmed) * 1000);
    return Number.isFinite(retryAt.getTime()) ? retryAt.toISOString() : null;
  }
  const httpDate =
    /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
  if (!httpDate.test(trimmed)) {
    return null;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const retryAt = new Date(parsed);
  return Number.isFinite(retryAt.getTime()) && retryAt.toUTCString() === trimmed
    ? retryAt.toISOString()
    : null;
}

function classifyStatus(
  response: CandidateHttpResponse,
  now: Instant | null,
): AdapterResult<never> | null {
  const { httpStatus, body, retryAfterHeader } = response;
  const problems = sanitizeResponseProblems(body, httpStatus);
  if (httpStatus === 402 || (httpStatus === 429 && problems.some(problem =>
    /(?:usage[- ]?cap|credits?[- ]?(?:exhausted|depleted)|payment[- ]?required)/i.test(
      `${problem.errorType ?? ""} ${problem.errorTitle ?? ""}`)))) {
    return fail("x_credits_exhausted", httpStatus, null, { problem: problems[0] });
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return fail("permission_denied", httpStatus, null, { problem: firstProblem(body, httpStatus) });
  }
  if (httpStatus === 429) {
    return fail("rate_limited", httpStatus, retryAfter(retryAfterHeader, now), {
      rateLimitReset: rateLimitResetInstant(response.rateLimitResetHeader),
      problem: firstProblem(body, httpStatus),
    });
  }
  if (httpStatus >= 500 && httpStatus <= 599) {
    return fail("transient_upstream", httpStatus, null, { problem: firstProblem(body, httpStatus) });
  }
  if (httpStatus === 400 && paginationTokenRejected(body)) {
    return fail("page_token_invalid", httpStatus, null, { problem: firstProblem(body, httpStatus) });
  }
  if (httpStatus === 404) {
    return fail("unavailable_resource", httpStatus, null, { problem: firstProblem(body, httpStatus) });
  }
  if (httpStatus !== 200) {
    return fail("invalid_payload", httpStatus, null, { problem: firstProblem(body, httpStatus) });
  }
  return null;
}

function maxInstant(values: readonly Instant[]): Instant | null {
  let best: Instant | null = null;
  let bestParsed = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    const parsed = Date.parse(value);
    if (parsed > bestParsed) {
      best = value;
      bestParsed = parsed;
    }
  }
  return best;
}

function unavailablePage(
  response: CandidateHttpResponse,
  kind: Boundary["kind"],
): AdapterResult<NormalizedPage> {
  const availability = resourceAvailability(response.body) ?? "deleted";
  const partialErrors = sanitizeResponseProblems(response.body, response.httpStatus);
  return {
    ok: true,
    value: {
      posts: [],
      nextToken: null,
      candidateBoundary: { kind, value: null },
      unavailableResource: availability,
      ...(partialErrors.length ? { partialErrors } : {}),
    },
  };
}

function pageProblems(body: Record<string, unknown>): SanitizedProblem[] {
  if (!("errors" in body)) return [];
  if (!Array.isArray(body.errors)) return [{ httpStatus: 200 }];
  if (body.errors.length === 0) return [];
  const problems = body.errors.flatMap((error) => {
    const problem = sanitizeProblemEntry(error, 200);
    return problem ? [problem] : [];
  });
  return problems.length ? problems : [{ httpStatus: 200 }];
}

export function mapCandidatePage(
  response: CandidateHttpResponse,
  kind: Boundary["kind"],
  now: Instant | null = null,
): AdapterResult<NormalizedPage> {
  if (response.httpStatus === 404) return unavailablePage(response, kind);
  const status = classifyStatus(response, now);
  if (status !== null) {
    return status;
  }
  if (!isRecord(response.body)) {
    return fail("invalid_payload", response.httpStatus);
  }
  const partialErrors = pageProblems(response.body);
  const body = { ...response.body };
  delete body.errors;
  const users = usersById(body);
  const items = pageItems(body);
  if (users === "invalid" || items === "invalid") {
    return fail("invalid_payload", response.httpStatus);
  }
  const decoded: DecodedItem[] = [];
  const seenIds = new Set<ExternalId>();
  for (const item of items) {
    const result = decodeItem(item, users, "page");
    if (result === "invalid" || seenIds.has(result.orderingId)) {
      return fail("invalid_payload", response.httpStatus);
    }
    seenIds.add(result.orderingId);
    decoded.push(result);
  }
  const token = nextTokenOf(body);
  const resultCount = isRecord(body.meta) ? body.meta.result_count : undefined;
  if (!token.ok || (resultCount !== undefined &&
      (!Number.isSafeInteger(resultCount) || Number(resultCount) < 0))) {
    return fail("invalid_payload", response.httpStatus);
  }
  const orderingIds = decoded.map((item) => item.orderingId);
  const times = decoded.flatMap((item) => (item.postedAt === null ? [] : [item.postedAt]));
  const candidateBoundary: Boundary =
    kind === "snowflake"
      ? { kind, value: maxSnowflake(orderingIds) }
      : { kind, value: maxInstant(times) };
  return {
    ok: true,
    value: {
      posts: decoded.flatMap((item) => (item.post === null ? [] : [item.post])),
      authors: [...users].map(([externalId, user]) => ({
        externalId, handle: blankToNull(user.username), name: blankToNull(user.name),
      })),
      resultCount: typeof resultCount === "number" ? resultCount : decoded.length,
      returnedPostIds: orderingIds,
      oldestPostAt: times.length ? times.reduce((a, b) => Date.parse(a) < Date.parse(b) ? a : b) : null,
      nextToken: token.token,
      candidateBoundary,
      ...(partialErrors.length ? { partialErrors } : {}),
    },
  };
}

function resourceErrorKind(error: Record<string, unknown>): "deleted" | "unavailable" | "invalid" {
  const title = typeof error.title === "string" ? error.title : "";
  const slug = typeof error.type === "string"
    ? /^https:\/\/api\.(?:twitter|x)\.com\/2\/problems\/([a-z0-9-]{1,64})$/.exec(error.type)?.[1] ?? ""
    : "";
  if (
    error.resource_type !== undefined &&
    (typeof error.resource_type !== "string" || error.resource_type.toLowerCase() !== "tweet")
  ) {
    return "invalid";
  }
  if (title === "Authorization Error" || slug === "not-authorized-for-resource") return "unavailable";
  if (title === "Not Found Error" || slug === "resource-not-found") return "deleted";
  return "invalid";
}

function unavailablePlaceholder(externalId: ExternalId, availability: "deleted" | "unavailable"): NormalizedPost {
  return {
    externalId,
    authorExternalId: null,
    authorHandle: null,
    authorName: null,
    text: null,
    lang: null,
    url: null,
    postedAt: null,
    conversationId: null,
    availability,
    references: [],
    metrics: emptyMetrics(),
  };
}

export function mapCandidateLookup(
  response: CandidateHttpResponse,
  requestedIds: readonly ExternalId[],
  now: Instant | null = null,
): AdapterResult<LookupMapping> {
  for (const id of requestedIds) {
    if (canonicalId(id) === null) {
      return fail("invalid_payload", response.httpStatus);
    }
  }
  if (response.httpStatus === 404) {
    const availability = resourceAvailability(response.body) ?? "deleted";
    return {
      ok: true,
      value: {
        posts: requestedIds.map((id) => unavailablePlaceholder(id, availability)),
        unresolvedIds: [],
        excludedPureRepostIds: [],
      },
    };
  }
  const status = classifyStatus(response, now);
  if (status !== null) {
    return status;
  }
  if (!isRecord(response.body)) {
    return fail("invalid_payload", response.httpStatus);
  }
  const hasData = "data" in response.body;
  const hasErrors = "errors" in response.body;
  if (!hasData && !hasErrors) {
    return fail("invalid_payload", response.httpStatus);
  }
  const users = usersById(response.body);
  if (users === "invalid") {
    return fail("invalid_payload", response.httpStatus);
  }
  const data = hasData ? response.body.data : [];
  if (!Array.isArray(data)) {
    return fail("invalid_payload", response.httpStatus);
  }
  const posts: NormalizedPost[] = [];
  const excludedPureRepostIds: ExternalId[] = [];
  for (const item of data) {
    const decoded = decodeItem(item, users, "lookup");
    if (decoded === "invalid" || !requestedIds.includes(decoded.orderingId)) {
      return fail("invalid_payload", response.httpStatus);
    }
    if (decoded.pureRepost) {
      excludedPureRepostIds.push(decoded.orderingId);
      continue;
    }
    if (decoded.post !== null) {
      posts.push(decoded.post);
    }
  }
  const unresolvedIds: ExternalId[] = [];
  const errors = hasErrors ? response.body.errors : [];
  if (!Array.isArray(errors)) {
    return fail("invalid_payload", response.httpStatus);
  }
  for (const error of errors) {
    if (!isRecord(error)) {
      return fail("invalid_payload", response.httpStatus);
    }
    const id = canonicalId(error.resource_id);
    if (id === null || !requestedIds.includes(id)) {
      return fail("invalid_payload", response.httpStatus);
    }
    const kind = resourceErrorKind(error);
    if (kind === "invalid") {
      return fail("invalid_payload", response.httpStatus);
    }
    posts.push(unavailablePlaceholder(id, kind));
  }
  const seen = new Set<string>();
  for (const id of [...posts.map((post) => post.externalId), ...excludedPureRepostIds, ...unresolvedIds]) {
    if (seen.has(id)) {
      return fail("invalid_payload", response.httpStatus);
    }
    seen.add(id);
  }
  for (const id of requestedIds) {
    if (!seen.has(id)) {
      unresolvedIds.push(id);
      seen.add(id);
    }
  }
  return { ok: true, value: { posts, unresolvedIds, excludedPureRepostIds } };
}

function absentIdentity(value: string | null): string | null {
  return blankToNull(value);
}

export function mergeSparseIdentity(
  stored: NormalizedPost,
  observed: NormalizedPost,
): SparseIdentityMerge {
  if (stored.externalId !== observed.externalId) {
    return { ok: false, reason: "external_id_mismatch" };
  }
  if (
    stored.authorExternalId !== null &&
    observed.authorExternalId !== null &&
    stored.authorExternalId !== observed.authorExternalId
  ) {
    return { ok: false, reason: "author_id_conflict" };
  }
  return {
    ok: true,
    post: {
      ...stored,
      authorExternalId: observed.authorExternalId ?? stored.authorExternalId,
      authorHandle: absentIdentity(observed.authorHandle) ?? absentIdentity(stored.authorHandle),
      authorName: absentIdentity(observed.authorName) ?? absentIdentity(stored.authorName),
    },
  };
}
