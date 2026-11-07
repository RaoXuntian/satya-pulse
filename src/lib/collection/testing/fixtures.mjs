import { DemoLeaseStore, SyncBudget, createDemoSyncConfig, createDemoStore, streams } from "./compiled.mjs";
export { post, targetId, clock, coverage } from "../../sync/testing/fixtures.mjs";
import { targetId, clock } from "../../sync/testing/fixtures.mjs";

export const ok = (posts = [], nextToken = null, value = null, kind = "snowflake") =>
  ({ ok: true, value: { posts, nextToken, candidateBoundary: { kind, value } } });
export const fail = (code, httpStatus = null) =>
  ({ ok: false, error: { code, httpStatus, retryAfter: null } });

export async function harness(steps = [], overrides = {}) {
  const clocks = clock();
  const store = createDemoStore();
  await store.addTarget({ id: targetId, externalId: "500", handle: "synthetic" });
  const lease = new DemoLeaseStore(store, { transactionTimeoutMs: 2000, clocks });
  const config = createDemoSyncConfig({ maxHttpAttempts: 100, maxPagesPerStream: 5, ...overrides });
  let token, budget, collector;
  const calls = [];
  const adapter = {
    async fetchPage(request, context) {
      calls.push({ request, context });
      const step = steps.shift();
      if (!step) throw new Error("unexpected_fixture_call");
      return typeof step === "function" ? step(request, context) : step;
    },
    async lookupPosts() { throw new Error("no_inline_lookup"); },
  };
  const result = {
    store, lease, clocks, config, adapter, calls, steps,
    get token() { return token; }, get budget() { return budget; },
    get collector() { return collector; },
    async begin(dueRootCount = 0) {
      token = (await lease.beginJob(config, "demo")).token;
      budget = new SyncBudget({
        config, token, clocks, startedAt: clocks.iso(), startedMonotonicMs: clocks.monotonicNow(),
        dueRootCount, hasAnalysisBacklog: false, verifiedHostDeadline: null,
        verifyLease: (owner, deadline) => lease.checkLease(owner, deadline),
      });
      budget.finishInitialAnalysis(false);
      collector = new streams.DemoStreamCollector({
        store, lease, budget, token, config, adapter, clocks, verifiedHostDeadline: null,
      });
    },
    collect(input = {}) {
      return collector.collect({
        targetId, stream: "mentions", initialBoundary: { kind: "snowflake", value: "10" },
        lane: "discovery", ...input,
      });
    },
  };
  await result.begin();
  return result;
}
