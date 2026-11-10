import { createHash } from "node:crypto";
import type {
  CoverageDto, DetailData, EffectiveAnalysisDto, FeedData, FeedFilters, Mode,
  ModeReadSuccessDto, OverviewData, PageRequestDto, TargetPostDto, UnscoredCategory,
} from "../contracts";
import { isConfirmedFeedbackMember, isUnknownIdentityMember } from "../contracts/identity";
import { classifyAuthorIdentity } from "../collection/identity";
import { sha256Text } from "../db/repositories";
import type { DemoStoreSnapshot, DemoTarget } from "../store";

export interface ReadSnapshot {
  readonly mode: Mode;
  readonly target: DemoTarget;
  readonly store: DemoStoreSnapshot;
  readonly postIds: ReadonlyMap<string, string>;
  readonly analyzerVersion: string;
  readonly analyses: readonly (EffectiveAnalysisDto & { readonly postExternalId: string; readonly textHash: string })[];
  readonly coverage: CoverageDto;
}

export class QueryValidationError extends Error {
  readonly code = "invalid_input";
}

interface Classified {
  readonly post: TargetPostDto;
  readonly feedback: boolean;
  readonly unknown: boolean;
  readonly authored: boolean;
  readonly visible: boolean;
}

/** One target-correlated membership path for all read surfaces. */
export function classify(snapshot: ReadSnapshot): readonly Classified[] {
  const linksByPost = new Map<string, (typeof snapshot.store.links)[number][]>();
  const scopesByPost = new Map<string, (typeof snapshot.store.scopes)[number][]>();
  const analysesByInput = new Map<string, (typeof snapshot.analyses)[number]>();
  for (const link of snapshot.store.links) {
    if (link.targetId !== snapshot.target.id) continue;
    const links = linksByPost.get(link.postExternalId) ?? [];
    links.push(link);
    linksByPost.set(link.postExternalId, links);
  }
  for (const scope of snapshot.store.scopes) {
    if (scope.targetId !== snapshot.target.id) continue;
    const scopes = scopesByPost.get(scope.fromExternalId) ?? [];
    scopes.push(scope);
    scopesByPost.set(scope.fromExternalId, scopes);
  }
  for (const analysis of snapshot.analyses) {
    const key = JSON.stringify([analysis.postExternalId, analysis.analyzerVersion, analysis.textHash]);
    if (!analysesByInput.has(key)) analysesByInput.set(key, analysis);
  }
  return snapshot.store.posts.flatMap((post): Classified[] => {
    const links = linksByPost.get(post.externalId) ?? [];
    const scopes = scopesByPost.get(post.externalId) ?? [];
    if (!links.length && !scopes.length) return [];
    const internalId = snapshot.postIds.get(post.externalId);
    if (!internalId) throw new Error("Missing persisted post identity");
    const identity = classifyAuthorIdentity(post, snapshot.target);
    const mention = links.some((link) => link.relations.includes("mention"));
    const authored = identity === "target" && links.some((link) => link.relations.includes("authored"));
    const evidence = { identity, hasTargetLink: links.length > 0, hasTargetMentionLink: mention, scopedEdges: scopes };
    const feedback = isConfirmedFeedbackMember(evidence);
    const unknown = isUnknownIdentityMember(evidence);
    const relations: ("authored" | "mention" | "reply" | "quote")[] = [];
    if (authored) relations.push("authored");
    if (mention) relations.push("mention");
    if (scopes.some((scope) => scope.type === "replied_to" && scope.attribution === "in_focal")) relations.push("reply");
    if (scopes.some((scope) => scope.type === "quoted" && scope.attribution === "in_focal")) relations.push("quote");
    const hash = sha256Text(post.text, post.availability);
    const storedAnalysis = hash === null ? null :
      analysesByInput.get(JSON.stringify([post.externalId, snapshot.analyzerVersion, hash])) ?? null;
    const effectiveAnalysis: EffectiveAnalysisDto | null = storedAnalysis === null ? null : {
      analyzerVersion: storedAnalysis.analyzerVersion, sentiment: storedAnalysis.sentiment,
      score: storedAnalysis.score, themes: storedAnalysis.themes,
      language: storedAnalysis.language, validity: storedAnalysis.validity,
    };
    const attribution = scopes.some((scope) => scope.attribution === "in_focal") ? "in_focal" :
      scopes.some((scope) => scope.attribution === "pending_ancestor") ? "pending_ancestor" :
      scopes.length ? "beyond_depth" : undefined;
    return [{
      post: {
        id: internalId, externalId: post.externalId, authorIdentity: identity,
        availability: post.availability, postedAt: post.postedAt,
        text: post.availability === "available" ? post.text : null,
        relations, metrics: post.metrics, references: post.references,
        effectiveAnalysis, ...(attribution ? { attribution } : {}),
        ...(snapshot.mode === "live" ? { source: { authorName: post.authorName, authorHandle: post.authorHandle } } : {}),
      },
      feedback, unknown, authored,
      visible: authored || feedback || unknown || scopes.some((scope) => scope.attribution !== "in_focal"),
    }];
  });
}

type Category = UnscoredCategory | "positive" | "neutral" | "negative";

export function feedbackCategory(post: TargetPostDto): Category {
  if (post.availability === "deleted" || post.availability === "unavailable") return "withheld";
  if (post.availability === "unknown") return "unknown_availability";
  const analysis = post.effectiveAnalysis;
  if (!analysis) return "missing";
  if (analysis.score !== null && (!Number.isFinite(analysis.score) || Math.abs(analysis.score) > 1)) return "invalid_analysis";
  if (analysis.validity === "empty" || analysis.validity === "unsupported_lang" || analysis.validity === "low_confidence") return analysis.validity;
  if (analysis.validity === "ok" && (analysis.sentiment === "positive" || analysis.sentiment === "neutral" || analysis.sentiment === "negative")) return analysis.sentiment;
  return "invalid_analysis";
}

const filters = new Set([
  "all", "authored", "feedback", "unknown_identity", "mention", "reply", "quote",
  "positive", "neutral", "negative", "uncertain", "ok", "low_confidence",
  "unsupported_lang", "empty", "withheld", "unknown_availability", "missing",
]);
function validateFilters(value: FeedFilters): void {
  if (!filters.has(value.filter) ||
      (value.relation !== undefined && !["authored", "mention", "replied_to", "quoted"].includes(value.relation)) ||
      (value.sentiment !== undefined && !["positive", "neutral", "negative", "uncertain"].includes(value.sentiment)) ||
      (value.search !== undefined && (typeof value.search !== "string" || value.search.length > 200)) ||
      (value.theme !== undefined && (typeof value.theme !== "string" || value.theme.length > 80))) {
    throw new QueryValidationError("Invalid filters");
  }
  for (const date of [value.from, value.through]) {
    if (date !== undefined && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 19) !== date.slice(0, 19))) throw new QueryValidationError("Invalid UTC interval");
  }
  if (value.from && value.through && Date.parse(value.from) > Date.parse(value.through)) throw new QueryValidationError("Reversed interval");
}

function inScope(row: Classified, query: FeedFilters): boolean {
  const post = row.post;
  if ((query.from || query.through) && post.postedAt === null) return false;
  if (query.from && post.postedAt && Date.parse(post.postedAt) < Date.parse(query.from)) return false;
  if (query.through && post.postedAt && Date.parse(post.postedAt) > Date.parse(query.through)) return false;
  return !query.search || (post.text ?? "").toLowerCase().includes(query.search.toLowerCase());
}

function matches(row: Classified, query: FeedFilters): boolean {
  const post = row.post;
  const analysis = post.effectiveAnalysis;
  const category = feedbackCategory(post);
  const relation = query.relation === "replied_to" ? "reply" : query.relation === "quoted" ? "quote" : query.relation;
  if (relation && !post.relations.includes(relation)) return false;
  if (query.sentiment && (category === "invalid_analysis" || !analysis || analysis.sentiment !== query.sentiment ||
      (query.sentiment !== "uncertain" && category !== query.sentiment))) return false;
  if (query.theme && (category === "invalid_analysis" || !analysis || !["ok", "low_confidence"].includes(analysis.validity) || !analysis.themes.includes(query.theme))) return false;
  const filter = query.filter;
  if (filter === "all") return row.visible;
  if (filter === "feedback") return row.feedback;
  if (filter === "unknown_identity") return row.unknown;
  if (filter === "authored") return row.authored;
  if (filter === "mention" || filter === "reply" || filter === "quote") return post.relations.includes(filter);
  if (filter === "positive" || filter === "neutral" || filter === "negative") return category === filter;
  if (filter === "uncertain") return category !== "invalid_analysis" && analysis?.sentiment === "uncertain";
  if (filter === "ok") return category !== "invalid_analysis" && analysis?.validity === "ok";
  return feedbackCategory(post) === filter;
}

function compare(a: TargetPostDto, b: TargetPostDto): number {
  if (a.postedAt !== b.postedAt) {
    if (a.postedAt === null) return 1;
    if (b.postedAt === null) return -1;
    const time = Date.parse(b.postedAt) - Date.parse(a.postedAt);
    if (time) return time;
  }
  return BigInt(a.externalId) > BigInt(b.externalId) ? -1 : BigInt(a.externalId) < BigInt(b.externalId) ? 1 : 0;
}

function paginate(
  rows: readonly TargetPostDto[], page: PageRequestDto, identity: string,
): { posts: readonly TargetPostDto[]; nextCursor: string | null } {
  if (!Number.isSafeInteger(page.pageSize) || page.pageSize < 1 || page.pageSize > 20) throw new QueryValidationError("Invalid page size");
  const ordered = [...rows].sort(compare);
  let after = ordered;
  if (page.cursor !== null) {
    if (typeof page.cursor !== "string" || page.cursor.length > 2048 || !/^[A-Za-z0-9_-]+$/u.test(page.cursor)) throw new QueryValidationError("Invalid cursor");
    let decoded: unknown;
    try { decoded = JSON.parse(Buffer.from(page.cursor, "base64url").toString("utf8")); }
    catch (error) {
      if (error instanceof SyntaxError) throw new QueryValidationError("Invalid cursor");
      throw error;
    }
    if (typeof decoded !== "object" || decoded === null || !("identity" in decoded) || decoded.identity !== identity ||
        !("externalId" in decoded) || typeof decoded.externalId !== "string" || !/^(0|[1-9]\d*)$/u.test(decoded.externalId) ||
        !("postedAt" in decoded) || (decoded.postedAt !== null &&
          (typeof decoded.postedAt !== "string" || !Number.isFinite(Date.parse(decoded.postedAt))))) throw new QueryValidationError("Invalid cursor");
    const key = { externalId: decoded.externalId, postedAt: decoded.postedAt };
    after = ordered.filter((post) => compare(post, { ...post, ...key }) > 0);
  }
  const posts = after.slice(0, page.pageSize);
  const last = posts.at(-1);
  const nextCursor = after.length > posts.length && last
    ? Buffer.from(JSON.stringify({ identity, postedAt: last.postedAt, externalId: last.externalId })).toString("base64url") : null;
  return { posts, nextCursor };
}

function cursorIdentity(snapshot: ReadSnapshot, query: FeedFilters, root: string | null): string {
  return createHash("sha256").update(JSON.stringify([
    snapshot.mode, snapshot.target.id, root, query.filter, query.relation ?? null, query.sentiment ?? null,
    query.theme ?? null, query.from ?? null, query.through ?? null, query.search ?? null,
  ])).digest("hex");
}

function response<T>(snapshot: ReadSnapshot, data: T, nextCursor: string | null = null): ModeReadSuccessDto<T> {
  return snapshot.mode === "demo"
    ? { mode: "demo", usedSampleData: true, data, coverage: snapshot.coverage, nextCursor }
    : { mode: "live", usedSampleData: false, data, coverage: snapshot.coverage, nextCursor };
}

export function readFeed(snapshot: ReadSnapshot, query: FeedFilters, page: PageRequestDto): ModeReadSuccessDto<FeedData> {
  validateFilters(query);
  const scoped = classify(snapshot).filter((row) => inScope(row, query));
  const result = paginate(scoped.filter((row) => matches(row, query)).map((row) => row.post), page, cursorIdentity(snapshot, query, null));
  return response(snapshot, {
    targetId: snapshot.target.id,
    unknownIdentityCount: scoped.filter((row) => row.unknown).length,
    posts: result.posts,
  }, result.nextCursor);
}

export function readOverview(snapshot: ReadSnapshot, query: FeedFilters): ModeReadSuccessDto<OverviewData> {
  validateFilters(query);
  const scoped = classify(snapshot).filter((row) => inScope(row, query));
  const matched = scoped.filter((row) => matches(row, query));
  const feedback = matched.filter((row) => row.feedback);
  const unscoredCounts: Record<UnscoredCategory, number> = {
    withheld: 0, unknown_availability: 0, missing: 0, empty: 0,
    unsupported_lang: 0, low_confidence: 0, invalid_analysis: 0,
  };
  const sentimentCounts = { positive: 0, neutral: 0, negative: 0 };
  const daily = new Map<string, number>();
  const themeCounts: Record<string, number> = Object.create(null);
  let feedbackWithoutTimestampCount = 0;
  for (const { post } of feedback) {
    const category = feedbackCategory(post);
    if (category === "positive" || category === "negative" || category === "neutral") sentimentCounts[category]++;
    else unscoredCounts[category]++;
    if (post.postedAt === null) feedbackWithoutTimestampCount++;
    else {
      const day = new Date(post.postedAt).toISOString().slice(0, 10);
      daily.set(day, (daily.get(day) ?? 0) + 1);
    }
    if (post.availability === "available" && post.effectiveAnalysis &&
        ["ok", "low_confidence"].includes(post.effectiveAnalysis.validity) && category !== "invalid_analysis") {
      for (const theme of new Set(post.effectiveAnalysis.themes)) themeCounts[theme] = (themeCounts[theme] ?? 0) + 1;
    }
  }
  const data: OverviewData = {
    targetId: snapshot.target.id, feedbackCount: feedback.length,
    authoredCount: matched.filter((row) => row.authored).length,
    unknownIdentityCount: scoped.filter((row) => row.unknown).length,
    unscoredCounts, sentimentCounts, feedbackWithoutTimestampCount, themeCounts,
    dailyFeedback: [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([utcDay, count]) => ({ utcDay, count })),
  };
  const integrity = unscoredCounts.invalid_analysis > 0 ? {
    ...snapshot, coverage: { ...snapshot.coverage, errors: [...(snapshot.coverage.errors ?? []), { code: "invalid_analysis" as const }] },
  } : snapshot;
  return response(integrity, data);
}

export function readDetail(snapshot: ReadSnapshot, externalId: string, page: PageRequestDto): ModeReadSuccessDto<DetailData> | null {
  if (!/^(0|[1-9]\d*)$/u.test(externalId)) throw new QueryValidationError("Invalid external ID");
  const classified = classify(snapshot);
  const root = classified.find((row) => row.visible && row.post.externalId === externalId);
  if (!root) return null;
  const scopes = snapshot.store.scopes.filter((scope) => scope.targetId === snapshot.target.id && scope.rootExternalId === externalId);
  const ids = new Set(scopes.map((scope) => scope.fromExternalId));
  const thread = classify({ ...snapshot, store: { ...snapshot.store, scopes } })
    .filter((row) => ids.has(row.post.externalId));
  const result = paginate(thread.map((row) => row.post), page, cursorIdentity(snapshot, { filter: "all" }, externalId));
  const pageIds = new Set(result.posts.map((post) => post.externalId));
  return response(snapshot, {
    targetId: snapshot.target.id, post: root.post, thread: result.posts,
    unknownIdentityCount: new Set([root, ...thread].filter((row) => row.unknown).map((row) => row.post.externalId)).size,
    scopedEdges: scopes.filter((scope) => pageIds.has(scope.fromExternalId)),
    collectedReplyCount: new Set(scopes.filter((scope) => scope.type === "replied_to" && scope.attribution === "in_focal").map((scope) => scope.fromExternalId)).size,
    collectedQuoteCount: new Set(scopes.filter((scope) => scope.type === "quoted" && scope.attribution === "in_focal").map((scope) => scope.fromExternalId)).size,
  }, result.nextCursor);
}
