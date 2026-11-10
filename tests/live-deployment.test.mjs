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
    hostRequestLimitMs: 30000, transactionTimeoutMs: 1500, retentionDays: 1,
    initialReplyFrom: new Date(Date.now() - 3_600_000).toISOString(),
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
  for (const mutate of [
    value => { value.config.mode = "demo"; },
    value => { value.config.t11.commitGuardMs = 0; },
    value => { value.retentionDays = null; },
    value => { value.http.maxRequests = "30"; },
    value => { value.evidence[0].approved = "true"; },
    value => { value.scope.databaseIdentity = null; },
  ]) {
    const invalid = structuredClone(input); mutate(invalid);
    assert.throws(() => readLiveSettings({ ...env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(invalid) }));
  }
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
