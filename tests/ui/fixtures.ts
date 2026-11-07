import type { CoverageDto, DetailData, FeedData, ModeReadSuccessDto, OverviewData, TargetPostDto } from "../../src/lib/contracts/read-models";
import type { SyncPayload, TargetsPayload } from "../../src/components/dashboard/api";

export const targetId = "11111111-1111-4111-8111-111111111111";
export const rootId = "900000001";

export const completeCoverage: CoverageDto = {
  streams: ["authored_timeline", "mentions", `replies:${rootId}`, `quotes:${rootId}`].map((stream) => ({
    stream: stream as CoverageDto["streams"][number]["stream"],
    rootExternalId: stream.includes(":") ? rootId : null,
    status: "complete", reasons: [], windowId: "synthetic-window-1",
    lowerBound: { kind: "time", value: "2026-10-31T00:00:00Z" },
    completedThrough: { kind: "time", value: "2026-11-06T12:00:00Z" },
    lastAttemptAt: "2026-11-06T12:00:00Z", lastCompletedAt: "2026-11-06T12:00:01Z",
    collectedCount: 6, truncated: false,
  })),
  pendingAncestorCount: 0, beyondDepthCount: 0, unvisitedRootCount: 0,
  openAncestorLookupCount: 0, analysisBacklogCount: 0, oldestAnalysisBacklogAt: null,
  jobStatus: "succeeded",
};

export const partialCoverage: CoverageDto = {
  ...completeCoverage,
  streams: completeCoverage.streams.map((stream) => stream.stream.startsWith("replies:") ? {
    ...stream, status: "truncated", truncated: true,
    reasons: [{ code: "pending_ancestor" }, { code: "beyond_depth" }, { code: "truncated" }],
  } : stream),
  pendingAncestorCount: 2, beyondDepthCount: 1, unvisitedRootCount: 3,
  openAncestorLookupCount: 2, analysisBacklogCount: 4, oldestAnalysisBacklogAt: "2026-11-05T12:00:00Z",
  jobStatus: "partial",
};

export const notRunCoverage: CoverageDto = {
  streams: [], pendingAncestorCount: 0, beyondDepthCount: 0, unvisitedRootCount: 0,
  openAncestorLookupCount: 0, analysisBacklogCount: 0, oldestAnalysisBacklogAt: null,
};

export function sample<T>(data: T, coverage: CoverageDto = completeCoverage, nextCursor: string | null = null): ModeReadSuccessDto<T> {
  return { mode: "demo", usedSampleData: true, data, coverage, nextCursor };
}

export const targets = sample<TargetsPayload>({ targets: [
  { id: targetId, externalId: "800000001", handle: "satyanadella", displayName: "Satya Nadella", enabled: true },
] });

export const overview = sample<OverviewData>({
  targetId, unknownIdentityCount: 5, authoredCount: 8, feedbackCount: 48,
  unscoredCounts: { withheld: 2, unknown_availability: 1, missing: 2, empty: 1, unsupported_lang: 2, low_confidence: 3, invalid_analysis: 1 },
  sentimentCounts: { positive: 20, neutral: 12, negative: 4 },
  dailyFeedback: [
    { utcDay: "2026-10-31", count: 6 }, { utcDay: "2026-11-01", count: 8 },
    { utcDay: "2026-11-02", count: 5 }, { utcDay: "2026-11-03", count: 9 },
    { utcDay: "2026-11-04", count: 7 }, { utcDay: "2026-11-05", count: 6 }, { utcDay: "2026-11-06", count: 7 },
  ],
  feedbackWithoutTimestampCount: 0,
  themeCounts: { AI: 22, developer_tools: 14, accessibility: 9, cloud: 7 },
}, partialCoverage);

export const emptyOverview = sample<OverviewData>({
  targetId, unknownIdentityCount: 0, authoredCount: 0, feedbackCount: 0,
  unscoredCounts: { withheld: 0, unknown_availability: 0, missing: 0, empty: 0, unsupported_lang: 0, low_confidence: 0, invalid_analysis: 0 },
  sentimentCounts: { positive: 0, neutral: 0, negative: 0 }, dailyFeedback: [],
  feedbackWithoutTimestampCount: 0, themeCounts: {},
});

export function observation(overrides: Partial<TargetPostDto> = {}): TargetPostDto {
  return {
    id: "22222222-2222-4222-8222-222222222221", externalId: rootId, authorIdentity: "target", availability: "available",
    postedAt: "2026-11-06T09:30:00Z",
    text: "[Synthetic observation] An imaginary team is exploring more accessible developer tools. This is authored solely for UI testing.",
    relations: ["authored"], metrics: { replyCount: 28, quoteCount: 7, likeCount: 164, repostCount: 12 },
    references: [], effectiveAnalysis: { analyzerVersion: "synthetic-ui-v1", sentiment: "positive", score: 0.6, themes: ["developer_tools", "accessibility"], language: "en", validity: "ok" },
    ...overrides,
  };
}

export const posts: readonly TargetPostDto[] = [
  observation(),
  observation({ id: "22222222-2222-4222-8222-222222222222", externalId: "900000002", authorIdentity: "other", relations: ["mention", "reply"], attribution: "in_focal", text: "[Synthetic observation] The imaginary release makes our prototype easier to use. We would like more documentation." }),
  observation({ id: "22222222-2222-4222-8222-222222222223", externalId: "900000003", authorIdentity: "unknown", relations: ["mention"], attribution: "pending_ancestor", postedAt: null, text: "[Synthetic observation] A sample comment whose author identity is unresolved. It must not become confirmed feedback." }),
  observation({ id: "22222222-2222-4222-8222-222222222224", externalId: "900000004", authorIdentity: "other", relations: [], attribution: "beyond_depth", text: "[Synthetic observation] This observation lies beyond the configured thread depth." }),
  observation({ id: "22222222-2222-4222-8222-222222222225", externalId: "900000005", authorIdentity: "other", relations: ["quote"], availability: "deleted", text: "SYNTHETIC_WITHHELD_BODY_MUST_NEVER_RENDER" }),
];

export const feed = sample<FeedData>({ targetId, unknownIdentityCount: 5, posts }, partialCoverage, "synthetic-next-cursor");
export const detail = sample<DetailData>({
  targetId, unknownIdentityCount: 1, post: posts[0], thread: posts.slice(1),
  collectedReplyCount: 1, collectedQuoteCount: 1,
  scopedEdges: [
    { fromExternalId: "900000002", toExternalId: rootId, type: "replied_to", rootExternalId: rootId, attribution: "in_focal", depth: 1 },
    { fromExternalId: "900000003", toExternalId: "900000099", type: "replied_to", rootExternalId: rootId, attribution: "pending_ancestor", depth: null },
    { fromExternalId: "900000004", toExternalId: "900000098", type: "replied_to", rootExternalId: rootId, attribution: "beyond_depth", depth: 4 },
  ],
}, partialCoverage, "synthetic-thread-cursor");

export const sync = sample<SyncPayload>({ jobId: "synthetic-job-001", status: "partial" }, partialCoverage);
