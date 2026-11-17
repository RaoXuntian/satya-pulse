import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { getEventListeners } from "node:events";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import dns from "node:dns";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, mock } from "node:test";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const buildRoot = path.join(repoRoot, ".test-build", `st06-${process.pid}`);
const emitRoot = path.join(buildRoot, "emit");
mkdirSync(buildRoot, { recursive: true });
after(() => rmSync(buildRoot, { recursive: true, force: true }));
writeFileSync(path.join(buildRoot, "tsconfig.json"), JSON.stringify({
  compilerOptions: {
    target: "ES2022", module: "commonjs", moduleResolution: "node",
    lib: ["ES2022", "DOM"], strict: true, skipLibCheck: true,
    rootDir: path.join(repoRoot, "src/lib"), outDir: emitRoot,
  },
  files: [
    "src/lib/platforms/x/adapter.ts",
    "src/lib/platforms/x/fixture-adapter.ts",
    "src/lib/platforms/x/scenarios.ts",
    "src/lib/contracts/identity.ts",
  ].map((file) => path.join(repoRoot, file)),
}));
execFileSync(process.execPath, [
  path.join(repoRoot, "node_modules/typescript/bin/tsc"),
  "--project", path.join(buildRoot, "tsconfig.json"),
], { cwd: repoRoot, stdio: "inherit" });

let networkAttempts = 0;
const deny = () => { networkAttempts++; throw new Error("ST06 network denied"); };
for (const [object, method] of [
  [globalThis, "fetch"], [http, "request"], [http, "get"], [https, "request"], [https, "get"],
  [http2, "connect"], [net, "connect"], [net, "createConnection"], [net.Socket.prototype, "connect"],
  [net.Server.prototype, "listen"], [tls, "connect"],
  [dgram.Socket.prototype, "send"], [dgram.Socket.prototype, "bind"], [dns, "lookup"], [dns, "resolve"],
  [dns.promises, "lookup"], [dns.promises, "resolve"],
]) mock.method(object, method, deny);
syncBuiltinESMExports();
const originalEnv = process.env;
let tokenReads = 0;
process.env = new Proxy(originalEnv, {
  get(target, key) {
    if (typeof key === "string" && /(?:TOKEN|SECRET|CREDENTIAL|API_KEY)/i.test(key)) {
      tokenReads++;
      throw new Error("ST06 credential read denied");
    }
    return Reflect.get(target, key);
  },
});
after(() => {
  process.env = originalEnv;
  mock.restoreAll();
  syncBuiltinESMExports();
  assert.equal(networkAttempts, 0);
  assert.equal(tokenReads, 0);
});
const require = createRequire(import.meta.url);
const { createXAdapter } = require(path.join(emitRoot, "platforms/x/adapter.js"));
const { createCandidateClient, systemFixtureClock, xCandidateCapabilities, XAdapterPreflightError } =
  require(path.join(emitRoot, "platforms/x/client.js"));
const { createScriptedFixtureAdapter, createScriptedFixtureTransport } =
  require(path.join(emitRoot, "platforms/x/fixture-adapter.js"));
const { createFixtureScenario } = require(path.join(emitRoot, "platforms/x/scenarios.js"));
const f = require(path.join(emitRoot, "platforms/x/fixtures/index.js"));
const { classifyAuthorIdentity } = require(path.join(emitRoot, "contracts/identity.js"));

class Clock {
  time = Date.parse(f.mappingNow);
  elapsed = 0;
  timers = new Map();
  now = () => this.time;
  monotonicNow = () => this.elapsed;
  schedule = (callback, delay) => {
    const key = {};
    this.timers.set(key, { callback, at: this.elapsed + delay });
    return () => this.timers.delete(key);
  };
  jumpWall(ms) { this.time += ms; }
  elapse(ms) {
    this.time += ms;
    this.elapsed += ms;
  }
  advance(ms) {
    this.elapse(ms);
    for (const [key, timer] of [...this.timers]) {
      if (timer.at <= this.elapsed) {
        this.timers.delete(key);
        timer.callback();
      }
    }
  }
}
const context = (clock = new Clock(), overrides = {}) => ({
  jobId: "fixture-job", epoch: "fixture-epoch", lane: "discovery",
  deadline: new Date(clock.now() + 1000).toISOString(),
  signal: new AbortController().signal, ...overrides,
});
const page = (overrides = {}) => ({
  targetExternalId: "1", stream: "authored_timeline", rootExternalId: null, conversationId: null,
  lowerBound: { kind: "snowflake", value: "10" }, pageToken: null, requestedPageSize: 10,
  ...overrides,
});
const okResponse = (body) => ({ httpStatus: 200, retryAfterHeader: null, body });
const step = (response, path = "/2/users/1/tweets", query = {}) => ({
  expect: { path, query }, outcome: { type: "response", response },
});
const scripted = (steps, extra = {}) => {
  const clock = extra.clock ?? new Clock();
  return { clock, ...createScriptedFixtureAdapter({
    mode: "demo", endpointRequestCapMs: 100, steps, clock, ...extra,
  }) };
};
const value = (result) => { assert.equal(result.ok, true, JSON.stringify(result)); return result.value; };
const error = (result, code, status) => {
  assert.equal(result.ok, false);
  assert.equal(result.error.code, code);
  if (status !== undefined) assert.equal(result.error.httpStatus, status);
  const keys = Object.keys(result.error).filter((key) => key !== "problem" && key !== "rateLimitReset");
  assert.deepEqual(keys.sort(), ["code", "httpStatus", "retryAfter"]);
  const serialized = JSON.stringify(result.error.problem ?? {});
  assert.equal(/\d{5,}/.test(serialized), false);
  assert.equal(serialized.includes("synthetic-expired"), false);
};
const call = (adapter, operation, ctx) => {
  switch (operation.method) {
    case "resolveTarget": return adapter.resolveTarget(operation.handle, ctx);
    case "fetchPage": return adapter.fetchPage(operation.request, ctx);
    case "lookupPosts": return adapter.lookupPosts(operation.ids, ctx);
    default: throw new Error("invalid fixture operation");
  }
};
async function scenario(name, lane = "discovery") {
  const plan = createFixtureScenario(name);
  const fixture = scripted(plan.steps, { rootRelations: plan.rootRelations });
  const results = [];
  for (const operation of plan.operations) {
    results.push(await call(fixture.adapter, operation, context(fixture.clock, { lane })));
  }
  fixture.script.assertDone();
  assert.equal(fixture.script.calls.length, plan.operations.length);
  return { ...fixture, plan, results };
}
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const emptyResponse = (readBody = async () => ({ data: [] })) =>
  ({ httpStatus: 200, retryAfterHeader: null, readBody });

test("A14: candidate endpoints remain unverified, window unknown, no backfill/full archive", () => {
  assert.equal(xCandidateCapabilities.endpoints.length, 7);
  assert.ok(xCandidateCapabilities.endpoints.includes("/2/users"));
  assert.equal(xCandidateCapabilities.status, "unverified");
  assert.equal(xCandidateCapabilities.recentSearchWindow, "unverified");
  assert.equal(xCandidateCapabilities.recentSearchWindowDays, null);
  assert.equal(xCandidateCapabilities.backfillClaim, false);
  assert.equal(xCandidateCapabilities.fullArchive, "never_called");
  assert.equal(xCandidateCapabilities.liveEnabled, false);
  assert.ok(Object.isFrozen(xCandidateCapabilities));
  assert.ok(Object.isFrozen(xCandidateCapabilities.endpoints));
});

test("Live gates fail closed before transport/token getters; no default client or fixture fallback", () => {
  for (const factory of [createCandidateClient, createXAdapter, createScriptedFixtureAdapter]) {
    assert.throws(() => factory({
      mode: "live",
      get transport() { throw new Error("must not inspect transport"); },
      get steps() { throw new Error("must not load fixtures"); },
      get bearerToken() { throw new Error("must not read token"); },
      authorization: { approved: true },
    }), { name: "XAdapterPreflightError", code: "live_unavailable" });
    assert.throws(() => factory(), XAdapterPreflightError);
  }
  for (const transport of [undefined, { kind: "live", send: deny }, { kind: "fixture" }]) {
    assert.throws(() => createXAdapter({ mode: "demo", endpointRequestCapMs: 100, transport }),
      { code: "invalid_input" });
  }
  const fixture = createScriptedFixtureAdapter({
    mode: "demo", endpointRequestCapMs: 100, steps: [],
    get bearerToken() { throw new Error("should not be evaluated"); },
  });
  fixture.script.assertDone();
});

test("resolveTarget normalizes handle, validates candidate envelope, freezes ID across later conflicts", async () => {
  const resolution = (id) => okResponse({ data: { id, username: "Fixture_Target", name: "unused" } });
  const fixture = scripted(["1", "2", "1"].map((id) =>
    step(resolution(id), "/2/users/by/username/fixture_target")));
  const ctx = context(fixture.clock);
  assert.deepEqual(value(await fixture.adapter.resolveTarget(" @Fixture_Target ", ctx)),
    { externalId: "1", handle: "fixture_target" });
  await assert.rejects(fixture.adapter.resolveTarget("fixture_target", ctx),
    { name: "XAdapterPreflightError", code: "identity_conflict", message: "identity_conflict" });
  assert.equal(value(await fixture.adapter.resolveTarget("fixture_target", ctx)).externalId, "1");
  assert.deepEqual(fixture.script.calls[0], {
    method: "GET", path: "/2/users/by/username/fixture_target", query: { "user.fields": "id,username" },
  });
  fixture.script.assertDone();
});

test("frozen IDs survive adapter reconstruction; duplicate conflicting seeds fail without attempts", async () => {
  const fixture = scripted([step(okResponse({ data: { id: "2", username: "fixture_target" } }),
    "/2/users/by/username/fixture_target")], {
    frozenTargets: [{ handle: "FIXTURE_TARGET", externalId: "1" }],
  });
  await assert.rejects(fixture.adapter.resolveTarget("fixture_target", context(fixture.clock)),
    { code: "identity_conflict" });
  fixture.script.assertDone();
  assert.throws(() => scripted([], { frozenTargets: [
    { handle: "fixture_target", externalId: "1" }, { handle: "@Fixture_Target", externalId: "2" },
  ] }), { code: "identity_conflict" });
  for (const frozenTargets of [null, {}, [null], [{ handle: "fixture_target", externalId: "01" }]]) {
    assert.throws(() => scripted([], { frozenTargets }), { code: "invalid_input" });
  }
  assert.throws(() => scripted([], { rootRelations: [] }), { code: "invalid_input" });
});

test("concurrent resolutions cannot overwrite the first accepted frozen ID", async () => {
  const pending = [deferred(), deferred()];
  let attempts = 0;
  const clock = new Clock();
  const adapter = createXAdapter({
    mode: "demo", clock, endpointRequestCapMs: 100,
    transport: { kind: "fixture", send: () => pending[attempts++].promise },
  });
  const first = adapter.resolveTarget("fixture_target", context(clock));
  const second = adapter.resolveTarget("fixture_target", context(clock));
  pending[1].resolve(emptyResponse(async () => ({ data: { id: "2", username: "fixture_target" } })));
  assert.equal(value(await second).externalId, "2");
  pending[0].resolve(emptyResponse(async () => ({ data: { id: "1", username: "fixture_target" } })));
  await assert.rejects(first, { code: "identity_conflict" });
  assert.equal(attempts, 2);
});

test("resolveTarget rejects missing/invalid identity fields and never freezes failed responses", async () => {
  for (const body of [null, {}, { data: [] }, { data: {} }, { data: { id: 1, username: "fixture_target" } },
    { data: { id: "01", username: "fixture_target" } }, { data: { id: "1" } },
    { data: { id: "1", username: "other" } }, { data: { id: "1", username: "@fixture_target" } },
    { data: { id: "1", username: "fixture_target" }, errors: [] }]) {
    const fixture = scripted([step(okResponse(body), "/2/users/by/username/fixture_target")]);
    error(await fixture.adapter.resolveTarget("fixture_target", context(fixture.clock)), "invalid_payload", 200);
    fixture.script.assertDone();
  }
  const fixture = scripted([]);
  for (const handle of ["", "@", "a/b", "a?token=bad", "a".repeat(16), null, 12]) {
    error(await fixture.adapter.resolveTarget(handle, context(fixture.clock)), "invalid_payload", null);
  }
  fixture.script.assertDone();
});

test("scripted pagination uses frozen lower bound and opaque token, keeps source boundary after repost exclusion", async () => {
  const { results, script } = await scenario("pagination");
  assert.equal(value(results[1]).nextToken, "synthetic-page-2");
  assert.deepEqual(value(results[1]).posts.map((post) => post.externalId), ["100"]);
  assert.deepEqual(value(results[1]).candidateBoundary, { kind: "snowflake", value: "110" });
  assert.deepEqual(value(results[2]), {
    posts: [], authors: [], returnedPostIds: [], resultCount: 0, oldestPostAt: null,
    nextToken: null, candidateBoundary: { kind: "snowflake", value: null },
  });
  assert.equal(script.calls[1].query.since_id, "10");
  assert.equal(script.calls[2].query.since_id, "10");
  assert.equal(script.calls[2].query.pagination_token, "synthetic-page-2");
  assert.equal(value(results[3]).posts[0].conversationId, "100");
  assert.equal(value(results[4]).posts[0].references[0].type, "quoted");
  assert.deepEqual(script.calls[1].query, {
    "tweet.fields": "id,text,author_id,lang,created_at,conversation_id,referenced_tweets,public_metrics,withheld",
    expansions: "author_id", "user.fields": "id,username,name", max_results: "10", since_id: "10",
  });
});

test("A30: quotes require current target-scoped authored/mention evidence, never arbitrary quote/reply roots", async () => {
  for (const relation of ["authored", "mention"]) {
    const fixture = scripted([step(f.rootQuotePage, "/2/tweets/100/quote_tweets")], {
      rootRelations: (target, root) => target === "1" && root === "100" ? [relation] : [],
    });
    value(await fixture.adapter.fetchPage(page({ stream: "quotes:100", rootExternalId: "100" }), context(fixture.clock)));
    fixture.script.assertDone();
  }
  for (const rootRelations of [undefined, () => [], () => Array(1), () => ["reply"], () => ["quoted"], () => null,
    (target, root) => target === "2" && root === "100" ? ["mention"] : []]) {
    const fixture = scripted([], { rootRelations });
    error(await fixture.adapter.fetchPage(page({ stream: "quotes:100", rootExternalId: "100" }), context(fixture.clock)),
      "invalid_payload", null);
    fixture.script.assertDone();
  }
  let relations = ["authored"];
  const fixture = scripted([step(f.rootQuotePage, "/2/tweets/100/quote_tweets")], { rootRelations: () => relations });
  value(await fixture.adapter.fetchPage(page({ stream: "quotes:100", rootExternalId: "100" }), context(fixture.clock)));
  relations = [];
  error(await fixture.adapter.fetchPage(page({ stream: "quotes:100", rootExternalId: "100" }), context(fixture.clock)),
    "invalid_payload");
  fixture.script.assertDone();
});

test("conversation search uses true conversation ID, exact frozen start_time, next_token, and exclusive filter", async () => {
  const lower = "2026-01-01T00:03:01.000Z";
  const request = page({ stream: "replies:1100", rootExternalId: "1100", conversationId: "1000",
    lowerBound: { kind: "time", value: lower }, pageToken: "invalid" });
  const fixture = scripted([step(f.conversationReplyPage, "/2/tweets/search/recent")]);
  const result = value(await fixture.adapter.fetchPage(request, context(fixture.clock)));
  assert.equal(fixture.script.calls[0].query.query, "conversation_id:1000 is:reply -is:retweet");
  assert.equal(fixture.script.calls[0].query.start_time, lower);
  assert.equal(fixture.script.calls[0].query.next_token, "invalid");
  assert.equal(fixture.script.calls[0].query.pagination_token, undefined);
  assert.ok(result.posts.every((post) => Date.parse(post.postedAt) > Date.parse(lower)));
  assert.ok(result.posts.some((post) => post.externalId === "1300"), "focal classification is not the adapter's job");
  assert.equal(result.candidateBoundary.value, "2026-01-01T00:03:08.000Z");
  fixture.script.assertDone();
  const blocked = scripted([]);
  await assert.rejects(blocked.adapter.fetchPage({ ...request, conversationId: null }, context(blocked.clock)),
    { code: "missing_conversation_id" });
  blocked.script.assertDone();
});

test("quotes fetchPage omits start_time and end_time and drops posts outside the local window", async () => {
  const startTime = "2026-01-01T00:02:00.000Z";
  const quote = (id, createdAt) => ({
    id, text: `synthetic:quote:${id}`, author_id: "2", conversation_id: id, created_at: createdAt,
    referenced_tweets: [{ type: "quoted", id: "100" }],
  });
  const body = {
    data: [
      quote("340", "2026-01-01T00:01:59.999Z"),
      quote("350", startTime),
      quote("360", "2026-01-01T00:02:00.001Z"),
      { id: "370", created_at: "2026-01-01T00:01:00.000Z", deleted: true },
      { id: "380", created_at: "2026-01-01T00:01:00.000Z", withheld: { country_codes: ["XX"] } },
    ],
    includes: { users: [{ id: "2", username: "fixture_other", name: "Fixture Other" }] },
    meta: { result_count: 5 },
  };
  const fixture = scripted([step(okResponse(body), "/2/tweets/100/quote_tweets")], {
    rootRelations: () => ["authored"],
  });
  const result = value(await fixture.adapter.fetchPage(page({
    stream: "quotes:100", rootExternalId: "100", conversationId: null,
    lowerBound: { kind: "snowflake", value: null }, startTime,
  }), context(fixture.clock)));
  const query = fixture.script.calls[0].query;
  assert.equal(fixture.script.calls[0].path, "/2/tweets/100/quote_tweets");
  assert.equal("start_time" in query, false);
  assert.equal("end_time" in query, false);
  assert.equal(query["tweet.fields"], "id,text,author_id,lang,created_at,conversation_id,referenced_tweets,public_metrics,withheld");
  assert.deepEqual(result.posts.map((post) => [post.externalId, post.availability]), [
    ["350", "available"],
    ["360", "available"],
    ["370", "deleted"],
    ["380", "unavailable"],
  ]);
  assert.equal(result.posts[2].text, null);
  assert.equal(result.posts[3].text, null);
  fixture.script.assertDone();
});

test("quotes with a snowflake lower bound omit since_id and filter locally", async () => {
  const quote = (id, createdAt) => ({
    id, text: `synthetic:quote:${id}`, author_id: "2", conversation_id: id, created_at: createdAt,
    referenced_tweets: [{ type: "quoted", id: "100" }],
  });
  const body = {
    data: [quote("340", "2026-01-01T00:02:00.000Z"), quote("350", "2026-01-01T00:02:01.000Z"), quote("360", "2026-01-01T00:02:02.000Z")],
    includes: { users: [{ id: "2", username: "fixture_other", name: "Fixture Other" }] },
    meta: { result_count: 3 },
  };
  const fixture = scripted([step(okResponse(body), "/2/tweets/100/quote_tweets")], { rootRelations: () => ["authored"] });
  const result = value(await fixture.adapter.fetchPage(page({
    stream: "quotes:100", rootExternalId: "100", conversationId: null,
    lowerBound: { kind: "snowflake", value: "350" },
  }), context(fixture.clock)));
  const query = fixture.script.calls[0].query;
  assert.equal(fixture.script.calls[0].path, "/2/tweets/100/quote_tweets");
  for (const key of ["since_id", "until_id", "start_time", "end_time"]) assert.equal(key in query, false, key);
  assert.deepEqual(result.posts.map((post) => post.externalId), ["360"]);
  fixture.script.assertDone();
});

test("recent search clamps a stale start_time and drops the page token that belonged to it", async () => {
  const clock = new Clock();
  clock.jumpWall(Date.parse("2026-11-11T00:00:00.000Z") - clock.time);
  const floor = new Date(clock.now() - 7 * 24 * 60 * 60 * 1000 + 5 * 60 * 1000).toISOString();
  const stale = scripted([step(okResponse({ meta: { result_count: 0 } }), "/2/tweets/search/recent")], { clock });
  value(await stale.adapter.fetchPage(page({
    stream: "replies:1100", rootExternalId: "1100", conversationId: "1000",
    lowerBound: { kind: "time", value: "2026-11-01T00:00:00.000Z" },
    pageToken: "old-token", startTime: "2026-11-01T00:00:00.000Z",
  }), context(clock)));
  assert.equal(stale.script.calls[0].query.start_time, floor);
  assert.equal(stale.script.calls[0].query.next_token, undefined);
  assert.equal(stale.script.calls[0].query.since_id, undefined);
  stale.script.assertDone();

  const inside = scripted([step(okResponse({ meta: { result_count: 0 } }), "/2/tweets/search/recent")], { clock });
  value(await inside.adapter.fetchPage(page({
    stream: "replies:1100", rootExternalId: "1100", conversationId: "1000",
    lowerBound: { kind: "time", value: "2026-11-10T00:00:00.000Z" },
    pageToken: "kept-token", startTime: "2026-11-10T00:00:00.000Z",
  }), context(clock)));
  assert.equal(inside.script.calls[0].query.start_time, "2026-11-10T00:00:00.000Z");
  assert.equal(inside.script.calls[0].query.next_token, "kept-token");
  assert.equal(inside.script.calls[0].query.since_id, undefined);
  inside.script.assertDone();
});

test("authored timeline, mentions, and replies still send start_time when a window is set", async () => {
  const startTime = "2026-01-01T00:02:00.000Z";
  const timeline = scripted([step(f.timelinePage)]);
  value(await timeline.adapter.fetchPage(page({ startTime }), context(timeline.clock)));
  assert.equal(timeline.script.calls[0].path, "/2/users/1/tweets");
  assert.equal(timeline.script.calls[0].query.start_time, startTime);
  timeline.script.assertDone();

  const mentions = scripted([step(f.mentionReplyPage, "/2/users/1/mentions")]);
  value(await mentions.adapter.fetchPage(page({ stream: "mentions", startTime }), context(mentions.clock)));
  assert.equal(mentions.script.calls[0].path, "/2/users/1/mentions");
  assert.equal(mentions.script.calls[0].query.start_time, startTime);
  mentions.script.assertDone();

  const laterWindow = scripted([step(f.conversationReplyPage, "/2/tweets/search/recent")]);
  const lower = "2026-01-01T00:01:00.000Z";
  value(await laterWindow.adapter.fetchPage(page({
    stream: "replies:1100", rootExternalId: "1100", conversationId: "1000",
    lowerBound: { kind: "time", value: lower }, startTime,
  }), context(laterWindow.clock)));
  assert.equal(laterWindow.script.calls[0].path, "/2/tweets/search/recent");
  assert.equal(laterWindow.script.calls[0].query.start_time, startTime);
  laterWindow.script.assertDone();

  const earlierWindow = "2026-01-01T00:00:30.000Z";
  const frozenLower = "2026-01-01T00:03:01.000Z";
  const earlier = scripted([step(f.conversationReplyPage, "/2/tweets/search/recent")]);
  value(await earlier.adapter.fetchPage(page({
    stream: "replies:1100", rootExternalId: "1100", conversationId: "1000",
    lowerBound: { kind: "time", value: frozenLower }, startTime: earlierWindow,
  }), context(earlier.clock)));
  assert.equal(earlier.script.calls[0].query.start_time, frozenLower);
  earlier.script.assertDone();
});

test("snowflake lower bound is exclusive and uses BigInt, never numeric/lexicographic truncation", async () => {
  const fixture = scripted([step(f.snowflakeOrderPage)]);
  const result = value(await fixture.adapter.fetchPage(page({ lowerBound: { kind: "snowflake", value: "99" } }),
    context(fixture.clock)));
  assert.deepEqual(result.posts.map((post) => post.externalId), ["100"]);
  assert.equal(result.candidateBoundary.value, "100");
  fixture.script.assertDone();
});

test("lookupPosts projects only shared posts[], with recoverable missing/repost IDs discoverable by subtraction", async () => {
  const response = okResponse({
    data: [...f.withheldLookup.body.data, ...f.lookupRepost.body.data],
    errors: f.notFoundLookup.body.errors,
  });
  const ids = ["800", "803", "804", "999", "800"];
  const fixture = scripted([step(response, "/2/tweets", { ids: "800,803,804,999" })]);
  const posts = value(await fixture.adapter.lookupPosts(ids, context(fixture.clock)));
  assert.ok(Array.isArray(posts));
  assert.deepEqual(posts.map((post) => [post.externalId, post.availability]), [["800", "unavailable"], ["803", "deleted"]]);
  assert.equal(posts[0].text, null);
  assert.equal(posts[1].text, null);
  assert.deepEqual([...new Set(ids)].filter((id) => !posts.some((post) => post.externalId === id)), ["804", "999"]);
  for (const key of ["posts", "unresolvedIds", "excludedPureRepostIds"]) assert.equal(key in posts, false);
  fixture.script.assertDone();
});

test("lookup missing containers/unrequested results fail; explicit empty arrays remain recoverable success", async () => {
  for (const body of [{}, { meta: {} }, { data: null }, { data: [{ id: "999" }] },
    { errors: [{ title: "Not Found Error", resource_id: "999" }] }]) {
    const fixture = scripted([step(okResponse(body), "/2/tweets")]);
    error(await fixture.adapter.lookupPosts(["803"], context(fixture.clock)), "invalid_payload", 200);
    fixture.script.assertDone();
  }
  for (const body of [{ data: [] }, { errors: [] }]) {
    const fixture = scripted([step(okResponse(body), "/2/tweets")]);
    assert.deepEqual(value(await fixture.adapter.lookupPosts(["803"], context(fixture.clock))), []);
    fixture.script.assertDone();
  }
  {
    const fixture = scripted([step(okResponse(f.notFoundLookup.body), "/2/tweets")]);
    const posts = value(await fixture.adapter.lookupPosts(["803"], context(fixture.clock)));
    assert.equal(posts.length, 1);
    assert.equal(posts[0].availability, "deleted");
    assert.equal(posts[0].text, null);
    fixture.script.assertDone();
  }
});

test("scripted ancestors expose unresolved IDs, real parents, sibling branches and cycles without extra requests", async () => {
  const { results, plan } = await scenario("ancestors");
  assert.equal(value(results[0]).posts.length, 8);
  assert.deepEqual(value(results[1]), []);
  assert.deepEqual(plan.operations[1].ids, ["1399"]);
  assert.deepEqual(plan.operations[2].ids, ["1399"]);
  const ancestor = value(results[2])[0];
  assert.equal(ancestor.externalId, "1399");
  assert.equal(ancestor.references[0].externalId, "1100");
});

for (const classification of ["other", "target"]) {
  test(`scripted unknown -> ${classification} enrichment is repeatable and uses shared identity helper`, async () => {
    const { results } = await scenario(`identity-${classification}`);
    const [unknown, enriched, repeated, sparse] = results.map((result) => value(result)[0]);
    const target = { externalId: "1", handle: "fixture_target" };
    assert.equal(classifyAuthorIdentity(unknown, target), "unknown");
    assert.equal(classifyAuthorIdentity(enriched, target), classification);
    assert.equal(unknown.externalId, enriched.externalId);
    assert.equal(unknown.text, enriched.text);
    assert.deepEqual(enriched, repeated);
    const merged = f.mergeSparseIdentity(enriched, sparse);
    assert.equal(merged.ok, true);
    assert.equal(classifyAuthorIdentity(merged.post, target), classification);
  });
}

test("scripted unavailable, deleted, unknown, missing and repost lookup results are not conflated", async () => {
  const { results } = await scenario("unavailable");
  assert.deepEqual(results.slice(0, 4).map((result) => value(result)[0].availability),
    ["unavailable", "deleted", "unknown", "deleted"]);
  assert.ok(results.slice(0, 4).every((result) => value(result)[0].text === null));
  assert.deepEqual(value(results[4]), []);
});

test("scripted revisit returns a new result on an old eligible root after two empty visits", async () => {
  const { results, script } = await scenario("revisit", "revisit");
  assert.deepEqual(results.map((result) => value(result).posts.length), [0, 0, 1]);
  assert.ok(script.calls.every((request) => request.path === "/2/tweets/100/quote_tweets"));
  assert.equal(value(results[2]).posts[0].externalId, "350");
});

test("A08/A09: scripted HTTP/transport/payload failures are distinct, single-attempt, and leave saved input untouched", async () => {
  const { results, plan, script } = await scenario("faults");
  const codes = ["permission_denied", "permission_denied", "rate_limited", "transient_upstream",
    "transient_upstream", "page_token_invalid", "invalid_payload", "invalid_payload", "invalid_payload",
    "invalid_payload", "invalid_payload", "transport_error", "invalid_payload", "transport_error"];
  assert.deepEqual(results.map((result) => result.error.code), codes);
  assert.equal(results[2].error.retryAfter, "2026-01-01T00:02:00.000Z");
  assert.equal(script.calls.length, 14);
  assert.ok(plan.operations.every((operation) => operation.request.pageToken === "saved-token" &&
    operation.request.lowerBound.value === "10"));
});

test("permission/rate/5xx failures on all methods do not consume broken or stalled bodies", async () => {
  for (const operation of [
    { method: "resolveTarget", handle: "fixture_target" },
    { method: "fetchPage", request: page({ pageToken: "saved-token" }) },
    { method: "lookupPosts", ids: ["803"] },
  ]) {
    for (const [status, code] of [[401, "permission_denied"], [403, "permission_denied"],
      [429, "rate_limited"], [500, "transient_upstream"], [503, "transient_upstream"]]) {
      let attempts = 0;
      let bodyReads = 0;
      const clock = new Clock();
      const adapter = createXAdapter({
        mode: "demo", endpointRequestCapMs: 100, clock,
        transport: { kind: "fixture", async send() {
          attempts++;
          return { httpStatus: status, retryAfterHeader: "120", async readBody() {
            bodyReads++;
            throw new SyntaxError("private body");
          } };
        } },
      });
      const result = await call(adapter, operation, context(clock));
      error(result, code, status);
      assert.equal(JSON.stringify(result).includes("private body"), false);
      assert.equal(attempts, 1);
      assert.equal(bodyReads, 1);
      assert.equal(clock.timers.size, 0);
    }
  }
});

test("token invalidation is limited to ST03's exact signal on a token-bearing page, never arbitrary 400s", async () => {
  for (const [operation, path] of [
    [{ method: "resolveTarget", handle: "fixture_target" }, "/2/users/by/username/fixture_target"],
    [{ method: "lookupPosts", ids: ["803"] }, "/2/tweets"],
    [{ method: "fetchPage", request: page() }, "/2/users/1/tweets"],
  ]) {
    const fixture = scripted([step(f.expiredPageToken, path)]);
    error(await call(fixture.adapter, operation, context(fixture.clock)), "invalid_payload", 400);
    fixture.script.assertDone();
  }
  for (const body of [
    { errors: [{ parameters: { next_token: ["expired"] } }] },
    { errors: [{ parameters: { pagination_token: ["expired"], query: ["bad"] } }] },
    { errors: [{ parameters: { pagination_token: [] } }] },
    { errors: [{ message: "token expired" }] },
  ]) {
    const fixture = scripted([step({ httpStatus: 400, retryAfterHeader: null, body })]);
    error(await fixture.adapter.fetchPage(page({ pageToken: "opaque" }), context(fixture.clock)), "invalid_payload", 400);
    fixture.script.assertDone();
  }
});

test("missing required post fields and malformed pages are rejected atomically; author absence stays unknown", async () => {
  for (const body of [
    {}, { data: null }, { data: [], meta: { next_token: 7 } },
    { data: [{ text: "synthetic:no-id", created_at: f.mappingNow }] },
    { data: [{ id: "1", text: "synthetic:no-time" }] },
    { data: [{ id: "1", created_at: f.mappingNow }] },
    { data: [{ id: "1", text: "synthetic:bad-time", created_at: "2026-02-30T00:00:00Z" }] },
    { data: [{ id: "1", text: "synthetic:bad-reference", created_at: f.mappingNow,
      referenced_tweets: [{ type: "replied_to", id: 2 }] }] },
  ]) {
    const fixture = scripted([step(okResponse(body))]);
    error(await fixture.adapter.fetchPage(page(), context(fixture.clock)), "invalid_payload", 200);
    fixture.script.assertDone();
  }
  const fixture = scripted([step(f.unknownAuthorPage)]);
  const post = value(await fixture.adapter.fetchPage(page(), context(fixture.clock))).posts[0];
  assert.equal(post.authorExternalId, null);
  assert.equal(post.authorHandle, null);
  fixture.script.assertDone();
});

test("invalid runtime page/lookup inputs fail before attempts, without clamping/chunking/fallback", async () => {
  const fixture = scripted([]);
  for (const request of [
    null, {}, page({ targetExternalId: "01" }), page({ targetExternalId: "1/path" }),
    page({ requestedPageSize: 0 }), page({ requestedPageSize: 101 }), page({ requestedPageSize: 1.5 }),
    page({ pageToken: "" }), page({ pageToken: 2 }), page({ lowerBound: { kind: "time", value: null } }),
    page({ rootExternalId: "100" }), page({ conversationId: "100" }),
    page({ stream: "quotes:101", rootExternalId: "100" }),
    page({ stream: "full_archive" }), page({ lowerBound: { kind: "snowflake", value: "01" } }),
    page({ stream: "replies:100", rootExternalId: "100", conversationId: "100",
      lowerBound: { kind: "time", value: "2026-02-30T00:00:00Z" } }),
  ]) error(await fixture.adapter.fetchPage(request, context(fixture.clock)), "invalid_payload", null);
  for (const ids of [null, [], Array(1), ["01"], [12], ["1", null], Array.from({ length: 101 }, (_, index) => String(index))]) {
    error(await fixture.adapter.lookupPosts(ids, context(fixture.clock)), "invalid_payload", null);
  }
  fixture.script.assertDone();
});

test("invalid context/deadline, expired deadline and pre-aborted signal never send", async () => {
  const fixture = scripted([]);
  for (const ctx of [null, {}, context(fixture.clock, { jobId: "" }), context(fixture.clock, { epoch: null }),
    context(fixture.clock, { lane: "other" }), context(fixture.clock, { signal: {} }),
    context(fixture.clock, { deadline: "2026-02-30T00:00:00Z" })]) {
    error(await fixture.adapter.fetchPage(page(), ctx), "invalid_payload", null);
  }
  error(await fixture.adapter.fetchPage(page(), context(fixture.clock, { deadline: f.mappingNow })),
    "request_timeout", null);
  const controller = new AbortController();
  controller.abort();
  error(await fixture.adapter.lookupPosts(["803"], context(fixture.clock, { signal: controller.signal })),
    "request_cancelled", null);
  fixture.script.assertDone();
});

for (const phase of ["headers", "body"]) {
  for (const cause of ["timeout", "cancel"]) {
    test(`total deadline/cancellation covers uncooperative ${phase}: ${cause}, clock jump and late response stay safe`, async () => {
      const ready = deferred();
      const pending = deferred();
      const clock = new Clock();
      let attempts = 0;
      let signal;
      let bodyReads = 0;
      const parent = new AbortController();
      const adapter = createXAdapter({
        mode: "demo", endpointRequestCapMs: 50, clock,
        transport: { kind: "fixture", async send(_, activeSignal) {
          attempts++;
          signal = activeSignal;
          if (phase === "headers") {
            ready.resolve();
            return pending.promise;
          }
          return emptyResponse(async () => { bodyReads++; ready.resolve(); return pending.promise; });
        } },
      });
      const resultPromise = adapter.fetchPage(page(), context(clock, { signal: parent.signal }));
      await ready.promise;
      clock.jumpWall(cause === "timeout" ? -500 : 500);
      if (cause === "timeout") clock.advance(50);
      else parent.abort();
      error(await resultPromise, cause === "timeout" ? "request_timeout" : "request_cancelled",
        phase === "headers" ? null : 200);
      assert.equal(attempts, 1);
      assert.equal(signal.aborted, true);
      assert.equal(clock.timers.size, 0);
      assert.equal(getEventListeners(parent.signal, "abort").length, 0);
      pending.resolve(phase === "headers" ? emptyResponse(async () => { bodyReads++; return { data: [] }; }) : { data: [] });
      await Promise.resolve();
      assert.equal(bodyReads, phase === "headers" ? 0 : 1);
    });
  }
}

test("context deadline can be earlier than endpoint cap; body uses remaining total time, not a reset timer", async () => {
  const clock = new Clock();
  const ready = deferred();
  const transport = {
    kind: "fixture",
    async send() {
      clock.advance(30);
      return emptyResponse(async () => { ready.resolve(); return new Promise(() => {}); });
    },
  };
  const adapter = createXAdapter({ mode: "demo", clock, endpointRequestCapMs: 100, transport });
  const result = adapter.fetchPage(page(), context(clock, { deadline: new Date(clock.now() + 50).toISOString() }));
  await ready.promise;
  clock.advance(20);
  error(await result, "request_timeout", 200);
  assert.equal(clock.timers.size, 0);
});

test("a body that completes after cutoff fails even before a delayed timer callback", async () => {
  const clock = new Clock();
  const adapter = createXAdapter({
    mode: "demo", clock, endpointRequestCapMs: 50,
    transport: { kind: "fixture", async send() {
      return emptyResponse(async () => { clock.elapse(51); return { data: [] }; });
    } },
  });
  error(await adapter.fetchPage(page(), context(clock)), "request_timeout", 200);
  assert.equal(clock.timers.size, 0);
});

test("headers arriving after cutoff cannot start body consumption", async () => {
  const clock = new Clock();
  let bodyReads = 0;
  const adapter = createXAdapter({
    mode: "demo", clock, endpointRequestCapMs: 50,
    transport: { kind: "fixture", async send() {
      clock.elapse(51);
      return emptyResponse(async () => { bodyReads++; return { data: [] }; });
    } },
  });
  error(await adapter.fetchPage(page(), context(clock)), "request_timeout", null);
  assert.equal(bodyReads, 0);
  assert.equal(clock.timers.size, 0);
});

test("default clock separates UTC from monotonic elapsed time across forward/backward clock jumps", async () => {
  let utc = Date.parse(f.mappingNow);
  let elapsed = 0;
  const dateMock = mock.method(Date, "now", () => utc);
  const performanceMock = mock.method(performance, "now", () => elapsed);
  try {
    for (const [jump, duration, expected] of [[500, 20, "success"], [-500, 20, "success"], [-500, 101, "timeout"]]) {
      utc = Date.parse(f.mappingNow);
      elapsed = 0;
      const ctx = context(new Clock());
      let attempts = 0;
      const adapter = createXAdapter({
        mode: "demo", endpointRequestCapMs: 100,
        transport: { kind: "fixture", async send() {
          attempts++;
          utc += jump;
          elapsed += duration;
          return emptyResponse();
        } },
      });
      const result = await adapter.fetchPage(page(), ctx);
      if (expected === "success") value(result);
      else error(result, "request_timeout", null);
      assert.equal(attempts, 1);
      assert.equal(systemFixtureClock.now(), utc);
      assert.equal(systemFixtureClock.monotonicNow(), elapsed);
    }
  } finally {
    dateMock.mock.restore();
    performanceMock.mock.restore();
  }
});

test("monotonic clock is required and nonfinite initial readings fail before send", async () => {
  assert.throws(() => scripted([], { clock: { now: () => 0, schedule: () => () => {} } }),
    { code: "invalid_input" });
  for (const elapsed of [NaN, Infinity, -Infinity]) {
    const clock = new Clock();
    clock.elapsed = elapsed;
    const fixture = scripted([], { clock });
    error(await fixture.adapter.fetchPage(page(), context(clock)), "invalid_payload", null);
    fixture.script.assertDone();
    assert.equal(clock.timers.size, 0);
  }
});

test("injected forward/backward clock jumps before headers or after body do not shorten the elapsed cap", async () => {
  for (const phase of ["headers", "body"]) {
    for (const jump of [500, -500]) {
      const clock = new Clock();
      const adapter = createXAdapter({
        mode: "demo", clock, endpointRequestCapMs: 100,
        transport: { kind: "fixture", async send() {
          clock.elapse(10);
          if (phase === "headers") clock.jumpWall(jump);
          return emptyResponse(async () => {
            clock.elapse(10);
            if (phase === "body") clock.jumpWall(jump);
            return { data: [] };
          });
        } },
      });
      value(await adapter.fetchPage(page(), context(clock)));
      assert.equal(clock.monotonicNow(), 20);
      assert.equal(clock.timers.size, 0);
    }
  }
});

for (const jump of [500, -500]) {
  test(`clock jump ${jump}ms does not reset or extend the endpoint body deadline`, async () => {
    const clock = new Clock();
    const ready = deferred();
    const parent = new AbortController();
    let activeSignal;
    const adapter = createXAdapter({
      mode: "demo", clock, endpointRequestCapMs: 100,
      transport: { kind: "fixture", async send(_, signal) {
        activeSignal = signal;
        clock.advance(30);
        clock.jumpWall(jump);
        return emptyResponse(async () => { ready.resolve(); return new Promise(() => {}); });
      } },
    });
    const result = adapter.fetchPage(page(), context(clock, { signal: parent.signal }));
    await ready.promise;
    assert.deepEqual([...clock.timers.values()].map(({ at }) => at), [100]);
    clock.advance(69);
    assert.equal(activeSignal.aborted, false);
    clock.advance(1);
    error(await result, "request_timeout", 200);
    assert.equal(activeSignal.aborted, true);
    assert.equal(clock.timers.size, 0);
    assert.equal(getEventListeners(parent.signal, "abort").length, 0);
  });
}

test("UTC context deadline still fails conservatively after a forward clock jump at headers/body", async () => {
  for (const phase of ["headers", "body"]) {
    const clock = new Clock();
    let bodyReads = 0;
    const adapter = createXAdapter({
      mode: "demo", clock, endpointRequestCapMs: 100,
      transport: { kind: "fixture", async send() {
        clock.elapse(10);
        if (phase === "headers") clock.jumpWall(1000);
        return emptyResponse(async () => {
          bodyReads++;
          if (phase === "body") clock.jumpWall(1000);
          return { data: [] };
        });
      } },
    });
    error(await adapter.fetchPage(page(), context(clock)), "request_timeout", phase === "headers" ? null : 200);
    assert.equal(clock.monotonicNow(), 10);
    assert.equal(bodyReads, phase === "headers" ? 0 : 1);
    assert.equal(clock.timers.size, 0);
  }
});

test("backward clock jump cannot extend the initial UTC deadline's shorter monotonic reservation", async () => {
  const clock = new Clock();
  const ready = deferred();
  const adapter = createXAdapter({
    mode: "demo", clock, endpointRequestCapMs: 100,
    transport: { kind: "fixture", async send() {
      clock.advance(30);
      clock.jumpWall(-500);
      return emptyResponse(async () => { ready.resolve(); return new Promise(() => {}); });
    } },
  });
  const ctx = context(clock, { deadline: new Date(clock.now() + 50).toISOString() });
  const result = adapter.fetchPage(page(), ctx);
  await ready.promise;
  assert.deepEqual([...clock.timers.values()].map(({ at }) => at), [50]);
  clock.advance(20);
  error(await result, "request_timeout", 200);
  assert.ok(clock.now() < Date.parse(ctx.deadline));
  assert.equal(clock.timers.size, 0);
});

test("monotonic cutoff rejects late headers/body after a backward clock jump even before the timer callback", async () => {
  for (const phase of ["headers", "body"]) {
    const clock = new Clock();
    let bodyReads = 0;
    const expire = () => { clock.jumpWall(-500); clock.elapse(101); };
    const adapter = createXAdapter({
      mode: "demo", clock, endpointRequestCapMs: 100,
      transport: { kind: "fixture", async send() {
        if (phase === "headers") expire();
        return emptyResponse(async () => {
          bodyReads++;
          if (phase === "body") expire();
          return { data: [] };
        });
      } },
    });
    error(await adapter.fetchPage(page(), context(clock)), "request_timeout", phase === "headers" ? null : 200);
    assert.equal(bodyReads, phase === "headers" ? 0 : 1);
    assert.equal(clock.timers.size, 0);
  }
});

test("Retry-After timestamps remain UTC rather than monotonic after a clock jump", async () => {
  const clock = new Clock();
  clock.elapsed = 12_345;
  const adapter = createXAdapter({
    mode: "demo", clock, endpointRequestCapMs: 100,
    transport: { kind: "fixture", async send() {
      clock.jumpWall(200);
      return { httpStatus: 429, retryAfterHeader: "120", readBody: async () => null };
    } },
  });
  const result = await adapter.fetchPage(page(), context(clock));
  error(result, "rate_limited", 429);
  assert.equal(result.error.retryAfter, "2026-01-01T00:02:00.200Z");
  assert.equal(clock.timers.size, 0);
});

test("successful attempts clean timers/listeners and snapshot boundary/token before awaiting", async () => {
  const clock = new Clock();
  const ready = deferred();
  const pending = deferred();
  const parent = new AbortController();
  let sent;
  let signal;
  const adapter = createXAdapter({
    mode: "demo", clock, endpointRequestCapMs: 100,
    transport: { kind: "fixture", async send(request, activeSignal) {
      sent = request;
      signal = activeSignal;
      ready.resolve();
      return pending.promise;
    } },
  });
  const input = page({ pageToken: "saved-token" });
  const result = adapter.fetchPage(input, context(clock, { signal: parent.signal }));
  await ready.promise;
  input.lowerBound.value = "999";
  input.pageToken = null;
  pending.resolve(emptyResponse(async () => f.timelinePage.body));
  assert.equal(value(await result).posts.length, 1);
  assert.equal(sent.query.since_id, "10");
  assert.equal(sent.query.pagination_token, "saved-token");
  assert.ok(Object.isFrozen(sent.query));
  assert.equal(signal.aborted, true);
  assert.equal(clock.timers.size, 0);
  assert.equal(getEventListeners(parent.signal, "abort").length, 0);
});

test("transport metadata is validated; thrown errors are sanitized rather than classified by names/prose", async () => {
  for (const response of [null, {}, { ...emptyResponse(), httpStatus: 200.5 },
    { ...emptyResponse(), httpStatus: 999 }, { ...emptyResponse(), retryAfterHeader: 120 },
    { ...emptyResponse(), readBody: null }]) {
    const clock = new Clock();
    const adapter = createXAdapter({
      mode: "demo", clock, endpointRequestCapMs: 100,
      transport: { kind: "fixture", send: async () => response },
    });
    error(await adapter.fetchPage(page(), context(clock)), "invalid_payload", null);
  }
  const clock = new Clock();
  const adapter = createXAdapter({
    mode: "demo", clock, endpointRequestCapMs: 100,
    transport: { kind: "fixture", async send() { throw new DOMException("secret body token expired", "AbortError"); } },
  });
  const result = await adapter.fetchPage(page(), context(clock));
  error(result, "transport_error", null);
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("raw candidate client rejects full archive, external URLs and endpoint injection before send", async () => {
  const script = createScriptedFixtureTransport([]);
  const clock = new Clock();
  const client = createCandidateClient({ mode: "demo", clock, endpointRequestCapMs: 100, transport: script.transport });
  for (const path of ["/2/tweets/search/all", "https://api.x.com/2/tweets", "//other/2/tweets",
    "/2/tweets?ids=1", "/2/users/1/../../tweets/search/all", "/2/tweets/search/recent/"]) {
    error(await client.request({ method: "GET", path, query: {} }, context(clock)), "invalid_payload", null);
  }
  script.assertDone();
});

test("fixture scripts detect mismatch/exhaustion and do not silently supply empty success", async () => {
  const fixture = scripted([step(f.emptySuccessPage, "/2/users/1/mentions")]);
  error(await fixture.adapter.fetchPage(page(), context(fixture.clock)), "transport_error", null);
  assert.throws(() => fixture.script.assertDone(), /fixture_script/);
  const exhausted = scripted([]);
  error(await exhausted.adapter.fetchPage(page(), context(exhausted.clock)), "transport_error", null);
  assert.throws(() => exhausted.script.assertDone(), /fixture_script/);
});

test("ST21 every stream accepts 100 items and follows eleven opaque-token pages", async () => {
  for (const stream of ["authored_timeline", "replies:100", "mentions", "mentions_search", "quotes:100"]) {
    const clock = new Clock();
    const search = stream === "mentions_search" || stream.startsWith("replies:");
    const root = stream.includes(":") ? "100" : null;
    let calls = 0;
    const adapter = createXAdapter({
      mode: "demo", clock, endpointRequestCapMs: 100, rootRelations: () => ["authored"],
      transport: { kind: "fixture", async send(request) {
        assert.equal(request.method, "GET");
        assert.equal(request.query.max_results, "100");
        assert.equal(request.query.expansions, "author_id");
        assert.equal(request.query["user.fields"], "id,username,name");
        assert.equal(request.query[search ? "next_token" : "pagination_token"],
          calls === 0 ? undefined : `fake-page-${calls}`);
        if (stream === "mentions_search") assert.equal(request.query.query, "@satyanadella -is:retweet");
        if (stream.startsWith("replies:")) assert.equal(request.query.query, "conversation_id:100 is:reply -is:retweet");
        if (stream.startsWith("quotes:")) assert.equal(request.query.start_time, undefined);
        const base = calls++ * 100;
        return {
          httpStatus: 200, retryAfterHeader: null,
          readBody: async () => ({
            data: Array.from({ length: 100 }, (_, i) => ({
              id: String(1000 + base + i), author_id: "2", text: "Synthetic ST21 post",
              created_at: f.mappingNow, conversation_id: "100",
            })),
            includes: { users: [{ id: "2", username: "fake_author", name: "Synthetic author" }] },
            meta: { result_count: 100, ...(calls < 11 ? { next_token: `fake-page-${calls}` } : {}) },
          }),
        };
      } },
    });
    let token = null, stored = 0, reported = 0;
    do {
      const result = value(await adapter.fetchPage(page({
        stream, rootExternalId: root, conversationId: root, targetHandle: "satyanadella",
        lowerBound: { kind: search ? "time" : "snowflake", value: null },
        startTime: new Date(clock.now() - 86400_000).toISOString(),
        requestedPageSize: 100, pageToken: token,
      }), context(clock)));
      stored += result.posts.length;
      reported += result.resultCount;
      assert.equal(result.authors[0].externalId, "2");
      assert.equal(result.returnedPostIds.length, 100);
      token = result.nextToken;
    } while (token);
    assert.equal(calls, 11);
    assert.equal(stored, 1100);
    assert.equal(reported, 1100);
  }
});

test("ST21 quote page exposes an older-window stop while retaining raw billing resources", async () => {
  const fixture = scripted([step(okResponse({
    data: [
      { id: "200", author_id: "2", text: "Synthetic new quote", created_at: f.mappingNow },
      { id: "100", author_id: "3", text: "Synthetic old quote", created_at: "2025-12-20T00:00:00.000Z" },
    ],
    includes: { users: [{ id: "2", username: "fake_new" }, { id: "3", username: "fake_old" }] },
    meta: { result_count: 2, next_token: "fake-more-old" },
  }), "/2/tweets/100/quote_tweets")], { rootRelations: () => ["authored"] });
  const result = value(await fixture.adapter.fetchPage(page({
    stream: "quotes:100", rootExternalId: "100", startTime: "2025-12-29T00:00:00.000Z",
  }), context(fixture.clock)));
  assert.deepEqual(result.posts.map(post => post.externalId), ["200"]);
  assert.equal(result.outsideWindow, true);
  assert.equal(result.resultCount, 2);
  assert.deepEqual(result.returnedPostIds, ["200", "100"]);
  assert.equal(result.authors.length, 2);
  fixture.script.assertDone();
});

test("ST21 credits exhaustion is distinct from ordinary transient rate limiting", async () => {
  for (const [status, body, expected] of [
    [402, { title: "Payment Required" }, "x_credits_exhausted"],
    [429, { type: "https://api.x.com/2/problems/usage-capped", title: "UsageCapExceeded" }, "x_credits_exhausted"],
    [429, { title: "Too Many Requests" }, "rate_limited"],
  ]) {
    const fixture = scripted([step({ httpStatus: status, body, retryAfterHeader: null })]);
    error(await fixture.adapter.fetchPage(page(), context(fixture.clock)), expected, status);
    fixture.script.assertDone();
  }
});

test("ST21 mention queries reject handle injection without an HTTP request", async () => {
  const fixture = scripted([]);
  for (const targetHandle of [undefined, "satya OR from:other", "satya?x", "satya\nother"]) {
    error(await fixture.adapter.fetchPage(page({
      stream: "mentions_search", targetHandle, lowerBound: { kind: "time", value: null },
    }), context(fixture.clock)), "invalid_payload");
  }
  fixture.script.assertDone();
});

test("ST21 fixed cold-start search keeps its exact start across the safety margin and refuses an expired window", async () => {
  const clock = new Clock();
  const startTime = new Date(clock.now() - 7 * 86400_000 + 300_000).toISOString();
  clock.elapse(5000);
  const fixture = scripted([
    step(okResponse({ data: [], meta: { result_count: 0, next_token: "fake-fixed-token" } }),
      "/2/tweets/search/recent", { start_time: startTime }),
    step(okResponse({ data: [], meta: { result_count: 0 } }),
      "/2/tweets/search/recent", { start_time: startTime, next_token: "fake-fixed-token" }),
  ], { clock });
  const request = page({
    stream: "mentions_search", targetHandle: "satyanadella", startTime, fixedWindow: true,
    lowerBound: { kind: "time", value: null },
  });
  const first = value(await fixture.adapter.fetchPage(request, context(clock)));
  clock.elapse(5000);
  value(await fixture.adapter.fetchPage({ ...request, pageToken: first.nextToken }, context(clock)));
  clock.elapse(300_000);
  error(await fixture.adapter.fetchPage(request, context(clock)), "outside_7d_window");
  fixture.script.assertDone();
});

test("ST21 missing-author lookup is bounded GET with validated expanded profiles", async () => {
  const fixture = scripted([step(okResponse({
    data: [{ id: "2", username: "fake_two", name: "Synthetic Two" }, { id: "3", username: "fake_three" }],
  }), "/2/users", { ids: "2,3", "user.fields": "id,username,name" })]);
  const authors = value(await fixture.adapter.lookupAuthors(["2", "3", "2"], context(fixture.clock)));
  assert.deepEqual(authors, {
    authors: [
      { externalId: "2", handle: "fake_two", name: "Synthetic Two" },
      { externalId: "3", handle: "fake_three", name: null },
    ],
    errors: [],
  });
  for (const ids of [[], Array(101).fill("2"), ["bad"]]) {
    error(await fixture.adapter.lookupAuthors(ids, context(fixture.clock)), "invalid_payload");
  }
  fixture.script.assertDone();
});

test("ST21 author lookup preserves sanitized per-ID failures without exposing provider values", async () => {
  const fixture = scripted([step(okResponse({
    data: [
      { id: "2", username: "fake_two", name: "Synthetic Two" },
      { id: "3", username: "contradictory_three", name: "Returned with per-ID error" },
    ],
    errors: [{
      resource_id: "3", type: "https://api.x.com/2/problems/resource-not-found",
      title: "Not Found Error", parameters: { ids: ["3"] }, detail: "private provider detail",
    }],
  }), "/2/users", { ids: "2,3", "user.fields": "id,username,name" })]);
  const result = value(await fixture.adapter.lookupAuthors(["2", "3"], context(fixture.clock)));
  assert.deepEqual(result.authors, [
    { externalId: "2", handle: "fake_two", name: "Synthetic Two" },
    { externalId: "3", handle: "contradictory_three", name: "Returned with per-ID error" },
  ]);
  assert.deepEqual(result.errors, [{
    externalId: "3",
    problem: { httpStatus: 200, errorType: "resource-not-found", errorTitle: "Not Found Error", parameters: ["ids"] },
  }]);
  assert.equal(JSON.stringify(result).includes("private provider detail"), false);
  fixture.script.assertDone();
});

test("ST21 fixed windows send their end to timeline, mentions and searches but filter quotes locally", async () => {
  const startTime = "2025-12-29T00:00:00.000Z";
  const endTime = "2025-12-31T12:00:00.000Z";
  for (const stream of ["authored_timeline", "mentions", "mentions_search", "replies:100", "quotes:100"]) {
    const search = stream === "mentions_search" || stream.startsWith("replies:");
    const quotes = stream.startsWith("quotes:");
    const root = stream.includes(":") ? "100" : null;
    const path = quotes ? "/2/tweets/100/quote_tweets" : search ? "/2/tweets/search/recent"
      : `/2/users/1/${stream === "mentions" ? "mentions" : "tweets"}`;
    const fixture = scripted([step(okResponse({ data: [
      { id: "200", author_id: "2", text: "Synthetic selected post", created_at: "2025-12-31T00:00:00.000Z" },
      { id: "300", author_id: "2", text: "Synthetic newer post", created_at: f.mappingNow },
    ], meta: { result_count: 2 } }), path)], { rootRelations: () => ["authored"] });
    const result = value(await fixture.adapter.fetchPage(page({
      stream, rootExternalId: root, conversationId: root, targetHandle: "satyanadella",
      lowerBound: { kind: search ? "time" : "snowflake", value: null },
      startTime, endTime, fixedWindow: true,
    }), context(fixture.clock)));
    assert.equal(fixture.script.calls[0].query.end_time, quotes ? undefined : endTime);
    assert.deepEqual(result.posts.map(post => post.externalId), ["200"]);
    assert.equal(result.resultCount, 2);
    assert.deepEqual(result.returnedPostIds, ["200", "300"]);
    fixture.script.assertDone();
  }
});
