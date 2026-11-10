import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createIsolatedPostgres } from "../db/testing/postgres-cluster.mjs";
import { PostgresLeaseStore, SyncBudget, createDemoSyncConfig, inTransaction, root } from "./testing/compiled.mjs";
import { targetId, coverage, page, deferred } from "./testing/fixtures.mjs";

const limits = {
  lockTimeoutMs: 1_000, statementTimeoutMs: 1_500, idleInTransactionTimeoutMs: 1_500,
  transactionTimeoutMs: 2_000,
};
const config = createDemoSyncConfig();
const tables = [
  "watch_targets", "posts", "post_target_links", "post_edges", "edge_target_scopes",
  "analyses", "sync_checkpoints", "revisit_roots", "sync_jobs", "sync_lease",
  "ancestor_lookups", "analysis_cursor", "analysis_attempts",
];
let cluster, pool, lease;
before(async () => {
  cluster = await createIsolatedPostgres();
  pool = cluster.pool;
  for (const file of readdirSync(path.join(root, "db/migrations")).filter((file) => file.endsWith(".sql")).sort()) {
    await inTransaction(pool, (client) => client.query(readFileSync(path.join(root, "db/migrations", file), "utf8")), limits);
  }
  lease = new PostgresLeaseStore(pool, limits);
});
after(async () => { await cluster?.dispose(); });
beforeEach(async () => {
  await pool.query(`TRUNCATE ${tables.join(", ")} CASCADE`);
  await pool.query("INSERT INTO sync_lease (singleton) VALUES (true)");
  await pool.query(
    "INSERT INTO watch_targets (id, platform, handle, external_user_id) VALUES ($1,'x','synthetic','500')",
    [targetId],
  );
});
const begin = async () => (await lease.beginJob(config, "demo")).token;
const deadline = (ms = 1_000) => new Date(Date.now() + ms).toISOString();
const current = async () => (await pool.query("SELECT * FROM sync_lease")).rows[0];
const job = async (token) => (await pool.query("SELECT * FROM sync_jobs WHERE id=$1", [token.jobId])).rows[0];
async function snapshot() {
  const rows = {};
  for (const table of tables) rows[table] = (await pool.query(
    `SELECT row_to_json(t) AS row FROM ${table} t ORDER BY row_to_json(t)::text`,
  )).rows.map(({ row }) => row);
  return rows;
}
async function lockRow() {
  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("SELECT * FROM sync_lease WHERE singleton FOR UPDATE");
  return async () => { await client.query("COMMIT"); client.release(); };
}
async function waitForLock() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await pool.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
    );
    if (result.rows[0].n > 0) return;
    await delay(5);
  }
  throw new Error("expected real singleton lock contention");
}

test("A36 production begin serializes ten contenders with exactly one job and one epoch", async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => lease.beginJob(config, "demo")));
  const started = results.filter((result) => result.kind === "started");
  assert.equal(started.length, 1);
  assert.equal(results.filter((result) => result.kind === "busy").length, 9);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM sync_jobs")).rows[0].n, 1);
  assert.equal((await current()).owner_job_id, started[0].token.jobId);
  assert.equal((await current()).epoch, "1");
  const persisted = await job(started[0].token);
  assert.equal(persisted.config_snapshot.t11.perAnalysisBudgetMs, 20);
  assert.equal(Date.parse(started[0].token.expiresAt) - persisted.started_at.getTime(),
    config.maxRuntimeMs + config.leaseGraceMs);
});

test("A25/A37 reclaim interrupts old owner; paused production page/heartbeat/finish cannot affect successor", async () => {
  const old = await begin();
  const paused = deferred();
  const oldPage = paused.promise.then(() =>
    lease.withLease(old, deadline(), (tx) => tx.repositories.commitPage(page())));
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second'");
  const next = await begin();
  paused.resolve();
  const before = await snapshot();
  assert.equal((await oldPage).kind, "lease_lost");
  assert.equal((await lease.heartbeat(old)).kind, "lease_lost");
  assert.equal((await lease.finishJob(old, "succeeded", coverage)).kind, "lease_lost");
  assert.deepEqual(await snapshot(), before);
  assert.equal((await job(old)).status, "interrupted");
  assert.equal((await job(old)).sanitized_errors[0].code, "lease_expired");
  assert.equal(next.epoch, "2");
});

test("production begin uses advancing clock AFTER lock wait, not transaction-start now()", async () => {
  const old = await begin();
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()+interval '100 milliseconds'");
  const release = await lockRow();
  const pending = lease.beginJob(config, "demo");
  try { await waitForLock(); await delay(150); } finally { await release(); }
  const result = await pending;
  assert.equal(result.kind, "started");
  assert.equal((await job(old)).status, "interrupted");
});

test("production write waiting on singleton rechecks current expiry and admits no callback", async () => {
  const token = await begin();
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()+interval '100 milliseconds'");
  const release = await lockRow();
  let called = false;
  const pending = lease.withLease(token, deadline(), async () => { called = true; });
  try { await waitForLock(); await delay(150); } finally { await release(); }
  assert.equal((await pending).kind, "lease_lost");
  assert.equal(called, false);
});

test("actual repositories and metadata SQL share one fenced connection and commit atomically", async () => {
  const token = await begin();
  let captured;
  const result = await lease.withLease(token, deadline(), async (tx) => {
    captured = tx;
    assert.equal(await tx.repositories.commitPage(page()), "committed");
    const row = (await tx.query("SELECT id, text_hash FROM posts WHERE external_id='100'")).rows[0];
    await tx.query("UPDATE ancestor_lookups SET state='resolved'");
    await tx.query("UPDATE revisit_roots SET last_attempt_seq=7");
    await tx.query("UPDATE sync_lease SET revisit_attempt_sequence=7");
    await tx.query(
      "INSERT INTO analysis_cursor (watch_target_id,last_posted_at,last_external_id) VALUES ($1,clock_timestamp(),'100')",
      [targetId],
    );
    await tx.query(
      `INSERT INTO analyses (post_id,analyzer_version,text_hash,sentiment,score,themes,language,validity)
       VALUES ($1,$2,$3,'neutral',null,ARRAY['other'],'en','ok')`,
      [row.id, config.analyzerVersion, row.text_hash],
    );
    await tx.query(
      `INSERT INTO analysis_attempts (post_id,input_hash,analyzer_version,job_id)
       VALUES ($1,$2,$3,$4)`,
      [row.id, row.text_hash, config.analyzerVersion, token.jobId],
    );
    await tx.query("UPDATE sync_jobs SET counts='{\"pages\":1}' WHERE id=$1", [token.jobId]);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM posts")).rows[0].n, 0);
    return row.id;
  });
  assert.equal(result.kind, "committed");
  assert.equal((await snapshot()).analysis_attempts.length, 1);
  assert.equal((await current()).revisit_attempt_sequence, "7");
  assert.equal((await job(token)).counts.pages, 1);
  await assert.rejects(captured.repositories.commitPage(page()), /closed/);
  await assert.rejects(captured.query("SELECT 1"), /closed/);
});

test("production post-write advancing clock rejects deadline and rolls back ALL page/metadata rows", async () => {
  const token = await begin();
  const before = await snapshot();
  const result = await lease.withLease(token, deadline(80), async (tx) => {
    await tx.repositories.commitPage(page());
    await tx.query("UPDATE sync_jobs SET counts='{\"pages\":1}' WHERE id=$1", [token.jobId]);
    await tx.query("SELECT pg_sleep(0.1)");
  });
  assert.equal(result.kind, "deadline_exceeded");
  assert.deepEqual(await snapshot(), before);
});

test("production post-write expiry rejects the full page even if ownership fields still match", async () => {
  const token = await begin();
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()+interval '100 milliseconds'");
  const before = await snapshot();
  const result = await lease.withLease(token, deadline(), async (tx) => {
    await tx.repositories.commitPage(page());
    await tx.query("SELECT pg_sleep(0.15)");
  });
  assert.equal(result.kind, "lease_lost");
  assert.deepEqual(await snapshot(), before);
});

test("production nonrunning jobs and forged epoch never run callbacks", async () => {
  const token = await begin();
  let called = false;
  assert.equal((await lease.withLease({ ...token, epoch: "0" }, deadline(), async () => { called = true; })).kind,
    "lease_lost");
  await pool.query("UPDATE sync_jobs SET status='failed' WHERE id=$1", [token.jobId]);
  assert.equal((await lease.withLease(token, deadline(), async () => { called = true; })).kind, "lease_lost");
  assert.equal(called, false);
});

test("production heartbeat cannot extend cap and only finish may use reserved interval", async () => {
  const token = await begin();
  assert.equal((await lease.heartbeat(token)).value.expiresAt, token.expiresAt);
  await pool.query(
    "UPDATE sync_jobs SET started_at=clock_timestamp()-interval '23.5 seconds' WHERE id=$1", [token.jobId],
  );
  assert.equal((await lease.withLease(token, deadline(10_000), async () => {})).kind, "deadline_exceeded");
  assert.equal((await lease.finishJob(token, "partial", coverage)).kind, "committed");
  assert.equal((await current()).owner_job_id, null);
  assert.equal((await job(token)).status, "partial");
  const next = await begin();
  await pool.query("UPDATE sync_jobs SET started_at=clock_timestamp()-interval '25 seconds' WHERE id=$1", [next.jobId]);
  assert.equal((await lease.finishJob(next, "succeeded", coverage)).kind, "deadline_exceeded");
  assert.equal((await lease.heartbeat(next)).kind, "deadline_exceeded");
  assert.equal((await current()).owner_job_id, next.jobId);
});

test("whole-operation timeout releases the real DB lock and revokes a paused callback", async () => {
  const token = await begin();
  const short = new PostgresLeaseStore(pool, { ...limits, transactionTimeoutMs: 80 });
  const pause = deferred();
  let captured;
  const result = await short.withLease(token, deadline(), async (tx) => {
    captured = tx;
    await tx.repositories.commitPage(page());
    await pause.promise;
    await assert.rejects(tx.query("UPDATE sync_jobs SET counts='{\"late\":1}'"), /closed/);
  });
  assert.equal(result.kind, "deadline_exceeded");
  pause.resolve();
  assert.equal((await lease.heartbeat(token)).kind, "committed");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM posts")).rows[0].n, 0);
  await assert.rejects(captured.query("SELECT 1"), /closed/);
});

test("lock and statement timeouts bound production writes, heartbeat and finish", async () => {
  const token = await begin();
  const short = new PostgresLeaseStore(pool, { ...limits, lockTimeoutMs: 25, statementTimeoutMs: 25 });
  const release = await lockRow();
  try {
    for (const operation of [
      () => short.withLease(token, deadline(), async () => {}),
      () => short.heartbeat(token),
      () => short.finishJob(token, "partial", coverage),
    ]) assert.equal((await operation()).kind, "deadline_exceeded");
  } finally { await release(); }
  const before = await snapshot();
  assert.equal((await short.withLease(token, deadline(), async (tx) => {
    await tx.repositories.commitPage(page());
    await tx.query("SELECT pg_sleep(0.1)");
  })).kind, "deadline_exceeded");
  assert.deepEqual(await snapshot(), before);
});

test("caught repository or raw metadata SQL failures still poison the entire production transaction", async () => {
  const token = await begin();
  const before = await snapshot();
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    await tx.repositories.commitPage(page());
    try { await tx.query("SELECT 1/0"); } catch {}
  }), (error) => error.code === "22012");
  assert.deepEqual(await snapshot(), before);
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    await tx.query("UPDATE sync_jobs SET counts='{\"page\":1}' WHERE id=$1", [token.jobId]);
    try {
      await tx.repositories.commitPage({ ...page(), posts: [{ ...page().posts[0], externalId: "01" }] });
    } catch {}
  }));
  assert.deepEqual(await snapshot(), before);
});

test("ST04 003 candidate boundary validation remains atomic inside the production lease", async () => {
  const token = await begin();
  const before = await snapshot();
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    await tx.repositories.commitPage(page());
    await tx.query(
      `UPDATE sync_checkpoints SET window_id='synthetic-window', recovery_generation=0,
       open_window='{"windowId":"synthetic-window","recoveryGeneration":0,
       "lowerBound":{"kind":"snowflake","value":"1"},"pageToken":"next",
       "candidateHighWater":{},"pagesCommitted":1,"automaticRescanCount":0}'`,
    );
  }), (error) => error.code === "23514");
  assert.deepEqual(await snapshot(), before);
});

test("requested content deadline bounds row-lock waiting rather than spending the finish reserve", async () => {
  const token = await begin();
  const release = await lockRow();
  let called = false;
  const pending = lease.withLease(token, deadline(80), async () => { called = true; });
  try {
    await waitForLock();
    assert.equal((await pending).kind, "deadline_exceeded");
    assert.equal(called, false);
  } finally { await release(); }
  assert.equal((await lease.finishJob(token, "partial", coverage)).kind, "committed");
});

test("DB work deadline tightens a caller's distant deadline and releases staged writes before reserve", async () => {
  const token = await begin();
  await pool.query(
    "UPDATE sync_jobs SET started_at=clock_timestamp()-interval '22.9 seconds' WHERE id=$1", [token.jobId],
  );
  const pause = deferred();
  let captured;
  const result = await lease.withLease(token, deadline(10_000), async (tx) => {
    captured = tx;
    await tx.repositories.commitPage(page());
    await pause.promise;
    await assert.rejects(tx.query("SELECT 1"), /closed/);
  });
  assert.equal(result.kind, "deadline_exceeded");
  pause.resolve();
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM posts")).rows[0].n, 0);
  await assert.rejects(captured.query("SELECT 1"), /closed/);
  assert.equal((await lease.finishJob(token, "partial", coverage)).kind, "committed");
});

test("20ms request admission waiting on the real singleton lock cannot spend lane/commit reserve", async () => {
  const startedMonotonicMs = performance.now();
  const requestConfig = createDemoSyncConfig({
    t11: { ...config.t11, requestCapMs: { resolveTarget: 20, fetchPage: 20, lookupPosts: 20 } },
  });
  const token = (await lease.beginJob(requestConfig, "demo")).token;
  const admissionDeadlines = [];
  let release, emitted = false, timer;
  const budget = new SyncBudget({
    config: requestConfig, token, startedMonotonicMs,
    startedAt: new Date(Date.parse(token.expiresAt) - config.maxRuntimeMs - config.leaseGraceMs).toISOString(),
    dueRootCount: 1, hasAnalysisBacklog: false, verifiedHostDeadline: null,
    verifyLease: async (owner, cutoff) => {
      admissionDeadlines.push(cutoff);
      if (admissionDeadlines.length === 1) {
        const checked = await lease.checkLease(owner, cutoff);
        if (checked.kind === "committed") release = await lockRow();
        return checked;
      }
      return lease.checkLease(owner, cutoff);
    },
  });
  budget.finishInitialAnalysis(false);
  try {
    const grant = await budget.reserveRequest(token, "discovery", "fetchPage", new Date().toISOString(), null);
    assert.equal(grant.kind, "permitted");
    const outcome = await Promise.race([
      budget.runRequest(grant.permit, async () => { emitted = true; }).then(
        () => ({ kind: "success" }), error => ({ kind: "error", error }),
      ),
      new Promise(resolve => { timer = setTimeout(() => resolve({ kind: "stalled" }), 300); }),
    ]);
    assert.equal(outcome.kind, "error");
    assert.ok(["request_timeout", "deadline_exceeded"].includes(outcome.error.code));
    assert.equal(admissionDeadlines.length, 2, "the second owner check actually attempted admission");
    assert.ok(Date.parse(admissionDeadlines[1]) <= Date.parse(grant.permit.deadline));
    assert.equal(emitted, false);
    assert.throws(() => budget.assertCanCommit(grant.permit));
  } finally {
    clearTimeout(timer);
    await release?.();
  }
  assert.equal((await lease.finishJob(token, "partial", coverage)).kind, "committed");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM sync_checkpoints")).rows[0].n, 0);
});
