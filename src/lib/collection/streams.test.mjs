import assert from "node:assert/strict";
import test from "node:test";
import { pages, streams, metadataKey, createScriptedFixtureAdapter } from "./testing/compiled.mjs";
import { harness, post, targetId, ok, fail, coverage } from "./testing/fixtures.mjs";

const initial = { kind: "snowflake", value: "10" };
const window = () => streams.openStreamWindow(null, initial, "2026-01-01T00:00:00Z", 1800000);
const checkpoint = (h, stream = "mentions") =>
  h.store.snapshot().checkpoints.find(([key]) => key === metadataKey(targetId, stream))?.[1];
const roots = (h) => h.store.snapshot().metadata.revisitRoots.map(([, row]) => row);

test("A03 exact token/lower bound survives page-two failure and new job", async () => {
  const h = await harness([
    ok([post()], "opaque+/T2", "100"),
    fail("transport_error"), fail("transport_error"), fail("transport_error"),
  ]);
  assert.equal((await h.collect()).reason, "transport_error");
  assert.equal(checkpoint(h).completedThrough.value, "10");
  assert.equal(checkpoint(h).openWindow.pageToken, "opaque+/T2");
  await h.lease.finishJob(h.token, "partial", coverage);
  await h.begin();
  h.steps.push(ok([post({ externalId: "90" })], null, "90"));
  assert.equal((await h.collect()).reason, null);
  assert.equal(h.calls.at(-1).request.pageToken, "opaque+/T2");
  assert.equal(h.calls.at(-1).request.lowerBound.value, "10");
  assert.equal(checkpoint(h).completedThrough.value, "100");
  assert.equal(h.store.posts.length, 2);
});

test("A04 BigInt boundary, invalid token resets candidate without leaking incomplete high water", async () => {
  const h = await harness([
    ok([post({ externalId: "90071992547409930" })], "bad", "90071992547409930"),
    fail("page_token_invalid", 400), ok([post({ externalId: "99" })], "next", "99"),
    ok([post()], null, "100"),
  ]);
  assert.equal((await h.collect()).reason, null);
  assert.equal(checkpoint(h).completedThrough.value, "100");
  assert.equal(h.calls[2].request.pageToken, null);
  assert.equal(h.calls[2].request.lowerBound.value, "10");
  assert.equal(streams.maximumBoundary({ kind: "snowflake", value: "9007199254740993" },
    { kind: "snowflake", value: "9007199254740992" }).value, "9007199254740993");
});

test("A05 time overlap exactly once across resume, invalidation and manual generation", () => {
  let cp = streams.openStreamWindow(null, { kind: "time", value: "2026-01-01T12:00:00Z" },
    "2026-01-02T00:00:00Z", 1800000);
  const frozen = cp.openWindow.lowerBound;
  assert.equal(frozen.value, "2026-01-01T11:30:00.000Z");
  cp = streams.pageCheckpoint(cp, ok([], "T", "2026-01-02T00:00:00Z", "time").value, cp.updatedAt);
  assert.deepEqual(streams.openStreamWindow(cp, initial, cp.updatedAt, 1800000).openWindow.lowerBound, frozen);
  cp = streams.invalidTokenCheckpoint(cp, cp.updatedAt);
  cp = streams.pageCheckpoint(cp, ok([], "T2", null, "time").value, cp.updatedAt);
  cp = streams.invalidTokenCheckpoint(cp, cp.updatedAt);
  assert.deepEqual(streams.openStreamWindow(cp, initial, cp.updatedAt, 1800000, true).openWindow.lowerBound, frozen);
});

test("A06 empty terminal and smaller candidates never lower completed state", async () => {
  const h = await harness([ok([], null, "9")]);
  assert.equal((await h.collect()).checkpoint.completedThrough.value, "10");
  assert.equal(checkpoint(h).openWindow, null);
});

test("A07 rescan cannot reset durable per-job stream cap, even with recreated collector", async () => {
  const h = await harness([ok([], "T", "100"), fail("page_token_invalid", 400), ok([], "T2", "99")],
    { maxPagesPerStream: 3 });
  assert.equal((await h.collect()).reason, "truncated");
  assert.equal(checkpoint(h).status, "truncated");
  assert.equal(checkpoint(h).completedThrough.value, "10");
  const recreated = new streams.DemoStreamCollector({
    store: h.store, lease: h.lease, budget: h.budget, token: h.token, config: h.config,
    adapter: h.adapter, clocks: h.clocks, verifiedHostDeadline: null,
  });
  assert.equal((await recreated.collect({
    targetId, stream: "mentions", initialBoundary: initial, lane: "discovery",
  })).attempts, 0);
  assert.equal(h.calls.length, 3);
});

for (const status of [401, 403]) {
  test(`A08/A09 ${status} no retry, token and completion preserved`, async () => {
    const h = await harness([ok([], "T", "100"), fail("permission_denied", status)]);
    assert.equal((await h.collect()).reason, "permission_denied");
    assert.equal(h.calls.length, 2);
    assert.equal(checkpoint(h).openWindow.pageToken, "T");
    assert.equal(checkpoint(h).completedThrough.value, "10");
  });
}

test("A09 429 retries inside the lane deadline and keeps the page token", async () => {
  const h = await harness([
    ok([], "T", "100"), fail("rate_limited", 429), fail("rate_limited", 429), fail("rate_limited", 429),
  ]);
  const result = await h.collect();
  assert.equal(result.reason, "rate_limited");
  assert.equal(h.calls.length, 4);
  assert.equal(checkpoint(h).openWindow.pageToken, "T");
  assert.equal(checkpoint(h).completedThrough.value, "10");
  assert.equal(result.detail.httpStatus, 429);
});

test("A10 bounded fresh-permit 5xx retry, never a fourth attempt", async () => {
  const h = await harness([
    fail("transient_upstream", 500), fail("transient_upstream", 503), fail("transient_upstream", 500),
  ]);
  assert.equal((await h.collect()).reason, "transient_upstream");
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.calls[0].request, h.calls[1].request);
  assert.equal((await h.budget.snapshot(h.token)).discovery.remainingHttpAttempts, 97);
});

test("A10 one 5xx then success spends a single retry", async () => {
  const h = await harness([fail("transient_upstream", 500), ok()]);
  assert.equal((await h.collect()).reason, null);
  assert.equal(h.calls.length, 2);
});

test("A10 exhausted retry budget keeps open pass", async () => {
  const h = await harness([fail("transient_upstream", 500)], { maxHttpAttempts: 1 });
  assert.equal((await h.collect()).reason, "truncated");
  assert.equal(h.calls.length, 1);
  assert.equal(checkpoint(h).completedThrough.value, "10");
});

test("A50 second invalidation stops; only later explicit manual job resets generation", async () => {
  const h = await harness([ok([], "T", "100"), fail("page_token_invalid", 400),
    ok([], "T2", "99"), fail("page_token_invalid", 400)]);
  assert.equal((await h.collect()).reason, "recovery_required");
  const before = checkpoint(h);
  assert.equal((await h.collect()).attempts, 0);
  assert.equal((await h.collect({ manualRecovery: true })).attempts, 0);
  await h.lease.finishJob(h.token, "partial", coverage);
  await h.begin();
  h.steps.push(ok([], "T3", "50"), fail("page_token_invalid", 400),
    ok([], "T4", "40"), fail("page_token_invalid", 400));
  assert.equal((await h.collect({ manualRecovery: true })).reason, "recovery_required");
  assert.equal(checkpoint(h).openWindow.recoveryGeneration, before.openWindow.recoveryGeneration + 1);
  assert.deepEqual(checkpoint(h).openWindow.lowerBound, before.openWindow.lowerBound);
  assert.equal((await h.collect({ manualRecovery: true })).attempts, 0);
});

test("A35/A40/A51 full enrollment survives post-commit crash, replay preserves active membership", async () => {
  const h = await harness([
    ok([post()], "T", "100"), fail("transport_error"), fail("transport_error"), fail("transport_error"),
  ]);
  await h.collect();
  const root = roots(h)[0];
  assert.equal(Date.parse(root.expiresAt) - Date.parse(root.enrolledAt), 14 * 86400000);
  assert.equal(root.dueAt, root.enrolledAt);
  assert.equal(root.lastAttemptSequence, "0");
  const before = h.store.snapshot();
  const previous = checkpoint(h);
  const next = streams.pageCheckpoint(previous, ok([post({ externalId: "101" })], null, "101").value, h.clocks.iso());
  const plan = pages.buildPagePlan({
    target: before.targets[0], stream: "mentions", rootExternalId: null,
    page: ok([post({ externalId: "101" })], null, "101").value, snapshot: before,
    previous, next, limits: h.config,
  });
  await assert.rejects(h.lease.withLease(h.token, next.updatedAt.replace("00:00:00", "00:00:01"), async (tx) => {
    pages.commitDemoPage(tx, plan, previous, h.clocks.iso());
    throw new Error("crash_after_checkpoint");
  }), /crash_after_checkpoint/);
  assert.deepEqual(h.store.snapshot(), before);
  await h.lease.finishJob(h.token, "partial", coverage);
  h.clocks.advance(1000);
  await h.begin();
  h.steps.push(ok([post()], null, "100"));
  await h.collect();
  assert.deepEqual(roots(h)[0], root);
});

test("expired discovered membership reinitializes in atomic page, not on lookup", async () => {
  const h = await harness([ok([post()], null, "100")]);
  await h.collect();
  await h.lease.finishJob(h.token, "succeeded", coverage);
  h.clocks.advance(14 * 86400000);
  await h.begin();
  h.steps.push(ok([post()], null, "100"));
  await h.collect();
  assert.equal(roots(h)[0].enrolledAt, h.clocks.iso());
});

test("A39 retained-only quotes, global edges/scopes, and stale same-window plans", async () => {
  const h = await harness([ok([post()], null, "100")]);
  await h.collect();
  h.steps.push(ok([post({ externalId: "200", references: [{ type: "quoted", externalId: "100" }] }),
    post({ externalId: "300", references: [{ type: "quoted", externalId: "999" }] })], null, "300"));
  assert.equal((await h.collect({ stream: "quotes:100", initialBoundary: { kind: "snowflake", value: null } })).reason, null);
  assert.deepEqual(h.store.posts.map((p) => p.externalId), ["100", "200"]);
  assert.equal(h.store.snapshot().scopes.length, 1);
  const before = h.store.snapshot();
  const old = window();
  const result = await h.lease.withLease(h.token, "2026-01-01T00:00:01Z", async (tx) =>
    pages.commitDemoPage(tx, pages.emptyPagePlan(targetId, "mentions", old, old), old, h.clocks.iso()));
  assert.equal(result.value, "stale");
  assert.deepEqual(h.store.snapshot(), before);
});

test("A41/A51 reply planner uses ST07, persists pending work, never inline lookup or deletes another scope", async () => {
  const h = await harness([ok([post({ conversationId: "1" })], null, "100")]);
  await h.collect();
  const sibling = post({ externalId: "300", conversationId: "1", references: [{ type: "replied_to", externalId: "1" }] });
  await h.store.transaction((tx) => {
    tx.upsertPost(sibling);
    tx.upsertScope({ fromExternalId: "300", toExternalId: "1", type: "replied_to", targetId,
      rootExternalId: "1", attribution: "in_focal", depth: 1 });
  });
  h.steps.push(ok([
    post({ externalId: "200", conversationId: "1", references: [{ type: "replied_to", externalId: "150" }] }),
    sibling, post({ externalId: "1", conversationId: "1" }),
  ], null, "2026-01-01T00:00:00Z", "time"));
  assert.equal((await h.collect({
    stream: "replies:100", initialBoundary: { kind: "time", value: null },
  })).reason, null);
  assert.equal(h.store.posts.some((p) => p.externalId === "1"), false);
  assert.equal(h.store.snapshot().scopes.some((s) => s.rootExternalId === "1"), true);
  const work = h.store.snapshot().metadata.ancestorLookups[0][1];
  assert.equal(work.missingExternalId, "150");
  assert.equal(work.state, "open");
  assert.equal(work.createdAt, h.clocks.iso());
});

test("ST06 scripted fixture adapter runs through complete Demo page consumer", async () => {
  const h = await harness();
  const fixture = createScriptedFixtureAdapter({
    mode: "demo", endpointRequestCapMs: 1000,
    clock: { now: h.clocks.wallNow, monotonicNow: h.clocks.monotonicNow,
      schedule: (callback, ms) => { const timer = setTimeout(callback, ms); return () => clearTimeout(timer); } },
    steps: [{ expect: { path: "/2/users/500/mentions" }, outcome: { type: "response",
      response: { httpStatus: 200, retryAfterHeader: null, body: {
        data: [{ id: "100", text: "Synthetic fixture", created_at: "2026-01-01T00:00:00Z" }], meta: {},
      } } } }],
  });
  h.adapter.fetchPage = fixture.adapter.fetchPage.bind(fixture.adapter);
  assert.equal((await h.collect()).reason, null);
  fixture.script.assertDone();
  assert.equal(roots(h).length, 1);
});

test("A38 late response after monotonic cap cannot advance or enroll", async () => {
  const h = await harness();
  h.steps.push(() => {
    h.clocks.advance(h.config.t11.requestCapMs.fetchPage + 1);
    return ok([post()], null, "100");
  });
  assert.equal((await h.collect()).reason, "request_timeout");
  assert.equal(checkpoint(h).completedThrough.value, "10");
  assert.equal(h.store.posts.length, 0);
  assert.equal(roots(h).length, 0);
});

test("A37 owner reclaimed while response is in flight cannot commit any page work", async () => {
  const h = await harness();
  h.steps.push(async () => {
    h.clocks.advance(h.config.maxRuntimeMs + h.config.leaseGraceMs + 1);
    await h.lease.beginJob(h.config, "demo");
    return ok([post()], null, "100");
  });
  assert.notEqual((await h.collect()).reason, null);
  assert.equal(checkpoint(h).completedThrough.value, "10");
  assert.equal(h.store.posts.length, 0);
});

test("A39 quote rollback and successful replay preserve one post/edge/scope/checkpoint", async () => {
  const h = await harness([ok([post()], null, "100")]);
  await h.collect();
  const previous = streams.openStreamWindow(null, { kind: "snowflake", value: null }, h.clocks.iso(), 1800000);
  const response = ok([post({
    externalId: "200", references: [{ type: "quoted", externalId: "100" }],
  })], null, "200").value;
  const built = pages.buildPagePlan({
    target: h.store.snapshot().targets[0], stream: "quotes:100", rootExternalId: "100",
    page: response, snapshot: h.store.snapshot(), previous,
    next: streams.pageCheckpoint(previous, response, h.clocks.iso()), limits: h.config,
  });
  const plan = { ...built, expectedCheckpoint: pages.checkpointExpectation(targetId, "quotes:100", null) };
  const before = h.store.snapshot();
  await assert.rejects(h.lease.withLease(h.token, "2026-01-01T00:00:01Z", async (tx) => {
    pages.commitDemoPage(tx, plan, null, h.clocks.iso());
    throw new Error("quote_crash");
  }), /quote_crash/);
  assert.deepEqual(h.store.snapshot(), before);
  await h.lease.withLease(h.token, "2026-01-01T00:00:01Z",
    async (tx) => pages.commitDemoPage(tx, plan, null, h.clocks.iso()));
  assert.equal(h.store.snapshot().scopes.length, 1);
  assert.equal(h.store.snapshot().edges.length, 1);
  assert.equal(checkpoint(h, "quotes:100").status, "complete");
});

test("sparse discovery retains validated authored identity using ST07", async () => {
  const h = await harness([ok([post({ authorExternalId: "500" })], null, "100")]);
  await h.collect({ stream: "authored_timeline" });
  h.steps.push(ok([post({ text: "Synthetic updated text", authorExternalId: null })], null, "100"));
  await h.collect({ stream: "authored_timeline" });
  assert.equal(h.store.posts[0].text, "Synthetic updated text");
  assert.equal(h.store.posts[0].authorExternalId, "500");
  assert.deepEqual(h.store.snapshot().links[0].relations, ["authored"]);
});

test("Demo consumer refuses Live mode without invoking adapter", async () => {
  const h = await harness();
  assert.throws(() => new streams.DemoStreamCollector({
    store: h.store, lease: h.lease, budget: h.budget, token: h.token,
    config: { ...h.config, mode: "live" }, adapter: h.adapter,
    clocks: h.clocks, verifiedHostDeadline: null,
  }), /live_unavailable/);
  assert.equal(h.calls.length, 0);
});

test("same-window Demo CAS rejects an older token before any metadata mutation", async () => {
  const h = await harness([
    ok([post()], "T", "100"), fail("transport_error"), fail("transport_error"), fail("transport_error"),
  ]);
  await h.collect();
  const previous = checkpoint(h);
  const stale = { ...previous, openWindow: { ...previous.openWindow, pageToken: "old" } };
  const before = h.store.snapshot();
  const plan = {
    ...pages.emptyPagePlan(targetId, "mentions", stale, { ...previous, status: "complete", openWindow: null }),
    rootEnrollments: [{ targetId, rootExternalId: "999" }],
  };
  const result = await h.lease.withLease(h.token, "2026-01-01T00:00:01Z",
    async (tx) => pages.commitDemoPage(tx, plan, stale, h.clocks.iso()));
  assert.equal(result.value, "stale");
  assert.deepEqual(h.store.snapshot(), before);
});

test("excluded pure repost does not become a root but source boundary completes", async () => {
  const h = await harness([ok([post({ references: [{ type: "retweeted", externalId: "50" }] })], null, "100")]);
  assert.equal((await h.collect()).reason, null);
  assert.equal(checkpoint(h).completedThrough.value, "100");
  assert.equal(h.store.posts.length, 0);
  assert.equal(roots(h).length, 0);
});

test("review: sparse quote updates use preserved reference and restore missing scope", async () => {
  const h = await harness([ok([post()], null, "100")]);
  await h.collect();
  await h.store.enrichPost(post({ externalId: "200", references: [{ type: "quoted", externalId: "100" }] }));
  h.steps.push(ok([post({ externalId: "200", text: "Synthetic refreshed quote", references: [] })], null, "200"));
  assert.equal((await h.collect({ stream: "quotes:100", initialBoundary: { kind: "snowflake", value: null } })).reason, null);
  assert.equal(h.store.posts.find((p) => p.externalId === "200").text, "Synthetic refreshed quote");
  assert.equal(h.store.snapshot().scopes.find((s) => s.fromExternalId === "200").attribution, "in_focal");
});

for (const kind of ["quote-only", "reply-only", "other-target"]) {
  test(`review: ${kind} root cannot admit reply HTTP or create a checkpoint`, async () => {
    const h = await harness();
    await h.store.transaction((tx) => {
      tx.upsertPost(post({ externalId: "100", conversationId: "1",
        references: kind === "quote-only" ? [{ type: "quoted", externalId: "1" }] :
          [{ type: "replied_to", externalId: "1" }] }));
      if (kind === "other-target") {
        tx.addTarget({ id: "00000000-0000-4000-8000-000000000002", externalId: "600", handle: "other" });
        tx.upsertTargetLink({ targetId: "00000000-0000-4000-8000-000000000002", postExternalId: "100",
          relations: ["mention"], discoveredVia: "mentions" });
      }
    });
    const before = h.store.snapshot();
    assert.equal((await h.collect({ stream: "replies:100", initialBoundary: { kind: "time", value: null } })).reason, "invalid_input");
    assert.equal(h.calls.length, 0);
    assert.deepEqual(h.store.snapshot(), before);
  });
}

test("a deleted quote root closes without another request", async () => {
  const h = await harness([ok([post({ externalId: "100", authorExternalId: "500" })], null, "100")]);
  await h.collect({ stream: "authored_timeline" });
  const saved = h.store.posts.find((item) => item.externalId === "100");
  await h.store.transaction((tx) => tx.upsertPost({ ...saved, availability: "deleted", text: null }));
  const before = h.calls.length;
  const result = await h.collect({ stream: "quotes:100", initialBoundary: { kind: "snowflake", value: null } });
  assert.equal(result.reason, null);
  assert.equal(result.attempts, 0);
  assert.equal(h.calls.length, before);
  assert.equal(checkpoint(h, "quotes:100").status, "complete");
  assert.equal((await h.collect({ stream: "quotes:100", initialBoundary: { kind: "snowflake", value: null } })).attempts, 0);
  assert.equal(h.calls.length, before);
});

test("a usable page with partial errors stays successful and keeps the warning", async () => {
  const page = ok([post()], null, "100");
  page.value.partialErrors = [{ httpStatus: 200, errorTitle: "Not Found Error", parameters: ["ids"] }];
  const h = await harness([page]);
  const result = await h.collect();
  assert.equal(result.reason, null);
  assert.equal(result.checkpoint.status, "complete");
  assert.equal(result.warnings[0].errorTitle, "Not Found Error");
  assert.equal(h.store.posts.length, 1);
});
