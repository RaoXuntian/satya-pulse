import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, scryptSync } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const build = path.join(root, ".test-build", `http-${randomUUID()}`);
mkdirSync(build, { recursive: true });
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(process.execPath, [
  "node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
  "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", build,
  ...["targets", "overview", "posts", "posts/[id]", "sync", "sync/[jobId]"].map((p) => `src/app/api/${p}/route.ts`),
], { cwd: root, stdio: "inherit" });
const require = createRequire(import.meta.url);
const load = (file) => require(path.join(build, "lib", `${file}.js`));
const { createHttpHandlers } = load("http/handlers");
const { createApplicationProvider, getApplication } = load("http/application");
const { createDemoApplication } = load("runtime/application");
const { utcDate } = load("http/validation");
const { adminCookie, createAdminSession } = load("http/admin-auth");
const targetId = "11111111-1111-4111-8111-111111111111";
const salt = Buffer.alloc(16, 1);
const passwordHash = `scrypt$32768$8$1$${salt.toString("hex")}$${scryptSync("synthetic-admin-password", salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString("hex")}`;
const environment = { SATYA_PULSE_LOCAL_ISOLATION: "loopback-no-proxy-v1",
  SATYA_PULSE_ADMIN_PASSWORD_HASH: passwordHash, SATYA_PULSE_AUTH_SECRET: "synthetic-only-signing-key".repeat(2) };
const cookie = `${adminCookie}=${createAdminSession(environment)}`;
const scope = `mode=demo&targetId=${targetId}`;
const origin = "http://127.0.0.1:3000";
const request = (query = scope, options = {}) => new Request(`${origin}/api/test${query ? `?${query}` : ""}`,
  { ...options, headers: { cookie, ...options.headers } });
const post = (body = { mode: "demo", targetId }, options = {}) => request("", {
  method: "POST", headers: { origin, "content-type": "application/json", ...options.headers },
  body: typeof body === "string" ? body : JSON.stringify(body), ...options,
});
const handlers = (extra = {}) => createHttpHandlers({
  environment, application: createApplicationProvider({}), log() {}, ...extra,
});
async function body(response, status = 200) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}

test("read routes use shared queries, real external IDs and no implicit job/analysis/sequence change", async () => {
  const app = createDemoApplication();
  await app.initialize();
  const before = app.readSnapshot();
  const h = handlers({ application: async () => app });
  const targets = await body(await h.targets(request("mode=demo")));
  assert.equal(targets.data.targets[0].id, targetId);
  assert.equal(targets.data.targets[0].externalId, null);
  const overview = await body(await h.overview(request()));
  const feed = await body(await h.posts(request(`${scope}&filter=feedback`)));
  assert.equal(overview.data.feedbackCount, feed.data.posts.length);
  assert.equal(feed.data.unknownIdentityCount, overview.data.unknownIdentityCount);
  assert.ok(feed.data.unknownIdentityCount > 0);
  const detail = await body(await h.detail(request(), "100"));
  assert.equal(detail.data.post.externalId, "100");
  assert.notEqual(detail.data.post.id, "100");
  assert.ok(detail.data.thread.length <= 20);
  await body(await h.detail(request(), "900000001"), 404);
  await body(await h.job(request(), randomUUID()), 404);
  assert.deepEqual(app.readSnapshot(), before);
  assert.deepEqual(before.store.metadata.jobs, []);
});

test("all malformed surfaces fail validation before provider access", async () => {
  let composed = 0;
  const h = handlers({ application: () => { composed++; throw Error("not called"); } });
  const cases = [
    ["targets", "mode=demo&mode=demo"], ["targets", "mode=DEMO"], ["targets", ""],
    ["targets", "mode=demo&targetId=x"], ["targets", "mode=demo&credentials=x"],
    ["overview", `${scope}&budget=100`], ["overview", `${scope}&from=2026-02-29`],
    ["overview", `${scope}&through=2026-11-31`], ["overview", `${scope}&from=2026-11-02&through=2026-11-01`],
    ["overview", `${scope}&from=2026-11-01T24:00:00Z`], ["overview", `${scope}&from=2026-11-01T00:00:00+01:00`],
    ["overview", `${scope}&from=`], ["overview", `${scope}&filter=unknown`],
    ["posts", `${scope}&pageSize=21`], ["posts", `${scope}&pageSize=0`],
    ["posts", `${scope}&pageSize=01`], ["posts", `${scope}&pageSize=1.5`],
    ["posts", `${scope}&cursor=`], ["posts", `${scope}&cursor=${"A".repeat(2049)}`],
    ["posts", `${scope}&relation=reply`], ["posts", `${scope}&sentiment=happy`],
    ["posts", `${scope}&theme=__proto__`], ["posts", `${scope}&search=${"a".repeat(201)}`],
    ["posts", `${scope}&targetId=${targetId}`], ["posts", `${scope}&%6dode=demo`],
    ["posts", "mode=demo&targetId=not-a-uuid"], ["posts", `mode=demo&targetId=${targetId.toUpperCase().replace("1111", "AAAA")}`],
    ["detail", `${scope}&filter=all`, "100"], ["detail", scope, "00100"],
    ["detail", scope, "-100"], ["detail", scope, targetId], ["detail", scope, "1".repeat(21)],
    ["job", `${scope}&pageSize=1`, randomUUID()], ["job", scope, "job-1"],
    ["sync", `${scope}`],
  ];
  for (const [surface, query, id] of cases) {
    const response = await h[surface](request(query, surface === "sync" ? { method: "POST", headers: { origin } } : {}), id);
    assert.equal(response.status, 400, `${surface}: ${query}: ${id}`);
  }
  assert.equal(composed, 0);
});

test("collection contention is 409 and only a persisted incremental job is exposed for recovery", async () => {
  const app = createDemoApplication();
  await app.initialize();
  const jobId = randomUUID();
  const expiresAt = "2026-11-12T12:00:00.000Z";
  for (const result of [{ kind: "busy", jobId, expiresAt }, { kind: "rejected", code: "active_lease" }]) {
    const h = handlers({ application: async () => ({ ...app, runSync: async () => result }) });
    const response = await body(await h.sync(post()), 409);
    assert.equal(response.error.code, "active_lease");
    if (result.kind === "busy") {
      assert.equal(response.jobId, jobId);
      assert.equal(response.leaseExpiresAt, expiresAt);
    } else {
      assert.equal(Object.hasOwn(response, "jobId"), false);
      assert.equal(Object.hasOwn(response, "leaseExpiresAt"), false);
    }
  }
});

test("strict UTC inclusive days, leap days, and full UTC timestamps", async () => {
  assert.equal(utcDate("2024-02-29", false), "2024-02-29T00:00:00.000Z");
  assert.equal(utcDate("2024-02-29", true), "2024-02-29T23:59:59.999Z");
  assert.equal(utcDate("2026-11-01T12:00:00Z", false), "2026-11-01T12:00:00.000Z");
  const h = handlers();
  const all = await body(await h.overview(request()));
  const day = await body(await h.overview(request(`${scope}&from=2026-11-01&through=2026-11-01`)));
  assert.equal(day.data.feedbackCount, all.data.feedbackCount);
  const outside = await body(await h.posts(request(`${scope}&from=2026-11-02`)));
  assert.deepEqual(outside.data.posts, []);
});

test("cursor binds filter, target, detail root and normalized dates", async () => {
  const h = handlers();
  const first = await body(await h.posts(request(`${scope}&pageSize=1&from=2026-11-01`)));
  assert.ok(first.nextCursor);
  const next = await body(await h.posts(request(`${scope}&pageSize=1&from=2026-11-01T00:00:00.000Z&cursor=${first.nextCursor}`)));
  assert.notEqual(next.data.posts[0].externalId, first.data.posts[0].externalId);
  for (const change of ["filter=feedback", "search=synthetic", "through=2026-11-01", "theme=security"]) {
    await body(await h.posts(request(`${scope}&from=2026-11-01&cursor=${first.nextCursor}&${change}`)), 400);
  }
  await body(await h.detail(request(`${scope}&cursor=${first.nextCursor}`), "100"), 400);
  await body(await h.posts(request(`${scope}&cursor=notjson`)), 400);
  const thread = await body(await h.detail(request(`${scope}&pageSize=1`), "100"));
  await body(await h.detail(request(`${scope}&cursor=${thread.nextCursor}`), "200"), 400);
});

test("malformed cursor structure fails before composition, including Live requests", async () => {
  let composed = 0;
  const h = handlers({ application: () => { composed++; throw Error("not called"); } });
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const valid = { identity: "a".repeat(64), externalId: "100", postedAt: "2026-11-01T12:00:00.000Z" };
  for (const cursor of [
    "notjson", encode(null), encode([]), encode({}), encode({ ...valid, externalId: "0100" }),
    encode({ ...valid, postedAt: "2026-02-29T12:00:00.000Z" }), encode({ ...valid, identity: [] }),
    encode({ ...valid, extra: "unexpected" }),
  ]) {
    for (const selected of ["demo", "live"]) {
      await body(await h.posts(request(`mode=${selected}&targetId=${targetId}&cursor=${cursor}`)), 400);
      await body(await h.detail(request(`mode=${selected}&targetId=${targetId}&cursor=${cursor}`), "100"), 400);
    }
  }
  assert.equal(composed, 0);
});

test("unknown/disabled target and absent post/job are 404, never an empty chart", async () => {
  const h = handlers();
  const other = `mode=demo&targetId=${randomUUID()}`;
  for (const method of ["overview", "posts"]) await body(await h[method](request(other)), 404);
  await body(await h.detail(request(other), "100"), 404);
  await body(await h.job(request(other), randomUUID()), 404);
  await body(await h.sync(post({ mode: "demo", targetId: randomUUID() })), 404);
  const app = createDemoApplication(); await app.initialize();
  const disabled = handlers({ application: async () => ({ ...app, listTargets: () => app.listTargets().map((t) => ({ ...t, enabled: false })) }) });
  await body(await disabled.overview(request()), 404);
});

test("local guard requires launcher attestation, exact origin, and rejects spoof/credentials on every surface", async () => {
  let accesses = 0;
  const application = () => { accesses++; throw Error("must not compose"); };
  for (const name of ["targets", "overview", "posts", "detail", "job", "sync"]) {
    for (const headers of [
      { host: "evil.example" }, { origin: "http://evil.example" }, { forwarded: "for=127.0.0.1" },
      { "x-forwarded-for": "1.2.3.4" }, { "x-forwarded-for": "127.0.0.1, 1.2.3.4" },
      { "x-forwarded-host": "evil.example" }, { "sec-fetch-site": "cross-site" },
      { "x-forwarded-proto": "https" },
      { "x-forwarded-port": "4000" },
      { authorization: "Bearer SYNTHETIC_SENTINEL" }, { "x-api-key": "SYNTHETIC_SENTINEL" },
    ]) {
      const req = name === "sync" ? post(undefined, { headers }) : request(name === "targets" ? "mode=demo" : scope, { headers });
      await body(await handlers({ application })[name](req, name === "detail" ? "100" : randomUUID()), 403);
    }
    const req = name === "sync" ? post() : request(name === "targets" ? "mode=demo" : scope);
    await body(await handlers({ application, environment: {} })[name](req, "100"), name === "sync" ? 401 : 403);
  }
  await body(await handlers({ application }).sync(post(undefined, { headers: { "content-type": "application/json" } })), 403);
  assert.equal(accesses, 0);
  const local = request("mode=demo", { headers: {
    host: "127.0.0.1:3000", "x-forwarded-host": "127.0.0.1:3000",
    "x-forwarded-for": "127.0.0.1", "x-forwarded-proto": "http", "x-forwarded-port": "3000",
  } });
  await body(await handlers().targets(local));
});

test("mode/environment conflicts and invalid trusted scenarios cannot construct Demo or read credentials", async () => {
  let composed = 0;
  const application = () => { composed++; throw Error("must not compose"); };
  for (const server of ["live", "invalid", ""]) {
    for (const selected of ["demo", "live"]) {
      const env = { ...environment, SATYA_PULSE_MODE: server,
        get SATYA_PULSE_DEMO_SCENARIO() { throw Error("Live must not read Demo config"); },
        get X_BEARER_TOKEN() { throw Error("must not read token"); },
      };
      const h = handlers({ environment: env, application });
      for (const surface of ["targets", "overview", "posts", "detail", "job", "sync"]) {
        const req = surface === "sync" ? post({ mode: selected, targetId }) :
          request(surface === "targets" ? `mode=${selected}` : `mode=${selected}&targetId=${targetId}`);
        const value = await body(await h[surface](req, surface === "detail" ? "100" : randomUUID()), 503);
        assert.equal(value.mode, "live"); assert.equal(value.usedSampleData, false);
        assert.equal("coverage" in value, false);
      }
    }
  }
  const live = await body(await handlers({ application }).posts(request(`mode=live&targetId=${targetId}`)), 503);
  assert.deepEqual(live.data.posts, []);
  await body(await handlers({ application, environment: { ...environment, SATYA_PULSE_DEMO_SCENARIO: "typo" } }).targets(request("mode=demo")), 503);
  assert.equal(composed, 0);
  for (const response of [
    await handlers({ application }).posts(request("mode=live&targetId=invalid")),
    await handlers({ application }).sync(post({ mode: "live", targetId: "invalid" })),
  ]) {
    const value = await body(response, 400);
    assert.equal(value.mode, "live"); assert.equal(value.usedSampleData, false);
  }
  for (const [response, status] of [
    [await handlers({ application }).posts(request("mode=live&targetId=invalid")), 400],
    [await handlers({ application, environment: {} }).posts(request(`mode=live&targetId=${targetId}`)), 403],
  ]) {
    const value = await body(response, status);
    assert.deepEqual(value.data.posts, []);
    assert.equal(value.usedSampleData, false);
  }
});

test("POST body is exact bounded JSON, including streamed bytes, duplicate keys and content types", async () => {
  let composed = 0;
  const h = handlers({ application: () => { composed++; throw Error("must not compose"); } });
  for (const value of [
    {}, [], null, { mode: "demo" }, { mode: "demo", targetId, budget: 10 },
    { mode: "demo", targetId, scenario: "partial" }, { mode: "demo", targetId, url: "https://example.invalid" },
    { mode: "demo", targetId, token: "SYNTHETIC_SENTINEL" }, { mode: "Demo", targetId },
    "{", `{"mode":"demo","mode":"demo","targetId":"${targetId}"}`,
    `{"mode":1,"mode":"demo","targetId":"${targetId}"}`, " ".repeat(1025),
  ]) await body(await h.sync(post(value)), 400);
  for (const headers of [
    { "content-type": "text/plain" }, { "content-type": "application/json", "content-length": "1025" },
    { "content-type": "application/json", "content-encoding": "gzip" },
  ]) await body(await h.sync(post(undefined, { headers: { origin, ...headers } })), 400);
  const streamed = new Request(`${origin}/api/sync`, {
    method: "POST", headers: { cookie, origin, "content-type": "application/json", "content-length": "1" },
    body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1025)); c.close(); } }), duplex: "half",
  });
  await body(await h.sync(streamed), 400);
  assert.equal(composed, 0);
});

test("constructor provider single initialization, shared bundle identity, sticky failure and config mismatch", async () => {
  let created = 0, initialized = 0;
  const app = createDemoApplication();
  const provider = createApplicationProvider({}, () => {
    created++; return { ...app, initialize: async () => { initialized++; await app.initialize(); } };
  });
  const [a, b] = await Promise.all([provider("standard"), provider("standard")]);
  assert.equal(a, b); assert.equal(created, 1); assert.equal(initialized, 1);
  assert.throws(() => provider("partial"));
  const file = path.join(build, "lib/http/application.js");
  delete require.cache[file];
  assert.equal(await getApplication("standard"), await require(file).getApplication("standard"));
  let attempts = 0;
  const failed = createApplicationProvider({}, () => {
    attempts++; return { ...app, initialize: async () => { throw Error("SYNTHETIC_SECRET post text"); } };
  });
  const logs = [];
  const h = handlers({ application: failed, log: (data) => logs.push(data) });
  for (let i = 0; i < 2; i++) {
    const value = await body(await h.targets(request("mode=demo")), 500);
    assert.equal(value.error.code, "unexpected_internal");
    assert.match(value.correlationId, /^[0-9a-f-]{36}$/);
    assert.equal(JSON.stringify(value).includes("SYNTHETIC_SECRET"), false);
  }
  assert.equal(attempts, 1);
  assert.deepEqual(Object.keys(logs[0]).sort(), ["code", "correlationId", "surface"]);
});

test("actual standard and partial jobs persist public DTO only and GET never restarts", async () => {
  const now = Date.now();
  const clocks = { wallNow: () => now, monotonicNow: () => 0 };
  for (const scenario of ["standard", "partial"]) {
    const app = createDemoApplication({ scenario, clocks }); await app.initialize();
    const h = handlers({ application: async () => app });
    const result = await body(await h.sync(post()));
    assert.equal(result.data.status, scenario === "partial" ? "partial" : "succeeded");
    assert.deepEqual(Object.keys(result.data).sort(), ["finishedAt", "jobId", "startedAt", "status"]);
    assert.equal(result.coverage.jobStatus, result.data.status);
    const snapshot = app.readSnapshot();
    const job = await body(await h.job(request(), result.data.jobId));
    assert.deepEqual(job, result);
    assert.deepEqual(app.readSnapshot(), snapshot);
    const feed = await body(await h.posts(request()));
    assert.ok(feed.data.posts.some((p) => p.externalId === "500"));
    if (scenario === "partial") assert.ok(result.coverage.errors.some((e) => e.code === "permission_denied"));
  }
});

test("persisted failed job maps 502, interrupted ownership maps noncompletion, throws are sanitized", async () => {
  const app = createDemoApplication(); await app.initialize();
  const real = await app.runSync();
  const failed = { ...real.job, status: "failed", errors: [{ code: "permission_denied" }],
    coverage: { ...real.job.coverage, jobStatus: "failed" } };
  const h = handlers({ application: async () => ({ ...app, runSync: async () => ({ kind: "finished", job: failed }), readJob: () => failed }) });
  const result = await body(await h.sync(post()), 502);
  assert.equal(result.error.code, "permission_denied");
  assert.equal(result.jobId, failed.id); assert.equal(result.data.status, "failed");
  const persisted = await body(await h.job(request(), result.jobId));
  assert.equal(persisted.data.status, "failed");
  const exhausted = { ...failed, errors: [{ code: "x_credits_exhausted" }] };
  const exhaustedHandlers = handlers({ application: async () => ({ ...app,
    runSync: async () => ({ kind: "finished", job: exhausted }), readJob: () => exhausted,
  }) });
  const credits = await body(await exhaustedHandlers.sync(post()), 429);
  assert.equal(credits.error.code, "x_credits_exhausted");
  assert.equal(credits.jobId, failed.id);
  for (const kind of ["lease_lost", "deadline_exceeded"]) {
    const lost = handlers({ application: async () => ({ ...app, runSync: async () => ({ kind, jobId: failed.id }) }) });
    const value = await body(await lost.sync(post()), 503);
    assert.equal(value.error.code, kind);
  }
  for (const method of ["readSnapshot", "runSync", "readJob"]) {
    const broken = handlers({ application: async () => ({ ...app, [method]: () => { throw Error("SYNTHETIC_SECRET body"); } }) });
    const result = method === "runSync" ? await broken.sync(post()) : method === "readJob"
      ? await broken.job(request(), failed.id) : await broken.overview(request());
    const value = await body(result, 500);
    assert.equal(value.error.code, "unexpected_internal"); assert.ok(value.correlationId);
    assert.equal(JSON.stringify(value).includes("SYNTHETIC_SECRET"), false);
    assert.equal("data" in value, false);
  }
});

test("request abort signal propagates without replacing persisted state", async () => {
  const app = createDemoApplication(); await app.initialize();
  const controller = new AbortController();
  let received;
  const h = handlers({ application: async () => ({
    ...app, async runSync(id, input) { received = input.signal; controller.abort(); return app.runSync(id, input); },
  }) });
  const req = post(undefined, { signal: controller.signal });
  await body(await h.sync(req), 400);
  assert.equal(received, req.signal);
  assert.equal(received.aborted, true);
  assert.equal(app.readSnapshot().store.metadata.jobs.length, 0);
});

test("every documented filter/theme/relation/sentiment is accepted without triggering sync", async () => {
  const h = handlers();
  for (const [key, values] of Object.entries({
    filter: ["all", "authored", "feedback", "unknown_identity", "mention", "reply", "quote",
      "positive", "neutral", "negative", "uncertain", "ok", "low_confidence", "unsupported_lang", "empty",
      "withheld", "unknown_availability", "missing"],
    theme: ["ai/copilot", "windows", "azure/cloud", "security", "layoffs/org", "gaming/xbox", "openai", "regulation", "other"],
    relation: ["authored", "mention", "replied_to", "quoted"],
    sentiment: ["positive", "neutral", "negative", "uncertain"],
  })) for (const value of values) {
    const response = await body(await h.posts(request(`${scope}&${key}=${encodeURIComponent(value)}`)));
    assert.equal(response.coverage.jobStatus, undefined);
  }
});

test("bounded body decoder rejects invalid UTF-8, slow streams, and early disconnect without composition", async () => {
  let composed = 0;
  const h = handlers({ application: () => { composed++; throw Error("not called"); } });
  const headers = { origin, "content-type": "application/json" };
  await body(await h.sync(request("", { method: "POST", headers, body: new Uint8Array([0xff]) })), 400);
  let cancelled = false;
  const slow = request("", {
    method: "POST", headers, duplex: "half",
    body: new ReadableStream({ cancel() { cancelled = true; } }),
  });
  await body(await h.sync(slow), 400);
  assert.equal(cancelled, true);
  const controller = new AbortController();
  const req = request("", { method: "POST", headers, duplex: "half", signal: controller.signal, body: new ReadableStream() });
  const pending = h.sync(req);
  controller.abort();
  await body(await pending, 400);
  assert.equal(composed, 0);
});

test("internal failed job retains its persisted ID with sanitized correlation metadata", async () => {
  const app = createDemoApplication(); await app.initialize();
  const { job } = await app.runSync();
  const logs = [];
  const failed = { ...job, status: "failed", errors: [{ code: "unexpected_internal" }],
    coverage: { ...job.coverage, jobStatus: "failed" } };
  const h = handlers({ log: (data) => logs.push(data), application: async () => ({
    ...app, runSync: async () => ({ kind: "finished", job: failed }),
  }) });
  const value = await body(await h.sync(post()), 500);
  assert.equal(value.jobId, job.id); assert.equal(value.data.status, "failed");
  assert.equal(value.error.code, "unexpected_internal");
  assert.equal(logs[0].correlationId, value.correlationId);
  assert.deepEqual(Object.keys(logs[0]).sort(), ["code", "correlationId", "surface"]);
});

test("reclaimed job reads and ownership-loss responses never borrow successor coverage", async () => {
  const { createDemoStore } = load("store/index");
  const { DemoLeaseStore } = load("sync/lease");
  const { createDemoSyncConfig } = load("sync/demo-config");
  const { demoCoverage } = load("sync/job");
  let now = Date.parse("2026-11-08T00:00:00.000Z");
  const clocks = { wallNow: () => now, monotonicNow: () => now };
  const store = createDemoStore();
  await store.addTarget({ id: targetId, externalId: "1", handle: "satyanadella" });
  const config = createDemoSyncConfig();
  const lease = new DemoLeaseStore(store, { transactionTimeoutMs: 2000, clocks });
  const first = (await lease.beginJob(config, "demo")).token;
  const originalAt = new Date(now).toISOString();
  await lease.withLease(first, first.expiresAt, async ({ repositories: tx }) => {
    tx.metadataSet("jobs", first.jobId, {
      ...tx.metadataGet("jobs", first.jobId),
      orchestration: { targetId, newRootIds: [], revisitRootIds: [], originalDueRootCount: 0,
        streams: { authored_timeline: { completed: true, attempts: 1, at: originalAt } } },
    });
  });
  now += config.maxRuntimeMs + config.leaseGraceMs + 1;
  const second = (await lease.beginJob(config, "demo")).token;
  const currentJob = () => store.snapshot().metadata.jobs.find(([id]) => id === second.jobId)[1];
  const successorCoverage = {
    ...demoCoverage(store.snapshot(), targetId, config, new Date(now).toISOString(), currentJob()),
    jobStatus: "succeeded", errors: [],
  };
  await lease.finishJob(second, "succeeded", successorCoverage);
  const app = {
    listTargets: () => [{ id: targetId, externalId: "1", handle: "satyanadella", displayName: "Synthetic", enabled: true }],
    readJob: (id) => store.snapshot().metadata.jobs.find(([key]) => key === id)?.[1] ?? null,
    readSnapshot: () => ({
      mode: "demo", target: store.snapshot().targets[0], store: store.snapshot(), analyzerVersion: config.analyzerVersion,
      analyses: [], postIds: new Map(), coverage: currentJob().coverage,
    }),
  };
  assert.equal(app.readJob(first.jobId).status, "interrupted");
  assert.equal(app.readJob(first.jobId).coverage, null);
  const before = store.snapshot();
  const h = handlers({ application: async () => app });
  const responses = [await body(await h.job(request(), first.jobId))];
  for (const kind of ["lease_lost", "deadline_exceeded"]) {
    const lost = handlers({ application: async () => ({ ...app,
      runSync: async () => ({ kind, jobId: first.jobId }),
    }) });
    responses.push(await body(await lost.sync(post()), 503));
  }
  for (const value of responses) {
    assert.equal(value.data.jobId, first.jobId);
    assert.equal(value.data.status, "interrupted");
    assert.equal(value.coverage.jobStatus, "interrupted");
    assert.ok(value.coverage.errors.some((error) => error.code === "lease_expired"));
    assert.equal(value.coverage.streams.find((s) => s.stream === "authored_timeline").lastCompletedAt, originalAt);
    assert.notDeepEqual(value.coverage, successorCoverage);
  }
  assert.deepEqual(store.snapshot(), before);
});
