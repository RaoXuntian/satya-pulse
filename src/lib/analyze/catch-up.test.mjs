import assert from "node:assert/strict";
import test from "node:test";
import {
  DemoAnalysisStore, DemoLeaseStore, SyncBudget, createDemoStore, createDemoSyncConfig,
  needsAnalysis, runInitialAnalysis, runTailAnalysis, analyze, ANALYZER_VERSION, metadataKey,
  readOverview, readFeed, RECENT_ANALYSIS_ERRORS, analysisRows,
} from "./testing/compiled.mjs";
import { clock, smallConfig, coverage, targetId, post } from "../sync/testing/fixtures.mjs";

const synthetic = (id, extra = {}) => post({
  externalId: id, authorExternalId: "600", text: `Synthetic good example ${id}`, ...extra,
});
const analysis = (text) => analyze(text, { now: () => 0, deadline: 20 });
const value = (result) => { assert.equal(result.kind, "committed"); return result.value; };
const future = (s) => new Date(s.clocks.wallNow() + 500).toISOString();
const attemptRows = (s) => s.content.snapshot().metadata.analysisAttempts.map(([, row]) => row);

async function setup({ posts = [synthetic("100")], config: overrides = {}, backlog, due = 1, signal } = {}) {
  const clocks = clock();
  const config = createDemoSyncConfig({ ...smallConfig, ...overrides });
  const content = createDemoStore();
  await content.addTarget({ id: targetId, externalId: "500", handle: "synthetic" });
  await content.transaction((tx) => {
    for (const p of posts) {
      tx.upsertPost(p);
      tx.upsertTargetLink({ targetId, postExternalId: p.externalId, relations: ["mention"], discoveredVia: "mentions" });
    }
  });
  const lease = new DemoLeaseStore(content, { clocks, transactionTimeoutMs: 1_000 });
  const store = new DemoAnalysisStore(lease, clocks.wallNow);
  const startMono = clocks.monotonicNow();
  const token = (await lease.beginJob(config, "demo")).token;
  const budget = new SyncBudget({
    config, token, clocks, startedAt: clocks.iso(), startedMonotonicMs: startMono,
    dueRootCount: due, hasAnalysisBacklog: backlog ?? posts.length > 0, verifiedHostDeadline: null, signal,
    verifyLease: (...args) => lease.checkLease(...args),
  });
  return { content, store, lease, clocks, config, token, budget, targetId };
}
const advance = async (s) => value(await s.store.advance(s.token, future(s), targetId));
const inspect = async (s) => value(await s.store.inspect(s.token, future(s), targetId));
const complete = async (s, candidate) => value(await s.store.complete(s.token, future(s), candidate, analysis(candidate.text)));
const readSnapshot = (s) => {
  const snapshot = s.content.snapshot();
  return {
    mode: "demo", target: snapshot.targets[0], store: snapshot, analyzerVersion: ANALYZER_VERSION,
    analyses: snapshot.analyses, coverage,
    postIds: new Map(snapshot.storedPosts.map((row) => [row.value.externalId, row.id])),
  };
};

test("needsAnalysis is exactly available body/current hash/current version absence, including empty text", async () => {
  const s = await setup();
  const saved = s.content.snapshot().storedPosts[0];
  const input = { ...saved.value, textHash: saved.textHash };
  const row = { ...analysis(input.text), postExternalId: input.externalId, textHash: saved.textHash };
  assert.equal(needsAnalysis(input, [], ANALYZER_VERSION), true);
  assert.equal(needsAnalysis(input, [row], ANALYZER_VERSION), false);
  assert.equal(needsAnalysis(input, [row], "next-version"), true);
  assert.equal(needsAnalysis({ ...input, textHash: "0".repeat(64) }, [row], ANALYZER_VERSION), true);
  assert.equal(needsAnalysis({ ...input, text: "" }, [], ANALYZER_VERSION), true);
  for (const availability of ["deleted", "unavailable", "unknown"]) {
    assert.equal(needsAnalysis({ ...input, availability }, [], ANALYZER_VERSION), false);
  }
  assert.equal(needsAnalysis({ ...input, text: null, textHash: null }, [], ANALYZER_VERSION), false);
});

test("A21 old positive version cannot fill current coverage; A23 unchanged input is analyzed", async () => {
  const s = await setup({ posts: [synthetic("100", { text: "Synthetic broken example" })] });
  const saved = s.content.snapshot().storedPosts[0];
  await s.content.transaction((tx) => tx.metadataSet("analyses", metadataKey("100", "old"), {
    ...analysis("good"), analyzerVersion: "old", postExternalId: "100", textHash: saved.textHash,
  }));
  assert.equal(readOverview(readSnapshot(s), { filter: "all" }).data.unscoredCounts.missing, 1);
  const result = await runInitialAnalysis(s);
  assert.equal(result.persisted, 1);
  assert.equal(result.backlog.count, 0);
  assert.equal(result.collectionReady, true);
  assert.equal(readOverview(readSnapshot(s), { filter: "all" }).data.sentimentCounts.negative, 1);
  assert.equal(s.content.snapshot().analyses.length, 2);
  assert.equal(s.content.snapshot().storedPosts[0].id, saved.id);
  assert.notEqual(saved.id, "100");
});

test("target work set uses scoped source and links, never unrelated/other-target/edge destination posts", async () => {
  const s = await setup();
  const other = "00000000-0000-4000-8000-000000000002";
  await s.content.transaction((tx) => {
    tx.addTarget({ id: other, externalId: "700", handle: "other-synthetic" });
    for (const id of ["9", "10", "11", "12"]) tx.upsertPost(synthetic(id));
    tx.upsertTargetLink({ targetId: other, postExternalId: "9", relations: ["mention"], discoveredVia: "mentions" });
    tx.upsertEdge({ fromExternalId: "11", toExternalId: "12", type: "quoted" });
    tx.upsertScope({ targetId, rootExternalId: "100", fromExternalId: "11", toExternalId: "12",
      type: "quoted", attribution: "in_focal", depth: 1 });
  });
  assert.equal((await inspect(s)).count, 2);
  await runInitialAnalysis(s);
  assert.deepEqual(s.content.snapshot().analyses.map((row) => row.postExternalId).sort(), ["100", "11"]);
});

test("initial priority is feedback/authored/pending/beyond/unknown; then timestamp/numeric cursor ordering", async () => {
  const s = await setup({ posts: [] });
  await s.content.transaction((tx) => {
    for (const [id, author] of [["9", null], ["10", "600"], ["11", "600"], ["99", "500"], ["100", "600"]]) {
      tx.upsertPost(synthetic(id, { authorExternalId: author }));
    }
    for (const id of ["9", "99", "100"]) tx.upsertTargetLink({
      targetId, postExternalId: id, relations: [id === "99" ? "authored" : "mention"], discoveredVia: "mentions",
    });
    for (const [id, attribution] of [["10", "beyond_depth"], ["11", "pending_ancestor"]]) {
      tx.upsertEdge({ fromExternalId: id, toExternalId: "99", type: "replied_to" });
      tx.upsertScope({ targetId, rootExternalId: "99", fromExternalId: id, toExternalId: "99",
        type: "replied_to", attribution, depth: null });
    }
  });
  const expected = ["100", "99", "11", "10", "9"];
  for (const id of expected) {
    const selected = await advance(s);
    assert.equal(selected.candidate.postExternalId, id);
    await complete(s, selected.candidate);
    await s.content.transaction((tx) => tx.metadataDelete("analysisCursors", targetId));
  }
});

test("persisted ordering is ascending postedAt then BigInt ID, with wrap (99 before 100)", async () => {
  const s = await setup({ posts: [synthetic("100"), synthetic("99"), synthetic("90071992547409930"),
    synthetic("2", { postedAt: "2026-01-02T00:00:00Z" })] });
  const seen = [];
  for (let i = 0; i < 5; i++) seen.push((await advance(s)).candidate.postExternalId);
  assert.deepEqual(seen, ["99", "100", "90071992547409930", "2", "99"]);
  assert.equal((await inspect(s)).count, 4);
});

test("crash after cursor leaves intent/backlog; a recreated scheduler rotates and eventually retries it", async () => {
  const s = await setup({ posts: [synthetic("99"), synthetic("100")] });
  const abandoned = (await advance(s)).candidate;
  assert.equal(abandoned.postExternalId, "99");
  assert.equal(attemptRows(s)[0].errorCode, "analysis_not_run");
  s.store = new DemoAnalysisStore(s.lease, s.clocks.wallNow);
  const next = (await advance(s)).candidate;
  assert.equal(next.postExternalId, "100");
  await complete(s, next);
  const retry = (await advance(s)).candidate;
  assert.equal(retry.postExternalId, "99");
  await complete(s, retry);
  assert.equal((await inspect(s)).count, 0);
  assert.equal(attemptRows(s).find((row) => row.id === abandoned.attemptId).errorCode, "analysis_not_run");
});

test("A24 changed hash rejects stale result; later result replaces same-version row", async () => {
  const s = await setup();
  const old = (await advance(s)).candidate;
  await s.lease.withLease(s.token, future(s), async ({ repositories: tx }) => tx.upsertPost(synthetic("100", { text: "broken" })));
  assert.equal((await complete(s, old)).outcome, "stale");
  assert.equal(s.content.snapshot().analyses.length, 0);
  const current = (await advance(s)).candidate;
  assert.notEqual(current.textHash, old.textHash);
  await complete(s, current);
  await s.lease.withLease(s.token, future(s), async ({ repositories: tx }) => tx.upsertPost(synthetic("100", { text: "neutral example" })));
  await complete(s, (await advance(s)).candidate);
  assert.equal(s.content.snapshot().analyses.length, 1);
  assert.equal(s.content.snapshot().analyses[0].sentiment, "neutral");
});

test("availability change or configured version change fences results even with the same candidate", async () => {
  for (const change of ["availability", "version"]) {
    const s = await setup();
    const candidate = (await advance(s)).candidate;
    await s.lease.withLease(s.token, future(s), async ({ repositories: tx }) => {
      if (change === "availability") tx.upsertPost(synthetic("100", { text: null, availability: "deleted" }));
      else {
        const job = tx.metadataGet("jobs", s.token.jobId);
        tx.metadataSet("jobs", job.id, { ...job, config: { ...job.config, analyzerVersion: "next" } });
      }
    });
    assert.equal((await complete(s, candidate)).outcome, "stale");
    assert.equal(s.content.snapshot().analyses.length, 0);
  }
});

test("metrics-only changes do not create backlog or additional attempts", async () => {
  const s = await setup();
  await runInitialAnalysis(s);
  const before = s.content.snapshot();
  await s.lease.withLease(s.token, future(s), async ({ repositories: tx }) => tx.upsertPost(
    synthetic("100", { metrics: { likeCount: 123, repostCount: 2, replyCount: 4, quoteCount: 6 } }),
  ));
  assert.equal((await inspect(s)).count, 0);
  assert.deepEqual(s.content.snapshot().analyses, before.analyses);
  assert.equal(attemptRows(s).length, 1);
  assert.equal(s.content.snapshot().storedPosts[0].textHash, before.storedPosts[0].textHash);
});

test("unknown identity can be analyzed but stays outside feedback/sentiment/theme totals", async () => {
  const s = await setup({ posts: [synthetic("100", { authorExternalId: null, authorHandle: null })] });
  await runInitialAnalysis(s);
  const overview = readOverview(readSnapshot(s), { filter: "all" }).data;
  assert.equal(overview.unknownIdentityCount, 1);
  assert.equal(overview.feedbackCount, 0);
  assert.deepEqual(overview.sentimentCounts, { positive: 0, neutral: 0, negative: 0 });
  assert.equal(Object.keys(overview.themeCounts).length, 0);
  assert.equal(readFeed(readSnapshot(s), { filter: "feedback" }, { cursor: null, pageSize: 20 }).data.posts.length, 0);
  assert.equal(s.content.snapshot().analyses.length, 1);
});

test("A56 failed first row rotates within protected slice; errors have no body, stack or exception message", async () => {
  const s = await setup({ posts: [synthetic("99"), synthetic("100")], config: { maxAnalyses: 1 } });
  const seen = [];
  const result = await runInitialAnalysis({ ...s, analyze: (text, options) => {
    seen.push(text);
    s.clocks.advance(4);
    if (text.endsWith("99")) throw new Error("DO_NOT_STORE_BODY_OR_EXCEPTION");
    return analyze(text, options);
  } });
  assert.equal(result.persisted, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.backlog.count, 1);
  assert.equal(result.backlog.oldestAgeMs, 8);
  assert.deepEqual(seen, [synthetic("99").text, synthetic("100").text]);
  assert.equal(result.backlog.recentErrors[0].errorCode, "invalid_analysis");
  assert.equal(JSON.stringify(s.content.snapshot().metadata).includes("DO_NOT_STORE_BODY_OR_EXCEPTION"), false);
  assert.equal(JSON.stringify(attemptRows(s)).includes("text"), false);
  assert.equal((await advance(s)).candidate.postExternalId, "99");
});

test("all failures consume time and retain debt rather than falsely completing the initial slice", async () => {
  const s = await setup();
  const result = await runInitialAnalysis({ ...s, analyze: () => { s.clocks.advance(19); throw new Error("synthetic"); } });
  assert.equal(result.attempted, 7);
  assert.equal(result.computed, 0);
  assert.equal(result.persisted, 0);
  assert.equal(result.backlog.count, 1);
  assert.equal(result.reason, "budget_exhausted");
  assert.equal(result.collectionReady, true);
  assert.equal(s.clocks.monotonicNow(), 133);
});

test("cooperative CPU deadline and oversized body retain backlog; no Promise.race interruption claim", async () => {
  const s = await setup({ config: { maxAnalyses: 1 } });
  const result = await runInitialAnalysis({ ...s, analyze: (text, options) => {
    s.clocks.advance(21);
    return analyze(text, options);
  } });
  assert.equal(result.persisted, 0);
  assert.equal(result.computed, 0);
  assert.ok(result.errors.some((row) => row.code === "deadline_exceeded"));
  assert.ok(attemptRows(s).every((row) => row.errorCode === "deadline_exceeded"));
  const big = await setup({ posts: [synthetic("100", { text: "a".repeat(100_001) })] });
  const tooBig = await runInitialAnalysis({ ...big, analyze: (text, options) => {
    big.clocks.advance(19); return analyze(text, options);
  } });
  assert.equal(tooBig.persisted, 0);
  assert.equal(tooBig.backlog.count, 1);
  assert.equal(big.content.snapshot().posts[0].text.length, 100_001);
});

test("wall-clock rollback cannot extend CPU permits or accept deadline-ignoring output", async () => {
  const s = await setup();
  const result = await runInitialAnalysis({ ...s, analyze: (text) => {
    s.clocks.advance(21);
    s.clocks.wallJump(-21);
    return analysis(text);
  } });
  assert.equal(result.persisted, 0);
  assert.equal(result.computed, 0);
  assert.equal(result.backlog.count, 1);
  assert.equal(s.clocks.monotonicNow(), 126);
  assert.equal(result.reason, "budget_exhausted");
  assert.ok(attemptRows(s).every((row) => row.errorCode === "deadline_exceeded"));
});

test("A44 protected analysis commits before first HTTP and expensive discovery cannot steal it", async () => {
  const s = await setup();
  assert.equal((await s.budget.reserveRequest(s.token, "discovery", "fetchPage", s.clocks.iso(), null)).kind, "exhausted");
  const result = await runInitialAnalysis(s);
  assert.equal(result.persisted, 1);
  const grant = await s.budget.reserveRequest(s.token, "discovery", "fetchPage", s.clocks.iso(), null);
  assert.equal(grant.kind, "permitted");
  let emitted = 0;
  await s.budget.runRequest(grant.permit, async () => {
    emitted++;
    assert.equal(s.content.snapshot().analyses.length, 1);
    s.clocks.advance(90);
    return "synthetic response";
  });
  assert.equal(emitted, 1);
});

test("cursor I/O is charged to the protected slice, not the analyzer's fresh CPU permit", async () => {
  const s = await setup();
  const original = s.store.advance.bind(s.store);
  s.store.advance = async (...args) => {
    const selected = await original(...args);
    s.clocks.advance(30);
    return selected;
  };
  const result = await runInitialAnalysis({ ...s, analyze: (text, options) => {
    s.clocks.advance(19);
    return analyze(text, options);
  } });
  assert.equal(result.persisted, 1);
  assert.equal(result.attempted, 1);
  assert.equal(result.collectionReady, true);
  assert.equal(s.clocks.monotonicNow(), 49);
});

test("selection consuming remaining slice leaves auditable intent, never a fake compute/completion", async () => {
  const s = await setup();
  const original = s.store.advance.bind(s.store);
  s.store.advance = async (...args) => {
    const selected = await original(...args);
    s.clocks.advance(130);
    return selected;
  };
  const result = await runInitialAnalysis(s);
  assert.equal(result.reason, "no_time");
  assert.equal(result.scheduled, 1);
  assert.equal(result.attempted, 0);
  assert.equal(result.computed, 0);
  assert.equal(result.persisted, 0);
  assert.equal(result.collectionReady, true);
  assert.equal(attemptRows(s)[0].errorCode, "analysis_not_run");
  assert.equal((await inspect(s)).count, 1);
});

test("awaiting a budget snapshot cannot extend the protected slice's storage deadline", async () => {
  const s = await setup();
  const snapshot = s.budget.snapshot.bind(s.budget);
  s.budget.snapshot = async (...args) => {
    const saved = await snapshot(...args);
    s.clocks.advance(10);
    return saved;
  };
  const advance = s.store.advance.bind(s.store);
  s.store.advance = async (...args) => {
    s.clocks.advance(151);
    return advance(...args);
  };
  const result = await runInitialAnalysis(s);
  assert.equal(result.reason, "deadline_exceeded");
  assert.equal(result.persisted, 0);
  assert.equal(result.collectionReady, false);
  assert.equal(s.content.snapshot().metadata.analysisCursors.length, 0);
  assert.equal(attemptRows(s).length, 0);
});

test("impossible protected slice reports analysis_not_run/no_time and never advances cursor", async () => {
  const s = await setup({ config: { t11: {
    perAnalysisBudgetMs: 150, commitGuardMs: 20, requestCapMs: smallConfig.t11.requestCapMs,
  } } });
  const result = await runInitialAnalysis(s);
  assert.equal(result.reason, "no_time");
  assert.equal(result.attempted, 0);
  assert.equal(result.collectionReady, true);
  assert.ok(result.errors.some((row) => row.code === "analysis_not_run"));
  assert.ok(result.errors.some((row) => row.code === "no_time"));
  assert.equal(s.content.snapshot().metadata.analysisCursors.length, 0);
});

test("tail catches new collection backlog only after finishDiscovery and finishCollection", async () => {
  const s = await setup({ posts: [], backlog: false });
  assert.equal((await runInitialAnalysis(s)).collectionReady, true);
  await s.lease.withLease(s.token, future(s), async ({ repositories: tx }) => {
    tx.upsertPost(synthetic("100"));
    tx.upsertTargetLink({ targetId, postExternalId: "100", relations: ["mention"], discoveredVia: "mentions" });
  });
  assert.equal(s.budget.reserveAnalysis(), null);
  s.budget.finishDiscovery();
  assert.equal(s.budget.reserveAnalysis(), null);
  s.budget.finishCollection();
  const result = await runTailAnalysis(s);
  assert.equal(result.persisted, 1);
  assert.equal(result.backlog.count, 0);
  assert.equal(result.collectionReady, false);
});

test("default per-job cap is 200 successful computations across initial/tail; failures do not spend it", async () => {
  const s = await setup({ posts: Array.from({ length: 201 }, (_, n) => synthetic(String(n + 1))),
    config: { maxAnalyses: 200 } });
  const result = await runInitialAnalysis(s);
  assert.equal(result.persisted, 200);
  assert.equal(result.backlog.count, 1);
  s.budget.finishDiscovery(); s.budget.finishCollection();
  const tail = await runTailAnalysis(s);
  assert.equal(tail.persisted, 0);
  assert.equal(tail.backlog.count, 1);
  assert.equal((await s.budget.snapshot(s.token)).remainingAnalysisCount, 0);
});

test("cursor corruption emits durable explicit recovery once and rebuilds from minimum, not priority", async () => {
  const s = await setup({ posts: [synthetic("99", { authorExternalId: null }), synthetic("100")] });
  await s.content.transaction((tx) => tx.metadataSet("analysisCursors", targetId, { postedAt: "corrupt", externalId: "999" }));
  const selected = await advance(s);
  assert.equal(selected.cursorRecovered, true);
  assert.equal(selected.candidate.postExternalId, "99");
  assert.equal((await advance(s)).cursorRecovered, false);
  const job = new Map(s.content.snapshot().metadata.jobs).get(s.token.jobId);
  assert.equal(job.errors.filter((row) => row.code === "cursor_recovery").length, 1);
  assert.equal((await inspect(s)).count, 2);
});

test("corrupt cursor with empty backlog recovers once without manufacturing success", async () => {
  const s = await setup({ posts: [] });
  await s.content.transaction((tx) => tx.metadataSet("analysisCursors", targetId, {}));
  assert.equal((await advance(s)).cursorRecovered, true);
  assert.equal((await advance(s)).cursorRecovered, false);
  assert.equal(s.content.snapshot().metadata.analysisCursors.length, 0);
  assert.equal(attemptRows(s).length, 0);
});

test("cursor/attempt atomic rollback on guard failure, with no compute under the mutex", async () => {
  const s = await setup();
  const before = s.content.snapshot();
  let calls = 0;
  await assert.rejects(s.store.advance(s.token, future(s), targetId, () => {
    if (++calls === 2) throw new Error("synthetic crash before commit");
  }), /synthetic crash/);
  assert.deepEqual(s.content.snapshot(), before);
  const result = await runInitialAnalysis({ ...s, analyze: (text, options) => {
    // The durable intent must already be visible outside the transaction draft.
    assert.equal(attemptRows(s).length, 1);
    assert.equal(s.content.snapshot().metadata.analysisCursors.length, 1);
    return analyze(text, options);
  } });
  assert.equal(result.persisted, 1);
});

test("expired epoch rejects old result/error/cursor and cannot mutate successor's state", async () => {
  const s = await setup();
  const candidate = (await advance(s)).candidate;
  s.clocks.advance(1_101);
  const next = await s.lease.beginJob(s.config, "demo");
  assert.equal(next.kind, "started");
  const before = s.content.snapshot();
  assert.equal((await s.store.complete(s.token, future(s), candidate, analysis(candidate.text))).kind, "lease_lost");
  assert.equal((await s.store.fail(s.token, future(s), candidate, "invalid_analysis")).kind, "lease_lost");
  assert.equal((await s.store.advance(s.token, future(s), targetId)).kind, "lease_lost");
  assert.deepEqual(s.content.snapshot(), before);
});

test("stable attempt ID cannot be replayed as a new success", async () => {
  const s = await setup();
  const candidate = (await advance(s)).candidate;
  assert.equal((await complete(s, candidate)).outcome, "persisted");
  assert.equal((await complete(s, candidate)).outcome, "already_settled");
  assert.equal(attemptRows(s).length, 1);
  assert.equal(attemptRows(s)[0].id, candidate.attemptId);
  assert.equal(attemptRows(s)[0].errorCode, null);
  assert.equal(s.content.snapshot().analyses.length, 1);
});

test("successful compute spends cap even if hash changes before persistence", async () => {
  const s = await setup({ config: { maxAnalyses: 1 } });
  const original = s.store.complete.bind(s.store);
  s.store.complete = async (...args) => {
    value(await s.lease.withLease(s.token, future(s), async ({ repositories: tx }) =>
      tx.upsertPost(synthetic("100", { text: "Synthetic updated body" }))));
    return original(...args);
  };
  const result = await runInitialAnalysis(s);
  assert.equal(result.computed, 1);
  assert.equal(result.persisted, 0);
  assert.equal(result.stale, 1);
  assert.equal(result.backlog.count, 1);
  assert.equal((await s.budget.snapshot(s.token)).remainingAnalysisCount, 0);
});

test("a result losing target working-set membership cannot persist in Demo", async () => {
  const s = await setup({ posts: [] });
  await s.content.transaction((tx) => {
    tx.upsertPost(synthetic("100"));
    tx.upsertEdge({ fromExternalId: "100", toExternalId: "200", type: "replied_to" });
    tx.upsertScope({ targetId, rootExternalId: "200", fromExternalId: "100", toExternalId: "200",
      type: "replied_to", attribution: "pending_ancestor", depth: null });
  });
  const candidate = (await advance(s)).candidate;
  value(await s.lease.withLease(s.token, future(s), async ({ repositories: tx }) => tx.removePendingScope({
    targetId, rootExternalId: "200", fromExternalId: "100", toExternalId: "200",
    type: "replied_to", attribution: "pending_ancestor",
  })));
  assert.equal((await complete(s, candidate)).outcome, "stale");
  assert.equal(s.content.snapshot().analyses.length, 0);
  assert.equal((await inspect(s)).count, 0);
});

test("persistence failure is audited without refunding compute cap or fabricating a completed row", async () => {
  const s = await setup({ config: { maxAnalyses: 1 } });
  s.store.complete = async () => { throw new Error("DO_NOT_LOG_STORAGE_DETAILS"); };
  const result = await runInitialAnalysis(s);
  assert.equal(result.computed, 1);
  assert.equal(result.persisted, 0);
  assert.equal(result.failed, 1);
  assert.equal(attemptRows(s)[0].errorCode, "transaction_failed");
  assert.equal(result.backlog.count, 1);
  assert.equal((await s.budget.snapshot(s.token)).remainingAnalysisCount, 0);
  assert.equal(JSON.stringify(result).includes("DO_NOT_LOG"), false);
});

test("no fabricated coverage zero or HTTP transition when storage cannot be read", async () => {
  const s = await setup();
  s.store.advance = async () => { throw new Error("private diagnostic"); };
  const result = await runInitialAnalysis(s);
  assert.equal(result.reason, "storage_error");
  assert.equal(result.collectionReady, false);
  assert.equal(result.backlog, null);
  assert.equal(result.coverage, null);
  assert.deepEqual(result.errors.map((row) => row.code), ["transaction_failed"]);
});

test("malformed/wrong-version analyzer output cannot be saved and extra fields cannot retain body", async () => {
  const s = await setup({ config: { maxAnalyses: 1 } });
  const wrong = await runInitialAnalysis({ ...s, analyze: (text) => ({ ...analysis(text), analyzerVersion: "old" }) });
  assert.equal(wrong.computed, 1);
  assert.equal(wrong.persisted, 0);
  assert.equal(wrong.backlog.count, 1);
  assert.equal(attemptRows(s)[0].errorCode, "invalid_analysis");
  const clean = await setup();
  await runInitialAnalysis({ ...clean, analyze: (text) => ({ ...analysis(text), unexpectedBody: "DO_NOT_STORE" }) });
  assert.equal(JSON.stringify(clean.content.snapshot().analyses).includes("DO_NOT_STORE"), false);
});

test("recent errors are bounded and persist after a later successful retry; oldest debt is explicit", async () => {
  const s = await setup();
  for (let n = 0; n < RECENT_ANALYSIS_ERRORS + 3; n++) {
    const candidate = (await advance(s)).candidate;
    value(await s.store.fail(s.token, future(s), candidate, "invalid_analysis"));
    s.clocks.advance(1);
  }
  const before = await inspect(s);
  assert.equal(before.recentErrors.length, RECENT_ANALYSIS_ERRORS);
  assert.equal(before.oldestAgeMs, 23);
  await complete(s, (await advance(s)).candidate);
  const after = await inspect(s);
  assert.equal(after.count, 0);
  assert.equal(after.oldestAgeMs, null);
  assert.equal(after.recentErrors.length, RECENT_ANALYSIS_ERRORS);
});

test("cancellation during CPU rejects late output, audits only the sanitized error and blocks collection", async () => {
  const s = await setup();
  const result = await runInitialAnalysis({ ...s, analyze: (text) => {
    s.budget.cancel(); return analysis(text);
  } });
  assert.equal(result.reason, "cancelled");
  assert.equal(result.collectionReady, false);
  assert.equal(result.persisted, 0);
  assert.equal(attemptRows(s)[0].errorCode, "request_cancelled");
});

test("PR22 eligibility indexes analysis inputs with linear reads, including an empty backlog", async () => {
  const s = await setup({ posts: Array.from({ length: 256 }, (_, n) => synthetic(String(n + 1))) });
  const snapshot = s.content.snapshot();
  for (const oldVersion of [false, true]) {
    let reads = 0;
    const analyses = snapshot.storedPosts.map((saved, index) => ({
      ...analysis(saved.value.text), textHash: saved.textHash,
      analyzerVersion: oldVersion && index % 2 === 0 ? "old" : ANALYZER_VERSION,
      get postExternalId() { reads++; return saved.value.externalId; },
    }));
    const eligible = analysisRows({ ...snapshot, analyses }, targetId, ANALYZER_VERSION);
    assert.equal(eligible.length, oldVersion ? 128 : 0);
    assert.ok(reads <= analyses.length * 3, `expected linear indexed reads; got ${reads} for ${analyses.length} inputs`);
  }
});

test("PR22 mixed dated/undated Demo cursor preserves null source times, numeric order and wrap", async () => {
  const s = await setup({ posts: [
    synthetic("100", { postedAt: "2026-01-02T00:00:00Z" }),
    synthetic("99"), synthetic("10", { postedAt: null }), synthetic("2", { postedAt: null }),
  ] });
  const before = await inspect(s);
  assert.equal(before.count, 4);
  assert.equal(before.undatedCount, 2);
  assert.equal(before.oldestPostedAt, "2026-01-01T00:00:00Z");
  const selected = [];
  for (const id of ["99", "100", "2", "10", "99"]) {
    const item = await advance(s);
    assert.equal(item.cursorRecovered, false);
    assert.equal(item.candidate.postExternalId, id);
    const expectedTime = ["2", "10"].includes(id) ? null : synthetic(id,
      id === "100" ? { postedAt: "2026-01-02T00:00:00Z" } : {}).postedAt;
    assert.equal(item.candidate.postedAt, expectedTime);
    assert.equal(new Map(s.content.snapshot().metadata.analysisCursors).get(targetId).postedAt, expectedTime);
    selected.push(item.candidate);
    s.store = new DemoAnalysisStore(s.lease, s.clocks.wallNow);
  }
  await complete(s, selected[0]); await complete(s, selected[1]);
  const undatedOnly = await inspect(s);
  assert.equal(undatedOnly.count, 2);
  assert.equal(undatedOnly.undatedCount, 2);
  assert.equal(undatedOnly.oldestPostedAt, null);
  assert.equal(undatedOnly.oldestAgeMs, null);
  await complete(s, selected[2]); await complete(s, selected[3]);
  assert.equal((await inspect(s)).count, 0);
  assert.equal(s.content.snapshot().posts.filter((p) => p.postedAt === null).length, 2);
  assert.deepEqual(new Map(s.content.snapshot().metadata.jobs).get(s.token.jobId).errors, []);
});

test("PR22 initial helper drains valid undated Demo bodies without fabricating a timestamp", async () => {
  const s = await setup({ posts: [synthetic("99"), synthetic("100", { postedAt: null })] });
  const result = await runInitialAnalysis(s);
  assert.equal(result.persisted, 2);
  assert.equal(result.reason, "drained");
  assert.equal(result.collectionReady, true);
  assert.equal(s.content.snapshot().posts.find((p) => p.externalId === "100").postedAt, null);
});

for (const hasBacklog of [false, true]) {
  test(`PR22 fallback inspection uses initial slice deadline (backlog=${hasBacklog})`, async () => {
    const s = await setup({ posts: hasBacklog ? [synthetic("100")] : [], config: { t11: {
      perAnalysisBudgetMs: 150, commitGuardMs: 20, requestCapMs: smallConfig.t11.requestCapMs,
    } } });
    const inspect = s.store.inspect.bind(s.store);
    let receivedDeadline;
    s.store.inspect = async (token, deadline, target) => {
      receivedDeadline = deadline;
      s.clocks.advance(161);
      return inspect(token, deadline, target);
    };
    const start = s.clocks.wallNow();
    const result = await runInitialAnalysis(s);
    assert.equal(receivedDeadline, new Date(start + 160).toISOString());
    assert.equal(result.reason, "deadline_exceeded");
    assert.equal(result.collectionReady, false);
    assert.equal(result.scheduled, 0);
    assert.equal(attemptRows(s).length, 0);
  });
}

for (const cancellation of ["cancel", "external"]) {
  test(`PR22 pre-${cancellation} blocks initial/tail storage and all collection transition`, async () => {
    for (const phase of ["initial", "tail"]) {
      const controller = new AbortController();
      const s = await setup({ signal: controller.signal });
      if (phase === "tail") {
        await runInitialAnalysis(s);
        s.budget.finishDiscovery(); s.budget.finishCollection();
      }
      if (cancellation === "cancel") s.budget.cancel(); else controller.abort();
      let storageCalls = 0;
      s.store.inspect = async () => { storageCalls++; throw new Error("must_not_inspect"); };
      s.store.advance = async () => { storageCalls++; throw new Error("must_not_advance"); };
      const result = await (phase === "initial" ? runInitialAnalysis(s) : runTailAnalysis(s));
      assert.equal(result.reason, "cancelled");
      assert.deepEqual(result.errors.map((row) => row.code), ["request_cancelled"]);
      assert.equal(result.collectionReady, false);
      assert.equal(storageCalls, 0);
      assert.equal((await s.budget.snapshot(s.token)).discovery.remainingHttpAttempts, 0);
    }
  });

  test(`PR22 ${cancellation} during fallback inspection blocks drained and no-time transitions`, async () => {
    for (const hasBacklog of [false, true]) {
      const controller = new AbortController();
      const s = await setup({
        posts: hasBacklog ? [synthetic("100")] : [], signal: controller.signal,
        config: { t11: {
          perAnalysisBudgetMs: 150, commitGuardMs: 20, requestCapMs: smallConfig.t11.requestCapMs,
        } },
      });
      const inspect = s.store.inspect.bind(s.store);
      s.store.inspect = async (...args) => {
        const observed = await inspect(...args);
        if (cancellation === "cancel") s.budget.cancel(); else controller.abort();
        return observed;
      };
      const result = await runInitialAnalysis(s);
      assert.equal(result.reason, "cancelled");
      assert.equal(result.collectionReady, false);
      assert.deepEqual(result.errors.map((row) => row.code).filter((code) => code !== "analysis_backlog"), ["request_cancelled"]);
      assert.equal((await s.budget.snapshot(s.token)).discovery.remainingHttpAttempts, 0);
    }
  });
}

test("PR22 abort during budget snapshot or failed inspection remains cancellation, not storage/no-time", async () => {
  for (const seam of ["snapshot", "inspect"]) {
    const controller = new AbortController();
    const s = await setup({ posts: [], signal: controller.signal });
    if (seam === "snapshot") {
      const snapshot = s.budget.snapshot.bind(s.budget);
      s.budget.snapshot = async (...args) => { const result = await snapshot(...args); controller.abort(); return result; };
    } else s.store.inspect = async () => { controller.abort(); throw new Error("synthetic_failed_inspection"); };
    const result = await runInitialAnalysis(s);
    assert.equal(result.reason, "cancelled");
    assert.equal(result.collectionReady, false);
    assert.deepEqual(result.errors.map((row) => row.code), ["request_cancelled"]);
  }
});
