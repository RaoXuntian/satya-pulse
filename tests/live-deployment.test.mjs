import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";
import { createIsolatedPostgres } from "../src/lib/db/testing/postgres-cluster.mjs";

const root = process.cwd();
const output = path.join(root, ".test-build", `live-${randomUUID()}`);
mkdirSync(output, { recursive: true });
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
  "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", output,
  "src/lib/live/application.ts", "src/lib/http/handlers.ts"], { stdio: "inherit" });
const require = createRequire(import.meta.url);
const load = name => require(path.join(output, "lib", `${name}.js`));
const { authorizeRemoteRequest } = load("http/deployment");
const { createHttpHandlers } = load("http/handlers");
const { createLiveXAdapter } = load("platforms/x/live");
const { readLiveSettings } = load("live/config");
const { databaseIdentity, initializeLiveTarget } = load("live/database");
const { createLiveApplication } = load("live/application");
const { createDemoSyncConfig } = load("sync/demo-config");
const { runLiveSync } = load("live/runner");
const { inTransaction } = load("db/repositories");
const { reserveReadCredits, readUnits } = load("live/credits");
const { createXLoginHandlers, authorizeSignedInRefresh } = load("http/x-login");

const origin = "https://synthetic.example";
const admin = "synthetic-admin-token-01234567890123456789";
const deployment = { SATYA_PULSE_DEPLOYMENT: "remote", SATYA_PULSE_MODE: "live", SATYA_PULSE_PUBLIC_ORIGIN: origin, SATYA_PULSE_ADMIN_TOKEN: admin };
const context = () => ({ jobId: "test-job", epoch: "1", lane: "discovery", deadline: new Date(Date.now() + 5000).toISOString(), signal: new AbortController().signal });

test("remote reads are anonymous; writes require the server admin secret and reject cross-origin requests", () => {
  const request = (method, headers = {}) => new Request(`${origin}/api/targets`, { method, headers });
  assert.equal(authorizeRemoteRequest(request("GET"), false, deployment), true);
  for (const headers of [{}, { authorization: "Bearer wrong" }, { "x-forwarded-user": "admin" }, { origin: "https://attacker.example", authorization: `Bearer ${admin}` }]) {
    assert.equal(authorizeRemoteRequest(request("POST", headers), true, deployment), false);
  }
  assert.equal(authorizeRemoteRequest(request("POST", { authorization: `Bearer ${admin}` }), true, deployment), true);
  assert.equal(authorizeRemoteRequest(request("POST", { authorization: `Bearer ${admin}`, origin }), true, deployment), true);
  assert.throws(() => authorizeRemoteRequest(request("POST"), true, { ...deployment, SATYA_PULSE_ADMIN_TOKEN: "short" }));
  assert.throws(() => authorizeRemoteRequest(request("GET"), false, { ...deployment, SATYA_PULSE_PUBLIC_ORIGIN: "http://localhost:3000" }));
});

test("remote unconfigured Live never falls back to fixtures; anonymous sync fails before composition", async () => {
  let composed = 0;
  const h = createHttpHandlers({ environment: deployment, application: () => { composed++; throw Error("not allowed"); }, log() {} });
  const denied = await h.sync(new Request(`${origin}/api/sync`, { method: "POST" }));
  assert.equal(denied.status, 403);
  const blocked = await h.targets(new Request(`${origin}/api/targets?mode=live`));
  assert.equal(blocked.status, 503);
  assert.equal((await blocked.json()).usedSampleData, false);
  assert.equal(composed, 0);
});

test("authorized X transport uses fixed official origin and authorization per attempt, no redirects or body leaks", async () => {
  let attempts = 0;
  const options = {
    bearerToken: "synthetic-token", requestCapMs: 1000, frozenTargets: [], rootRelations: () => ["authored"],
    authorize: async request => { attempts++; assert.equal(request.path, "/2/users/by/username/satyanadella"); return true; },
    fetch: async (url, init) => {
      assert.equal(url.origin, "https://api.x.com");
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.authorization, "Bearer synthetic-token");
      return Response.json({ data: { id: "500", username: "satyanadella" } });
    },
  };
  assert.deepEqual(await createLiveXAdapter(options).resolveTarget("satyanadella", context()), { ok: true, value: { externalId: "500", handle: "satyanadella" } });
  assert.equal(attempts, 1);
  const denied = createLiveXAdapter({ ...options, authorize: async () => false, fetch: async () => { assert.fail("denied transport sent HTTP"); } });
  await assert.rejects(denied.resolveTarget("satyanadella", context()), /live_unavailable/);
  const oversized = createLiveXAdapter({ ...options, fetch: async () => new Response(" ".repeat(2 * 1024 * 1024 + 1)) });
  assert.equal((await oversized.resolveTarget("satyanadella", context())).error.code, "invalid_payload");
  assert.throws(() => createLiveXAdapter({ ...options, bearerToken: "not\nvalid" }));
});

function settingsFor(identity) {
  const scope = {
    designRevision: "synthetic-live-integration-test", environmentId: "synthetic-isolated-postgres",
    targetId: "22222222-2222-4222-8222-222222222222", databaseIdentity: identity, accountId: "synthetic-x-app",
    acceptedRunId: null, dataSnapshotId: null, applicationVersion: "synthetic-test",
  };
  const http = { taskId: "synthetic-bounded-test", operator: "synthetic-test-operator", kind: "sync",
    endpoints: ["/2/users/by/username/:username", "/2/users/:id/tweets", "/2/users/:id/mentions",
      "/2/tweets/:id/quote_tweets", "/2/tweets/search/recent", "/2/tweets"],
    fields: ["id", "username", "name", "text", "author_id", "lang", "created_at", "conversation_id", "referenced_tweets", "public_metrics", "withheld"],
    requestTypes: ["GET"], maxRequests: 30,
  };
  const config = { ...createDemoSyncConfig({ maxNewRoots: 1, maxRevisitRoots: 1, requestedPageSize: 10,
    t11: { perAnalysisBudgetMs: 500, requestCapMs: { resolveTarget: 2000, fetchPage: 2000, lookupPosts: 2000 }, commitGuardMs: 2000 } }), mode: "live" };
  return {
    scope, operator: http.operator, http, config, publicReadApproved: true, publicReadReference: "synthetic test only",
    credits: { id: "synthetic-grant", totalUnits: 1600, dailyUnits: 200 },
    hostRequestLimitMs: 30000, transactionTimeoutMs: 1500, retentionDays: 1,
    initialReplyFrom: new Date(Date.now() - 3 * 86400_000).toISOString(),
    evidence: ["implementation_assignment", "database_identity", "http_authorization", "endpoint_capabilities",
      "window_scope", "host_capabilities", "content_policy", "read_approval"].map(permission => ({
        ...scope, permission, approved: true, revoked: false, approver: "synthetic-test-only",
        approvedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        reviewCondition: "Synthetic only; no real permissions", references: ["synthetic-isolated-integration"],
        ...(permission === "http_authorization" ? { http } : {}),
      })),
  };
}

test("Live configuration requires explicit limits and real-scope evidence; tokens alone never approve it", () => {
  assert.throws(() => readLiveSettings({ DATABASE_URL: "synthetic", X_BEARER_TOKEN: "synthetic" }));
  const input = settingsFor("synthetic:db");
  const env = { DATABASE_URL: "synthetic", SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(input) };
  assert.equal(readLiveSettings(env).config.mode, "live");
  assert.equal(readLiveSettings(env).collectionLookbackHours, 24);
  const week = structuredClone(input);
  week.collectionLookbackHours = 168;
  assert.equal(readLiveSettings({ ...env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(week) }).collectionLookbackHours, 168);
  const oneHour = structuredClone(input);
  oneHour.collectionLookbackHours = 1;
  assert.equal(readLiveSettings({ ...env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(oneHour) }).collectionLookbackHours, 1);
  const file = path.join(output, "synthetic-settings.json");
  const { writeFileSync } = require("node:fs");
  writeFileSync(file, JSON.stringify(input), { mode: 0o600 });
  assert.equal(readLiveSettings({ DATABASE_URL: "synthetic", SATYA_PULSE_LIVE_SETTINGS_FILE: file }).config.mode, "live");
  assert.throws(() => readLiveSettings({ ...env, SATYA_PULSE_LIVE_SETTINGS_FILE: file }));
  assert.throws(() => readLiveSettings({ ...env, SATYA_PULSE_APPLICATION_VERSION: "another-build" }));
  for (const mutate of [
    value => { value.config.mode = "demo"; },
    value => { value.config.t11.commitGuardMs = 0; },
    value => { value.retentionDays = null; },
    value => { value.http.maxRequests = "30"; },
    value => { value.evidence[0].approved = "true"; },
    value => { value.scope.databaseIdentity = null; },
    value => { value.collectionLookbackHours = 0; },
    value => { value.collectionLookbackHours = 169; },
    value => { value.collectionLookbackHours = 24.5; },
    value => { value.collectionLookbackHours = "168"; },
  ]) {
    const invalid = structuredClone(input); mutate(invalid);
    assert.throws(() => readLiveSettings({ ...env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(invalid) }));
  }
});

test("a 7-day lookback opens a new mentions window and imports posts older than the frozen 24h cutoff", async () => {
  const cluster = await createIsolatedPostgres();
  const { pool } = cluster;
  const originalFetch = globalThis.fetch;
  try {
    for (const file of readdirSync(path.join(root, "db/migrations")).filter(file => file.endsWith(".sql")).sort()) {
      await pool.query(readFileSync(path.join(root, "db/migrations", file), "utf8"));
    }
    const identity = await inTransaction(pool, databaseIdentity);
    const raw = settingsFor(identity);
    raw.collectionLookbackHours = 168;
    raw.initialReplyFrom = new Date(Date.now() - 8 * 86400_000).toISOString();
    const env = { ...deployment, DATABASE_URL: "injected-owned-test-pool", X_BEARER_TOKEN: "synthetic-not-real-token",
      SATYA_PULSE_X_SEND_ENABLED: "true", SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(raw) };
    const settings = readLiveSettings(env);
    assert.equal(settings.collectionLookbackHours, 168);
    await initializeLiveTarget(pool, settings);
    const frozenStart = new Date(Date.now() - 86400_000).toISOString();
    const openWindow = {
      windowId: "old-window", recoveryGeneration: 0,
      lowerBound: { kind: "snowflake", value: "9000" }, pageToken: "frozen-24h-token",
      candidateHighWater: { kind: "snowflake", value: "9000" }, pagesCommitted: 1,
      automaticRescanCount: 0, queryStartTime: frozenStart,
    };
    await pool.query(
      `INSERT INTO sync_checkpoints
         (watch_target_id, stream_key, cursor_kind, completed_through, open_window,
          window_id, recovery_generation, stream_status, reason)
       VALUES ($1,'mentions','snowflake',$2::jsonb,$3::jsonb,'old-window',0,'truncated','page_or_request_cap')`,
      [settings.scope.targetId, JSON.stringify({ kind: "snowflake", value: "9000" }), JSON.stringify(openWindow)],
    );
    const epoch = 1288834974657n;
    const snowflakeAt = (ms) => ((BigInt(ms) - epoch) << 22n).toString();
    const recentId = snowflakeAt(Date.now() - 2 * 3_600_000);
    const olderId = snowflakeAt(Date.now() - 3 * 86400_000);
    await pool.query(
      `INSERT INTO sync_checkpoints
         (watch_target_id, stream_key, cursor_kind, completed_through, open_window,
          window_id, recovery_generation, stream_status, reason)
       VALUES ($1,'authored_timeline','snowflake',$2::jsonb,NULL,NULL,NULL,'complete',NULL)`,
      [settings.scope.targetId, JSON.stringify({ kind: "snowflake", value: recentId })],
    );
    const mentions = [];
    const timelines = [];
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      assert.equal(url.origin, "https://api.x.com");
      assert.equal(init.headers.authorization, "Bearer synthetic-not-real-token");
      const users = [{ id: "500", username: "satyanadella", name: "Synthetic target" }, { id: "600", username: "synthetic_other", name: "Synthetic other" }];
      const post = (id, author, text, createdAt) => ({
        id, author_id: author, text, created_at: createdAt, conversation_id: id,
        public_metrics: { like_count: 1, retweet_count: 0, reply_count: 0, quote_count: 0 },
      });
      if (url.pathname.endsWith("/quote_tweets")) {
        assert.equal(url.searchParams.has("start_time"), false);
        assert.equal(url.searchParams.has("end_time"), false);
      }
      if (url.pathname === "/2/users/by/username/satyanadella") return Response.json({ data: users[0] });
      if (url.pathname.endsWith("/mentions")) {
        mentions.push(url);
        assert.equal(url.searchParams.get("pagination_token"), null);
        assert.equal(url.searchParams.has("since_id"), false);
        const start = Date.parse(url.searchParams.get("start_time"));
        assert.ok(Math.abs(start - (Date.now() - 168 * 3_600_000)) < 60_000, url.searchParams.get("start_time"));
        assert.ok(start < Date.parse(frozenStart));
        return Response.json({
          data: [post("4000", "600", "Synthetic only: older mention @satyanadella", new Date(Date.now() - 3 * 86400_000).toISOString())],
          includes: { users }, meta: { result_count: 1 },
        });
      }
      if (url.pathname.endsWith("/tweets") && !url.pathname.endsWith("/quote_tweets")) {
        timelines.push(url);
        assert.equal(url.searchParams.get("pagination_token"), null);
        assert.equal(url.searchParams.has("since_id"), false);
        const timelineStart = Date.parse(url.searchParams.get("start_time"));
        assert.ok(Math.abs(timelineStart - (Date.now() - 168 * 3_600_000)) < 60_000, url.searchParams.get("start_time"));
        assert.ok(timelineStart < Date.parse(frozenStart));
        return Response.json({
          data: [post(olderId, "500", "Synthetic only: older timeline post", new Date(Date.now() - 3 * 86400_000).toISOString())],
          includes: { users }, meta: { result_count: 1 },
        });
      }
      return Response.json({ data: [], meta: { result_count: 0 } });
    };
    const run = await runLiveSync(pool, settings, env);
    assert.equal(mentions.length, 1, JSON.stringify(run));
    assert.equal(timelines.length, 1, JSON.stringify(run));
    assert.equal(run.kind, "finished", JSON.stringify(run));
    const stored = await pool.query("SELECT external_id FROM posts WHERE external_id IN ('4000',$1)", [olderId]);
    assert.equal(stored.rowCount, 2);
    const checkpoint = (await pool.query(
      "SELECT completed_through, open_window, stream_status, window_id FROM sync_checkpoints WHERE stream_key='mentions'",
    )).rows[0];
    assert.equal(checkpoint.completed_through.value, "9000");
    assert.equal(checkpoint.window_id, null);
    assert.equal(checkpoint.open_window, null);
    assert.equal(checkpoint.stream_status, "complete");
    const timeline = (await pool.query(
      "SELECT completed_through, open_window, stream_status, window_id FROM sync_checkpoints WHERE stream_key='authored_timeline'",
    )).rows[0];
    assert.equal(timeline.completed_through.value, recentId);
    assert.equal(timeline.window_id, null);
    assert.equal(timeline.open_window, null);
    assert.equal(timeline.stream_status, "complete");
  } finally { globalThis.fetch = originalFetch; await cluster.dispose(); }
});

test("production path persists real-shaped data in isolated Postgres, preserves labels/identity, blocks unauthorized spend and resumes reads after restart", async () => {
  const cluster = await createIsolatedPostgres();
  const { pool } = cluster;
  const originalFetch = globalThis.fetch;
  try {
    for (const file of readdirSync(path.join(root, "db/migrations")).filter(file => file.endsWith(".sql")).sort()) {
      await pool.query(readFileSync(path.join(root, "db/migrations", file), "utf8"));
    }
    const identity = await inTransaction(pool, databaseIdentity);
    const raw = settingsFor(identity);
    const env = { ...deployment, DATABASE_URL: "injected-owned-test-pool", X_BEARER_TOKEN: "synthetic-not-real-token",
      SATYA_PULSE_X_SEND_ENABLED: "true", SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(raw) };
    const settings = readLiveSettings(env);
    await initializeLiveTarget(pool, settings);
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      assert.equal(url.origin, "https://api.x.com");
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.authorization, "Bearer synthetic-not-real-token");
      calls++;
      const users = [{ id: "500", username: "satyanadella", name: "Synthetic target" }, { id: "600", username: "synthetic_other", name: "Synthetic other" }];
      const post = (id, author, text) => ({ id, author_id: author, text, created_at: new Date().toISOString(),
        conversation_id: id, public_metrics: { like_count: 1, retweet_count: 0, reply_count: 0, quote_count: 0 } });
      if (url.pathname === "/2/users/by/username/satyanadella") return Response.json({ data: users[0] });
      if (url.pathname.endsWith("/quote_tweets")) {
        assert.equal(url.searchParams.has("start_time"), false);
        assert.equal(url.searchParams.has("end_time"), false);
      } else {
        assert.ok(Date.parse(url.searchParams.get("start_time")) >= Date.now() - 86400_000 - 10000);
      }
      if (url.pathname.endsWith("/tweets")) return Response.json({ data: [post("100", "500", "Synthetic only: great Copilot tools")], includes: { users }, meta: { result_count: 1 } });
      if (url.pathname.endsWith("/mentions")) return Response.json({ data: [post("101", "600", "Synthetic only: helpful Copilot @satyanadella")], includes: { users }, meta: { result_count: 1 } });
      return Response.json({ data: [], meta: { result_count: 0 } });
    };
    const run = await runLiveSync(pool, settings, env);
    assert.equal(run.kind, "finished", JSON.stringify(run));
    assert.equal(run.job.status, "succeeded", JSON.stringify(run.job.errors));
    assert.ok(calls >= 5);
    const app = createLiveApplication(pool, settings, env);
    const h = createHttpHandlers({ environment: env, liveApplication: async () => app, log() {} });
    const scope = `mode=live&targetId=${settings.scope.targetId}`;
    const response = await h.overview(new Request(`${origin}/api/overview?${scope}`));
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.mode, "live"); assert.equal(data.usedSampleData, false);
    assert.equal(data.data.feedbackCount, 1); assert.equal(data.data.authoredCount, 1);
    assert.ok(data.data.sentimentCounts.positive >= 1);
    const snapshot = await app.readSnapshot();
    assert.equal(snapshot.store.posts.length, 2);
    const restart = createLiveApplication(pool, settings, env);
    assert.deepEqual((await restart.readSnapshot()).store.posts, snapshot.store.posts);
    await pool.query("DELETE FROM analyses");
    const backlog = await restart.readSnapshot();
    assert.equal(backlog.coverage.analysisBacklogCount, 2, "Unanalyzed real-shaped rows remain readable as backlog");
    assert.ok(backlog.store.posts.every(post => post.postedAt?.endsWith("Z")));
    const before = calls;
    const denied = await h.sync(new Request(`${origin}/api/sync`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "live", targetId: settings.scope.targetId }) }));
    assert.equal(denied.status, 403); assert.equal(calls, before);
    const wrongMode = await h.sync(new Request(`${origin}/api/sync`, { method: "POST",
      headers: { authorization: `Bearer ${admin}`, "content-type": "application/json" },
      body: JSON.stringify({ mode: "demo", targetId: settings.scope.targetId }) }));
    assert.equal(wrongMode.status, 503);
    assert.equal(calls, before, "A Demo request must never trigger Live collection");
    const limited = await runLiveSync(pool, settings, env);
    assert.equal(limited.kind, "rejected"); assert.equal(limited.code, "rate_limited"); assert.equal(calls, before);
    const ledger = (await pool.query("SELECT sum(attempts)::int AS count FROM http_authorization_ledger")).rows[0].count;
    assert.equal(ledger, calls);
    assert.equal((await app.readJob(run.job.id)).counts.httpAttempts, calls);
    const revokedRaw = structuredClone(raw);
    revokedRaw.evidence.find(record => record.permission === "read_approval").revoked = true;
    const revokedEnvironment = { ...env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(revokedRaw) };
    const revoked = createLiveApplication(pool, readLiveSettings(revokedEnvironment), revokedEnvironment);
    await assert.rejects(revoked.readSnapshot(), /live_unavailable/);
    await pool.query("UPDATE http_authorization_ledger SET attempts=30");
    await pool.query("DELETE FROM sync_rate_limit");
    const exhausted = await runLiveSync(pool, settings, env);
    assert.equal(exhausted.kind, "finished", JSON.stringify(exhausted));
    assert.equal(exhausted.job.status, "failed");
    assert.ok(exhausted.job.errors.some(error => error.code === "live_unavailable"));
    assert.equal(calls, before, "Exhausted durable authorization must send no additional HTTP");
    const mismatch = { ...settings, scope: { ...settings.scope, databaseIdentity: "wrong-db" } };
    await assert.rejects(createLiveApplication(pool, mismatch, env).readSnapshot());
    await pool.query("UPDATE posts SET collected_at=clock_timestamp()-interval '2 days'");
    const expired = await app.readSnapshot();
    assert.ok(expired.store.posts.every(post => post.text === null));
    assert.equal(expired.analyses.length, 0);
  } finally { globalThis.fetch = originalFetch; await cluster.dispose(); }
});

test("post-read units conservatively account for pages, lookups and repeated requests", () => {
  assert.equal(readUnits({ path: "/2/users/1/tweets", query: { max_results: "10" } }), 10);
  assert.equal(readUnits({ path: "/2/tweets", query: { ids: "1,2,3" } }), 3);
  assert.equal(readUnits({ path: "/2/users/by/username/satyanadella", query: {} }), 1);
  assert.throws(() => readUnits({ path: "/2/users/1/tweets", query: { max_results: "999" } }));
});

test("recent-window filtering freezes request parameters and preserves explicit unavailability", async () => {
  const cutoff = new Date(Date.now() - 86400_000).toISOString();
  const input = {
    targetExternalId: "500", stream: "authored_timeline", rootExternalId: null, conversationId: null,
    lowerBound: { kind: "snowflake", value: null }, pageToken: null, requestedPageSize: 10, startTime: cutoff,
  };
  const adapter = createLiveXAdapter({
    bearerToken: "synthetic-token", requestCapMs: 2000, frozenTargets: [], rootRelations: () => ["authored"],
    authorize: async () => true,
    fetch: async url => {
      assert.equal(new URL(url).searchParams.get("start_time"), cutoff);
      input.startTime = new Date(Date.now() + 86400_000).toISOString();
      return Response.json({ data: [
        { id: "100", text: "Synthetic historical body", author_id: "500", created_at: new Date(Date.now() - 2 * 86400_000).toISOString() },
        { id: "101", text: "Synthetic recent body", author_id: "500", created_at: new Date().toISOString() },
        { id: "99", created_at: new Date(Date.now() - 2 * 86400_000).toISOString(), withheld: { country_codes: ["ZZ"] } },
      ], meta: { result_count: 3 } });
    },
  });
  const result = await adapter.fetchPage(input, context());
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.value.posts.map(post => post.externalId), ["101", "99"]);
  assert.equal(result.value.posts[1].availability, "unavailable");
  assert.equal(result.value.posts[1].text, null);
});

test("X OAuth uses one-use state/PKCE, private sessions and shared durable credit/rate limits", async () => {
  const cluster = await createIsolatedPostgres();
  const { pool } = cluster;
  try {
    for (const file of readdirSync(path.join(root, "db/migrations")).filter(file => file.endsWith(".sql")).sort()) {
      await pool.query(readFileSync(path.join(root, "db/migrations", file), "utf8"));
    }
    const identity = await inTransaction(pool, databaseIdentity);
    const raw = settingsFor(identity);
    raw.login = { taskId: "synthetic-login", kind: "probe", operator: raw.operator,
      endpoints: ["/2/oauth2/token", "/2/users/me"], fields: ["id", "access_token"], requestTypes: ["GET", "POST"], maxRequests: 10 };
    raw.evidence.push({ ...raw.evidence.find(row => row.permission === "http_authorization"), http: raw.login });
    const env = { ...deployment, DATABASE_URL: "injected-pool", X_BEARER_TOKEN: "synthetic-app-token",
      X_OAUTH_CLIENT_ID: "synthetic-client", X_OAUTH_CLIENT_SECRET: "synthetic-client-secret",
      SATYA_PULSE_AUTH_SECRET: "synthetic-session-key-01234567890123456789", SATYA_PULSE_X_SEND_ENABLED: "true",
      SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(raw) };
    const settings = readLiveSettings(env);
    const app = createLiveApplication(pool, settings, env);
    const service = () => ({ settings, pool, app, config: "synthetic" });
    let calls = 0;
    let verifier;
    const auth = createXLoginHandlers({ environment: env, service, fetch: async (url, init) => {
      calls++;
      assert.equal(init.redirect, "error");
      if (String(url).endsWith("/oauth2/token")) {
        verifier = init.body.get("code_verifier");
        assert.ok(verifier.length >= 43);
        assert.equal(init.body.get("redirect_uri"), `${origin}/api/auth/x/callback`);
        return Response.json({ access_token: "synthetic-user-token", token_type: "bearer" });
      }
      assert.equal(String(url), "https://api.x.com/2/users/me?user.fields=id");
      return Response.json({ data: { id: "777", name: "Synthetic only" } });
    } });
    const signedOut = await (await auth.session(new Request(`${origin}/api/auth/session`))).json();
    assert.deepEqual(signedOut, { enabled: true, signedIn: false });
    const begin = await auth.begin(new Request(`${origin}/api/auth/x/start`));
    assert.equal(begin.status, 303);
    const authorization = new URL(begin.headers.get("location"));
    assert.equal(authorization.origin, "https://x.com");
    assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
    const state = authorization.searchParams.get("state");
    const stateCookie = begin.headers.get("set-cookie").split(";")[0];
    assert.match(begin.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax/);
    const bad = await auth.callback(new Request(`${origin}/api/auth/x/callback?state=bad&code=synthetic`, { headers: { cookie: stateCookie } }));
    assert.equal(bad.headers.get("location"), `${origin}/?login=failed`);
    assert.equal(calls, 0);
    const callbackRequest = () => new Request(`${origin}/api/auth/x/callback?state=${state}&code=synthetic`, { headers: { cookie: stateCookie } });
    const callback = await auth.callback(callbackRequest());
    assert.equal(callback.headers.get("location"), `${origin}/`);
    assert.equal(calls, 2);
    const crypto = await import("node:crypto");
    assert.equal(crypto.createHash("sha256").update(verifier).digest("base64url"), authorization.searchParams.get("code_challenge"));
    const sessionCookie = callback.headers.getSetCookie().find(value => value.startsWith("satya-x-session=")).split(";")[0];
    assert.ok(!JSON.stringify(await (await auth.session(new Request(`${origin}/api/auth/session`, { headers: { cookie: sessionCookie } }))).json()).includes("777"));
    const row = (await pool.query("SELECT * FROM x_login_sessions")).rows[0];
    assert.notEqual(row.token_hash, sessionCookie.split("=")[1]);
    assert.notEqual(row.subject_hash, "777");
    const replay = await auth.callback(callbackRequest());
    assert.equal(replay.headers.get("location"), `${origin}/?login=failed`);
    assert.equal(calls, 2);
    const refreshRequest = (headers = {}) => new Request(`${origin}/api/sync`, { method: "POST",
      headers: { cookie: sessionCookie, origin, ...headers } });
    assert.equal(await authorizeSignedInRefresh(refreshRequest({ origin: "https://other.example" }), env, service), "unauthenticated");
    assert.equal(await authorizeSignedInRefresh(refreshRequest(), env, service), "allowed");
    assert.equal(await authorizeSignedInRefresh(refreshRequest(), env, service), "rate_limited");
    for (let attempt = 0; attempt < 2; attempt++) {
      await pool.query("UPDATE x_refresh_limits SET not_before=clock_timestamp()-interval '1 second'");
      assert.equal(await authorizeSignedInRefresh(refreshRequest(), env, service), "allowed");
    }
    await pool.query("UPDATE x_refresh_limits SET not_before=clock_timestamp()-interval '1 second'");
    assert.equal(await authorizeSignedInRefresh(refreshRequest(), env, service), "rate_limited", "Daily per-subject cap persists independently of the cooldown");
    const logout = await auth.logout(new Request(`${origin}/api/auth/logout`, { method: "POST", headers: { cookie: sessionCookie, origin } }));
    assert.equal(logout.status, 204);
    assert.equal(await authorizeSignedInRefresh(refreshRequest(), env, service), "unauthenticated");
    assert.equal((await pool.query("SELECT used_units FROM read_credit_balances WHERE budget_id=$1", [settings.credits.id])).rows[0].used_units, 1);

    const credit = { id: "synthetic-small-grant", totalUnits: 20, dailyUnits: 10 };
    const results = await Promise.allSettled([1, 2].map(() => inTransaction(pool, tx => reserveReadCredits(tx, credit, 6))));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal((await pool.query("SELECT used_units FROM read_credit_balances WHERE budget_id=$1", [credit.id])).rows[0].used_units, 6);
    await pool.query("UPDATE read_credit_balances SET usage_day=usage_day-1 WHERE budget_id=$1", [credit.id]);
    await inTransaction(pool, tx => reserveReadCredits(tx, credit, 8));
    await assert.rejects(inTransaction(pool, tx => reserveReadCredits(tx, { ...credit, totalUnits: 100 }, 8)), /read_budget_exhausted/);
    assert.equal((await pool.query("SELECT used_units FROM read_credit_balances WHERE budget_id=$1", [credit.id])).rows[0].used_units, 14);
  } finally { await cluster.dispose(); }
});
