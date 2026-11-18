import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after, before } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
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
const { createLiveApplication } = load("live/application");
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
  assert.deepEqual(coldStartSettings(undefined), { maxPagesPerStream: 20, maxRequestsPerBatch: 60, maxBatchRuntimeMs: 25000 });
  for (const budgetUsd of [9.44, 0, -1, 9.441, 1001, null, "retired", {}, NaN, Infinity]) {
    assert.deepEqual(coldStartSettings({ budgetUsd }), coldStartSettings(undefined));
  }
  for (const bad of [{ maxRequestsPerBatch: 61 },
    { maxPagesPerStream: 0 }, { maxBatchRuntimeMs: 25001 }, { unknown: true }]) assert.throws(() => coldStartSettings(bad));
});

test("legacy HTTP request ceilings are ignored and other HTTP authorization fields stay required", async () => {
  const f = await fixture();
  const input = JSON.parse(f.env.SATYA_PULSE_LIVE_SETTINGS);
  assert.equal("maxRequests" in f.settings.http, false);
  for (const maxRequests of [30, 150, 10000, 0, 10001, 1_000_000_000, 150.5, "150", null, {}, []]) {
    input.http.maxRequests = maxRequests;
    input.evidence.find(row => row.permission === "http_authorization").http.maxRequests = maxRequests;
    const settings = readLiveSettings({ ...f.env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(input) });
    assert.equal("maxRequests" in settings.http, false, JSON.stringify(maxRequests));
    assert.equal("maxRequests" in settings.evidence.find(row => row.permission === "http_authorization").http, false);
    assert.equal(settings.http.taskId, input.http.taskId);
    assert.equal(settings.http.endpoints.includes("/2/tweets"), true);
  }
  delete input.http.maxRequests;
  delete input.evidence.find(row => row.permission === "http_authorization").http.maxRequests;
  const omitted = readLiveSettings({ ...f.env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(input) });
  assert.equal(omitted.http.taskId, "synthetic-st21");
  for (const mutate of [
    value => { value.http.endpoints = []; },
    value => { value.http.taskId = ""; },
    value => { value.http.kind = "write"; },
    value => { value.evidence.find(row => row.permission === "http_authorization").http.fields = []; },
  ]) {
    const invalid = structuredClone(input);
    mutate(invalid);
    assert.throws(() => readLiveSettings({ ...f.env, SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(invalid) }));
  }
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
    if (!stream.startsWith("quotes:")) {
      assert.equal(url.searchParams.get("start_time"), started.job.windowStart);
      assert.equal(url.searchParams.get("end_time"), started.job.windowEnd);
    }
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

test("later reply pages reclassify earlier pending chains without extra HTTP lookups", async () => {
  const f = await fixture({ maxRequestsPerBatch: 2 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  let replies = 0;
  await mocked(url => {
    assert.notEqual(url.pathname, "/2/tweets", "stored page ancestry needs no extra lookup request");
    if (url.pathname.endsWith("/tweets")) return page([post("101")]);
    if (url.pathname === "/2/tweets/search/recent" && url.searchParams.get("query").startsWith("conversation_id:")) {
      replies++;
      const id = ["304", "303", "302"][replies - 1], parent = ["303", "302", "101"][replies - 1];
      return page([post(id, "600", { conversation_id: "101", referenced_tweets: [{ type: "replied_to", id: parent }] })],
        replies < 3 ? `reply-page-${replies}` : undefined);
    }
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    assert.equal(replies, 3);
    const scopes = (await f.pool.query(`SELECT e.from_external_id,s.attribution,s.depth FROM edge_target_scopes s
      JOIN post_edges e ON e.id=s.edge_id WHERE s.watch_target_id=$1 AND s.root_external_id='101'
      ORDER BY e.from_external_id`, [targetId])).rows;
    assert.deepEqual(scopes, [
      { from_external_id: "302", attribution: "in_focal", depth: 1 },
      { from_external_id: "303", attribution: "in_focal", depth: 2 },
      { from_external_id: "304", attribution: "in_focal", depth: 3 },
    ]);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM ancestor_lookups WHERE watch_target_id=$1 AND state='open'", [targetId])).rows[0].count, 0);
  });
});

test("successful response near its HTTP deadline still has a protected page-commit interval", async () => {
  const f = await fixture({ maxRequestsPerBatch: 1, maxBatchRuntimeMs: 7000 });
  const settings = { ...f.settings, config: {
    ...f.settings.config, t11: { ...f.settings.config.t11,
      requestCapMs: { resolveTarget: 4000, fetchPage: 4000, lookupPosts: 4000 } },
  } };
  const started = await startColdStart(f.pool, settings, f.env, 3);
  const transport = load("platforms/x/live");
  const original = transport.createLiveXAdapter;
  let observedDeadline;
  transport.createLiveXAdapter = options => {
    const actual = original(options);
    return { ...actual, async fetchPage(input, context) {
      observedDeadline = Date.parse(context.deadline);
      return actual.fetchPage(input, context);
    } };
  };
  let commitDeadline;
  try {
    await mocked(async () => {
      const row = (await f.pool.query("SELECT expires_at FROM sync_lease WHERE singleton")).rows[0];
      commitDeadline = row.expires_at.getTime() - settings.config.leaseGraceMs - settings.config.finalizeReserveMs;
      assert.equal(commitDeadline - observedDeadline, settings.config.t11.commitGuardMs);
      await delay(Math.max(0, observedDeadline - Date.now() - 150));
      return page([post("71101")], "saved-next-page");
    }, async () => {
      const result = await runColdStartBatch(f.pool, settings, f.env, started.job.id);
      assert.equal(result.kind, "ready");
      assert.equal(result.job.streams[0].pages, 1);
      assert.equal(result.job.streams[0].nextToken, "saved-next-page");
      assert.equal(result.job.spendUsd, 0.015);
      assert.equal(result.job.reservedUsd, 0);
      assert.ok(Date.now() < commitDeadline);
    });
  } finally { transport.createLiveXAdapter = original; }
});

test("default 20-page terminal cap is not confused with exhaustion", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 5);
  await mocked(url => url.pathname.endsWith("/tweets") ? page([], `page-${randomUUID()}`) : page(), async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "incomplete", JSON.stringify(job));
    assert.equal(job.stopReason, "incomplete_coverage");
    assert.equal(job.resumable, false);
    assert.equal(job.streams[0].pages, 20);
    assert.equal(job.streams[0].status, "truncated_by_limit");
    assert.equal((await resumeColdStart(f.pool, f.settings, f.env, started.job.id)).job.status, "incomplete");
  });
});

test("completion-contract migration reclassifies legacy completed jobs with stream gaps", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await f.pool.query("UPDATE cold_start_jobs SET status='completed' WHERE id=$1", [started.job.id]);
  await f.pool.query(
    "UPDATE cold_start_streams SET status='truncated_by_limit' WHERE job_id=$1 AND stream_key='authored_timeline'",
    [started.job.id],
  );
  await f.pool.query(readFileSync("db/migrations/008_cold_start_completion_contract.sql", "utf8"));
  const job = await readColdStartJob(f.pool, f.settings, started.job.id);
  assert.equal(job.status, "incomplete", JSON.stringify(job));
  assert.equal(job.stopReason, "incomplete_coverage");
  assert.equal(job.resumable, false);
  assert.equal(job.streams.find(row => row.key === "authored_timeline").status, "truncated_by_limit");
});

test("legacy $9.44 configuration and high spent plus open reservations never block new requests or rewrite history", async () => {
  const f = await fixture({ budgetUsd: 9.44, maxRequestsPerBatch: 1 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await inTransaction(f.pool, async tx => {
    for (let batch = 0; batch < 7; batch++) {
      const settled = await reserveColdStartSpend(tx, started.job.id);
      const ids = Array.from({ length: 100 }, (_, index) => String(10000 + batch * 100 + index));
      await settleColdStartSpend(tx, settled, ids, ids);
      await reserveColdStartSpend(tx, started.job.id);
    }
  });
  const historical = (await f.pool.query("SELECT * FROM cold_start_requests ORDER BY id")).rows;
  const resources = (await f.pool.query("SELECT * FROM cold_start_resources ORDER BY usage_day,resource_kind,external_id")).rows;
  const before = await readColdStartJob(f.pool, f.settings, started.job.id);
  assert.equal(before.spendUsd, 10.5);
  assert.equal(before.reservedUsd, 10.5);
  await mocked(() => page([post("101")], "more"), async () => {
    const first = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(first.job.status, "running");
    assert.equal(first.job.streams[0].nextToken, "more");
    const second = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(second.job.httpAttempts, before.httpAttempts + 2);
    assert.equal(second.job.spendUsd, 10.515);
    assert.equal(second.job.reservedUsd, 10.5);
    assert.equal(second.job.streams[0].storedCount, 1);
    assert.equal(second.job.stopReason, null);
    assert.deepEqual(second.job.ledger, [{
      day: new Date().toISOString().slice(0, 10), posts: 701, authors: 701, chargedUsd: 10.515, reservedUsd: 10.5,
    }]);
  });
  assert.deepEqual((await f.pool.query(
    "SELECT * FROM cold_start_requests WHERE id=ANY($1::uuid[]) ORDER BY id", [historical.map(row => row.id)],
  )).rows, historical);
  assert.deepEqual((await f.pool.query(
    "SELECT * FROM cold_start_resources WHERE request_id=ANY($1::uuid[]) ORDER BY usage_day,resource_kind,external_id",
    [historical.map(row => row.id)],
  )).rows, resources);
});

test("legacy stopped_budget_cap job resumes only explicitly with the same snapshot, window and saved cursor", async () => {
  const f = await fixture({ budgetUsd: 9.44, maxRequestsPerBatch: 1 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  const legacyConfig = { ...started.job.config, budgetUsd: 9.44 };
  await f.pool.query(
    "UPDATE cold_start_jobs SET status='paused',stop_reason='stopped_budget_cap',config_snapshot=$2 WHERE id=$1",
    [started.job.id, legacyConfig],
  );
  await f.pool.query(`UPDATE cold_start_streams SET status='stopped',stop_reason='stopped_budget_cap',
    pages=1,next_token='saved-page' WHERE job_id=$1 AND stream_key='authored_timeline'`, [started.job.id]);
  let calls = 0;
  await mocked(url => {
    calls++;
    assert.equal(url.searchParams.get("pagination_token"), "saved-page");
    assert.equal(url.searchParams.get("start_time"), started.job.windowStart);
    assert.equal(url.searchParams.get("end_time"), started.job.windowEnd);
    return page([post("101")], "next-page");
  }, async () => {
    const status = await createLiveApplication(f.pool, f.settings, f.env).coldStart.status();
    assert.equal(status.run.stopReason, "stopped_budget_cap");
    assert.equal(status.run.resumable, true);
    assert.equal((await runColdStartBatch(f.pool, f.settings, f.env, started.job.id)).job.status, "paused");
    const denied = await resumeColdStart(f.pool, f.settings, { ...f.env, SATYA_PULSE_X_SEND_ENABLED: "false" }, started.job.id);
    assert.equal(denied.kind, "rejected");
    assert.equal((await readColdStartJob(f.pool, f.settings, started.job.id)).status, "paused");
    assert.equal(calls, 0);
    const resumed = await resumeColdStart(f.pool, f.settings, f.env, started.job.id);
    assert.equal(resumed.job.streams[0].nextToken, "saved-page");
    assert.equal(resumed.job.id, started.job.id);
    assert.equal(resumed.job.stopReason, null);
    assert.equal(calls, 0, "admission does not send HTTP");
    await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    const saved = await readColdStartJob(f.pool, f.settings, started.job.id);
    assert.equal(calls, 1);
    assert.equal(saved.spendUsd, 0.015);
    assert.equal(saved.streams[0].storedCount, 1);
    assert.equal(saved.streams[0].pages, 2);
    assert.equal(saved.streams[0].nextToken, "next-page");
    assert.equal(saved.windowStart, started.job.windowStart);
    assert.equal(saved.windowEnd, started.job.windowEnd);
    assert.deepEqual((await f.pool.query("SELECT config_snapshot FROM cold_start_jobs WHERE id=$1", [started.job.id])).rows[0].config_snapshot, legacyConfig);
  });
});

test("raw returned resources are estimated even when quote time filtering discards them", async () => {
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

test("missing author profiles are looked up only after quotes, persisted and daily-deduplicated", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  const calls = [];
  await mocked(url => {
    calls.push(url.pathname);
    if (url.pathname === "/2/users") {
      assert.equal(url.searchParams.get("ids"), "760");
      return Response.json({ data: [{ id: "760", username: "syntheticauthor", name: "Synthetic profile" }] });
    }
    if (url.pathname.endsWith("/tweets")) return page([post("101")]);
    if (url.pathname === "/2/tweets/search/recent" && url.searchParams.get("query").startsWith("conversation_id:")) {
      return page([post("76001", "760", { conversation_id: "101", referenced_tweets: [{ type: "replied_to", id: "101" }] })], undefined, []);
    }
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    const lookup = job.streams.find(row => row.key === "author_lookup");
    assert.equal(lookup.status, "exhausted"); assert.equal(lookup.pages, 1);
    assert.equal(lookup.resultCount, 1);
    assert.equal(calls.at(-1), "/2/users");
    assert.equal(calls.filter(item => item === "/2/users").length, 1);
    assert.equal(job.spendUsd, 0.030);
    assert.equal(job.storedPosts, 2);
    assert.equal(job.streams.reduce((sum, stream) => sum + stream.storedCount, 0), 3);
    assert.deepEqual(job.ledger, [{
      day: new Date().toISOString().slice(0, 10), posts: 2, authors: 2, chargedUsd: 0.030, reservedUsd: 0,
    }]);
    const enriched = (await f.pool.query("SELECT author_handle,author_name FROM posts WHERE external_id='76001'")).rows[0];
    assert.equal(enriched.author_handle, "syntheticauthor");
    assert.equal(enriched.author_name, "Synthetic profile");
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM cold_start_resources WHERE resource_kind='author' AND external_id='760'")).rows[0].count, 1);
  });
});

test("partial author lookup keeps per-ID failures queued, retries them, and settles only returned resources", async () => {
  const f = await fixture({ maxRequestsPerBatch: 1, maxPagesPerStream: 3 });
  let lookupCalls = 0;
  const requests = [];
  await mocked(url => {
    if (url.pathname === "/2/users") {
      lookupCalls++;
      requests.push(url.searchParams.get("ids"));
      if (lookupCalls === 1) return Response.json({
        data: [
          { id: "760", username: "syntheticauthor", name: "Synthetic author" },
          { id: "761", username: "contradictoryprofile", name: "Must not cache errored profile" },
        ],
        errors: [{ resource_id: "761", type: "https://api.x.com/2/problems/resource-not-found",
          title: "Not Found Error", parameters: { ids: ["761"] }, detail: "private provider data" }],
      });
      if (lookupCalls === 2) {
        assert.equal(url.searchParams.get("ids"), "761,762");
        return Response.json({ data: [{ id: "761", username: "recoveredauthor", name: "Recovered author" }] });
      }
      assert.equal(url.searchParams.get("ids"), "762");
      return Response.json({ data: [{ id: "762", username: "lastauthor", name: "Last author" }] });
    }
    if (url.pathname.endsWith("/tweets")) return page([post("101")]);
    if (url.pathname === "/2/tweets/search/recent" && url.searchParams.get("query").startsWith("conversation_id:")) {
      return page([
        post("76001", "760", { conversation_id: "101", referenced_tweets: [{ type: "replied_to", id: "101" }] }),
        post("76101", "761", { conversation_id: "101", referenced_tweets: [{ type: "replied_to", id: "101" }] }),
        post("76201", "762", { conversation_id: "101", referenced_tweets: [{ type: "replied_to", id: "101" }] }),
      ], undefined, []);
    }
    return page();
  }, async () => {
    const started = await startColdStart(f.pool, f.settings, f.env, 3);
    for (let attempt = 0; attempt < 30 && lookupCalls === 0; attempt++) {
      const batch = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
      assert.equal(batch.kind, "ready");
      assert.equal(batch.job.status, "running");
    }
    assert.equal(lookupCalls, 1);
    const queued = (await f.pool.query(
      "SELECT external_id,done,last_error FROM cold_start_author_queue WHERE job_id=$1 ORDER BY external_id", [started.job.id],
    )).rows;
    assert.equal(queued.find(row => row.external_id === "760").done, true);
    assert.equal(queued.find(row => row.external_id === "760").last_error, null);
    assert.equal(queued.find(row => row.external_id === "761").done, false);
    assert.deepEqual(queued.find(row => row.external_id === "761").last_error, {
      httpStatus: 200, errorType: "resource-not-found", errorTitle: "Not Found Error", parameters: ["ids"],
    });
    assert.equal(queued.find(row => row.external_id === "762").done, false);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM cold_start_authors WHERE external_id='761'")).rows[0].count, 0);
    let spend = await readColdStartJob(f.pool, f.settings, started.job.id);
    assert.equal(spend.reservedUsd, 0);
    const returnedFirst = (await f.pool.query(
      "SELECT array_agg(external_id ORDER BY external_id) AS ids FROM cold_start_resources WHERE resource_kind='author' AND external_id IN ('760','761','762')",
    )).rows[0].ids;
    assert.deepEqual(returnedFirst, ["760", "761"], "returned errored IDs are billed; absent IDs are not fabricated as returned");
    await f.pool.query(
      "INSERT INTO cold_start_authors(external_id,handle,name) VALUES('761','cachedprofile','Cached profile from another valid source')",
    );
    const retried = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(requests.length, 2, "cached handle must not erase the provider error or skip the retry");
    assert.equal(requests[1], "761,762");
    assert.equal(retried.job.status, "running");
    const retriedQueue = (await f.pool.query(
      "SELECT external_id,done,last_error FROM cold_start_author_queue WHERE job_id=$1 ORDER BY external_id", [started.job.id],
    )).rows;
    assert.equal(retriedQueue.find(row => row.external_id === "761").done, true);
    assert.equal(retriedQueue.find(row => row.external_id === "761").last_error, null);
    assert.equal(retriedQueue.find(row => row.external_id === "762").done, false);
    spend = await readColdStartJob(f.pool, f.settings, started.job.id);
    assert.equal(spend.reservedUsd, 0);
    const returnedAgain = (await f.pool.query(
      "SELECT array_agg(external_id ORDER BY external_id) AS ids FROM cold_start_resources WHERE resource_kind='author' AND external_id IN ('760','761','762')",
    )).rows[0].ids;
    assert.deepEqual(returnedAgain, ["760", "761"], "same-day lookup retry must not bill author 761 twice");
    await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    spend = await readColdStartJob(f.pool, f.settings, started.job.id);
    assert.equal(spend.reservedUsd, 0);
    assert.equal(JSON.stringify(queued).includes("private provider data"), false);
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    assert.deepEqual(requests, ["760,761,762", "761,762", "762"]);
    assert.equal(job.streams.find(stream => stream.key === "author_lookup").status, "exhausted");
    assert.equal(job.streams.find(stream => stream.key === "author_lookup").pages, 3);
    assert.equal(job.streams.find(stream => stream.key === "author_lookup").authorErrors.length, 0);
    assert.equal((await f.pool.query(
      "SELECT count(*)::int AS count FROM cold_start_resources WHERE resource_kind='author' AND external_id IN ('760','761','762')",
    )).rows[0].count, 3);
    assert.equal(job.ledger[0].authors, 4);
    assert.equal(job.ledger[0].chargedUsd, 0.06);
    assert.equal(job.reservedUsd, 0);
  });
});

test("missing author profile stays unresolved and makes the configured stream limit incomplete", async () => {
  const f = await fixture({ maxPagesPerStream: 1 });
  await mocked(url => {
    if (url.pathname === "/2/users") return Response.json({ data: [] });
    if (url.pathname.endsWith("/tweets")) return page([post("101")]);
    if (url.pathname === "/2/tweets/search/recent" && url.searchParams.get("query").startsWith("conversation_id:")) {
      return page([post("76101", "761", { conversation_id: "101", referenced_tweets: [{ type: "replied_to", id: "101" }] })],
        undefined, []);
    }
    return page();
  }, async () => {
    const started = await startColdStart(f.pool, f.settings, f.env, 3);
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "incomplete", JSON.stringify(job));
    const lookup = job.streams.find(stream => stream.key === "author_lookup");
    assert.equal(lookup.status, "truncated_by_limit");
    assert.deepEqual(lookup.authorErrors, [{ externalId: "761", problem: { httpStatus: 200 } }]);
    assert.equal((await f.pool.query(
      "SELECT done FROM cold_start_author_queue WHERE job_id=$1 AND external_id='761'", [started.job.id],
    )).rows[0].done, false);
  });
});

test("partial page without a next token commits usable data and estimates, pauses, and resumes the same page", async () => {
  const f = await fixture();
  let timelineCalls = 0;
  await mocked(url => {
    if (url.pathname.endsWith("/tweets")) {
      timelineCalls++;
      const body = {
        data: [post("101")],
        includes: { users: [{ id: "500", username: "satyanadella", name: "Synthetic author" }] },
        meta: { result_count: 1 },
        ...(timelineCalls === 1 ? { errors: [{ type: "https://api.x.com/2/problems/partial-data",
          title: "Partial Data Warning", parameters: { ids: ["private-value"] } }] } : {}),
      };
      return Response.json(body);
    }
    return page();
  }, async () => {
    const started = await startColdStart(f.pool, f.settings, f.env, 3);
    const interrupted = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(interrupted.job.status, "paused");
    assert.equal(interrupted.job.stopReason, "provider_partial_errors");
    const stream = interrupted.job.streams.find(row => row.key === "authored_timeline");
    assert.equal(stream.status, "stopped");
    assert.equal(stream.nextToken, null);
    assert.deepEqual(stream.partialErrors, [{
      httpStatus: 200, errorType: "partial-data", errorTitle: "Partial Data Warning", parameters: ["ids"],
    }]);
    assert.equal(interrupted.job.spendUsd, 0.015);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM posts WHERE external_id='101'")).rows[0].count, 1);
    const resumed = await resumeColdStart(f.pool, f.settings, f.env, started.job.id);
    assert.equal(resumed.kind, "ready");
    assert.equal(resumed.job.status, "running");
    const complete = await finish(f, started.job.id);
    assert.equal(complete.status, "completed");
    assert.equal(timelineCalls, 2);
    assert.deepEqual(complete.streams.find(row => row.key === "authored_timeline").partialErrors, []);
    assert.equal(complete.spendUsd, 0.015);
    assert.equal(complete.reservedUsd, 0);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM posts WHERE external_id='101'")).rows[0].count, 1);
  });
});

test("later author expansions enrich earlier posts before resolving cached author work", async () => {
  const f = await fixture({ maxRequestsPerBatch: 1 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  let replies = 0;
  await mocked(url => {
    assert.notEqual(url.pathname, "/2/users", "later expansions make an extra author lookup unnecessary");
    if (url.pathname.endsWith("/tweets")) return page([post("101")]);
    if (url.pathname === "/2/tweets/search/recent" && url.searchParams.get("query").startsWith("conversation_id:")) {
      replies++;
      const data = [post(replies === 1 ? "881" : "882", "880", {
        conversation_id: "101", referenced_tweets: [{ type: "replied_to", id: "101" }],
      })];
      return replies === 1 ? page(data, "later-profile", []) : page(data);
    }
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    const earlier = (await f.pool.query("SELECT author_handle,author_name FROM posts WHERE external_id='881'")).rows[0];
    assert.deepEqual(earlier, { author_handle: "fixture880", author_name: "Synthetic author" });
    assert.equal((await f.pool.query("SELECT done FROM cold_start_author_queue WHERE job_id=$1 AND external_id='880'", [job.id])).rows[0].done, true);
    const stream = job.streams.find(row => row.key === "author_lookup");
    assert.equal(stream.status, "exhausted"); assert.equal(stream.pages, 0);
  });
});

test("cold-start quote expansion is limited to authored roots, not mention-only roots", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  const quotes = [];
  await mocked(url => {
    assert.notEqual(url.pathname, "/2/users", "expansions already supplied all author profiles");
    if (url.pathname.endsWith("/tweets")) return page([post("101")]);
    if (url.pathname.endsWith("/mentions") || url.searchParams.get("query")?.startsWith("@")) return page([post("301", "600")]);
    if (url.pathname.endsWith("/quote_tweets")) quotes.push(url.pathname);
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    assert.deepEqual(quotes, ["/2/tweets/101/quote_tweets"]);
    assert.equal(job.streams.some(stream => stream.rootExternalId === "301"), false);
    const authorStage = job.streams.find(stream => stream.key === "author_lookup");
    assert.equal(authorStage.status, "exhausted"); assert.equal(authorStage.pages, 0);
    assert.equal(job.spendUsd, 0.030);
    assert.equal(job.storedPosts, 2);
    assert.equal(job.streams.reduce((sum, stream) => sum + stream.storedCount, 0), 3);
    assert.deepEqual(job.ledger, [{
      day: new Date().toISOString().slice(0, 10), posts: 2, authors: 2, chargedUsd: 0.030, reservedUsd: 0,
    }]);
    const mention = (await f.pool.query(`SELECT relations FROM post_target_links l
      JOIN posts p ON p.id=l.post_id WHERE p.external_id='301' AND l.watch_target_id=$1`, [targetId])).rows[0];
    assert.deepEqual(mention.relations, ["mention"]);
  });
});

test("aged fixed search window is explicit outside_7d_window without moving its cursor", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 7);
  const old = new Date(Date.now() - 8 * 86400_000).toISOString();
  await f.pool.query("UPDATE cold_start_jobs SET window_start=$2 WHERE id=$1", [started.job.id, old]);
  await mocked(url => { assert.notEqual(url.pathname, "/2/tweets/search/recent"); return page(); }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "incomplete");
    assert.equal(job.stopReason, "incomplete_coverage");
    assert.equal(job.resumable, false);
    assert.equal(job.windowStart, old);
    assert.equal(job.streams.find(row => row.key === "mentions_search").status, "outside_7d_window");
  });
});

test("a new seven-day search retains its exact persisted start inside the safety margin", async () => {
  const f = await fixture({ maxRequestsPerBatch: 2 });
  const started = await startColdStart(f.pool, f.settings, f.env, 7);
  let searches = 0;
  await mocked(url => {
    if (url.pathname === "/2/tweets/search/recent") {
      searches++;
      assert.equal(url.searchParams.get("start_time"), started.job.windowStart);
    }
    return page();
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "completed");
    assert.equal(searches, 1);
    assert.equal(job.windowStart, started.job.windowStart);
  });
});

test("X credit exhaustion via 402 or credit-specific 429 is durable and never reported complete", async () => {
  for (const status of [402, 429]) {
    const f = await fixture({ budgetUsd: 0 });
    const started = await startColdStart(f.pool, f.settings, f.env, 3);
    await mocked(() => Response.json({ title: "CreditsDepleted", type: "https://api.x.com/2/problems/credits-depleted" }, { status }), async () => {
      const job = await finish(f, started.job.id);
      assert.equal(job.status, "paused");
      assert.equal(job.stopReason, "stopped_x_credits_exhausted");
      assert.equal(job.streams[0].pages, 0);
      assert.equal(job.reservedUsd, 0);
      assert.equal(job.resumable, true);
    });
  }
});

test("provider 429 still pauses with its cursor intact and cannot become a monetary cap stop", async () => {
  const f = await fixture({ budgetUsd: 0 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await f.pool.query("UPDATE cold_start_streams SET next_token='retry-page' WHERE job_id=$1 AND stream_key='authored_timeline'", [started.job.id]);
  let calls = 0;
  await mocked(() => {
    calls++;
    return Response.json({ title: "Too Many Requests" }, { status: 429, headers: { "Retry-After": "3600" } });
  }, async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.status, "paused");
    assert.equal(job.stopReason, "rate_limited");
    assert.equal(job.streams[0].nextToken, "retry-page");
    assert.equal(job.streams[0].pages, 0);
    assert.equal(job.reservedUsd, 0);
    assert.equal(calls, 1);
  });
});

test("incremental sync preserves the typed X credit exhaustion error", async () => {
  const f = await fixture();
  const settings = { ...f.settings, credits: { id: "incremental-credits", totalUnits: 2000, dailyUnits: 2000 } };
  await mocked(() => Response.json({
    title: "CreditsDepleted", type: "https://api.x.com/2/problems/credits-depleted",
  }, { status: 402 }), async () => {
    const result = await runLiveSync(f.pool, settings, f.env);
    assert.equal(result.kind, "finished");
    assert.ok(result.job.errors.some(error => error.code === "x_credits_exhausted"));
    assert.equal(result.job.errors.some(error => error.code === "unexpected_internal"), false);
  });
});

test("HTTP application's incremental sync stays at 24 hours despite legacy seven-day settings", async () => {
  const f = await fixture();
  const settings = { ...f.settings, collectionLookbackHours: 168,
    credits: { id: "incremental-window", totalUnits: 2000, dailyUnits: 2000 } };
  const app = createLiveApplication(f.pool, settings, f.env);
  let requests = 0;
  await mocked(url => {
    requests++;
    const start = Date.parse(url.searchParams.get("start_time"));
    assert.ok(start >= Date.now() - 86400_000 - 5000);
    return url.pathname.endsWith("/tweets") ? page([
      post("99001", "500", { created_at: new Date(Date.now() - 3 * 86400_000).toISOString() }),
    ]) : page();
  }, async () => {
    const result = await app.runSync(targetId);
    assert.equal(result.kind, "finished");
    assert.equal(requests, 2);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM posts WHERE external_id='99001'")).rows[0].count, 0);
  });
});

test("concurrent cold-start batches and incremental work share one global lock", async () => {
  const f = await fixture();
  const starts = await Promise.all([startColdStart(f.pool, f.settings, f.env, 3), startColdStart(f.pool, f.settings, f.env, 5)]);
  assert.deepEqual(starts.map(row => row.kind).sort(), ["busy", "ready"]);
  const id = starts.find(row => row.kind === "ready").job.id;
  const incremental = await runLiveSync(f.pool, f.settings, f.env);
  assert.deepEqual(incremental, { kind: "rejected", code: "active_lease" });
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
    const active = await readColdStartJob(f.pool, f.settings, id);
    assert.equal(active.batchActive, true);
    assert.equal(active.resumable, false);
    const duplicateResume = await resumeColdStart(f.pool, f.settings, f.env, id);
    assert.equal(duplicateResume.kind, "busy");
    release();
    assert.equal((await running).kind, "ready");
  });
});

test("incremental contention returns a readable sync job, never the collection-lock UUID", async () => {
  const f = await fixture();
  const settings = { ...f.settings, credits: { id: "busy-incremental", totalUnits: 2000, dailyUnits: 2000 } };
  const app = createLiveApplication(f.pool, settings, f.env);
  let release, entered;
  const pending = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  let first = true;
  await mocked(async () => {
    if (first) { first = false; entered(); await pending; }
    return page();
  }, async () => {
    const running = app.runSync(targetId);
    await started;
    try {
      const competing = await app.runSync(targetId);
      assert.equal(competing.kind, "busy");
      const lease = (await f.pool.query("SELECT owner_job_id FROM sync_lease WHERE singleton")).rows[0];
      const lock = (await f.pool.query("SELECT owner_id FROM collection_job_lock WHERE singleton")).rows[0];
      assert.equal(competing.jobId, lease.owner_job_id);
      assert.notEqual(competing.jobId, lock.owner_id);
      assert.equal((await app.readJob(competing.jobId)).id, competing.jobId);
    } finally { release(); }
    assert.equal((await running).kind, "finished");
  });
});

test("a valid orphan batch lease rejects resume until expiry, then the same cold job resumes", async () => {
  const f = await fixture();
  const app = createLiveApplication(f.pool, f.settings, f.env);
  const admitted = await app.coldStart.start(3);
  const orphan = await new PostgresLeaseStore(f.pool, liveLimits(f.settings)).beginJob(f.settings.config, "live");
  await assert.rejects(app.coldStart.resume(admitted.runId), /active_lease/);
  const busy = await resumeColdStart(f.pool, f.settings, f.env, admitted.runId);
  assert.equal(busy.kind, "busy");
  assert.equal(busy.expiresAt, orphan.token.expiresAt);
  assert.equal((await readColdStartJob(f.pool, f.settings, admitted.runId)).resumable, false);
  await f.pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second' WHERE owner_job_id=$1", [orphan.token.jobId]);
  assert.deepEqual(await app.coldStart.resume(admitted.runId), admitted);
  await mocked(() => page(), () => app.coldStart.run(admitted.runId));
  assert.equal((await app.coldStart.status()).run.status, "completed");
});

test("admin service facade admits durably, exposes its view and chains bounded batches", async () => {
  const f = await fixture({ maxRequestsPerBatch: 1 });
  const service = createLiveApplication(f.pool, f.settings, f.env).coldStart;
  assert.equal((await service.status()).run, null);
  const options = (await service.status()).options;
  assert.deepEqual(options.map(option => option.days), [3, 5, 7]);
  assert.equal(new Set(options.map(option => option.windowEnd)).size, 1);
  for (const option of options) {
    assert.deepEqual({ windowStart: option.windowStart, windowEnd: option.windowEnd },
      coldStartWindow(option.days, Date.parse(option.windowEnd)));
  }
  const admitted = await service.start(3);
  await assert.rejects(service.start(5), /active_lease/);
  const pending = await service.status();
  assert.equal(pending.run.id, admitted.runId);
  assert.equal(pending.run.days, 3);
  assert.equal("budgetUsd" in pending.run, false);
  assert.equal("remainingUsd" in pending.run, false);
  assert.ok(options.every(option => !("budgetUsd" in option) && !("estimatedCostUsd" in option)));
  await mocked(() => page(), async () => { await service.run(admitted.runId); });
  const final = await service.status();
  assert.equal(final.run.status, "completed");
  assert.equal(final.run.finishedSlices, final.run.totalSlices);
  assert.equal(final.run.resumable, false);
  assert.equal(final.run.storedPosts, 0);
  assert.deepEqual(final.run.ledger, [{
    day: new Date().toISOString().slice(0, 10), posts: 0, authors: 0, chargedUsd: 0, reservedUsd: 0,
  }]);
  assert.ok(final.run.slices.every(slice => slice.from === final.run.from && slice.to === final.run.to));
  assert.ok(final.run.slices.every(slice => Number.isInteger(slice.pages) && Number.isInteger(slice.storedCount) &&
    slice.resultCount === slice.reads));
  assert.equal(final.run.slices.find(slice => slice.key === "author_lookup").status, "exhausted");
});

test("a zero-progress batch pauses durably instead of spinning the server chain", async () => {
  const f = await fixture();
  const service = createLiveApplication(f.pool, f.settings, f.env).coldStart;
  const admitted = await service.start(3);
  const transport = load("platforms/x/live");
  const original = transport.createLiveXAdapter;
  let attempts = 0;
  transport.createLiveXAdapter = options => ({
    ...original(options),
    async fetchPage() {
      attempts++;
      return { ok: false, error: { code: "request_timeout", httpStatus: null, retryAfter: null } };
    },
  });
  try { await service.run(admitted.runId); }
  finally { transport.createLiveXAdapter = original; }
  const stopped = await readColdStartJob(f.pool, f.settings, admitted.runId);
  assert.equal(attempts, 1);
  assert.equal(stopped.status, "paused");
  assert.equal(stopped.stopReason, "stopped_no_progress");
  assert.equal(stopped.resumable, true);
  assert.equal(stopped.httpAttempts, 0);
  assert.equal((await f.pool.query("SELECT owner_id FROM collection_job_lock WHERE singleton")).rows[0].owner_id, null);
  await service.resume(admitted.runId);
  await mocked(() => page(), () => service.run(admitted.runId));
  assert.equal((await service.status()).run.status, "completed");
});

test("daily unique resource settlement is atomic, idempotent and charges again on another UTC day", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  const reserve = () => inTransaction(f.pool, tx => reserveColdStartSpend(tx, started.job.id));
  const first = await reserve();
  await assert.rejects(inTransaction(f.pool, async tx => {
    await settleColdStartSpend(tx, first, ["101", "101"], ["500", "500"]);
    throw new Error("simulated crash");
  }));
  assert.equal((await readColdStartJob(f.pool, f.settings, started.job.id)).spendUsd, 0);
  assert.equal((await f.pool.query(
    "SELECT usage_day::text=(clock_timestamp() AT TIME ZONE 'UTC')::date::text AS utc FROM cold_start_requests WHERE id=$1", [first],
  )).rows[0].utc, true);
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, first, ["101", "101"], ["500", "500"]));
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, first, ["101"], ["500"]));
  const second = await reserve();
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, second, ["101"], ["500"]));
  assert.equal((await readColdStartJob(f.pool, f.settings, started.job.id)).spendUsd, 0.015);
  const nextDay = await reserve();
  await f.pool.query("UPDATE cold_start_requests SET usage_day=usage_day+1 WHERE id=$1", [nextDay]);
  await inTransaction(f.pool, tx => settleColdStartSpend(tx, nextDay, ["101"], ["500"]));
  const final = await readColdStartJob(f.pool, f.settings, started.job.id);
  assert.equal(final.spendUsd, 0.030);
  assert.equal(final.ledger.length, 2);
  assert.ok(final.ledger.every(day => day.posts === 1 && day.authors === 1 && day.chargedUsd === 0.015));
});

test("stale batch lease resumes the same durable job without skipping its saved page", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await f.pool.query("UPDATE cold_start_streams SET pages=2,next_token='saved-page',status='in_progress' WHERE job_id=$1 AND stream_key='authored_timeline'", [started.job.id]);
  const lease = new PostgresLeaseStore(f.pool, liveLimits(f.settings));
  const stale = await lease.beginJob(f.settings.config, "live");
  await f.pool.query("UPDATE sync_jobs SET started_at=clock_timestamp()-interval '1 minute' WHERE id=$1", [stale.token.jobId]);
  await f.pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second' WHERE owner_job_id=$1", [stale.token.jobId]);
  const interrupted = await readColdStartJob(f.pool, f.settings, started.job.id);
  assert.equal(interrupted.batchActive, false);
  assert.equal(interrupted.resumable, true);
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

test("page rows, unique spend, counters and cursor roll back atomically on commit failure", async () => {
  const f = await fixture();
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await f.pool.query(`CREATE FUNCTION st21_reject_page() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.pages > OLD.pages THEN RAISE EXCEPTION 'synthetic commit failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER st21_reject_page BEFORE UPDATE ON cold_start_streams FOR EACH ROW EXECUTE FUNCTION st21_reject_page()`);
  try {
    await mocked(url => url.pathname.endsWith("/tweets") ? page([post("97001")]) : page(), async () => {
      const failed = await finish(f, started.job.id);
      assert.equal(failed.status, "paused");
      assert.equal(failed.streams[0].pages, 0);
      assert.equal(failed.streams[0].resultCount, 0);
      assert.equal(failed.spendUsd, 0);
      assert.equal(failed.reservedUsd, 1.5);
      assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM posts WHERE external_id='97001'")).rows[0].count, 0);
      assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM cold_start_resources")).rows[0].count, 0);
    });
  } finally { await f.pool.query("DROP TRIGGER st21_reject_page ON cold_start_streams; DROP FUNCTION st21_reject_page()"); }
  const uncertain = (await f.pool.query("SELECT * FROM cold_start_requests WHERE NOT settled ORDER BY id")).rows;
  assert.equal(uncertain.length, 1);
  await resumeColdStart(f.pool, f.settings, f.env, started.job.id);
  await mocked(url => url.pathname.endsWith("/tweets") ? page([post("97001")]) : page(), async () => {
    const resumed = await finish(f, started.job.id);
    assert.equal(resumed.status, "completed");
    assert.equal(resumed.streams[0].storedCount, 1);
    assert.equal(resumed.spendUsd, 0.015);
    // Unknown interrupted responses stay conservatively reserved, not silently refunded.
    assert.equal(resumed.reservedUsd, 1.5);
    assert.equal(resumed.ledger[0].reservedUsd, 1.5);
    assert.deepEqual((await f.pool.query("SELECT * FROM cold_start_requests WHERE NOT settled ORDER BY id")).rows, uncertain);
  });
});

test("cold-start does not replace an existing incremental checkpoint or import posts after its fixed end", async () => {
  const f = await fixture();
  const checkpoint = {
    windowId: "existing-window", recoveryGeneration: 0,
    lowerBound: { kind: "snowflake", value: "9900" }, pageToken: "existing-page",
    candidateHighWater: { kind: "snowflake", value: "9910" }, pagesCommitted: 2, automaticRescanCount: 0,
    queryStartTime: new Date(Date.now() - 86400_000).toISOString(),
  };
  await f.pool.query(`INSERT INTO sync_checkpoints
    (watch_target_id,stream_key,cursor_kind,completed_through,open_window,window_id,recovery_generation,stream_status,reason)
    VALUES($1,'authored_timeline','snowflake','{"kind":"snowflake","value":"9900"}',$2,'existing-window',0,'truncated','page_or_request_cap')`,
  [targetId, checkpoint]);
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  await mocked(url => url.pathname.endsWith("/tweets") ? page([
    post("98001"), post("98002", "500", { created_at: new Date(Date.parse(started.job.windowEnd) + 60000).toISOString() }),
  ]) : page(), async () => {
    const job = await finish(f, started.job.id);
    assert.equal(job.streams[0].resultCount, 2);
    assert.equal(job.streams[0].storedCount, 1);
    assert.equal(job.streams.some(row => row.rootExternalId === "98002"), false);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM posts WHERE external_id='98002'")).rows[0].count, 0);
    const saved = (await f.pool.query("SELECT open_window,completed_through,stream_status,reason FROM sync_checkpoints WHERE watch_target_id=$1 AND stream_key='authored_timeline'", [targetId])).rows[0];
    assert.deepEqual(saved.open_window, checkpoint);
    assert.equal(saved.completed_through.value, "9900");
    assert.equal(saved.stream_status, "truncated"); assert.equal(saved.reason, "page_or_request_cap");
  });
});

function authorizationScopeKey(settings) {
  return JSON.stringify([
    settings.scope.designRevision, settings.scope.environmentId, settings.scope.accountId, settings.scope.targetId,
    settings.scope.databaseIdentity, settings.scope.acceptedRunId, settings.scope.dataSnapshotId,
    settings.scope.applicationVersion, settings.http.taskId,
  ]);
}

test("cold start records attempts beyond 30 without stopping for a legacy request count", async () => {
  const f = await fixture({ maxPagesPerStream: 100, maxRequestsPerBatch: 4 });
  const scopeKey = authorizationScopeKey(f.settings);
  await f.pool.query(
    "INSERT INTO http_authorization_ledger(scope_key,attempts) VALUES($1,30),('preserved-historical-scope',7)",
    [scopeKey],
  );
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  assert.equal(started.kind, "ready");
  let calls = 0;
  await mocked(() => {
    calls++;
    return page([], `next-${calls}`);
  }, async () => {
    const result = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(result.kind, "ready", JSON.stringify(result));
    assert.equal(calls, 4);
    assert.equal(result.job.status, "running");
    assert.equal(result.job.stopReason, null);
    assert.equal(result.job.httpAttempts, 4);
    assert.equal((await f.pool.query(
      "SELECT attempts::int AS attempts FROM http_authorization_ledger WHERE scope_key=$1", [scopeKey],
    )).rows[0].attempts, 34);
    assert.equal((await f.pool.query(
      "SELECT attempts::int AS attempts FROM http_authorization_ledger WHERE scope_key='preserved-historical-scope'",
    )).rows[0].attempts, 7);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM http_authorization_ledger")).rows[0].count, 2);
  });
});

test("timeline evidence narrower than the username preflight pauses stopped_http_authorization without sending", async () => {
  const f = await fixture({ maxRequestsPerBatch: 1 });
  const settings = {
    ...f.settings,
    evidence: f.settings.evidence.map(row => row.permission === "http_authorization" ? {
      ...row, http: { ...row.http, endpoints: ["/2/users/by/username/:username"] },
    } : row),
  };
  const started = await startColdStart(f.pool, settings, f.env, 3);
  assert.equal(started.kind, "ready");
  let calls = 0;
  await mocked(() => {
    calls++;
    return page();
  }, async () => {
    const result = await runColdStartBatch(f.pool, settings, f.env, started.job.id);
    assert.equal(result.kind, "ready", JSON.stringify(result));
    assert.equal(result.job.status, "paused");
    assert.equal(result.job.stopReason, "stopped_http_authorization");
    assert.equal(calls, 0);
    assert.equal((await f.pool.query("SELECT count(*)::int AS count FROM http_authorization_ledger")).rows[0].count, 0);
    const reread = await readColdStartJob(f.pool, settings, started.job.id);
    assert.equal(reread.status, "paused");
    assert.equal(reread.stopReason, "stopped_http_authorization");
  });
});

test("paused stopped_http_authorization resumes only explicitly when the old count is exhausted", async () => {
  const f = await fixture({ maxRequestsPerBatch: 1 });
  const started = await startColdStart(f.pool, f.settings, f.env, 3);
  const scopeKey = authorizationScopeKey(f.settings);
  await f.pool.query("INSERT INTO http_authorization_ledger(scope_key,attempts) VALUES($1,30)", [scopeKey]);
  await f.pool.query(
    "UPDATE cold_start_jobs SET status='paused',stop_reason='stopped_http_authorization' WHERE id=$1",
    [started.job.id],
  );
  await f.pool.query(`UPDATE cold_start_streams SET status='stopped',stop_reason='stopped_http_authorization',
    pages=1,next_token='saved-page' WHERE job_id=$1 AND stream_key='authored_timeline'`, [started.job.id]);
  let calls = 0;
  await mocked(url => {
    calls++;
    assert.equal(url.searchParams.get("pagination_token"), "saved-page");
    assert.equal(url.searchParams.get("start_time"), started.job.windowStart);
    assert.equal(url.searchParams.get("end_time"), started.job.windowEnd);
    return page([post("101")]);
  }, async () => {
    const status = await createLiveApplication(f.pool, f.settings, f.env).coldStart.status();
    assert.equal(status.run.stopReason, "stopped_http_authorization");
    assert.equal(status.run.resumable, true);
    assert.equal(status.run.status, "paused");
    assert.equal((await runColdStartBatch(f.pool, f.settings, f.env, started.job.id)).job.status, "paused");
    const denied = await resumeColdStart(f.pool, f.settings, { ...f.env, SATYA_PULSE_X_SEND_ENABLED: "false" }, started.job.id);
    assert.equal(denied.kind, "rejected");
    const revoked = {
      ...f.settings,
      evidence: f.settings.evidence.map(row => row.permission === "http_authorization" ? { ...row, revoked: true } : row),
    };
    const unauthorized = await resumeColdStart(f.pool, revoked, f.env, started.job.id);
    assert.equal(unauthorized.kind, "rejected");
    assert.equal(unauthorized.code, "live_unavailable");
    const paused = await readColdStartJob(f.pool, f.settings, started.job.id);
    assert.equal(paused.status, "paused");
    assert.equal(paused.stopReason, "stopped_http_authorization");
    assert.equal(paused.windowStart, started.job.windowStart);
    assert.equal(calls, 0);
    assert.equal((await f.pool.query(
      "SELECT attempts::int AS attempts FROM http_authorization_ledger WHERE scope_key=$1", [scopeKey],
    )).rows[0].attempts, 30);
    const resumed = await resumeColdStart(f.pool, f.settings, f.env, started.job.id);
    assert.equal(resumed.job.id, started.job.id);
    assert.equal(resumed.job.status, "running");
    assert.equal(resumed.job.streams[0].nextToken, "saved-page");
    assert.equal(calls, 0, "admission does not send HTTP");
    const batch = await runColdStartBatch(f.pool, f.settings, f.env, started.job.id);
    assert.equal(calls, 1);
    assert.notEqual(batch.job.stopReason, "stopped_http_authorization");
    assert.equal(batch.job.httpAttempts, 1);
    assert.equal(batch.job.windowStart, started.job.windowStart);
    assert.equal((await f.pool.query(
      "SELECT attempts::int AS attempts FROM http_authorization_ledger WHERE scope_key=$1", [scopeKey],
    )).rows[0].attempts, 31);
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
