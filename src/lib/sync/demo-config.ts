import { createValidatedConfigSnapshot, type RuntimeConfigInput } from "../contracts";

export const DEMO_T11_PROVENANCE = Object.freeze({
  scope: "demo-only",
  perAnalysisBudgetMs: 20,
  analysisEvidence: "Supplied ST10 local synthetic measurement: 1000 runs, p99 < 1ms, maximum 3.1ms; not host evidence.",
  requestCapsAndCommitGuard: "Synthetic configuration, not measured X or host limits.",
  liveAuthorized: false,
});

export function createDemoSyncConfig(
  overrides: Partial<Omit<RuntimeConfigInput, "mode">> = {},
) {
  return createValidatedConfigSnapshot({
    maxReplyDepth: 3, expandQuoteReplies: false,
    maxNewRoots: 20, maxRevisitRoots: 30, maxPagesPerStream: 5,
    revisitTtlMs: 14 * 24 * 60 * 60 * 1000,
    baseVisitIntervalMs: 12 * 60 * 60 * 1000, maxVisitIntervalMs: 48 * 60 * 60 * 1000,
    searchOverlapMs: 30 * 60 * 1000, analyzerVersion: "heuristic-lexicon-1",
    maxRuntimeMs: 25_000, finalizeReserveMs: 2_000, leaseGraceMs: 5_000,
    maxHttpAttempts: 80, maxAnalyses: 200, maxLookupIdsPerRoot: 20, parentSafetyHops: 30,
    requestedPageSize: 100, feedPageSize: 20, threadPageSize: 20, initialAnalysisShare: 0.2,
    t11: {
      perAnalysisBudgetMs: 20,
      requestCapMs: { resolveTarget: 1_000, fetchPage: 2_000, lookupPosts: 1_000 },
      commitGuardMs: 100,
    },
    ...overrides, mode: "demo",
  });
}
