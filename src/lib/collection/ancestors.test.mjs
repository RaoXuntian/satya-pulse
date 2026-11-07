import assert from "node:assert/strict";
import test from "node:test";
import { ancestors, lifecycle, pages, metadataKey } from "./testing/compiled.mjs";
import { harness, post, targetId, ok, fail, coverage } from "./testing/fixtures.mjs";

const parent = (id, to, extra = {}) => post({
  externalId: id, conversationId: "1",
  references: to === null ? [] : [{ type: "replied_to", externalId: to }], ...extra,
});
const row = (h, id = "150", root = "100") => h.store.snapshot().metadata.ancestorLookups
  .find(([key]) => key === metadataKey(targetId, root, id))?.[1];
const fence = (h, operation) => h.lease.withLease(h.token,
  new Date(h.clocks.wallNow() + 2000).toISOString(), operation);

async function setup() {
  const h = await harness([ok([parent("100", "1")], null, "100")]);
  await h.collect();
  await fence(h, async ({ repositories: tx }) => {
    tx.upsertPost(parent("200", "150"));
    tx.upsertScope({ targetId, rootExternalId: "100", fromExternalId: "200", toExternalId: "150",
      type: "replied_to", attribution: "pending_ancestor", depth: null });
    tx.metadataSet("ancestorLookups", metadataKey(targetId, "100", "150"),
      pages.newLookup({ targetId, rootExternalId: "100", missingExternalId: "150" }, h.clocks.iso()));
  });
  return h;
}
async function revisits(h) {
  await h.lease.finishJob(h.token, "partial", coverage);
  await h.begin(1);
  h.budget.finishDiscovery();
  return new ancestors.DemoAncestorCollector({
    store: h.store, lease: h.lease, budget: h.budget, token: h.token, adapter: h.adapter,
    config: h.config, clocks: h.clocks, verifiedHostDeadline: null,
  });
}
const apply = (h, posts, ids = ["150"]) => fence(h, async (tx) =>
  ancestors.applyDemoLookupContinuation(tx, targetId, "100", ids, posts, h.clocks.iso(), h.config));

test("A17 parent fills endpoints and reclassifies only current target/root", async () => {
  const h = await setup();
  await fence(h, async ({ repositories: tx }) => {
    tx.upsertScope({ targetId, rootExternalId: "999", fromExternalId: "200", toExternalId: "150",
      type: "replied_to", attribution: "pending_ancestor", depth: null });
    const otherTarget = "00000000-0000-4000-8000-000000000002";
    tx.addTarget({ id: otherTarget, externalId: "600", handle: "other" });
    tx.upsertScope({ targetId: otherTarget, rootExternalId: "100", fromExternalId: "200", toExternalId: "150",
      type: "replied_to", attribution: "pending_ancestor", depth: null });
  });
  assert.equal((await apply(h, [parent("150", "100")])).value, "continued");
  assert.equal(row(h).state, "resolved");
  const scope = h.store.snapshot().scopes.find((s) => s.rootExternalId === "100" && s.fromExternalId === "200");
  assert.equal(scope.attribution, "in_focal");
  assert.equal(scope.depth, 2);
  assert.equal(h.store.snapshot().scopes.find((s) => s.rootExternalId === "999").attribution, "pending_ancestor");
  assert.equal(h.store.snapshot().scopes.find((s) => s.targetId !== targetId).attribution, "pending_ancestor");
  assert.ok(h.store.snapshot().edges.find((e) => e.edge.fromExternalId === "200").toPostId);
  assert.equal((await apply(h, [parent("150", "100")])).value, "stale");
});

test("A17 proven side branch removes pending scope, not independent mention/global content/other root", async () => {
  const h = await setup();
  await fence(h, async ({ repositories: tx }) => {
    tx.upsertPost(parent("1", null));
    tx.upsertTargetLink({ targetId, postExternalId: "200", relations: ["mention"], discoveredVia: "mentions" });
    tx.upsertScope({ targetId, rootExternalId: "1", fromExternalId: "200", toExternalId: "150",
      type: "replied_to", attribution: "in_focal", depth: 2 });
  });
  await apply(h, [parent("150", "1")]);
  assert.equal(h.store.snapshot().scopes.some((s) => s.rootExternalId === "100"), false);
  assert.equal(h.store.snapshot().scopes.some((s) => s.rootExternalId === "1"), true);
  assert.equal(h.store.snapshot().links.find((l) => l.postExternalId === "200").relations.includes("mention"), true);
  assert.equal(h.store.posts.some((p) => p.externalId === "200"), true);
});

test("A53 continuation crash rolls parent/edges/scopes/next-task/current resolution back; replay succeeds", async () => {
  const h = await setup();
  const before = h.store.snapshot();
  await assert.rejects(fence(h, async (tx) => {
    ancestors.applyDemoLookupContinuation(tx, targetId, "100", ["150"], [parent("150", "125")], h.clocks.iso(), h.config);
    throw new Error("continuation_crash");
  }), /continuation_crash/);
  assert.deepEqual(h.store.snapshot(), before);
  await apply(h, [parent("150", "125")]);
  assert.equal(row(h).state, "resolved");
  assert.equal(row(h, "125").state, "open");
  await apply(h, [parent("125", "100")], ["125"]);
  const scope = h.store.snapshot().scopes.find((s) => s.fromExternalId === "200");
  assert.equal(scope.attribution, "in_focal");
  assert.equal(scope.depth, 3);
});

for (const response of [[], [parent("999", "100")], [parent("150", "100"), parent("999", "100")],
  [parent("150", "100"), parent("150", "100")]]) {
  test(`mismatched/missing/duplicate response leaves requested work open (${response.map((p) => p.externalId).join(",")})`, async () => {
    const h = await setup();
    const before = h.store.snapshot();
    assert.equal((await apply(h, response)).value, "unresolved");
    assert.equal(row(h).state, "open");
    assert.equal(row(h).lastErrorCode, "invalid_payload");
    assert.deepEqual(h.store.snapshot().posts, before.posts);
    assert.deepEqual(h.store.snapshot().scopes, before.scopes);
    assert.equal(h.store.snapshot().metadata.ancestorLookups.length, 1);
  });
}

for (const availability of ["unknown", "unavailable", "deleted"]) {
  test(`${availability} without parent evidence remains pending/open, never inferred ancestry`, async () => {
    const h = await setup();
    await apply(h, [parent("150", null, { availability, text: null })]);
    assert.equal(row(h).state, "open");
    assert.equal(h.store.snapshot().scopes[0].attribution, "pending_ancestor");
  });
}

test("unavailable parent with verified reference can resolve without inventing body", async () => {
  const h = await setup();
  await apply(h, [parent("150", "100", { availability: "unavailable", text: null })]);
  assert.equal(row(h).state, "resolved");
  assert.equal(h.store.snapshot().scopes.find((s) => s.fromExternalId === "200").attribution, "in_focal");
  assert.equal(h.store.posts.find((p) => p.externalId === "150").text, null);
});

test("A28 body/hash clear and audit are atomic; stale available/unknown cannot resurrect; analyses retained", async () => {
  const h = await setup();
  await h.store.enrichPost(parent("150", null));
  const hash = h.store.textHash("150");
  await fence(h, async ({ repositories: tx }) => tx.metadataSet("analyses", metadataKey("150", "test-v1"), {
    postExternalId: "150", textHash: hash, analyzerVersion: "test-v1", sentiment: "positive",
    validity: "ok", score: 1, language: "en", themes: [],
  }));
  const before = h.store.snapshot();
  await assert.rejects(fence(h, async (tx) => {
    lifecycle.applyDemoContent(tx, [parent("150", null, { availability: "unavailable", text: null })], h.clocks.iso());
    throw new Error("audit_crash");
  }), /audit_crash/);
  assert.deepEqual(h.store.snapshot(), before);
  await apply(h, [parent("150", null, { availability: "unavailable", text: null })]);
  await fence(h, async (tx) => {
    lifecycle.applyDemoContent(tx, [parent("150", null)], h.clocks.iso());
    lifecycle.applyDemoContent(tx, [parent("150", null, { availability: "unknown", text: null })], h.clocks.iso());
  });
  assert.equal(h.store.posts.find((p) => p.externalId === "150").text, null);
  assert.equal(h.store.textHash("150"), null);
  assert.equal(h.store.snapshot().analyses.length, 1);
  const events = h.store.snapshot().metadata.contentEvents;
  assert.equal(events.length, 1);
  assert.deepEqual(Object.keys(events[0][1]).sort(), ["availability", "jobId", "leaseEpoch", "observedAt", "postExternalId"]);
});

test("A59 no deletion scanner: never-refetched available row remains unchanged", async () => {
  const h = await setup();
  await h.store.enrichPost(parent("777", null));
  const before = h.store.posts.find((p) => p.externalId === "777");
  await apply(h, []);
  assert.deepEqual(h.store.posts.find((p) => p.externalId === "777"), before);
  assert.equal(h.store.snapshot().metadata.contentEvents.length, 0);
});

test("discovery cannot emit inline ancestor HTTP or spend protected revisit permits", async () => {
  const h = await setup();
  let calls = 0;
  h.adapter.lookupPosts = async () => { calls++; return { ok: true, value: [] }; };
  const collector = new ancestors.DemoAncestorCollector({
    store: h.store, lease: h.lease, budget: h.budget, token: h.token, config: h.config,
    adapter: h.adapter, clocks: h.clocks, verifiedHostDeadline: null,
  });
  assert.equal((await collector.visit(targetId, "100")).reason, "no_time");
  assert.equal(calls, 0);
  assert.equal(row(h).attemptCount, 0);
});

test("20 distinct-ID per-root cap includes next hops and survives recreated consumer", async () => {
  const h = await setup();
  const collector = await revisits(h);
  const ids = [];
  h.adapter.lookupPosts = async (requested, context) => {
    assert.equal(context.lane, "revisit");
    ids.push(...requested);
    return { ok: true, value: requested.map((id) => parent(id, String(BigInt(id) - 1n))) };
  };
  const result = await collector.visit(targetId, "100");
  assert.equal(result.reason, "ancestor_lookup_capped");
  assert.equal(result.requestedIds.length, 20);
  assert.equal(new Set(ids).size, 20);
  assert.equal(row(h, "130").state, "open");
  const next = new ancestors.DemoAncestorCollector({
    store: h.store, lease: h.lease, budget: h.budget, token: h.token, adapter: h.adapter,
    config: h.config, clocks: h.clocks, verifiedHostDeadline: null,
  });
  assert.equal((await next.visit(targetId, "100")).attempts, 0);
});

test("batch size cannot bypass distinct cap; ordering uses null-first attempt/time/BigInt", async () => {
  const h = await setup();
  await fence(h, async ({ repositories: tx }) => {
    for (let id = 1; id <= 25; id++) tx.metadataSet("ancestorLookups", metadataKey(targetId, "100", String(id)),
      pages.newLookup({ targetId, rootExternalId: "100", missingExternalId: String(id) }, h.clocks.iso()));
  });
  const collector = await revisits(h);
  const requested = [];
  h.adapter.lookupPosts = async (ids) => { requested.push(...ids); return { ok: true, value: [] }; };
  assert.equal((await collector.visit(targetId, "100")).reason, "ancestor_lookup_capped");
  assert.deepEqual(requested, Array.from({ length: 20 }, (_, i) => String(i + 1)));
  assert.equal(row(h, "1").attemptCount, 1);
  assert.equal(row(h, "1").state, "open");
  const ordered = ancestors.orderOpenLookups([
    { ...row(h, "1"), missingExternalId: "9007199254740993", lastAttemptAt: null },
    { ...row(h, "1"), missingExternalId: "9007199254740992", lastAttemptAt: null },
    row(h, "1"),
  ]);
  assert.deepEqual(ordered.map((r) => r.missingExternalId), ["9007199254740992", "9007199254740993", "1"]);
});

test("A52 stale epoch response writes no parent, resolves nothing and sends no next hop", async () => {
  const h = await setup();
  const collector = await revisits(h);
  let calls = 0;
  h.adapter.lookupPosts = async () => {
    calls++;
    await h.lease.finishJob(h.token, "partial", coverage);
    await h.lease.beginJob(h.config, "demo");
    return { ok: true, value: [parent("150", "125")] };
  };
  assert.equal((await collector.visit(targetId, "100")).reason, "lease_lost");
  assert.equal(calls, 1);
  assert.equal(row(h).state, "open");
  assert.equal(row(h, "125"), undefined);
  assert.equal(h.store.posts.some((p) => p.externalId === "150"), false);
});

test("expired lookup response cannot persist or send next hop", async () => {
  const h = await setup();
  const collector = await revisits(h);
  h.adapter.lookupPosts = async () => {
    h.clocks.advance(h.config.t11.requestCapMs.lookupPosts + 1);
    return { ok: true, value: [parent("150", "125")] };
  };
  assert.equal((await collector.visit(targetId, "100")).reason, "request_timeout");
  assert.equal(row(h).state, "open");
  assert.equal(row(h, "125"), undefined);
});

test("429 leaves durable open work and does not retry or infer unavailable", async () => {
  const h = await setup();
  const collector = await revisits(h);
  h.adapter.lookupPosts = async () => fail("rate_limited", 429);
  const result = await collector.visit(targetId, "100");
  assert.equal(result.attempts, 1);
  assert.equal(result.reason, "rate_limited");
  assert.equal(row(h).state, "open");
  assert.equal(row(h).lastErrorCode, "rate_limited");
  assert.equal(h.store.snapshot().metadata.contentEvents.length, 0);
});

test("partial matched batch resolves present parent but keeps absent requested ID open", async () => {
  const h = await setup();
  await fence(h, async ({ repositories: tx }) => tx.metadataSet("ancestorLookups", metadataKey(targetId, "100", "160"),
    pages.newLookup({ targetId, rootExternalId: "100", missingExternalId: "160" }, h.clocks.iso())));
  await apply(h, [parent("150", "100")], ["150", "160"]);
  assert.equal(row(h).state, "resolved");
  assert.equal(row(h, "160").state, "open");
  assert.equal(row(h, "160").lastErrorCode, "invalid_payload");
  assert.equal(h.store.posts.some((p) => p.externalId === "160"), false);
});

test("full known depth becomes beyond_depth, not unrelated; cycles remain pending", async () => {
  const h = await setup();
  await apply(h, [parent("150", "140")]);
  await apply(h, [parent("140", "130")], ["140"]);
  await apply(h, [parent("130", "100")], ["130"]);
  assert.equal(h.store.snapshot().scopes.find((s) => s.fromExternalId === "200").attribution, "beyond_depth");
  assert.equal(h.store.snapshot().scopes.find((s) => s.fromExternalId === "200").depth, 4);
  const cyclic = await setup();
  await apply(cyclic, [parent("150", "200")]);
  assert.equal(cyclic.store.snapshot().scopes.find((s) => s.fromExternalId === "200").attribution, "pending_ancestor");
  assert.equal(row(cyclic).state, "resolved");
});

test("discovery-page unavailable observation shares the lifecycle audit transaction", async () => {
  const h = await harness([ok([post()], null, "100")]);
  await h.collect();
  h.steps.push(ok([post({ availability: "unavailable", text: null })], null, "100"));
  await h.collect();
  assert.equal(h.store.posts[0].text, null);
  assert.equal(h.store.snapshot().metadata.contentEvents.length, 1);
  h.steps.push(ok([post()], null, "100"));
  await h.collect();
  assert.equal(h.store.posts[0].availability, "unavailable");
  assert.equal(h.store.posts[0].text, null);
  assert.equal(h.store.snapshot().metadata.contentEvents.length, 1);
});
