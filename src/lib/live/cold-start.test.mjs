import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after, before } from "node:test";
import { createIsolatedPostgres } from "../db/testing/postgres-cluster.mjs";

const output = path.join(process.cwd(), ".test-build", `cold-start-${randomUUID()}`);
mkdirSync(output, { recursive: true });
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
  "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", output,
  "src/lib/live/application.ts", "src/lib/sync/demo-config.ts"], { stdio: "inherit" });
const require = createRequire(import.meta.url);
const load = name => require(path.join(output, "lib", `${name}.js`));
const { startColdStart, runColdStartBatch, readColdStartJob, resumeColdStart, coldStartWindow } = load("live/cold-start");
const { coldStartSettings, readLiveSettings } = load("live/config");
const { databaseIdentity, initializeLiveTarget } = load("live/database");
const { createDemoSyncConfig } = load("sync/demo-config");
const { runLiveSync } = load("live/runner");
const { inTransaction } = load("db/repositories");
const { reserveColdStartSpend, settleColdStartSpend } = load("live/cold-start-budget");
const { recentSearchFloorIso } = load("platforms/x/reliability");
const { PostgresLeaseStore } = load("sync/lease");
const { liveLimits } = load("live/database");
let cluster;
before(async () => { cluster = await createIsolatedPostgres(); });
after(async () => { await cluster?.dispose(); rmSync(output, { recursive: true, force: true }); });
const targetId = "22222222-2222-4222-8222-222222222222";
const migrations = readdirSync("db/migrations").filter(file => file.endsWith(".sql")).sort();
let migrated = false;
async function fixture(options = {}) {
  const { pool } = cluster;
  if (!migrated) {
    for (const file of migrations) await pool.query(readFileSync(path.join("db/migrations", file), "utf8"));
    migrated = true;
  }
  await pool.query(`TRUNCATE watch_targets,sync_jobs CASCADE;
    INSERT INTO sync_lease(singleton) VALUES(true) ON CONFLICT DO NOTHING;
    UPDATE sync_lease SET owner_job_id=NULL,expires_at=NULL;
    UPDATE collection_job_lock SET owner_id=NULL,kind=NULL,expires_at=NULL;
    UPDATE cold_start_budget SET spent_microusd=0,reserved_microusd=0;
    TRUNCATE http_authorization_ledger,read_credit_balances,sync_rate_limit,cold_start_authors`);
  const identity = await inTransaction(pool, databaseIdentity);
  const scope = {
    designRevision: "synthetic-st21", environmentId: "isolated-st21", targetId,
    databaseIdentity: identity, accountId: "synthetic-st21", acceptedRunId: null,
    dataSnapshotId: null, applicationVersion: "synthetic-st21",
  };
  const http = { taskId: "synthetic-st21", operator: "synthetic-operator", kind: "sync",
    endpoints: ["/2/users/by/username/:username", "/2/users/:id/tweets", "/2/users/:id/mentions",
      "/2/tweets/:id/quote_tweets", "/2/tweets/search/recent", "/2/tweets", "/2/users"],
    fields: ["id", "username", "name", "text", "author_id", "lang", "created_at", "conversation_id",
      "referenced_tweets", "public_metrics", "withheld"], requestTypes: ["GET"], maxRequests: 150 };
  const input = {
    scope, operator: http.operator, http,
    config: { ...createDemoSyncConfig({
      t11: { perAnalysisBudgetMs: 20, requestCapMs: { resolveTarget: 2000, fetchPage: 2000, lookupPosts: 2000 }, commitGuardMs: 1500 },
    }), mode: "live" },
    credits: { id: "synthetic", totalUnits: 1, dailyUnits: 1 },
    hostRequestLimitMs: 30000, transactionTimeoutMs: 1200, retentionDays: 30,
    publicReadApproved: true, publicReadReference: "synthetic-only",
    initialReplyFrom: new Date(Date.now() - 10 * 86400_000).toISOString(),
    coldStart: options,
    evidence: ["implementation_assignment", "database_identity", "http_authorization", "endpoint_capabilities",
      "window_scope", "host_capabilities", "content_policy", "read_approval"].map(permission => ({
        ...scope, permission, approved: true, revoked: false, approver: "synthetic-only",
        approvedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        reviewCondition: "Synthetic only", references: ["synthetic-only"], ...(permission === "http_authorization" ? { http } : {}),
      })),
  };
  const env = { DATABASE_URL: "injected-test-pool", X_BEARER_TOKEN: "synthetic-only",
    SATYA_PULSE_X_SEND_ENABLED: "true", SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(input) };
  const settings = readLiveSettings(env);
  await initializeLiveTarget(pool, settings);
  await pool.query("UPDATE watch_targets SET external_user_id='500' WHERE id=$1", [targetId]);
  return { pool, settings, env };
}
const post = (id, author = "500", extra = {}) => ({
  id, author_id: author, text: author === "500" ? "Synthetic authored post" : "Synthetic @satyanadella feedback",
  lang: "en", created_at: new Date(Date.now() - 86400_000).toISOString(), conversation_id: id, ...extra,
});
const page = (data = [], token, authors) => Response.json({
  data, includes: { users: authors ?? [...new Set(data.map(row => row.author_id))].map(id => ({
    id, username: id === "500" ? "satyanadella" : `fixture${id}`, name: "Synthetic author",
  })) }, meta: { result_count: data.length, ...(token ? { next_token: token } : {}) },
});
async function mocked(handler, operation) {
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url.origin, "https://api.x.com");
    assert.equal(init.redirect, "error");
    return handler(url);
  };
  try { return await operation(); } finally { globalThis.fetch = saved; }
}
async function finish(f, id, max = 30) {
  let result;
  for (let index = 0; index < max; index++) {
    result = await runColdStartBatch(f.pool, f.settings, f.env, id);
    assert.equal(result.kind, "ready", JSON.stringify(result));
    if (result.job.status !== "running") return result.job;
  }
  assert.fail("Cold-start did not finish in bounded batches");
}

test("fixed 3/5/7-day windows and conservative validated defaults", () => {
  const now = Date.parse("2026-11-12T12:00:00.000Z");
  assert.equal(coldStartWindow(7, now).windowStart, recentSearchFloorIso(now));
  assert.equal(coldStartWindow(3, now).windowStart, "2026-11-09T12:00:00.000Z");
  assert.equal(coldStartWindow(5, now).windowEnd, "2026-11-12T12:00:00.000Z");
  assert.throws(() => coldStartWindow(8));
  assert.deepEqual(coldStartSettings(undefined), { budgetUsd: 9.44, maxPagesPerStream: 20, maxRequestsPerBatch: 60, maxBatchRuntimeMs: 25000 });
  for (const bad of [{ budgetUsd: 0 }, { budgetUsd: 9.441 }, { maxRequestsPerBatch: 61 },
    { maxPagesPerStream: 0 }, { maxBatchRuntimeMs: 25001 }, { unknown: true }]) assert.throws(() => coldStartSettings(bad));
});

test("many pages resume the same job, expand ALL own roots before mentions and preserve fixed bounds", async () => {
  const f = await fixture({ maxRequestsPerBatch: 4 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  assert.equal(started.kind, "ready");
  const calls = [];
  await mocked(url => {
    const stream = url.pathname.endsWith("/tweets") ? "timeline" :
      url.pathname.endsWith("/mentions") ? "mentions" :
      url.pathname.endsWith("/quote_tweets") ? `quotes:${url.pathname.split("/")[3]}` :
      url.searchParams.get("query")?.startsWith("conversation_id:")
        ? `replies:${url.searchParams.get("query").match(/conversation_id:(\d+)/)[1]}` : "mentions_search";
    calls.push(stream);
    assert.equal(url.searchParams.get("max_results"), "100");
    if (!stream.startsWith("quotes:")) assert.equal(url.searchParams.get("start_time"), started.job.windowStart);
    if (stream === "timeline") return page([post("101"), post("102"), post("103")]);
    if (stream.startsWith("replies:")) {
      const root = stream.split(":")[1];
      const number = Number(url.searchParams.get("next_token") ?? 0);
      return page([post(`${root}${number}1`, "600", {
        conversation_id: root, referenced_tweets: [{ type: "replied_to", id: root }],
      })], number < 8 ? String(number + 1) : undefined);
    }
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.id, started.job.id);
    assert.equal(job.status, "completed");
    assert.equal(job.windowStart, started.job.windowStart);
    assert.equal(job.streams.filter(row => row.key.startsWith("replies:")).length, 3);
    for (const row of job.streams.filter(row => row.key.startsWith("replies:"))) {
      assert.equal(row.pages, 9); assert.equal(row.resultCount, 9); assert.equal(row.storedCount, 9);
    }
    assert.equal(calls.indexOf("mentions"), 28);
    assert.ok(calls.indexOf("mentions_search") > calls.indexOf("mentions"));
    assert.ok(calls.indexOf("quotes:101") > calls.indexOf("mentions_search"));
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM read_credit_balances")).rows[0].count, 0);
    assert.equal(job.spendUsd, 0.17);
    assert.equal(job.reservedUsd, 0);
  });
});

test("default 20-page terminal cap is not confused with exhaustion", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 5);
  await mocked(url => url.pathname.endsWith("/tweets") ? page([], `page-${randomUUID()}`) : page(), async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    assert.equal(job.streams[0].pages, 20);
    assert.equal(job.streams[0].status, "truncated_by_limit");
  });
});

test("budget preflight sends no request and top-up resumes the same saved cursor", async () => {
  const f = await fixture({ budgetUsd: 1.50, maxRequestsPerBatch: 1 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  let calls = 0;
  await mocked(url => {
    calls++;
    return url.pathname.endsWith("/tweets") ? page([post("101")], "more") : page();
  }, async () => {
    const first = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(first.job.streams[0].nextToken, "more");
    const stopped = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(stopped.job.stopReason, "stopped_budget_cap");
    assert.equal(stopped.job.status, "paused");
    assert.equal(calls, 1);
    const topup = { ...f, settings: { ...f.settings, coldStart: { ...f.settings.coldStart, budgetUsd: 9.44 } } };
    const resumed = await resumeColdStart(topup.pool, topup.settings, topup.env, started.job.id);
    assert.equal(resumed.job.streams[0].nextToken, "more");
    assert.equal(resumed.job.id, started.job.id);
    await runColdStartBatch(topup.pool, topup.settings, topup.env, started.job.id);
    const saved = await readColdStartJob(topup.pool, topup.settings, started.job.id);
    assert.equal(saved.spendUsd, 0.015);
    assert.equal(saved.streams[0].storedCount, 1);
  });
});

test("raw returned resources are billed even when quote time filtering discards them", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  let quoteCalls = 0;
  await mocked(url => {
    if (url.pathname.endsWith("/tweets")) return page([post("101")]);
    if (url.pathname.endsWith("/quote_tweets")) {
      quoteCalls++;
      for (const key of ["start_time", "end_time", "since_id", "until_id"]) assert.equal(url.searchParams.has(key), false);
      return page([
        post("201", "600", { referenced_tweets: [{ type: "quoted", id: "101" }] }),
        post("202", "601", { created_at: new Date(Date.now() - 4 * 86400_000).toISOString(), referenced_tweets: [{ type: "quoted", id: "101" }] }),
      ], "must-not-fetch");
    }
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    const quotes = job.streams.find(row => row.key === "quotes:101");
    assert.equal(quotes.status, "exhausted"); assert.equal(quotes.pages, 1);
    assert.equal(quotes.resultCount, 2); assert.equal(quotes.storedCount, 1);
    assert.equal(quoteCalls, 1); assert.equal(job.spendUsd, 0.045);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM posts WHERE external_id='202'")).rows[0].count, 0);
  });
});

test("aged fixed search window is explicit outside_7d_window without moving its cursor", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 7);
  const old = new Date(Date.now() - 8 * 86400_000).toISOString();
  await f.pool.query("UPDATE cold_start_jobs SET window_start=$2 WHERE id=$1", [started.job.id, old]);
  await mocked(url => { assert.notEqual(url.pathname, "/2/tweets/search/recent"); return page(); }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    assert.equal(job.windowStart, old);
    assert.equal(job.streams.find(row => row.key === "mentions_search").status, "outside_7d_window");
  });
});

test("X credit exhaustion is durable and never reported complete", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await mocked(() => Response.json({ title: "CreditsDepleted", type: "https://api.x.com/2/problems/credits-depleted" }, { status: 402 }), async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "paused");
    assert.equal(job.stopReason, "stopped_x_credits_exhausted");
    assert.equal(job.streams[0].pages, 0);
    assert.equal(job.reservedUsd, 0);
  });
});

test("concurrent cold-start batches and incremental work share one global lock", async () => {
  const f = await fixture();
  const starts = await Promise.all([startColdStart(f.pool, f.settings, f.env, 3), startColdStart(f.pool, f.settings, f.env, 5)]);
  assert.deepEqual(starts.map(row => row.kind).sort(), ["busy", "ready"]);
  const id = starts.find(row => row.kind === "ready").job.id;
  const incremental = await runLiveSync(f.pool, f.settings, f.env);
  assert.equal(incremental.kind, "busy"); assert.equal(incremental.jobId, id);
  let resolveEntered, release;
  const entered = new Promise(resolve => { resolveEntered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  let first = true;
  await mocked(async () => {
    if (first) { first = false; resolveEntered(); await pending; }
    return page();
  }, async () => {
    const running = runColdStartBatch(f.pool, f.settings, f.env, id);
    await entered;
    const competitor = await runColdStartBatch(f.pool, f.settings, f.env, id);
    assert.equal(competitor.kind, "busy");
    release();
    assert.equal((await running).kind, "ready");
  });
});

test("daily unique resource settlement is atomic, idempotent and charges again on another UTC day", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  const reserve = () => inTransaction(f.pool, tx => reserveColdStartSpend(tx, started.job.id, 9.44));
  const first = await reserve();
  await assert.rejects(inTransaction(f.pool, async tx => {
    await settleColdStartSpend(tx, first, ["101", "101"], ["500", "500"]);
    throw new Error("simulated crash");
  }));
  assert.equal((await readColdStartJob(f.pool, f.settings, started.job.id)).spendUsd, 0);
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, first, ["101", "101"], ["500", "500"]));
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, first, ["101"], ["500"]));
  const second = await reserve();
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, second, ["101"], ["500"]));
  assert.equal((await readColdStartJob(f.pool, f.settings, started.job.id)).spendUsd, 0.015);
  const nextDay = await reserve();
  await f.pool.query("UPDATE cold_start_requests SET usage_day=usage_day+1 WHERE id=$1", [nextDay]);
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, nextDay, ["101"], ["500"]));
  assert.equal((await readColdStartJob(f.pool, f.settings, started.job.id)).spendUsd, 0.030);
});

test("stale batch lease resumes the same durable job without skipping its saved page", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await f.pool.query("UPDATE cold_start_streams SET pages=2,next_token='saved-page',status='in_progress' WHERE job_id=$1 AND stream_key='authored_timeline'", [started.job.id]);
  const lease = new PostgresLeaseStore(f.pool, liveLimits(f.settings));
  const stale = await lease.beginJob(f.settings.config, "live");
  await f.pool.query("UPDATE sync_jobs SET started_at=clock_timestamp()-interval '1 minute' WHERE id=$1", [stale.token.jobId]);
  await f.pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second' WHERE owner_job_id=$1", [stale.token.jobId]);
  await mocked(url => {
    if (url.pathname.endsWith("/tweets")) assert.equal(url.searchParams.get("pagination_token"), "saved-page");
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.id, started.job.id);
    assert.equal(job.streams[0].pages, 3);
    assert.equal((await f.pool.query("SELECT status FROM sync_jobs WHERE id=$1", [stale.token.jobId])).rows[0].status, "interrupted");
    const staleWrite = await lease.withLease(stale.token, new Date(Date.now() + 1000).toISOString(), async () => assert.fail("stale write"));
    assert.equal(staleWrite.kind, "lease_lost");
  });
});

test("HTTP authorization remains a durable version-scoped limit independent of spend", async () => {
  const f = await fixture({ maxPagesPerStream: 100, maxRequestsPerBatch: 60 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  let calls = 0;
  await mocked(url => {
    calls++;
    return page([], `next-${calls}`);
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "paused");
    assert.equal(job.stopReason, "stopped_http_authorization");
    assert.equal(calls, 150);
    assert.equal(job.httpAttempts, 150);
    assert.equal(job.spendUsd, 0);
    assert.equal((await f.pool.query("SELECT max(attempts)::int AS count FROM http_authorization_ledger")).rows[0].count, 150);
  });
});

test("migration 007 upgrades a populated 001–006 schema without loss and is idempotent", async () => {
  const f = await fixture();
  const schema = `upgrade_${randomUUID().replaceAll("-", "")}`;
  await inTransaction(f.pool, async tx => {
    await tx.query(`CREATE SCHEMA "${schema}"; SET LOCAL search_path TO "${schema}"`);
    for (const file of migrations.filter(file => file < "007")) {
      await tx.query(readFileSync(path.join("db/migrations", file), "utf8"));
    }
    await tx.query("INSERT INTO watch_targets(id,platform,handle) VALUES($1,'x','satyanadella')", [targetId]);
    await tx.query(`INSERT INTO posts(platform,external_id,text_body,text_hash,availability)
      VALUES('x','999','synthetic preserved',repeat('a',64),'available')`);
    await tx.query(`INSERT INTO analyses(post_id,analyzer_version,text_hash,sentiment,themes,validity)
      SELECT id,'preserved',text_hash,'neutral','{}','ok' FROM posts WHERE external_id='999'`);
    await tx.query(`INSERT INTO sync_checkpoints(watch_target_id,stream_key,cursor_kind,completed_through,stream_status)
      VALUES($1,'mentions','snowflake','{"kind":"snowflake","value":"999"}','complete')`, [targetId]);
    await tx.query(`INSERT INTO read_credit_balances VALUES('existing',1600,12,100,CURRENT_DATE,12)`);
    await tx.query(readFileSync("db/migrations/007_cold_start.sql", "utf8"));
    await tx.query(readFileSync("db/migrations/007_cold_start.sql", "utf8"));
    assert.equal((await tx.query("SELECT text_body FROM posts WHERE external_id='999'")).rows[0].text_body, "synthetic preserved");
    assert.equal((await tx.query("SELECT count(*)::int AS count FROM analyses WHERE analyzer_version='preserved'")).rows[0].count, 1);
    assert.equal((await tx.query("SELECT completed_through FROM sync_checkpoints WHERE watch_target_id=$1", [targetId])).rows[0].completed_through.value, "999");
    assert.equal((await tx.query("SELECT used_units FROM read_credit_balances WHERE budget_id='existing'")).rows[0].used_units, 12);
    await tx.query(`DROP SCHEMA "${schema}" CASCADE`);
  });
});
