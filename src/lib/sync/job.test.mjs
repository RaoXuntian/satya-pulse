import assert from "node:assert/strict";
import test from "node:test";
import {
  DemoSyncRunner, demoCoverage, DemoLeaseStore, SyncBudget, createDemoSyncConfig, createDemoStore, metadataKey,
  revisit, pages, createDemoApplication, targetId, DEMO_SCENARIOS, queries, analyze, load,
} from "./testing/orchestration.mjs";
import { clock, post, deferred, coverage } from "./testing/fixtures.mjs";

const HOUR = 3_600_000;
function clocks() { const c = clock(); c.wallJump(Date.parse("2026-11-08T00:00:00Z") - c.wallNow()); return c; }
const rootPost = (id = "100", extra = {}) => post({
  externalId: id, authorExternalId: "1", authorHandle: "satyanadella", conversationId: id, ...extra,
});
const reply = (id = "110", to = "100", extra = {}) => post({
  externalId: id, authorExternalId: "2", conversationId: "100", references: [{ type: "replied_to", externalId: to }], ...extra,
});
const ok = (posts = [], nextToken = null, kind = "snowflake") => ({
  ok: true, value: { posts, nextToken, candidateBoundary: {
    kind, value: posts.length ? kind === "snowflake" ? posts.reduce((a, p) => BigInt(p.externalId) > BigInt(a) ? p.externalId : a, "0")
      : posts[0].postedAt : null,
  } },
});
const fail = (code, httpStatus = 403) => ({ ok: false, error: { code, httpStatus, retryAfter: null } });

async function harness({ roots = [], config: overrides = {}, page, lookup, resolve, analyze: compute, externalId = "1" } = {}) {
  const c = clocks(), store = createDemoStore();
  await store.addTarget({ id: targetId, externalId, handle: "satyanadella" });
  await store.transaction((tx) => {
    for (const root of roots) {
      const value = typeof root === "string" ? rootPost(root) : root;
      tx.upsertPost(value);
      tx.upsertTargetLink({ targetId, postExternalId: value.externalId, relations: ["authored"], discoveredVia: "timeline" });
      tx.metadataSet("revisitRoots", metadataKey(targetId, value.externalId), {
        targetId, rootExternalId: value.externalId, status: "active", enrolledAt: c.iso(),
        expiresAt: new Date(c.wallNow() + revisit.REVISIT_TTL_MS).toISOString(), dueAt: c.iso(),
        lastVisitAt: null, lastEngagementAt: null, lastAttemptAt: null, emptyStreak: 0,
        lastAttemptSequence: "0", gapWarning: false,
      });
    }
  });
  const config = createDemoSyncConfig(overrides);
  const lease = new DemoLeaseStore(store, { transactionTimeoutMs: 2000, clocks: c });
  const calls = [];
  const adapter = {
    async resolveTarget(handle, context) {
      calls.push({ type: "resolve", context });
      return resolve ? resolve(handle, context) : { ok: true, value: { handle, externalId: "1" } };
    },
    async fetchPage(request, context) {
      calls.push({ type: "page", request, context });
      return page ? page(request, context) : ok([], null, request.lowerBound.kind);
    },
    async lookupPosts(ids, context) {
      calls.push({ type: "lookup", ids, context });
      if (!lookup) throw new Error("unexpected_fixture_lookup");
      return lookup(ids, context);
    },
  };
  const options = { store, lease, config, adapter, clocks: c, analyze: compute };
  const runner = new DemoSyncRunner(options);
  return {
    store, lease, config, calls, clocks: c, options, runner,
    rows: () => store.snapshot().metadata.revisitRoots.map(([, row]) => row),
    run: () => runner.run(targetId),
  };
}
async function lifecycle(roots = ["2", "10", "9007199254740993"]) {
  const h = await harness({ roots });
  const token = (await h.lease.beginJob(h.config, "demo")).token;
  const deadline = token.expiresAt;
  return { ...h, token, deadline, lifecycle: new revisit.DemoRevisitStore(h.lease, h.clocks) };
}

test("A42 fixed elapsed TTL, active replay preservation, lazy expiry and discovery-only renewal", async () => {
  const h = await lifecycle(["100"]);
  const original = h.rows()[0];
  await h.lease.withLease(h.token, h.deadline, async (tx) => revisit.enrollDemoRoots(tx, [{ targetId, rootExternalId: "100" }], h.clocks.iso()));
  assert.deepEqual(h.rows()[0], original);
  await h.lease.finishJob(h.token, "succeeded", coverage);
  h.clocks.advance(revisit.REVISIT_TTL_MS);
  const token = (await h.lease.beginJob(h.config, "demo")).token;
  assert.deepEqual((await h.lifecycle.select(token, token.expiresAt, targetId, 30)).value, []);
  assert.equal(h.rows()[0].status, "expired");
  assert.equal((await h.lifecycle.attempt(token, token.expiresAt, { targetId, rootExternalId: "100" })).value, null);
  await h.lease.withLease(token, token.expiresAt, async (tx) =>
    revisit.enrollDemoRoots(tx, [{ targetId, rootExternalId: "100" }], h.clocks.iso()));
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.equal(Date.parse(h.rows()[0].expiresAt) - Date.parse(h.rows()[0].enrolledAt), 336 * HOUR);
});

test("A12/A13/A47 empty 12/24/48 hour backoff never retires and failures leave due/streak intact", async () => {
  const h = await lifecycle(["100"]);
  let token = h.token;
  const expiry = h.rows()[0].expiresAt;
  for (const hours of [12, 24, 48, 48]) {
    const attempt = (await h.lifecycle.attempt(token, token.expiresAt, { targetId, rootExternalId: "100" })).value;
    assert.ok(attempt);
    assert.equal((await h.lifecycle.settle(token, token.expiresAt, attempt, "empty")).value, true);
    assert.equal(Date.parse(h.rows()[0].dueAt) - h.clocks.wallNow(), hours * HOUR);
    assert.equal((await h.lifecycle.settle(token, token.expiresAt, attempt, "empty")).value, false);
    assert.equal(h.rows()[0].expiresAt, expiry);
    assert.equal(h.rows()[0].status, "active");
    await h.lease.finishJob(token, "succeeded", coverage);
    h.clocks.advance(hours * HOUR);
    token = (await h.lease.beginJob(h.config, "demo")).token;
  }
  const before = h.rows()[0];
  const attempt = (await h.lifecycle.attempt(token, token.expiresAt, { targetId, rootExternalId: "100" })).value;
  await h.lifecycle.settle(token, token.expiresAt, attempt, "incomplete");
  assert.equal(h.rows()[0].emptyStreak, before.emptyStreak);
  assert.equal(h.rows()[0].dueAt, before.dueAt);
  await h.lifecycle.settle(token, token.expiresAt, attempt, "engagement");
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.equal(Date.parse(h.rows()[0].dueAt) - h.clocks.wallNow(), 12 * HOUR);
});

test("A43/A55 BigInt order, failed-prefix rotation and zero-slot selection do not allocate sequence", async () => {
  const h = await lifecycle();
  assert.deepEqual((await h.lifecycle.select(h.token, h.deadline, targetId, 0)).value, []);
  assert.deepEqual(h.rows().map((row) => row.lastAttemptSequence), ["0", "0", "0"]);
  const seen = [];
  for (let n = 0; n < 6; n++) {
    const row = (await h.lifecycle.select(h.token, h.deadline, targetId, 1)).value[0];
    seen.push(row.rootExternalId);
    const attempt = (await h.lifecycle.attempt(h.token, h.deadline, row)).value;
    await h.lifecycle.settle(h.token, h.deadline, attempt, "incomplete");
  }
  assert.deepEqual(seen, ["2", "10", "9007199254740993", "2", "10", "9007199254740993"]);
});

test("lifecycle transaction rollback and stale settlement preserve the winning attempt", async () => {
  const h = await lifecycle(["100"]);
  const snapshot = h.store.snapshot();
  await assert.rejects(h.lease.withLease(h.token, h.deadline, async (tx) => {
    revisit.enrollDemoRoots(tx, [{ targetId, rootExternalId: "999" }], h.clocks.iso());
    throw new Error("simulated_crash");
  }), /simulated_crash/);
  assert.deepEqual(h.store.snapshot(), snapshot);
  const first = (await h.lifecycle.attempt(h.token, h.deadline, { targetId, rootExternalId: "100" })).value;
  const next = (await h.lifecycle.attempt(h.token, h.deadline, { targetId, rootExternalId: "100" })).value;
  assert.equal((await h.lifecycle.settle(h.token, h.deadline, first, "empty")).value, false);
  assert.equal((await h.lifecycle.settle(h.token, h.deadline, next, "empty")).value, true);
});

test("attempt accepts a selected row without overwriting newer membership fields", async () => {
  const h = await lifecycle(["100"]);
  const selected = (await h.lifecycle.select(h.token, h.deadline, targetId, 1)).value[0];
  await h.lease.withLease(h.token, h.deadline, async (tx) => {
    tx.repositories.metadataSet("revisitRoots", metadataKey(targetId, "100"), { ...selected, emptyStreak: 3, gapWarning: true });
  });
  await h.lifecycle.attempt(h.token, h.deadline, selected);
  assert.equal(h.rows()[0].emptyStreak, 3);
  assert.equal(h.rows()[0].gapWarning, true);
});

test("A11 protected initial analysis precedes any HTTP; revisit finds old interaction; same cursor tail", async () => {
  let h;
  h = await harness({ roots: ["100"], page: (request) => {
    assert.ok(h.store.snapshot().analyses.some((row) => row.postExternalId === "100"));
    return ok(request.stream === "replies:100" ? [reply()] : [], null, request.lowerBound.kind);
  } });
  const result = await h.run();
  assert.equal(result.kind, "finished");
  assert.equal(result.job.status, "succeeded");
  assert.deepEqual(result.job.orchestration.revisitRootIds, ["100"]);
  assert.equal(h.store.snapshot().analyses.length, 2);
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.equal(result.job.coverage.analysisBacklogCount, 0);
  assert.equal(h.calls.find((call) => call.request?.stream === "replies:100").context.lane, "revisit");
  assert.ok(result.job.collectionStreams);
});

test("A26 recreated runner and repeated successful sync do not duplicate posts/edges or slide membership", async () => {
  const h = await harness({ page: (request) => ok(
    request.stream === "authored_timeline" ? [rootPost()] : request.stream === "replies:100" ? [reply()] : [],
    null, request.lowerBound.kind,
  ) });
  await h.run();
  const before = h.store.snapshot(), membership = h.rows()[0];
  await new DemoSyncRunner(h.options).run(targetId);
  const after = h.store.snapshot();
  assert.deepEqual(after.storedPosts.map((row) => row.id), before.storedPosts.map((row) => row.id));
  assert.equal(after.edges.length, before.edges.length);
  assert.equal(after.scopes.length, before.scopes.length);
  assert.deepEqual(h.rows()[0], membership);
});

test("A33 enroll all roots above hard twenty cap; no initially due roots means no revisit borrowing", async () => {
  const roots = Array.from({ length: 25 }, (_, i) => rootPost(String(100 + i)));
  const h = await harness({ config: { maxNewRoots: 100 }, page: (request) =>
    ok(request.stream === "authored_timeline" ? roots : [], null, request.lowerBound.kind) });
  const first = await h.run();
  assert.equal(h.rows().length, 25);
  assert.equal(first.job.orchestration.newRootIds.length, 20);
  assert.equal(first.job.orchestration.revisitRootIds.length, 0);
  assert.equal(first.job.coverage.unvisitedRootCount, 5);
  const second = await h.run();
  assert.equal(second.job.orchestration.revisitRootIds.length, 5);
  assert.equal(second.job.coverage.unvisitedRootCount, 0);
});

test("hard thirty revisit cap, fair failing prefix and missing conversation consume actual root slots", async () => {
  const roots = Array.from({ length: 35 }, (_, i) => rootPost(String(100 + i), { conversationId: null }));
  const h = await harness({ roots, config: { maxRevisitRoots: 100 }, page: (request) =>
    request.stream.includes(":") ? fail("permission_denied") : ok() });
  const result = await h.run();
  assert.equal(result.job.orchestration.revisitRootIds.length, 30);
  assert.equal(h.rows().filter((row) => row.lastAttemptSequence !== "0").length, 30);
  assert.equal(result.job.coverage.unvisitedRootCount, 5);
  assert.ok(result.job.errors.some((row) => row.code === "missing_conversation_id"));
  assert.ok(h.rows().every((row) => row.emptyStreak === 0));
  const next = await h.run();
  assert.deepEqual(next.job.orchestration.revisitRootIds.slice(0, 5), ["130", "131", "132", "133", "134"]);
});

test("Busy is atomic and inserts no orphan job while collection is outside the lock", async () => {
  const held = deferred(), entered = deferred();
  const h = await harness({ page: async (request) => {
    entered.resolve();
    await held.promise;
    return ok([], null, request.lowerBound.kind);
  } });
  const running = h.run();
  await entered.promise;
  const busy = await new DemoSyncRunner(h.options).run(targetId);
  assert.equal(busy.kind, "busy");
  assert.equal(h.store.snapshot().metadata.jobs.length, 1);
  held.resolve();
  assert.equal((await running).job.id, busy.jobId);
});

test("invalid config, gate denial and Live mode refuse before begin without fallback", async () => {
  const h = await harness();
  assert.equal((await new DemoSyncRunner({ ...h.options, config: { ...h.config, maxRuntimeMs: 0 } }).run(targetId)).code, "invalid_config");
  assert.equal((await new DemoSyncRunner({ ...h.options, config: { ...h.config, mode: "live" } }).run(targetId)).code, "live_unavailable");
  assert.equal((await new DemoSyncRunner({ ...h.options, gate: {
    context: { targetId, designRevision: "x", environmentId: "y", authenticated: false, subject: null },
    evidence: [],
  } }).run(targetId)).code, "unauthorized");
  assert.equal(h.store.snapshot().metadata.jobs.length, 0);
});

test("resolution uses fresh retry permits and freezes identity; conflicting handles fail visibly", async () => {
  let n = 0;
  const h = await harness({ externalId: null, resolve: (handle) => ++n === 1 ? fail("transient_upstream", 503)
    : { ok: true, value: { handle, externalId: "1" } } });
  assert.equal((await h.run()).job.status, "succeeded");
  assert.equal(h.store.snapshot().targets[0].externalId, "1");
  const resolutions = h.calls.filter((call) => call.type === "resolve");
  assert.equal(resolutions.length, 2);
  assert.notEqual(resolutions[0].context.signal, resolutions[1].context.signal);
  assert.equal(h.calls.length, 4);
  const bad = await harness({ externalId: null, resolve: () => ({ ok: true, value: { handle: "wrong", externalId: "2" } }) });
  const result = await bad.run();
  assert.equal(result.job.status, "failed");
  assert.equal(result.job.errors[0].code, "identity_conflict");
  assert.equal(bad.store.snapshot().targets[0].externalId, null);
  assert.equal(bad.calls.length, 1);
});

test("failed discovery cannot consume or inherit reserved revisit HTTP; no fake empty visit", async () => {
  const h = await harness({ roots: ["100"], config: { maxHttpAttempts: 5 }, page: (request) =>
    request.stream === "authored_timeline" ? fail("permission_denied") :
      ok([], request.stream === "mentions" ? "more" : null, request.lowerBound.kind) });
  const result = await h.run();
  assert.equal(result.job.status, "partial");
  assert.equal(h.calls.filter((call) => call.context.lane === "discovery").length, 2);
  assert.equal(h.calls.filter((call) => call.context.lane === "revisit").length, 2);
  assert.equal(h.rows()[0].emptyStreak, 1);
  assert.equal(result.job.coverage.streams.find((row) => row.stream === "mentions").status, "truncated");
});

test("abandoning early failure discards discovery time and attempts rather than transferring them", async () => {
  const h = await lifecycle(["100"]);
  const budget = new SyncBudget({
    config: h.config, token: h.token, clocks: h.clocks, startedAt: h.clocks.iso(), startedMonotonicMs: 0,
    dueRootCount: 1, hasAnalysisBacklog: false, verifiedHostDeadline: null,
    verifyLease: (token, deadline) => h.lease.checkLease(token, deadline),
  });
  budget.finishInitialAnalysis(false);
  const before = await budget.snapshot(h.token);
  budget.abandonDiscovery();
  const after = await budget.snapshot(h.token);
  assert.equal(after.revisit.remainingHttpAttempts, before.revisit.remainingHttpAttempts);
  assert.equal(after.discovery.remainingHttpAttempts, 0);
  assert.equal(Date.parse(after.revisit.deadline) - h.clocks.wallNow(), 11500);
  assert.equal((await budget.reserveRequest(h.token, "discovery", "fetchPage", h.clocks.iso(), null)).kind, "exhausted");
});

test("zero HTTP opportunity means not_run, not completed-empty, and allocates no root sequence", async () => {
  const h = await harness({ roots: ["100"], config: { maxHttpAttempts: 1 }, page: (request) => fail("permission_denied") });
  const result = await h.run();
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.equal(result.job.status, "failed");
  assert.equal(result.job.orchestration.newRootIds.length, 0);
  assert.equal(result.job.coverage.streams.find((row) => row.stream === "quotes:100").collectedCount, 0);
});

test("a root only considered before failed request admission does not consume an attempt sequence", async () => {
  const h = await harness({ roots: ["100"] });
  const check = h.lease.checkLease.bind(h.lease);
  let checks = 0;
  h.lease.checkLease = (...args) => ++checks > 4 ? Promise.resolve({ kind: "deadline_exceeded" }) : check(...args);
  const result = await h.run();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(result.job.orchestration.revisitRootIds, []);
  assert.deepEqual(result.job.rootAdmissions ?? {}, {});
  assert.equal(h.rows()[0].lastAttemptSequence, "0");
  assert.equal(result.job.coverage.unvisitedRootCount, 1);
  assert.equal(result.job.status, "partial");
});

test("metrics/text enrichment and discarded side branches are not new engagement", async () => {
  const h = await harness({ roots: ["100"], page: (request) => ok(request.stream === "replies:100" ? [
    reply("110", "100", { text: "Synthetic updated text", metrics: { likeCount: 99, repostCount: 0, quoteCount: 0, replyCount: 0 } }),
    reply("120", "999", { conversationId: "999" }),
  ] : [], null, request.lowerBound.kind) });
  await h.store.transaction((tx) => {
    tx.upsertPost(reply());
    tx.upsertEdge({ fromExternalId: "110", toExternalId: "100", type: "replied_to" });
    tx.upsertScope({ targetId, rootExternalId: "100", fromExternalId: "110", toExternalId: "100",
      type: "replied_to", attribution: "in_focal", depth: 1 });
  });
  await h.run();
  assert.equal(h.rows()[0].emptyStreak, 1);
  assert.equal(h.store.snapshot().posts.some((row) => row.externalId === "120"), false);
});

test("page failures, 429, truncation and timeouts never increase empty streak", async () => {
  for (const failure of ["permission_denied", "rate_limited", "request_timeout", "transient_upstream", "truncated"]) {
    const h = await harness({ roots: ["100"], page: (request) =>
      request.stream === "replies:100" ? failure === "truncated" ? ok([], "more", "time") : fail(failure, failure === "transient_upstream" ? 503 : 429)
        : ok([], null, request.lowerBound.kind) });
    const result = await h.run();
    assert.equal(result.job.status, "partial", failure);
    assert.equal(h.rows()[0].emptyStreak, 0, failure);
    assert.equal(h.rows()[0].lastAttemptSequence, "1", failure);
    assert.ok(h.calls.filter((call) => call.request?.stream === "replies:100").length <= 5);
  }
});

test("lease handover during delayed HTTP never finalizes or affects new owner", async () => {
  const entered = deferred(), held = deferred();
  const h = await harness({ page: async () => { entered.resolve(); await held.promise; return ok(); } });
  const running = h.run();
  await entered.promise;
  const old = h.store.snapshot().metadata.jobs[0][1].id;
  h.clocks.advance(h.config.maxRuntimeMs + h.config.leaseGraceMs + 1);
  const next = await h.lease.beginJob(h.config, "demo");
  held.resolve();
  const result = await running;
  assert.ok(["lease_lost", "deadline_exceeded"].includes(result.kind));
  const jobs = h.store.snapshot().metadata.jobs;
  assert.equal(jobs.find(([id]) => id === old)[1].status, "interrupted");
  assert.equal(jobs.find(([id]) => id === next.token.jobId)[1].status, "running");
});

test("cancellation prevents further requests and never writes an empty completed visit", async () => {
  const controller = new AbortController();
  const h = await harness({ roots: ["100"], page: (request) => {
    controller.abort();
    return ok([], null, request.lowerBound.kind);
  } });
  const result = await h.runner.run(targetId, { signal: controller.signal });
  assert.equal(h.calls.length, 1);
  assert.equal(result.job.status, "failed");
  assert.ok(result.job.errors.some((row) => row.code === "request_cancelled"));
  assert.equal(h.rows()[0].emptyStreak, 0);
});

test("server application is explicit, read-only on GET-style reads, and composes all read models", async () => {
  const app = createDemoApplication({ clocks: clocks() });
  assert.throws(() => app.readSnapshot(), /demo_not_initialized/);
  await Promise.all([app.initialize(), app.initialize()]);
  assert.equal(app.listTargets()[0].id, targetId);
  const before = app.readSnapshot();
  queries.readOverview(before, { filter: "all" });
  queries.readFeed(before, { filter: "all" }, { cursor: null, pageSize: 20 });
  assert.ok(queries.readDetail(before, "100", { cursor: null, pageSize: 20 }));
  assert.deepEqual(app.readSnapshot().store, before.store);
  const result = await app.runSync();
  assert.equal(result.kind, "finished");
  assert.equal(result.job.status, "succeeded");
  assert.deepEqual(app.readJob(result.job.id), result.job);
  const after = app.readSnapshot();
  assert.equal(after.coverage.openAncestorLookupCount, 0);
  assert.equal(after.coverage.analysisBacklogCount, 0);
  assert.equal(after.target.externalId, "1");
  assert.ok(after.store.posts.some((row) => row.externalId === "510"));
  assert.ok(after.store.metadata.jobs[0][1].ancestorVisits);
  assert.equal(queries.readOverview(after, { filter: "all" }).data.feedbackCount,
    queries.classify(after).filter((row) => row.feedback).length);
});

test("all documented constructor scenarios are executable real pipelines, with visible debt", async () => {
  for (const scenario of DEMO_SCENARIOS) {
    const app = createDemoApplication({ scenario, clocks: clocks() });
    await app.initialize();
    const result = await app.runSync();
    assert.equal(result.kind, "finished", scenario);
    assert.ok(["succeeded", "partial"].includes(result.job.status), scenario);
    const snapshot = app.readSnapshot();
    if (scenario === "partial") assert.ok(result.job.errors.some((row) => row.code === "permission_denied"));
    if (scenario === "pagination") assert.ok(result.job.coverage.streams.some((row) => row.truncated));
    if (scenario === "unavailable") assert.equal(snapshot.store.posts.find((row) => row.externalId === "150").text, null);
    if (scenario === "backlog") assert.ok(snapshot.coverage.analysisBacklogCount > 0);
    if (scenario === "identity-target" || scenario === "identity-other") {
      assert.equal(queries.classify(snapshot).find((row) => row.post.externalId === "160").post.authorIdentity,
        scenario === "identity-target" ? "target" : "other");
    }
    if (scenario === "depth") assert.ok(snapshot.coverage.beyondDepthCount > 0);
  }
});

test("monotonic start is captured before a delayed begin even if wall time rolls back", async () => {
  const h = await harness({ roots: ["100"] });
  const begin = h.lease.beginJob.bind(h.lease);
  h.lease.beginJob = async (...args) => {
    const result = await begin(...args);
    h.clocks.advance(24000);
    h.clocks.wallJump(-24000);
    return result;
  };
  const result = await h.run();
  assert.equal(h.calls.length, 0);
  assert.equal(result.job.status, "failed");
  assert.equal(result.job.coverage.analysisBacklogCount, 1);
});

test("a newly retained scope, not changed attribution/text alone, resets empty backoff", async () => {
  const h = await harness({ roots: ["100"], page: (request) =>
    ok(request.stream === "replies:100" ? [reply()] : [], null, request.lowerBound.kind) });
  await h.store.transaction((tx) => {
    tx.upsertPost(reply());
    const row = tx.metadataGet("revisitRoots", metadataKey(targetId, "100"));
    tx.metadataSet("revisitRoots", metadataKey(targetId, "100"), { ...row, emptyStreak: 3 });
  });
  await h.run();
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.ok(h.rows()[0].lastEngagementAt);
});

test("initial and tail analysis share the success cap; undated backlog is visible, not fabricated zero", async () => {
  const h = await harness({ roots: [rootPost("100", { postedAt: null }), rootPost("200", { postedAt: null })],
    config: { maxAnalyses: 1 } });
  const result = await h.run();
  assert.equal(result.job.counts.analysesPersisted, 1);
  assert.equal(result.job.coverage.analysisBacklogCount, 1);
  assert.equal(result.job.coverage.oldestAnalysisBacklogAt, null);
  assert.equal(result.job.status, "partial");
});

test("recreated applications reset process memory explicitly rather than claiming process durability", async () => {
  const first = createDemoApplication({ clocks: clocks() });
  await first.initialize();
  const finished = await first.runSync();
  const next = createDemoApplication({ clocks: clocks() });
  await next.initialize();
  assert.equal(next.readJob(finished.job.id), null);
  assert.equal(next.readSnapshot().store.analyses.length, 0);
  assert.ok(next.readSnapshot().coverage.analysisBacklogCount > 0);
});

test("A55 integrated one-slot jobs rotate a finite eligible failing set without promising successful fetch", async () => {
  const h = await harness({ roots: ["2", "10", "100"], config: { maxRevisitRoots: 1 },
    page: (request) => request.stream.includes(":") ? fail("permission_denied") : ok() });
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const result = await new DemoSyncRunner(h.options).run(targetId);
    seen.push(...result.job.orchestration.revisitRootIds);
    assert.equal(result.job.status, "partial");
  }
  assert.deepEqual(seen, ["2", "10", "100", "2", "10", "100"]);
});

test("five-page hard cap survives oversized constructor config and next job resumes the saved token", async () => {
  const received = [];
  const h = await harness({ config: { maxPagesPerStream: 100 }, page: (request) => {
    if (request.stream !== "authored_timeline") return ok([], null, request.lowerBound.kind);
    received.push(request.pageToken);
    const n = request.pageToken ? Number(request.pageToken) : 0;
    return ok([], n < 6 ? String(n + 1) : null);
  } });
  const first = await h.run();
  assert.equal(first.job.config.maxPagesPerStream, 5);
  assert.deepEqual(received, [null, "1", "2", "3", "4"]);
  const second = await new DemoSyncRunner(h.options).run(targetId);
  assert.deepEqual(received, [null, "1", "2", "3", "4", "5", "6"]);
  assert.equal(second.job.status, "succeeded");
});

test("durable lookup continuation has a hard twenty distinct-ID cap and resumes in a later runner", async () => {
  const sources = Array.from({ length: 21 }, (_, i) => reply(String(1000 + i), String(2000 + i)));
  const h = await harness({ roots: ["100"], config: { maxLookupIdsPerRoot: 100 },
    page: (request) => ok(request.stream === "replies:100" ? sources : [], null, request.lowerBound.kind),
    lookup: (ids) => ({ ok: true, value: ids.map((id) => reply(id, "100")) }) });
  const first = await h.run();
  assert.equal(first.job.status, "partial");
  assert.ok(first.job.errors.some((row) => row.code === "ancestor_lookup_capped"));
  assert.equal(first.job.coverage.openAncestorLookupCount, 1);
  assert.equal(new Set(h.calls.filter((call) => call.type === "lookup").flatMap((call) => call.ids)).size, 20);
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.ok(first.job.ancestorVisits);
  const second = await new DemoSyncRunner(h.options).run(targetId);
  assert.equal(second.job.coverage.openAncestorLookupCount, 0);
  assert.equal(second.job.status, "succeeded");
});

test("new-root discovery defers lookup HTTP and does not back off unexecuted durable work", async () => {
  const root = rootPost("100", {
    references: [{ type: "replied_to", externalId: "50" }], conversationId: "1",
  });
  const h = await harness({ page: (request) =>
    ok(request.stream === "authored_timeline" ? [root] : request.stream === "replies:100"
      ? [reply("110", "109", { conversationId: "1" })] : [], null, request.lowerBound.kind),
    lookup: (ids) => ({ ok: true, value: ids.map((id) => reply(id, "100", { conversationId: "1" })) }) });
  const first = await h.run();
  assert.equal(first.job.coverage.openAncestorLookupCount, 1);
  assert.equal(h.calls.filter((call) => call.type === "lookup").length, 0);
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.equal(h.rows()[0].dueAt, h.clocks.iso());
  const next = await h.run();
  assert.equal(next.job.coverage.openAncestorLookupCount, 0);
  assert.ok(h.calls.some((call) => call.type === "lookup" && call.context.lane === "revisit"));
});

test("review: a selected root with no real attempt cannot be settled as completed", async () => {
  const h = await lifecycle(["100"]);
  const selected = (await h.lifecycle.select(h.token, h.deadline, targetId, 1)).value[0];
  assert.equal((await h.lifecycle.settle(h.token, h.deadline, selected, "empty")).value, false);
  assert.deepEqual(h.rows()[0], selected);
});

test("review: delayed second page projects current job progress and admission time, not not_run", async () => {
  const entered = deferred(), held = deferred();
  const h = await harness({ page: async (request) => {
    if (request.stream !== "authored_timeline") return ok([], null, request.lowerBound.kind);
    if (request.pageToken === null) return ok([rootPost()], "next");
    entered.resolve();
    await held.promise;
    return ok();
  } });
  const running = h.run();
  await entered.promise;
  try {
    const snapshot = h.store.snapshot();
    const job = snapshot.metadata.jobs[0][1];
    const progress = demoCoverage(snapshot, targetId, h.config, h.clocks.iso(), job);
    const stream = progress.streams.find((row) => row.stream === "authored_timeline");
    assert.equal(stream.status, "in_progress");
    assert.equal(stream.lastAttemptAt, h.clocks.iso());
    assert.equal(stream.collectedCount, 1);
    assert.equal(stream.reasons.some((row) => row.code === "not_visited"), false);
  } finally { held.resolve(); await running; }
});

test("review: tail draining initial provisional backlog produces succeeded without losing real errors", async () => {
  let h;
  h = await harness({
    roots: Array.from({ length: 20 }, (_, i) => String(100 + i)),
    config: {
      maxRuntimeMs: 1000, finalizeReserveMs: 100, maxRevisitRoots: 1,
      t11: { perAnalysisBudgetMs: 20, requestCapMs: { resolveTarget: 100, fetchPage: 100, lookupPosts: 100 }, commitGuardMs: 10 },
    },
    analyze: (text, options) => { h.clocks.advance(15); return analyze(text, options); },
  });
  const result = await h.run();
  assert.equal(result.job.counts.analysesPersisted, 20);
  assert.equal(result.job.coverage.analysisBacklogCount, 0);
  assert.equal(result.job.status, "succeeded");
  assert.equal(result.job.errors.some((row) => row.code === "analysis_backlog"), false);
  let failing, attempts = 0;
  failing = await harness({
    roots: Array.from({ length: 20 }, (_, i) => String(100 + i)), config: h.config,
    analyze: (text, options) => {
      failing.clocks.advance(15);
      if (++attempts === 1) throw new Error("synthetic_analysis_failure");
      return analyze(text, options);
    },
  });
  const recovered = await failing.run();
  assert.equal(recovered.job.coverage.analysisBacklogCount, 0);
  assert.equal(recovered.job.status, "partial");
  assert.ok(recovered.job.errors.some((row) => row.code === "invalid_analysis"));
});

test("review: cancellation after quote persistence cannot back off skipped ancestor work", async () => {
  const controller = new AbortController();
  const h = await harness({ roots: ["100"] });
  await h.store.transaction((tx) => tx.metadataSet("ancestorLookups", metadataKey(targetId, "100", "150"),
    pages.newLookup({ targetId, rootExternalId: "100", missingExternalId: "150" }, h.clocks.iso())));
  const fence = h.lease.withLease.bind(h.lease);
  h.lease.withLease = (owner, deadline, operation) => fence(owner, deadline, async (tx) => {
    const result = await operation(tx);
    if (tx.repositories.metadataGet("jobs", owner.jobId)?.orchestration?.streams?.["quotes:100"]?.completed) {
      controller.abort();
    }
    return result;
  });
  const before = h.rows()[0];
  const result = await h.runner.run(targetId, { signal: controller.signal });
  assert.equal(result.job.status, "partial");
  assert.equal(h.calls.some((call) => call.type === "lookup"), false);
  assert.equal(h.rows()[0].dueAt, before.dueAt);
  assert.equal(h.rows()[0].emptyStreak, 0);
  assert.equal(result.job.coverage.openAncestorLookupCount, 1);
});

test("review: finish reserve atomically saves final orchestration/counts with matching coverage", async () => {
  const h = await harness();
  const fence = h.lease.withLease.bind(h.lease);
  let advanced = false;
  h.lease.withLease = (owner, deadline, operation) => fence(owner, deadline, async (tx) => {
    const result = await operation(tx);
    if (!advanced && tx.repositories.metadataGet("jobs", owner.jobId)?.orchestration?.streams?.mentions?.completed) {
      advanced = true;
      h.clocks.advance(h.config.maxRuntimeMs - h.config.finalizeReserveMs);
    }
    return result;
  });
  const result = await h.run();
  assert.equal(result.kind, "finished");
  assert.equal(result.job.orchestration.streams.mentions.completed, true);
  assert.equal(result.job.counts.httpAttempts, 2);
  assert.ok(result.job.collectionStreams[metadataKey(targetId, "mentions")]);
  assert.deepEqual(demoCoverage(h.store.snapshot(), targetId, h.config, h.clocks.iso(), result.job), result.job.coverage);

  const noMetadata = await harness();
  noMetadata.lease.withLease = async () => { throw new Error("synthetic_content_storage_failure"); };
  const failed = await noMetadata.run();
  assert.equal(failed.kind, "finished");
  assert.equal(failed.job.orchestration.targetId, targetId);
  assert.equal(failed.job.status, "failed");
});

test("guard failure after staging root admission rolls sequence and row back together", async () => {
  const h = await lifecycle(["100"]);
  const before = h.store.snapshot();
  let checks = 0;
  await assert.rejects(h.lifecycle.attempt(h.token, h.deadline, { targetId, rootExternalId: "100" },
    () => { if (++checks === 2) throw new Error("synthetic_admission_cancelled"); }), /synthetic_admission_cancelled/);
  assert.deepEqual(h.store.snapshot(), before);
});

test("root-admission await cannot send a page after monotonic request expiry with wall rollback", async () => {
  const h = await lifecycle(["100"]);
  const budget = new SyncBudget({
    config: h.config, token: h.token, clocks: h.clocks, startedAt: h.clocks.iso(), startedMonotonicMs: 0,
    dueRootCount: 0, hasAnalysisBacklog: false, verifiedHostDeadline: null,
    verifyLease: (token, deadline) => h.lease.checkLease(token, deadline),
  });
  budget.finishInitialAnalysis(false);
  const { DemoStreamCollector } = load("collection/streams");
  const collector = new DemoStreamCollector({
    ...h.options, budget, token: h.token, verifiedHostDeadline: null,
    async beforeRequest(_context, guard) {
      h.clocks.advance(2100);
      h.clocks.wallJump(-2100);
      guard();
    },
  });
  const result = await collector.collect({ targetId, stream: "authored_timeline", lane: "discovery",
    initialBoundary: { kind: "snowflake", value: null } });
  assert.equal(result.reason, "deadline_exceeded");
  assert.equal(result.attempts, 0);
  assert.equal(h.calls.length, 0);
});

test("finish metadata is copied, preserves collector extensions, and cannot modify lease-owned job fields", async () => {
  const h = await lifecycle(["100"]);
  await h.lease.withLease(h.token, h.deadline, async (tx) => {
    const job = tx.repositories.metadataGet("jobs", h.token.jobId);
    tx.repositories.metadataSet("jobs", h.token.jobId, {
      ...job, collectionStreams: { existing: { attempts: 2 } }, ancestorVisits: { existing: ["100"] },
    });
  });
  assert.throws(() => h.lease.finishJob(h.token, "succeeded", coverage, {
    extensions: { id: "forbidden" },
  }), /invalid_job_metadata/);
  const held = deferred(), entered = deferred();
  const lock = h.store.transaction(async () => { entered.resolve(); await held.promise; });
  await entered.promise;
  const metadata = { counts: { httpAttempts: 2 }, extensions: { orchestration: { targetId } } };
  const finishing = h.lease.finishJob(h.token, "succeeded", coverage, metadata);
  metadata.extensions.orchestration.targetId = "mutated";
  metadata.extensions.id = "mutated";
  held.resolve();
  await lock;
  assert.equal((await finishing).kind, "committed");
  const job = h.store.snapshot().metadata.jobs[0][1];
  assert.equal(job.id, h.token.jobId);
  assert.equal(job.orchestration.targetId, targetId);
  assert.deepEqual(job.collectionStreams, { existing: { attempts: 2 } });
  assert.deepEqual(job.ancestorVisits, { existing: ["100"] });
  await h.lease.beginJob(h.config, "demo");
  const snapshot = h.store.snapshot();
  assert.equal((await h.lease.finishJob(h.token, "failed", coverage, { extensions: { orchestration: { targetId } } })).kind, "lease_lost");
  assert.deepEqual(h.store.snapshot(), snapshot);
});

test("application preserves receiver binding for injected wall and monotonic clock methods", async () => {
  const c = {
    wall: Date.parse("2026-11-08T00:00:00Z"), mono: 0,
    wallNow() { return this.wall; },
    monotonicNow() { return this.mono; },
  };
  const app = createDemoApplication({ clocks: c });
  await app.initialize();
  const result = await app.runSync();
  assert.equal(result.kind, "finished");
  assert.equal(result.job.status, "succeeded");
});

for (const lane of ["discovery", "revisit"]) {
  test(`review follow-up: held first ${lane} root request excludes only admitted roots from unvisited coverage`, async () => {
    const entered = deferred(), held = deferred();
    const ids = ["100", "200", "300"];
    const h = await harness({
      roots: lane === "revisit" ? ids : [],
      page: async (request) => {
        if (request.stream === "replies:100") {
          entered.resolve();
          await held.promise;
        }
        return ok(lane === "discovery" && request.stream === "authored_timeline" ? ids.map((id) => rootPost(id)) : [],
          null, request.lowerBound.kind);
      },
    });
    const running = h.run();
    await entered.promise;
    let admission;
    try {
      const snapshot = h.store.snapshot(), job = snapshot.metadata.jobs[0][1];
      const progress = demoCoverage(snapshot, targetId, h.config, h.clocks.iso(), job);
      const stream = progress.streams.find((row) => row.stream === "replies:100");
      assert.equal(stream.status, "in_progress");
      assert.equal(stream.lastAttemptAt, h.clocks.iso());
      assert.equal(stream.reasons.some((row) => row.code === "not_visited"), false);
      assert.equal(progress.unvisitedRootCount, 2);
      admission = job.rootAdmissions[metadataKey(targetId, "100")];
      assert.deepEqual(admission, {
        targetId, rootExternalId: "100", lastAttemptSequence: "1", lastAttemptAt: h.clocks.iso(),
      });
      assert.equal(h.rows().filter((row) => row.lastAttemptAt !== null).length, 1);
    } finally { held.resolve(); await running; }
    const result = await running;
    assert.deepEqual(result.job.rootAdmissions[metadataKey(targetId, "100")], admission);
    assert.equal(Object.keys(result.job.rootAdmissions).length, 3);
    assert.equal(result.job.collectionStreams[metadataKey(targetId, "replies:100")].attempts, 1);
    assert.equal(result.job.coverage.unvisitedRootCount, 0);
  });
}

test("review follow-up: root admission is atomic with sequence/time and preserves current job extensions", async () => {
  const h = await lifecycle(["100"]);
  const key = metadataKey(targetId, "100");
  await h.lease.withLease(h.token, h.deadline, async ({ repositories: tx }) => {
    const job = tx.metadataGet("jobs", h.token.jobId);
    tx.metadataSet("jobs", h.token.jobId, {
      ...job, collectionStreams: { existing: { attempts: 2 } }, ancestorVisits: { existing: ["100"] },
      orchestration: { targetId, newRootIds: [], revisitRootIds: [], streams: {} },
    });
  });
  const before = h.store.snapshot();
  const fence = h.lease.withLease.bind(h.lease);
  let staged = false;
  h.lease.withLease = (owner, deadline, operation) => fence(owner, deadline, async (tx) => {
    const attempt = await operation(tx);
    assert.deepEqual(tx.repositories.metadataGet("jobs", owner.jobId).rootAdmissions[key], attempt);
    assert.equal(tx.repositories.metadataGet("revisitRoots", key).lastAttemptSequence, attempt.lastAttemptSequence);
    assert.equal(tx.repositories.metadataGet("lease", "singleton").revisitAttemptSequence, attempt.lastAttemptSequence);
    assert.deepEqual(h.store.snapshot(), before, "no dirty reads before the attempt fence commits");
    staged = true;
    return attempt;
  });
  const result = await h.lifecycle.attempt(h.token, h.deadline, { targetId, rootExternalId: "100" });
  assert.equal(result.kind, "committed");
  assert.equal(staged, true);
  await h.lease.finishJob(h.token, "partial", coverage, { extensions: { orchestration: { targetId } } });
  const job = h.store.snapshot().metadata.jobs[0][1];
  assert.deepEqual(job.rootAdmissions[key], result.value);
  assert.deepEqual(job.collectionStreams, { existing: { attempts: 2 } });
  assert.deepEqual(job.ancestorVisits, { existing: ["100"] });
});

test("review follow-up: previous job admissions do not hide unattempted roots in a later job", async () => {
  const entered = deferred(), held = deferred();
  let hold = false;
  const h = await harness({
    roots: ["100", "200", "300"], config: { maxRevisitRoots: 1 },
    page: async (request) => {
      if (hold && request.stream === "replies:200") {
        entered.resolve();
        await held.promise;
      }
      return request.stream.includes(":") ? fail("permission_denied") : ok();
    },
  });
  await h.run();
  hold = true;
  const running = h.run();
  await entered.promise;
  try {
    const snapshot = h.store.snapshot();
    const job = snapshot.metadata.jobs.find(([, row]) => row.status === "running")[1];
    assert.equal(demoCoverage(snapshot, targetId, h.config, h.clocks.iso(), job).unvisitedRootCount, 2);
    assert.deepEqual(Object.keys(job.rootAdmissions), [metadataKey(targetId, "200")]);
  } finally { held.resolve(); await running; }
});

for (const cutoff of ["work", "discovery", "revisit"]) {
  test(`review follow-up: quote metadata await crossing ${cutoff} cutoff with wall rollback cannot settle empty`, async () => {
    const h = await harness({
      roots: cutoff === "discovery" ? ["200"] : ["100"],
      page: (request) => cutoff === "revisit" && request.stream === "authored_timeline" ? fail("permission_denied")
        : ok(cutoff === "discovery" && request.stream === "authored_timeline" ? [rootPost()] : [],
          null, request.lowerBound.kind),
    });
    const fence = h.lease.withLease.bind(h.lease);
    const elapsed = (h.config.maxRuntimeMs - h.config.finalizeReserveMs) / (cutoff === "work" ? 1 : 2);
    let before;
    h.lease.withLease = (owner, deadline, operation) => fence(owner, deadline, async (tx) => {
      const result = await operation(tx);
      if (!before && tx.repositories.metadataGet("jobs", owner.jobId)?.orchestration?.streams?.["quotes:100"]?.completed) {
        before = tx.repositories.metadataGet("revisitRoots", metadataKey(targetId, "100"));
        h.clocks.advance(elapsed);
        h.clocks.wallJump(-elapsed);
      }
      return result;
    });
    const result = await h.run();
    assert.ok(before, "the awaited quote metadata write consumed the remaining budget");
    assert.equal(before.lastAttemptSequence, "1");
    assert.ok(before.lastAttemptAt);
    assert.deepEqual(h.rows().find((row) => row.rootExternalId === "100"), before);
    assert.equal(result.kind, "finished");
    assert.equal(result.job.status, "partial");
    assert.ok(result.job.errors.some((row) => row.code === "deadline_exceeded"));
    assert.equal(result.job.orchestration.streams["replies:100"].completed, true);
    assert.equal(result.job.orchestration.streams["quotes:100"].completed, true);
    assert.equal(result.job.rootAdmissions[metadataKey(targetId, "100")].lastAttemptSequence, "1");
  });
}

test("review follow-up: two-clock settlement guard rolls back expiry after staged writes and retains actual attempt", async () => {
  for (const cutoff of ["work", "lane"]) {
    const h = await lifecycle(["100"]);
    const budget = new SyncBudget({
      config: h.config, token: h.token, clocks: h.clocks, startedAt: h.clocks.iso(), startedMonotonicMs: 0,
      dueRootCount: 1, hasAnalysisBacklog: false, verifiedHostDeadline: null,
      verifyLease: (token, deadline) => h.lease.checkLease(token, deadline),
    });
    budget.finishInitialAnalysis(false);
    if (cutoff === "work") budget.finishDiscovery();
    else budget.abandonDiscovery();
    const attempt = (await h.lifecycle.attempt(h.token, h.deadline, { targetId, rootExternalId: "100" })).value;
    const before = h.store.snapshot();
    let checks = 0;
    await assert.rejects(h.lifecycle.settle(h.token, h.deadline, attempt, "empty", () => {
      if (++checks === 2) {
        const elapsed = (h.config.maxRuntimeMs - h.config.finalizeReserveMs) / (cutoff === "work" ? 1 : 2);
        h.clocks.advance(elapsed);
        h.clocks.wallJump(-elapsed);
      }
      budget.assertLaneActive("revisit");
    }), (error) => error.code === "deadline_exceeded");
    assert.equal(checks, 2, "guard checks both before and after the settlement mutation");
    assert.deepEqual(h.store.snapshot(), before);
  }
});

test("no_time coverage is not_run while truncated stays truncated", async () => {
  const h = await harness({ roots: ["100"] });
  const at = h.clocks.iso();
  const runs = {
    authored_timeline: { completed: false, reason: "no_time", attempts: 1, at },
    mentions: { completed: false, reason: "truncated", attempts: 1, at },
    "replies:100": { completed: false, reason: "permission_denied", attempts: 1, at },
  };
  const projected = demoCoverage(h.store.snapshot(), targetId, h.config, at, {
    status: "partial", errors: [], orchestration: { streams: runs }, collectionStreams: {},
  }, runs, []);
  const status = (stream) => projected.streams.find((row) => row.stream === stream).status;
  assert.equal(status("authored_timeline"), "not_run");
  assert.equal(status("mentions"), "truncated");
  assert.equal(status("replies:100"), "failed");
  assert.equal(projected.streams.find((row) => row.stream === "mentions").truncated, true);
  assert.ok(projected.streams.find((row) => row.stream === "authored_timeline").reasons
    .some((reason) => reason.code === "no_time"));
});

test("page failures persist status and sanitized problem fields", async () => {
  const h = await harness({ page: (request) => request.stream === "mentions" ? {
    ok: false,
    error: {
      code: "permission_denied", httpStatus: 403, retryAfter: null,
      problem: { httpStatus: 403, errorTitle: "Forbidden", errorType: "client-forbidden", parameters: ["query"] },
    },
  } : ok([], null, request.lowerBound.kind) });
  const result = await h.run();
  const saved = result.job.errors.find((row) => row.code === "permission_denied");
  assert.equal(saved.httpStatus, 403);
  assert.equal(saved.errorTitle, "Forbidden");
  assert.equal(saved.errorType, "client-forbidden");
  assert.deepEqual(saved.parameters, ["query"]);
  assert.equal(JSON.stringify(saved).includes("803"), false);
});

test("a partial upstream page is kept and recorded as partial_response", async () => {
  const h = await harness({ page: (request) => {
    if (request.stream !== "mentions") return ok([], null, request.lowerBound.kind);
    const page = ok([rootPost("200")], null);
    page.value.partialErrors = [{ httpStatus: 200, errorTitle: "Not Found Error", parameters: ["ids"] }];
    return page;
  } });
  const result = await h.run();
  const warning = result.job.errors.find((row) => row.code === "partial_response");
  assert.equal(warning.httpStatus, 200);
  assert.equal(warning.errorTitle, "Not Found Error");
  assert.deepEqual(warning.parameters, ["ids"]);
  assert.equal(result.job.coverage.streams.find((row) => row.stream === "mentions").status, "complete");
  assert.equal(h.store.snapshot().posts.some((row) => row.externalId === "200"), true);
});
