import assert from "node:assert/strict";
import { load } from "./compiled.mjs";
import { clock, post } from "../../src/lib/sync/testing/fixtures.mjs";
import { syntheticAdminCookie, syntheticAdminEnvironment } from "../http/admin-fixture.mjs";

export const { DemoSyncRunner, demoCoverage } = load("sync/job");
export const { createDemoApplication } = load("runtime/application");
export const { createSyntheticFixture, DEMO_TARGET_ID: targetId } = load("runtime/fixtures");
export const { createDemoStore, metadataKey } = load("store/index");
export const { DemoLeaseStore } = load("sync/lease");
export const { createDemoSyncConfig } = load("sync/demo-config");
export const { createXAdapter } = load("platforms/x/adapter");
export const queries = load("queries/index");
export const { createHttpHandlers } = load("http/handlers");
export const { analyze } = load("analyze/analyzer");
export const streams = load("collection/streams");
export const pages = load("collection/page-commit");
export const lifecycle = load("collection/content-lifecycle");
export const revisit = load("collection/revisit");
export { post };
export function clocks() {
  const c = clock();
  c.wallJump(Date.parse("2026-11-08T00:00:00Z") - c.wallNow());
  return c;
}
export const rootPost = (id = "100") => post({
  externalId: id, authorExternalId: "1", authorHandle: "satyanadella", conversationId: id,
});
export const reply = (id, parent = "100", extra = {}) => post({
  externalId: id, authorExternalId: "2", conversationId: "100",
  references: [{ type: "replied_to", externalId: parent }], ...extra,
});
export const ok = (posts = [], nextToken = null, kind = "snowflake", boundary = null) => ({
  ok: true, value: { posts, nextToken, candidateBoundary: { kind, value: boundary } },
});
export const fail = (code, httpStatus = null) => ({ ok: false, error: { code, httpStatus, retryAfter: null } });

export async function harness({ roots = ["100"], page, lookup, compute, config: overrides = {} } = {}) {
  const c = clocks(), store = createDemoStore(), config = createDemoSyncConfig(overrides);
  const lease = new DemoLeaseStore(store, { transactionTimeoutMs: 2000, clocks: c });
  await store.transaction((tx) => {
    tx.addTarget({ id: targetId, externalId: "1", handle: "satyanadella" });
    for (const id of roots) {
      tx.upsertPost(rootPost(id));
      tx.upsertTargetLink({ targetId, postExternalId: id, relations: ["authored"], discoveredVia: "timeline" });
      tx.metadataSet("revisitRoots", metadataKey(targetId, id), {
        targetId, rootExternalId: id, status: "active", enrolledAt: c.iso(),
        expiresAt: new Date(c.wallNow() + revisit.REVISIT_TTL_MS).toISOString(), dueAt: c.iso(),
        emptyStreak: 0, lastVisitAt: null, lastEngagementAt: null, lastAttemptAt: null,
        lastAttemptSequence: "0", gapWarning: false,
      });
    }
  });
  const calls = [];
  const adapter = {
    async resolveTarget() { throw Error("already_resolved"); },
    async fetchPage(input, context) {
      calls.push({ kind: "page", input, context });
      return page ? page(input, context) : ok([], null, input.lowerBound.kind);
    },
    async lookupPosts(ids, context) {
      calls.push({ kind: "lookup", ids, context });
      if (!lookup) throw Error("unexpected_lookup");
      return lookup(ids, context);
    },
  };
  const options = { store, lease, config, adapter, clocks: c, analyze: compute };
  const app = {
    mode: "demo", scenario: "standard", initialize: async () => {},
    listTargets: () => store.snapshot().targets.map((target) => ({ ...target, displayName: "SYNTHETIC acceptance", enabled: true })),
    readJob: (id) => store.snapshot().metadata.jobs.find(([key]) => key === id)?.[1] ?? null,
    readSnapshot: () => {
      const snapshot = store.snapshot(), job = snapshot.metadata.jobs.at(-1)?.[1];
      return {
        mode: "demo", target: snapshot.targets[0], store: snapshot, analyses: snapshot.analyses,
        analyzerVersion: config.analyzerVersion,
        postIds: new Map(snapshot.storedPosts.map((row) => [row.value.externalId, row.id])),
        coverage: job?.coverage ?? demoCoverage(snapshot, targetId, config, c.iso(), job),
      };
    },
    runSync: (id = targetId, input) => new DemoSyncRunner(options).run(id, input),
  };
  return { store, lease, config, clocks: c, calls, adapter, options, app, http: http(app) };
}
export function http(app) {
  const handlers = createHttpHandlers({
    environment: { SATYA_PULSE_LOCAL_ISOLATION: "loopback-no-proxy-v1", ...syntheticAdminEnvironment },
    application: async () => app, log() {},
  });
  const origin = "http://127.0.0.1:3000";
  const request = (extra = "") => new Request(`${origin}/api/test?mode=demo&targetId=${targetId}${extra}`);
  return {
    read: (surface, extra = "", id) => handlers[surface](request(extra), id),
    sync: () => handlers.sync(new Request(`${origin}/api/sync`, {
      method: "POST", headers: { origin, "content-type": "application/json", cookie: syntheticAdminCookie() },
      body: JSON.stringify({ mode: "demo", targetId }),
    })),
  };
}
export async function body(response, status = 200) {
  assert.equal(response.status, status);
  const result = await response.json();
  assert.equal(result.mode, "demo");
  assert.equal(result.usedSampleData, true);
  return result;
}
export async function allPosts(h, filter = "all", extra = "") {
  const found = [];
  let cursor = null;
  const seen = new Set();
  do {
    const result = await body(await h.read("posts",
      `&filter=${filter}&pageSize=20${extra}${cursor ? `&cursor=${cursor}` : ""}`));
    assert.ok(result.data.posts.length <= 20);
    found.push(...result.data.posts);
    cursor = result.nextCursor;
    if (cursor) { assert.equal(seen.has(cursor), false); seen.add(cursor); }
  } while (cursor);
  assert.equal(new Set(found.map((p) => p.id)).size, found.length);
  return found;
}
export async function assertStatistics(h) {
  const overview = await body(await h.read("overview"));
  const c = await allPosts(h, "feedback"), u = await allPosts(h, "unknown_identity");
  const data = overview.data;
  assert.equal(c.length, data.feedbackCount);
  assert.equal(u.length, data.unknownIdentityCount);
  assert.ok(c.every((p) => p.authorIdentity === "other"));
  assert.ok(u.every((p) => p.authorIdentity === "unknown" && !c.some((q) => p.id === q.id)));
  assert.equal([...Object.values(data.sentimentCounts), ...Object.values(data.unscoredCounts)]
    .reduce((a, b) => a + b, 0), c.length);
  const days = new Map(), themes = {};
  for (const p of c) {
    if (p.postedAt) {
      const day = new Date(p.postedAt).toISOString().slice(0, 10);
      days.set(day, (days.get(day) ?? 0) + 1);
    }
    const a = p.effectiveAnalysis;
    if (p.availability === "available" && a && ["ok", "low_confidence"].includes(a.validity)) {
      for (const theme of new Set(a.themes)) themes[theme] = (themes[theme] ?? 0) + 1;
    }
  }
  assert.deepEqual(data.dailyFeedback, [...days].sort().map(([utcDay, count]) => ({ utcDay, count })));
  assert.equal(data.feedbackWithoutTimestampCount, c.filter((p) => p.postedAt === null).length);
  assert.deepEqual(data.themeCounts, themes);
  return { c, u, overview };
}
