import type { AnalysisCandidate, CoverageDto, ErrorCode, NormalizedPost } from "../contracts";
import { classify } from "../queries";
import type { DemoAnalysisRow, DemoStoreSnapshot } from "../store";

export interface AnalysisCursor {
  readonly postedAt: string;
  readonly externalId: string;
}

export interface AnalysisAttempt {
  readonly id: string;
  readonly postId: string;
  readonly postExternalId: string;
  readonly inputHash: string;
  readonly analyzerVersion: string;
  readonly jobId: string;
  readonly attemptedAt: string;
  // analysis_not_run means durable intent, NOT successful computation.
  readonly errorCode: ErrorCode | null;
}

export interface ScheduledAnalysis extends AnalysisCandidate {
  readonly attemptId: string;
  readonly postId: string;
  readonly targetId: string;
  readonly jobId: string;
  readonly postedAt: string;
}

export interface AnalysisBacklog {
  readonly count: number;
  readonly oldestPostedAt: string | null;
  readonly oldestAgeMs: number | null;
  readonly observedAt: string;
  readonly recentErrors: readonly AnalysisAttempt[];
}

export const RECENT_ANALYSIS_ERRORS = 20;

export function needsAnalysis(
  post: Pick<NormalizedPost, "externalId" | "availability" | "text"> & { readonly textHash: string | null },
  analyses: readonly DemoAnalysisRow[],
  analyzerVersion: string,
): boolean {
  return post.availability === "available" && post.text !== null && post.textHash !== null &&
    !analyses.some((row) => row.postExternalId === post.externalId &&
      row.textHash === post.textHash && row.analyzerVersion === analyzerVersion);
}

export function analysisCoverage(backlog: AnalysisBacklog): Pick<
  CoverageDto, "analysisBacklogCount" | "oldestAnalysisBacklogAt"
> {
  return { analysisBacklogCount: backlog.count, oldestAnalysisBacklogAt: backlog.oldestPostedAt };
}

export function validCursor(value: unknown): value is AnalysisCursor {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<AnalysisCursor>;
  return typeof row.externalId === "string" && /^(0|[1-9]\d*)$/u.test(row.externalId) &&
    typeof row.postedAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(row.postedAt) &&
    Number.isFinite(Date.parse(row.postedAt)) &&
    new Date(row.postedAt).toISOString().slice(0, 19) === row.postedAt.slice(0, 19);
}

export function compareCursor(a: AnalysisCursor, b: AnalysisCursor): number {
  return Date.parse(a.postedAt) - Date.parse(b.postedAt) ||
    (BigInt(a.externalId) < BigInt(b.externalId) ? -1 : BigInt(a.externalId) > BigInt(b.externalId) ? 1 : 0);
}

const emptyCoverage: CoverageDto = {
  streams: [], pendingAncestorCount: 0, beyondDepthCount: 0, unvisitedRootCount: 0,
  openAncestorLookupCount: 0, analysisBacklogCount: 0, oldestAnalysisBacklogAt: null,
};

/** Reuse the read-model membership path; scheduling adds ordering, not another feedback formula. */
export function analysisRows(snapshot: DemoStoreSnapshot, targetId: string, version: string) {
  const target = snapshot.targets.find((row) => row.id === targetId);
  if (!target) throw new Error("missing_analysis_target");
  const stored = new Map(snapshot.storedPosts.map((row) => [row.value.externalId, row]));
  return classify({
    mode: "demo", target, store: snapshot, analyzerVersion: version,
    postIds: new Map(snapshot.storedPosts.map((row) => [row.value.externalId, row.id])),
    analyses: snapshot.analyses, coverage: emptyCoverage,
  }).flatMap((row) => {
    const saved = stored.get(row.post.externalId)!;
    if (!needsAnalysis({ ...saved.value, textHash: saved.textHash }, snapshot.analyses, version)) return [];
    const key = { postedAt: saved.value.postedAt, externalId: saved.value.externalId };
    if (!validCursor(key)) throw new Error("invalid_analysis_ordering_key");
    const priority = row.feedback ? 0 : row.authored ? 1 :
      row.post.attribution === "pending_ancestor" ? 2 : row.post.attribution === "beyond_depth" ? 3 : 4;
    return [{ ...key, postedAt: key.postedAt!, priority, saved }];
  });
}

export function describeBacklog(
  rows: ReturnType<typeof analysisRows>, attempts: readonly AnalysisAttempt[], now: string,
): AnalysisBacklog {
  const oldest = rows.reduce<string | null>((value, row) =>
    value === null || Date.parse(row.postedAt) < Date.parse(value) ? row.postedAt : value, null);
  return {
    count: rows.length, oldestPostedAt: oldest,
    oldestAgeMs: oldest === null ? null : Math.max(0, Date.parse(now) - Date.parse(oldest)),
    observedAt: now,
    recentErrors: [...attempts].filter((row) => row.errorCode !== null)
      .sort((a, b) => Date.parse(b.attemptedAt) - Date.parse(a.attemptedAt) || a.id.localeCompare(b.id))
      .slice(0, RECENT_ANALYSIS_ERRORS),
  };
}
