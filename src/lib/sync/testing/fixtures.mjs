export const targetId = "00000000-0000-4000-8000-000000000001";
export const coverage = Object.freeze({
  streams: [], pendingAncestorCount: 0, beyondDepthCount: 0, unvisitedRootCount: 0,
  openAncestorLookupCount: 0, analysisBacklogCount: 0, oldestAnalysisBacklogAt: null,
});
export function post(overrides = {}) {
  return {
    externalId: "100", authorExternalId: null, authorHandle: null, authorName: null,
    text: "ST05 synthetic atomic record", lang: "en", url: null,
    postedAt: "2026-01-01T00:00:00Z", conversationId: null, availability: "available", references: [],
    metrics: { likeCount: null, repostCount: null, replyCount: null, quoteCount: null },
    ...overrides,
  };
}
export function page() {
  return {
    posts: [post()],
    targetLinks: [{ postExternalId: "100", targetId, relations: ["mention"], discoveredVia: "mentions" }],
    edges: [{ fromExternalId: "100", toExternalId: "200", type: "replied_to" }],
    scopes: [{
      fromExternalId: "100", toExternalId: "200", type: "replied_to", targetId,
      rootExternalId: "10", attribution: "pending_ancestor", depth: null,
    }],
    pendingScopeRemovals: [], rootEnrollments: [{ targetId, rootExternalId: "100" }],
    ancestorLookups: [{ targetId, rootExternalId: "10", missingExternalId: "200" }],
    expectedCheckpoint: { targetId, stream: "mentions", windowId: null, recoveryGeneration: null },
    nextCheckpoint: {
      cursorKind: "snowflake", completedThrough: { kind: "snowflake", value: "100" },
      openWindow: null, status: "complete", reason: null, updatedAt: "2026-01-01T00:00:00Z",
    },
  };
}
export function clock() {
  let wall = Date.parse("2026-01-01T00:00:00Z");
  let mono = 0;
  return {
    wallNow: () => wall, monotonicNow: () => mono, iso: () => new Date(wall).toISOString(),
    advance(ms) { wall += ms; mono += ms; },
    wallJump(ms) { wall += ms; },
  };
}
export function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
export const smallConfig = {
  maxRuntimeMs: 1_000, finalizeReserveMs: 200, leaseGraceMs: 100,
  maxHttpAttempts: 5, maxAnalyses: 3,
  t11: {
    perAnalysisBudgetMs: 20,
    requestCapMs: { resolveTarget: 80, fetchPage: 100, lookupPosts: 60 },
    commitGuardMs: 20,
  },
};
