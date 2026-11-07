import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  DemoLeaseStore, SyncBudget, createDemoSyncConfig, createDemoStore, metadataKey,
  createValidatedConfigSnapshot, DEMO_T11_PROVENANCE, inTransaction, limitTransactionTime,
} from "./testing/compiled.mjs";
import { clock, smallConfig, coverage, targetId, page, post, deferred } from "./testing/fixtures.mjs";

async function setup({ backlog = false, due = 1, config: overrides = {}, verifyLease, host = null } = {}) {
  const clocks = clock();
  const config = createDemoSyncConfig({ ...smallConfig, ...overrides });
  const store = createDemoStore();
  await store.addTarget({ id: targetId, externalId: "500", handle: "synthetic" });
  const lease = new DemoLeaseStore(store, { clocks, transactionTimeoutMs: 500 });
  const start = await lease.beginJob(config, "demo");
  const token = start.token;
  const budget = new SyncBudget({
    config, token, clocks, startedAt: clocks.iso(), startedMonotonicMs: 0,
    dueRootCount: due, hasAnalysisBacklog: backlog, verifiedHostDeadline: host,
    verifyLease: verifyLease ?? ((...args) => lease.checkLease(...args)),
  });
  return { clocks, config, store, lease, token, budget };
}
const job = (store, token) => new Map(store.snapshot().metadata.jobs).get(token.jobId);
const deadline = (clocks, ms = 500) => new Date(clocks.wallNow() + ms).toISOString();
const request = (s, lane = "discovery", endpoint = "fetchPage", host = null) =>
  s.budget.reserveRequest(s.token, lane, endpoint, s.clocks.iso(), host);

test("A25/A36 competing Demo begins insert exactly one owner; Busy inserts no job", async () => {
  const store = createDemoStore();
  const lease = new DemoLeaseStore(store, { clocks: clock(), transactionTimeoutMs: 500 });
  const config = createDemoSyncConfig(smallConfig);
  const attempts = await Promise.all(Array.from({ length: 10 }, () => lease.beginJob(config, "demo")));
  const started = attempts.filter((result) => result.kind === "started");
  assert.equal(started.length, 1);
  assert.equal(attempts.filter((result) => result.kind === "busy" &&
    result.jobId === started[0].token.jobId).length, 9);
  assert.equal(store.snapshot().metadata.jobs.length, 1);
  assert.equal(started[0].token.epoch, "1");
});

test("A25/A37 expired owner interrupted; paused old checkpoint, heartbeat and finish fenced out", async () => {
  const s = await setup();
  const paused = deferred();
  const oldWrite = paused.promise.then(() =>
    s.lease.withLease(s.token, deadline(s.clocks), async (tx) => tx.repositories.commitPage(page())));
  s.clocks.advance(1_101);
  const successor = await s.lease.beginJob(s.config, "demo");
  paused.resolve();
  assert.equal(successor.token.epoch, "2");
  assert.equal(job(s.store, s.token).status, "interrupted");
  assert.equal(job(s.store, s.token).errors[0].code, "lease_expired");
  assert.equal((await oldWrite).kind, "lease_lost");
  assert.equal((await s.lease.heartbeat(s.token)).kind, "lease_lost");
  assert.equal((await s.lease.finishJob(s.token, "succeeded", coverage)).kind, "lease_lost");
  assert.equal(s.store.snapshot().posts.length, 0);
  assert.equal(job(s.store, successor.token).status, "running");
});

test("Demo heartbeat is capped; content cannot enter finish reserve; finish is bounded", async () => {
  const s = await setup();
  s.clocks.advance(799);
  assert.equal((await s.lease.heartbeat(s.token)).value.expiresAt, s.token.expiresAt);
  s.clocks.advance(1);
  assert.equal((await s.lease.withLease(s.token, deadline(s.clocks, 10_000), async () => {})).kind,
    "deadline_exceeded");
  assert.equal((await s.lease.finishJob(s.token, "partial", coverage)).kind, "committed");
  assert.equal(job(s.store, s.token).status, "partial");
  const next = await s.lease.beginJob(s.config, "demo");
  s.clocks.advance(1_000);
  assert.equal((await s.lease.finishJob(next.token, "partial", coverage)).kind, "deadline_exceeded");
  assert.equal((await s.lease.heartbeat(next.token)).kind, "deadline_exceeded");
  assert.equal(job(s.store, next.token).status, "running");
});

test("one fenced Demo COW transaction writes page, lookup/revisit/analysis/job metadata and real UUID", async () => {
  const s = await setup();
  let retained;
  const before = s.store.snapshot();
  const result = await s.lease.withLease(s.token, deadline(s.clocks), async ({ repositories: tx }) => {
    retained = tx;
    assert.equal(tx.commitPage(page()), "committed");
    const saved = tx.snapshot().storedPosts[0];
    assert.notEqual(saved.id, saved.value.externalId);
    assert.match(saved.id, /^[0-9a-f-]{36}$/);
    tx.metadataSet("ancestorLookups", metadataKey(targetId, "10", "200"), { state: "resolved" });
    tx.metadataSet("revisitRoots", metadataKey(targetId, "100"), { dueAt: s.clocks.iso() });
    tx.metadataSet("analysisCursors", targetId, { postedAt: saved.value.postedAt, externalId: "100" });
    tx.metadataSet("analysisAttempts", "attempt", { postId: saved.id, jobId: s.token.jobId });
    tx.metadataSet("analyses", metadataKey("100", s.config.analyzerVersion), {
      postExternalId: "100", textHash: saved.textHash, analyzerVersion: s.config.analyzerVersion,
      sentiment: "neutral", score: null, language: "en", validity: "ok", themes: ["other"],
    });
    tx.metadataSet("jobs", s.token.jobId, {
      ...tx.metadataGet("jobs", s.token.jobId), counts: { pages: 1 },
    });
    assert.equal(s.store.snapshot().posts.length, 0, "no dirty reads");
    assert.equal(tx.snapshot().analyses.length, 1);
    return saved.id;
  });
  assert.equal(result.kind, "committed");
  const snapshot = s.store.snapshot();
  assert.equal(snapshot.storedPosts[0].id, result.value);
  assert.equal(snapshot.checkpoints.length, 1);
  assert.equal(snapshot.analyses[0].textHash, snapshot.storedPosts[0].textHash);
  assert.equal(snapshot.metadata.analysisAttempts.length, 1);
  assert.equal(job(s.store, s.token).counts.pages, 1);
  assert.equal(before.posts.length, 0);
  assert.throws(() => retained.snapshot(), /closed/);
  assert.throws(() => snapshot.analyses[0].themes.push("corrupt"), TypeError);
});

test("Demo deadline/lease expiry after staged page and metadata rolls back the complete snapshot", async () => {
  for (const ms of [500, 1_101]) {
    const s = await setup();
    const before = s.store.snapshot();
    const result = await s.lease.withLease(s.token, deadline(s.clocks), async ({ repositories: tx }) => {
      tx.commitPage(page());
      tx.metadataSet("analysisCursors", targetId, { externalId: "100" });
      s.clocks.advance(ms);
    });
    assert.equal(result.kind, ms === 500 ? "deadline_exceeded" : "lease_lost");
    assert.deepEqual(s.store.snapshot(), before);
  }
});

test("caught Demo failures poison all metadata; nested store calls fail instead of deadlocking", async () => {
  const s = await setup();
  const before = s.store.snapshot();
  await assert.rejects(s.lease.withLease(s.token, deadline(s.clocks), async ({ repositories: tx }) => {
    tx.commitPage(page());
    try { tx.metadataSet("analysisCursors", targetId, { n: NaN }); } catch {}
  }), /invalid_metadata_row/);
  assert.deepEqual(s.store.snapshot(), before);
  await assert.rejects(s.lease.withLease(s.token, deadline(s.clocks), async ({ repositories: tx }) => {
    tx.metadataSet("analysisCursors", targetId, { externalId: "100" });
    try { await s.store.enrichPost(post()); } catch {}
  }), /nested_demo_transaction/);
  assert.deepEqual(s.store.snapshot(), before);
});

test("Demo whole transaction timeout revokes late callbacks and bounds queue waiting", async () => {
  const s = await setup();
  const lease = new DemoLeaseStore(s.store, { clocks: s.clocks, transactionTimeoutMs: 20 });
  const pause = deferred();
  let lateTx;
  const timed = lease.withLease(s.token, deadline(s.clocks), async ({ repositories: tx }) => {
    lateTx = tx; tx.commitPage(page()); await pause.promise;
    assert.throws(() => tx.metadataSet("analysisCursors", targetId, {}), /closed/);
  });
  assert.equal((await timed).kind, "deadline_exceeded");
  assert.throws(() => lateTx.snapshot(), /closed/);
  assert.equal(s.store.posts.length, 0);
  pause.resolve();
  const entered = deferred(), release = deferred();
  const blocker = s.store.transaction(async () => { entered.resolve(); await release.promise; });
  await entered.promise;
  assert.equal((await lease.heartbeat(s.token)).kind, "deadline_exceeded");
  release.resolve(); await blocker;
  assert.equal((await lease.heartbeat(s.token)).kind, "committed");
});

test("protected analysis before HTTP, elapsed failures, success cap and actual-duration lane split", async () => {
  const s = await setup({ backlog: true });
  assert.equal((await request(s)).kind, "exhausted");
  assert.throws(() => s.budget.finishInitialAnalysis(true), /initial_analysis_pending/);
  const failure = s.budget.reserveAnalysis();
  s.clocks.advance(15); failure.finish(false);
  assert.equal((await s.budget.snapshot(s.token)).remainingAnalysisCount, 3);
  const success = s.budget.reserveAnalysis();
  s.clocks.advance(5); success.finish(true);
  s.budget.finishInitialAnalysis(false);
  const snapshot = await s.budget.snapshot(s.token);
  assert.equal(snapshot.discovery.remainingHttpAttempts, 2);
  assert.equal(snapshot.revisit.remainingHttpAttempts, 3);
  assert.equal(Date.parse(snapshot.discovery.deadline) - s.clocks.wallNow(), 390);
  assert.equal(snapshot.remainingAnalysisCount, 2);
});

test("impossible protected slice reports no_time; bounded analysis cannot report late success", async () => {
  const s = await setup({ backlog: true });
  const permit = s.budget.reserveAnalysis();
  s.clocks.advance(20);
  assert.throws(() => permit.assertActive(), (error) => error.code === "deadline_exceeded");
  assert.throws(() => permit.finish(true), (error) => error.code === "deadline_exceeded");
  assert.equal((await s.budget.snapshot(s.token)).remainingAnalysisCount, 3);
  s.clocks.advance(140);
  s.budget.finishInitialAnalysis(true);
  const tight = await setup({ backlog: true, config: {
    t11: { ...smallConfig.t11, perAnalysisBudgetMs: 150 },
  } });
  assert.equal(tight.budget.initialAnalysisNotRunReason, "no_time");
  assert.equal(tight.budget.reserveAnalysis(), null);
  tight.budget.finishInitialAnalysis(true);
});

test("A49 discovery cannot spend reserved attempts/time; odd remainder and unused resources go to revisit", async () => {
  const s = await setup();
  s.budget.finishInitialAnalysis(false);
  assert.equal((await request(s, "revisit")).kind, "exhausted");
  assert.equal((await request(s)).kind, "permitted");
  assert.equal((await request(s)).kind, "permitted");
  assert.equal((await request(s)).kind, "exhausted");
  s.budget.finishDiscovery();
  for (let i = 0; i < 3; i += 1) assert.equal((await request(s, "revisit")).kind, "permitted");
  assert.equal((await request(s, "revisit")).kind, "exhausted");
  assert.equal((await request(s)).kind, "exhausted");
  const early = await setup();
  early.budget.finishInitialAnalysis(false);
  await request(early);
  early.budget.finishDiscovery();
  assert.equal((await early.budget.snapshot(early.token)).revisit.remainingHttpAttempts, 4);
});

test("A38/A54 insufficient lane/guard time sends nothing even with ample global time", async () => {
  const s = await setup();
  s.budget.finishInitialAnalysis(false);
  s.clocks.advance(380);
  assert.equal((await request(s)).kind, "deadline_exceeded");
  assert.equal((await s.budget.snapshot(s.token)).discovery.remainingHttpAttempts, 2);
  s.budget.finishDiscovery();
  const grant = await request(s, "revisit");
  assert.equal(grant.kind, "permitted");
  assert.equal(grant.permit.timeoutMs, 100);
});

test("every retry/lookup requires a fresh single-use permit; queued admission rechecks epoch and time", async () => {
  const s = await setup({ due: 0 });
  s.budget.finishInitialAnalysis(false);
  for (const endpoint of ["resolveTarget", "fetchPage", "lookupPosts"]) {
    const grant = await request(s, "discovery", endpoint);
    assert.equal(await s.budget.runRequest(grant.permit, async () => endpoint), endpoint);
    await assert.rejects(s.budget.runRequest(grant.permit, async () => "reused"), /used_or_foreign/);
  }
  const last = await request(s);
  await s.store.transaction((tx) => tx.metadataSet("lease", "singleton", {
    ...tx.metadataGet("lease", "singleton"), expiresAt: new Date(s.clocks.wallNow() - 1).toISOString(),
  }));
  await s.lease.beginJob(s.config, "demo");
  let emitted = false;
  await assert.rejects(s.budget.runRequest(last.permit, async () => { emitted = true; }),
    (error) => error.code === "lease_lost");
  assert.equal(emitted, false);
  const blocked = deferred();
  const waiting = await setup({ verifyLease: async () => { await blocked.promise; return { kind: "committed" }; } });
  waiting.budget.finishInitialAnalysis(false);
  const pending = request(waiting);
  waiting.clocks.advance(400); blocked.resolve();
  assert.equal((await pending).kind, "deadline_exceeded");
});

test("host total deadline tightens caps; unknown host blocks Live and wall rollback never extends monotonic work", async () => {
  const s = await setup({ due: 0 });
  s.budget.finishInitialAnalysis(false);
  const host = deadline(s.clocks, 30);
  const grant = await request(s, "discovery", "fetchPage", host);
  assert.equal(grant.permit.timeoutMs, 30);
  s.clocks.advance(800); s.clocks.wallJump(-50_000);
  assert.equal((await request(s)).kind, "deadline_exceeded");
  assert.throws(() => new SyncBudget({
    config: createValidatedConfigSnapshot({ ...s.config, mode: "live" }), token: s.token,
    clocks: s.clocks, startedAt: s.clocks.iso(), startedMonotonicMs: s.clocks.monotonicNow(),
    dueRootCount: 0, hasAnalysisBacklog: false, verifiedHostDeadline: null,
    verifyLease: async () => ({ kind: "committed" }),
  }), (error) => error.code === "live_unavailable");
});

test("A38 total timeout includes body consumption; ignored abort and late responses cannot commit", async () => {
  const s = await setup({ due: 0, config: {
    t11: { ...smallConfig.t11, requestCapMs: { resolveTarget: 20, fetchPage: 20, lookupPosts: 20 } },
  } });
  s.budget.finishInitialAnalysis(false);
  const grant = await request(s);
  const body = deferred();
  let signal;
  await assert.rejects(s.budget.runRequest(grant.permit, async (context) => {
    signal = context.signal; await body.promise; return page();
  }), (error) => error.code === "request_timeout");
  assert.equal(signal.aborted, true);
  body.resolve(); await delay(0);
  assert.throws(() => s.budget.assertCanCommit(grant.permit),
    (error) => error.code === "deadline_exceeded");
  assert.equal(s.store.snapshot().checkpoints.length, 0);
});

test("external cancellation before/during/after response blocks emission or fenced writes", async () => {
  for (const when of ["before", "during", "after"]) {
    const s = await setup({ due: 0 });
    s.budget.finishInitialAnalysis(false);
    const grant = await request(s);
    const abort = new AbortController();
    let emitted = 0;
    if (when === "before") abort.abort();
    const running = s.budget.runRequest(grant.permit, async () => {
      emitted += 1;
      if (when === "during") abort.abort();
      return page();
    }, abort.signal);
    if (when !== "after") {
      await assert.rejects(running, (error) => error.code === "request_cancelled");
      assert.equal(emitted, when === "before" ? 0 : 1);
    } else {
      await running;
      const writeDeadline = s.budget.assertCanCommit(grant.permit);
      await assert.rejects(s.lease.withLease(s.token, writeDeadline, async ({ repositories: tx }) => {
        tx.commitPage(page());
        abort.abort();
        s.budget.assertResponseActive(grant.permit);
      }), (error) => error.code === "request_cancelled");
    }
    assert.equal(s.store.snapshot().posts.length, 0);
  }
});

test("normal response commits through fence using guard, while late normal response rolls back", async () => {
  const s = await setup();
  s.budget.finishInitialAnalysis(false);
  const grant = await request(s);
  await s.budget.runRequest(grant.permit, async () => { s.clocks.advance(90); return page(); });
  s.clocks.advance(290);
  const writeDeadline = s.budget.assertCanCommit(grant.permit);
  const result = await s.lease.withLease(s.token, writeDeadline, async ({ repositories: tx }) => {
    tx.commitPage(page());
    s.clocks.advance(10);
    s.budget.assertResponseActive(grant.permit);
  });
  assert.equal(result.kind, "committed");
  assert.equal(s.store.snapshot().posts.length, 1);
  assert.throws(() => s.budget.assertCanCommit(grant.permit),
    (error) => error.code === "deadline_exceeded");
});

test("tail analysis remains success-capped; Demo T11 provenance grants no Live permission", async () => {
  const s = await setup({ due: 0, config: { maxAnalyses: 1 } });
  s.budget.finishInitialAnalysis(false);
  s.budget.finishDiscovery();
  const permit = s.budget.reserveAnalysis();
  s.clocks.advance(1); permit.finish(true);
  assert.equal(s.budget.reserveAnalysis(), null);
  assert.equal((await s.budget.snapshot(s.token)).remainingAnalysisCount, 0);
  assert.equal(DEMO_T11_PROVENANCE.liveAuthorized, false);
  assert.equal(createDemoSyncConfig().t11.perAnalysisBudgetMs, 20);
  assert.equal(createDemoSyncConfig({ mode: "live" }).mode, "demo");
  await assert.rejects(s.lease.beginJob(createValidatedConfigSnapshot({ ...s.config, mode: "live" }), "live"),
    /invalid_store_mode/);
});

test("two-clock lane guard is synchronous, phase-owned and cancellation-aware without requiring unused HTTP", async () => {
  const s = await setup();
  assert.throws(() => s.budget.assertLaneActive("discovery"), (error) => error.code === "deadline_exceeded");
  s.budget.finishInitialAnalysis(false);
  assert.equal(s.budget.assertLaneActive("discovery"), undefined);
  await request(s);
  await request(s);
  assert.equal((await s.budget.snapshot(s.token)).discovery.remainingHttpAttempts, 0);
  assert.doesNotThrow(() => s.budget.assertLaneActive("discovery"));
  s.budget.finishDiscovery();
  assert.throws(() => s.budget.assertLaneActive("discovery"), (error) => error.code === "deadline_exceeded");
  assert.doesNotThrow(() => s.budget.assertLaneActive("revisit"));
  s.budget.cancel();
  assert.throws(() => s.budget.assertLaneActive("revisit"), (error) => error.code === "request_cancelled");
});

test("two-clock lane guard honors independent wall and monotonic work/discovery/revisit cutoffs", async () => {
  for (const cutoff of ["work", "discovery", "revisit"]) {
    for (const clock of ["wall", "monotonic"]) {
      const s = await setup({ due: cutoff === "work" ? 0 : 1 });
      s.budget.finishInitialAnalysis(false);
      if (cutoff === "revisit") s.budget.abandonDiscovery();
      const lane = cutoff === "revisit" ? "revisit" : "discovery";
      const elapsed = (s.config.maxRuntimeMs - s.config.finalizeReserveMs) / (cutoff === "work" ? 1 : 2);
      assert.doesNotThrow(() => s.budget.assertLaneActive(lane));
      if (clock === "wall") s.clocks.wallJump(elapsed);
      else { s.clocks.advance(elapsed); s.clocks.wallJump(-elapsed); }
      assert.throws(() => s.budget.assertLaneActive(lane), (error) => error.code === "deadline_exceeded");
    }
  }
});

test("metadata extension preserves ST04 canonical ID validation and valid analyses", async () => {
  const s = await setup();
  const before = s.store.snapshot();
  for (const id of ["01", "1\n", "-1", "1.5", 1]) {
    for (const [table, key, value] of [
      ["revisitRoots", metadataKey(targetId, id), {}],
      ["ancestorLookups", metadataKey(targetId, "10", id), {}],
      ["analysisCursors", targetId, { externalId: id }],
    ]) {
      await assert.rejects(s.lease.withLease(s.token, deadline(s.clocks), async ({ repositories: tx }) => {
        tx.commitPage(page());
        tx.metadataSet(table, key, value);
      }));
      assert.deepEqual(s.store.snapshot(), before);
    }
  }
  await assert.rejects(s.lease.withLease(s.token, deadline(s.clocks), async ({ repositories: tx }) => {
    tx.commitPage(page());
    tx.metadataSet("analyses", metadataKey("100", s.config.analyzerVersion), {
      postExternalId: "100", textHash: tx.snapshot().storedPosts[0].textHash,
      analyzerVersion: s.config.analyzerVersion, sentiment: "uncertain",
      score: null, themes: [], language: "en", validity: "ok",
    });
  }), /invalid_analysis/);
  assert.deepEqual(s.store.snapshot(), before);
});

test("pool acquisition is bounded and any late connection is discarded without running SQL", async () => {
  const connect = deferred();
  const releases = [];
  await assert.rejects(inTransaction({ connect: () => connect.promise }, async () => {
    assert.fail("late checkout must never run");
  }, {
    lockTimeoutMs: 50, statementTimeoutMs: 50, idleInTransactionTimeoutMs: 50, transactionTimeoutMs: 20,
  }), /transaction_timeout/);
  connect.resolve({ query: () => assert.fail("no SQL after timeout"), release: (destroy) => releases.push(destroy) });
  await delay(0);
  assert.deepEqual(releases, [true]);
});

test("concurrent budget reservations cannot overspend; global cancellation aborts pending bodies", async () => {
  const s = await setup();
  s.budget.finishInitialAnalysis(false);
  const grants = await Promise.all(Array.from({ length: 10 }, () => request(s)));
  assert.equal(grants.filter((grant) => grant.kind === "permitted").length, 2);
  const body = deferred();
  const entered = deferred();
  const running = s.budget.runRequest(grants.find((grant) => grant.kind === "permitted").permit,
    async () => { entered.resolve(); await body.promise; });
  await entered.promise;
  s.budget.cancel();
  await assert.rejects(running, (error) => error.code === "request_cancelled");
  body.resolve();
  assert.equal(s.budget.reserveAnalysis(), null);
});

test("synchronous CPU work cannot COMMIT past original or tightened transaction lifetime", async () => {
  for (const tighten of [false, true]) {
    const commands = [];
    const pool = { connect: async () => ({
      async query(sql) { commands.push(sql); return { rows: [], command: sql }; },
      release() {},
    }) };
    await assert.rejects(inTransaction(pool, async (client) => {
      await client.query("INSERT staged");
      if (tighten) limitTransactionTime(client, 10);
      const until = performance.now() + 30;
      while (performance.now() < until) { /* Deliberately starve the timer phase. */ }
    }, {
      lockTimeoutMs: 1_000, statementTimeoutMs: 1_000, idleInTransactionTimeoutMs: 1_000,
      transactionTimeoutMs: tighten ? 1_000 : 10,
    }), /transaction_timeout/);
    assert.ok(commands.includes("INSERT staged"));
    assert.equal(commands.includes("COMMIT"), false);
    assert.ok(commands.includes("ROLLBACK"));
  }
});

for (const interruption of ["timeout", "external abort", "global cancel"]) {
  test(`request ${interruption} bounds pending lease admission and rejects late admission`, async () => {
    const admission = deferred(), entered = deferred();
    let checks = 0, admissionDeadline, emitted = 0, timer;
    const s = await setup({
      config: { t11: {
        ...smallConfig.t11, requestCapMs: { resolveTarget: 20, fetchPage: 20, lookupPosts: 20 },
      } },
      verifyLease: async (_token, cutoff) => {
        checks += 1;
        if (checks === 1) return { kind: "committed" };
        admissionDeadline = cutoff;
        entered.resolve();
        return admission.promise;
      },
    });
    s.budget.finishInitialAnalysis(false);
    const grant = await request(s, "discovery", "fetchPage", deadline(s.clocks, 15));
    const abort = new AbortController();
    const running = s.budget.runRequest(grant.permit, async () => { emitted += 1; return page(); }, abort.signal);
    const settled = running.then(
      () => ({ kind: "success" }), error => ({ kind: "error", error }),
    );
    try {
      await entered.promise;
      if (interruption === "external abort") abort.abort();
      if (interruption === "global cancel") s.budget.cancel();
      const outcome = await Promise.race([
        settled,
        new Promise(resolve => { timer = setTimeout(() => resolve({ kind: "stalled" }), 250); }),
      ]);
      assert.equal(outcome.kind, "error", "admission must not hold the request until the lane deadline");
      assert.equal(outcome.error.code, interruption === "timeout" ? "request_timeout" : "request_cancelled");
      assert.equal(admissionDeadline, grant.permit.deadline, "admission uses earlier permit/host deadline");
      assert.equal(emitted, 0);
      assert.throws(() => s.budget.assertCanCommit(grant.permit),
        error => error.code === "deadline_exceeded");
    } finally {
      clearTimeout(timer);
      admission.resolve({ kind: "committed" });
      await settled;
    }
    await delay(0);
    assert.equal(emitted, 0, "late admission cannot send the abandoned request");
    assert.equal(s.store.snapshot().checkpoints.length, 0);
  });
}
