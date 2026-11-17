import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./compiled.mjs";
import { deferred } from "../../src/lib/sync/testing/fixtures.mjs";
import {
  harness, body, allPosts, assertStatistics, http, clocks, createDemoApplication, analyze,
  DemoSyncRunner, targetId, metadataKey, reply, post, ok, fail,
} from "./harness.mjs";

const checkpoint = (h, stream) => h.store.snapshot().checkpoints.find(([key]) => key === metadataKey(targetId, stream))?.[1];
const complete = (kind, value) => ({
  cursorKind: kind, completedThrough: { kind, value }, openWindow: null,
  status: "complete", reason: null, updatedAt: "2026-11-01T12:00:00.000Z",
});
const mention = (id) => post({ externalId: id, authorExternalId: "2", conversationId: id });
async function seedReply(h, p, relations = false) {
  await h.store.transaction((tx) => {
    tx.upsertPost(p);
    for (const reference of p.references) {
      tx.upsertEdge({ fromExternalId: p.externalId, toExternalId: reference.externalId, type: reference.type });
      tx.upsertScope({ targetId, rootExternalId: "100", fromExternalId: p.externalId,
        toExternalId: reference.externalId, type: reference.type, attribution: "in_focal", depth: 1 });
    }
    if (relations) tx.upsertTargetLink({
      targetId, postExternalId: p.externalId, relations: ["mention"], discoveredVia: "mentions",
    });
  });
}

test("ST17 page-two recovery preserves exact token and BigInt boundary through runner and HTTP", async () => {
  const steps = [ok([mention("9007199254740993")], "opaque+/page2", "snowflake", "9007199254740993"),
    { ok: false, error: { code: "rate_limited", httpStatus: 429, retryAfter: "2026-11-09T00:00:00.000Z" } },
    ok([mention("99")], null, "snowflake", "99")];
  const h = await harness({ roots: [], page: (input) =>
    input.stream === "mentions" ? steps.shift() : ok([], null, input.lowerBound.kind) });
  await h.store.transaction((tx) => tx.setCheckpoint(targetId, "mentions", complete("snowflake", "10")));
  const first = await body(await h.http.sync());
  assert.equal(first.data.status, "partial");
  assert.equal(checkpoint(h, "mentions").completedThrough.value, "10");
  assert.equal(checkpoint(h, "mentions").openWindow.pageToken, "opaque+/page2");
  assert.equal(first.coverage.streams.find((s) => s.stream === "mentions").status, "failed");
  assert.equal((await allPosts(h.http, "feedback")).length, 1);
  const second = await body(await h.http.sync());
  assert.equal(second.data.status, "succeeded");
  const calls = h.calls.filter((call) => call.input?.stream === "mentions");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].input.pageToken, "opaque+/page2");
  assert.deepEqual(calls[2].input.lowerBound, { kind: "snowflake", value: "10" });
  assert.equal(checkpoint(h, "mentions").completedThrough.value, "9007199254740993");
  assert.deepEqual((await allPosts(h.http, "feedback")).map((p) => p.externalId), ["9007199254740993", "99"]);
  assert.deepEqual(await body(await h.http.read("job", "", second.data.jobId)), second);
  const before = h.store.snapshot(), count = h.calls.length;
  await assertStatistics(h.http);
  await body(await h.http.read("detail", "", "99"));
  assert.deepEqual(h.store.snapshot(), before);
  assert.equal(h.calls.length, count, "GET must not resume collection");
});

test("ST17 token reset discards incomplete high water; time overlap remains frozen across HTTP recovery", async () => {
  const steps = [ok([mention("90071992547409930")], "bad", "snowflake", "90071992547409930"),
    fail("page_token_invalid", 400), ok([mention("99")], "next", "snowflake", "99"),
    ok([mention("100")], null, "snowflake", "100")];
  const h = await harness({ roots: [], page: (input) =>
    input.stream === "mentions" ? steps.shift() : ok([], null, input.lowerBound.kind) });
  await h.store.transaction((tx) => tx.setCheckpoint(targetId, "mentions", complete("snowflake", "10")));
  assert.equal((await body(await h.http.sync())).data.status, "succeeded");
  assert.equal(checkpoint(h, "mentions").completedThrough.value, "100");
  const calls = h.calls.filter((call) => call.input?.stream === "mentions");
  assert.equal(calls[2].input.pageToken, null);
  assert.equal(calls[2].input.lowerBound.value, "10");
  assert.equal((await allPosts(h.http, "feedback")).length, 3, "rescan retains prior committed rows exactly once");
  await assertStatistics(h.http);

  const timeSteps = [ok([reply("110")], "time/page2", "time", "2026-11-01T12:10:00Z"),
    fail("permission_denied", 403), fail("page_token_invalid", 400),
    ok([reply("110")], null, "time", "2026-11-01T12:10:00Z")];
  const timed = await harness({ page: (input) => input.stream === "replies:100" ? timeSteps.shift()
    : ok([], null, input.lowerBound.kind) });
  await timed.store.transaction((tx) => tx.setCheckpoint(targetId, "replies:100", complete("time", "2026-11-01T12:00:00Z")));
  assert.equal((await body(await timed.http.sync())).data.status, "partial");
  const frozen = checkpoint(timed, "replies:100").openWindow.lowerBound;
  assert.equal(frozen.value, "2026-11-01T11:30:00.000Z");
  assert.equal((await body(await timed.http.sync())).data.status, "succeeded");
  const requests = timed.calls.filter((call) => call.input?.stream === "replies:100").map((call) => call.input);
  assert.deepEqual(requests.map((r) => r.pageToken), [null, "time/page2", "time/page2", null]);
  assert.ok(requests.every((r) => r.lowerBound.value === frozen.value));
  assert.equal(checkpoint(timed, "replies:100").openWindow, null);
  assert.equal((await body(await timed.http.read("detail", "", "100"))).data.collectedReplyCount, 1);
});

test("ST17 interrupted page transaction rolls back every mutation and successor replay reaches HTTP once", async () => {
  const h = await harness({ page: (input) => ok(input.stream === "replies:100" ? [reply("110", "109")] : [],
    null, input.lowerBound.kind) });
  const original = h.lease.withLease.bind(h.lease);
  let armed = true, staged;
  h.lease.withLease = (token, deadline, callback, ...rest) => original(token, deadline, async (tx) => {
    const result = await callback(tx);
    if (armed && tx.repositories.snapshot().posts.some((p) => p.externalId === "110")) {
      armed = false;
      staged = tx.repositories.snapshot();
      throw Error("ST17_interrupt_before_commit");
    }
    return result;
  }, ...rest);
  const interrupted = await h.app.runSync();
  assert.ok(staged, "fault must occur after all page writes, not before entering transaction");
  assert.ok(staged.edges.some((e) => e.edge.fromExternalId === "110"));
  assert.ok(staged.scopes.some((e) => e.fromExternalId === "110"));
  assert.ok(staged.metadata.ancestorLookups.some(([, row]) => row.missingExternalId === "109"));
  assert.equal(staged.checkpoints.find(([key]) => key === metadataKey(targetId, "replies:100"))[1].status, "complete");
  assert.equal(interrupted.job.status, "partial");
  const after = h.store.snapshot();
  assert.equal(after.posts.some((p) => p.externalId === "110"), false);
  assert.equal(after.edges.length, 0); assert.equal(after.scopes.length, 0);
  assert.equal(after.metadata.ancestorLookups.length, 0);
  assert.notEqual(checkpoint(h, "replies:100").status, "complete");
  assert.equal((await body(await h.http.read("detail", "", "100"))).data.thread.length, 0);
  h.adapter.lookupPosts = async (ids) => ({ ok: true, value: ids.map((id) => reply(id)) });
  const replay = await body(await h.http.sync());
  assert.equal(replay.data.status, "succeeded");
  const detail = await body(await h.http.read("detail", "", "100"));
  assert.equal(detail.data.thread.filter((p) => p.externalId === "110").length, 1);
  assert.equal(detail.data.thread.find((p) => p.externalId === "110").attribution, "in_focal");
  assert.equal(replay.coverage.openAncestorLookupCount, 0);
  await assertStatistics(h.http);
});

test("ST17 stale epoch cannot publish a held page or overwrite successor HTTP job state", async () => {
  const entered = deferred(), held = deferred();
  const h = await harness({ page: async (input) => {
    if (input.stream !== "replies:100") return ok([], null, input.lowerBound.kind);
    entered.resolve(); await held.promise;
    return ok([reply("110")], null, "time");
  } });
  const running = h.http.sync();
  await entered.promise;
  const busy = await body(await h.http.sync(), 409);
  assert.equal(busy.error.code, "active_lease");
  const old = busy.jobId;
  assert.equal((await body(await h.http.read("job", "", old))).data.status, "running");
  h.clocks.advance(h.config.maxRuntimeMs + h.config.leaseGraceMs + 1);
  const next = await h.lease.beginJob(h.config, "demo");
  const before = h.store.snapshot();
  held.resolve();
  const stale = await body(await running, 503);
  assert.ok(["lease_lost", "deadline_exceeded"].includes(stale.error.code));
  assert.equal((await body(await h.http.read("job", "", old))).data.status, "interrupted");
  assert.equal(h.app.readJob(next.token.jobId).status, "running");
  assert.deepEqual(h.store.snapshot(), before);
  assert.equal((await allPosts(h.http)).some((p) => p.externalId === "110"), false);
});

test("ST17 reserved lanes and lookup ID caps stay visible as HTTP debt then resume in a new runner", async () => {
  const sources = Array.from({ length: 21 }, (_, i) => reply(String(1000 + i), String(2000 + i)));
  const h = await harness({
    config: { maxLookupIdsPerRoot: 100 },
    page: (input) => ok(input.stream === "replies:100" ? sources : [], null, input.lowerBound.kind),
    lookup: (ids) => ({ ok: true, value: ids.map((id) => reply(id)) }),
  });
  const first = await body(await h.http.sync());
  assert.equal(first.data.status, "partial");
  assert.equal(first.coverage.openAncestorLookupCount, 1);
  assert.ok(first.coverage.errors.some((e) => e.code === "ancestor_lookup_capped"));
  const lookups = h.calls.filter((call) => call.kind === "lookup");
  assert.equal(new Set(lookups.flatMap((call) => call.ids)).size, 20);
  assert.ok(lookups.every((call) => call.context.lane === "revisit"));
  assert.equal((await allPosts(h.http)).filter((p) => p.attribution === "pending_ancestor").length, 1);
  const second = await body(await h.http.sync());
  assert.equal(second.data.status, "succeeded");
  assert.equal(second.coverage.openAncestorLookupCount, 0);
  assert.equal((await allPosts(h.http)).filter((p) => p.attribution === "pending_ancestor").length, 0);
  await assertStatistics(h.http);

  let capped;
  capped = await harness({ config: { maxHttpAttempts: 6 }, page: (input) =>
    input.stream === "authored_timeline" ? ok([], "never-terminal") : ok([], null, input.lowerBound.kind) });
  const limited = await body(await capped.http.sync());
  assert.equal(limited.data.status, "partial");
  assert.equal(capped.calls.filter((c) => c.context.lane === "discovery").length, 3);
  assert.ok(capped.calls.some((c) => c.context.lane === "revisit"));
  assert.ok(capped.calls.length <= 6);
  assert.ok(limited.coverage.streams.some((s) => s.truncated));
});

test("ST17 failed-first analysis rotates and successful analysis commits before HTTP while debt remains honest", async () => {
  let h, shouldFail = true;
  h = await harness({ config: { maxAnalyses: 1 }, compute: (text, options) => {
    if (shouldFail && text.includes("fail-first")) { h.clocks.advance(21); throw Error("synthetic_compute_failure"); }
    return analyze(text, options);
  }, page: (input) => {
    if (shouldFail) {
      assert.ok(h.store.snapshot().analyses.some((a) => a.postExternalId === "111"));
      assert.equal(h.store.snapshot().analyses.some((a) => a.postExternalId === "110"), false);
    }
    return ok([], null, input.lowerBound.kind);
  } });
  await seedReply(h, reply("110", "100", { text: "fail-first synthetic" }));
  await seedReply(h, reply("111", "100", { text: "Excellent synthetic cloud security" }));
  const original = h.store.snapshot().storedPosts.find((p) => p.value.externalId === "110");
  const first = await body(await h.http.sync());
  assert.equal(first.data.status, "partial");
  assert.equal(first.coverage.analysisBacklogCount, 2);
  assert.ok(first.coverage.errors.some((e) => e.code === "invalid_analysis"));
  const attempts = h.store.snapshot().metadata.analysisAttempts.map(([, a]) => a);
  assert.ok(attempts.some((a) => a.postExternalId === "110" && a.errorCode));
  const stats = await assertStatistics(h.http);
  assert.equal(stats.overview.data.unscoredCounts.missing, 1);
  shouldFail = false;
  for (let i = 0; i < 2; i++) await body(await h.http.sync());
  const saved = h.store.snapshot().storedPosts.find((p) => p.value.externalId === "110");
  assert.equal(saved.id, original.id); assert.equal(saved.textHash, original.textHash);
  assert.ok(h.store.snapshot().analyses.some((a) => a.postExternalId === "110"));
  assert.equal((await body(await h.http.read("overview"))).coverage.analysisBacklogCount, 0);
});

test("ST17 unknown to other or target and sparse replay preserve shared Feed Overview Detail identity without reanalysis", async () => {
  for (const author of ["2", "1"]) {
    const unknown = reply("160", "100", { authorExternalId: null, authorHandle: null,
      text: "Excellent synthetic Azure AI", references: [
        { type: "replied_to", externalId: "100" }, { type: "quoted", externalId: "100" },
      ] });
    let observed = unknown;
    const h = await harness({ page: (input) =>
      ok(input.stream === "replies:100" ? [observed] : [], null, input.lowerBound.kind) });
    await seedReply(h, unknown, true);
    await body(await h.http.sync());
    const before = await assertStatistics(h.http);
    assert.equal(before.u.length, 1); assert.equal(before.c.length, 0);
    assert.deepEqual(before.overview.data.themeCounts, {});
    assert.equal((await allPosts(h.http)).filter((p) => p.externalId === "160").length, 1);
    const analysis = h.store.snapshot().analyses.find((a) => a.postExternalId === "160");
    const stored = h.store.snapshot().storedPosts.find((p) => p.value.externalId === "160");
    assert.ok(analysis);
    observed = { ...unknown, authorExternalId: author, authorHandle: author === "1" ? "satyanadella" : "reader" };
    h.clocks.advance(12 * 3_600_000);
    await body(await h.http.sync());
    const expected = author === "1" ? "target" : "other";
    const enriched = await assertStatistics(h.http);
    assert.equal(enriched.u.length, 0);
    assert.equal(enriched.c.length, author === "1" ? 0 : 1);
    const detail = await body(await h.http.read("detail", "", "100"));
    assert.equal(detail.data.unknownIdentityCount, 0);
    const item = detail.data.thread.find((p) => p.externalId === "160");
    assert.equal(item.authorIdentity, expected);
    assert.ok(item.relations.includes("mention") && item.relations.includes("reply") && item.relations.includes("quote"));
    assert.equal(item.relations.includes("authored"), author === "1");
    observed = { ...unknown, text: null, availability: "unknown", references: [] };
    for (let i = 0; i < 2; i++) { h.clocks.advance(48 * 3_600_000); await body(await h.http.sync()); }
    assert.deepEqual(h.store.snapshot().analyses.find((a) => a.postExternalId === "160"), analysis);
    assert.equal(h.store.snapshot().storedPosts.find((p) => p.value.externalId === "160").textHash, stored.textHash);
    const final = (await allPosts(h.http)).filter((p) => p.externalId === "160");
    assert.equal(final.length, 1); assert.equal(final[0].id, stored.id); assert.equal(final[0].authorIdentity, expected);
  }
});

test("ST17 lifecycle-only side-branch observation clears body through runner and HTTP without creating focal membership", async () => {
  const side = reply("250", "200", { text: "Synthetic side-branch body" });
  let observed = { ...side, text: null, availability: "unavailable" };
  const h = await harness({ roots: ["100", "200"], page: (input) => ok(input.stream === "replies:100"
    ? [observed, reply("999", "200", { text: null, availability: "unavailable" })] : [], null, input.lowerBound.kind) });
  await h.store.transaction((tx) => {
    tx.upsertPost(side); tx.upsertPost(reply("260", "200", { text: "Synthetic unobserved deletion remains unknown" }));
    tx.upsertEdge({ fromExternalId: "250", toExternalId: "200", type: "replied_to" });
    tx.upsertScope({ targetId, rootExternalId: "200", fromExternalId: "250", toExternalId: "200",
      type: "replied_to", attribution: "in_focal", depth: 1 });
    tx.upsertTargetLink({ targetId, postExternalId: "250", relations: ["mention"], discoveredVia: "mentions" });
  });
  const relations = h.store.snapshot().scopes;
  await body(await h.http.sync());
  assert.deepEqual(h.store.snapshot().scopes, relations);
  assert.equal(h.store.snapshot().posts.some((p) => p.externalId === "999"), false);
  assert.equal((await body(await h.http.read("detail", "", "100"))).data.thread.length, 0);
  const other = await body(await h.http.read("detail", "", "200"));
  assert.equal(other.data.thread[0].text, null);
  assert.equal(other.data.thread[0].availability, "unavailable");
  assert.equal(h.store.snapshot().metadata.contentEvents.length, 1);
  const retainedAnalysis = h.store.snapshot().analyses.find((a) => a.postExternalId === "250");
  assert.ok(retainedAnalysis, "no invented derived-analysis retention policy");
  observed = side;
  h.clocks.advance(12 * 3_600_000);
  await body(await h.http.sync());
  assert.equal((await allPosts(h.http, "withheld"))[0].text, null);
  assert.deepEqual(h.store.snapshot().analyses.find((a) => a.postExternalId === "250"), retainedAnalysis);
  assert.equal(h.store.snapshot().posts.find((p) => p.externalId === "260").availability, "available");
  await assertStatistics(h.http);
});

test("ST17 real fixture X adapter and backlog cap feed bounded HTTP statistics with no network fallback", async () => {
  const savedFetch = globalThis.fetch;
  globalThis.fetch = () => { throw Error("Demo must never issue an external HTTP request"); };
  try {
    const app = createDemoApplication({ scenario: "backlog", clocks: clocks() });
    await app.initialize();
    const h = http(app);
    const result = await body(await h.sync());
    assert.equal(result.data.status, "partial");
    assert.ok(result.coverage.analysisBacklogCount > 0);
    assert.equal(app.readJob(result.data.jobId).counts.analysesPersisted, 200);
    const stats = await assertStatistics(h);
    assert.ok(stats.c.length > 200); assert.equal(stats.u.length, 1);
    const all = await allPosts(h);
    const missing = all.filter((p) => p.availability === "available" && p.text !== null && !p.effectiveAnalysis);
    assert.equal(missing.length, result.coverage.analysisBacklogCount);
    assert.equal(stats.overview.data.unscoredCounts.missing,
      missing.filter((p) => stats.c.some((c) => c.id === p.id)).length);
    const before = app.readSnapshot();
    await body(await h.read("job", "", result.data.jobId));
    await body(await h.read("detail", "&pageSize=20", "100"));
    assert.deepEqual(app.readSnapshot(), before);
  } finally { globalThis.fetch = savedFetch; }
});

test("ST17 synthetic execution never supplies quality Live acceptance or publication evidence", () => {
  const { evaluateActivityGate, DEMO_SCOPE, DEMO_EVIDENCE } = load("access/index");
  const context = {
    ...DEMO_SCOPE, now: "2026-11-08T00:00:00.000Z", authenticated: true, subject: "synthetic-operator",
    accountId: "synthetic-account", databaseIdentity: "isolated-synthetic-database",
    tokenAvailable: false, sendEnabled: false, acceptedRunId: "synthetic-run",
    dataSnapshotId: "synthetic-snapshot", applicationVersion: "synthetic-version",
  };
  assert.equal(DEMO_EVIDENCE.some((e) => e.permission === "quality_evaluation"), false);
  const acceptance = evaluateActivityGate("live_acceptance", context, DEMO_EVIDENCE);
  assert.equal(acceptance.allowed, false);
  assert.ok(acceptance.missing.includes("quality_evaluation"));
  for (const activity of ["x_http", "live_sync", "publication"]) {
    assert.equal(evaluateActivityGate(activity, context, DEMO_EVIDENCE).allowed, false);
  }
});
