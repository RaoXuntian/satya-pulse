import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createIsolatedPostgres } from "../db/testing/postgres-cluster.mjs";
import {
  root, build, PostgresLeaseStore, PostgresAnalysisStore, createDemoSyncConfig, inTransaction,
  SyncBudget, runInitialAnalysis, analyze, ANALYZER_VERSION,
} from "./testing/compiled.mjs";
import { targetId, coverage, page, post, smallConfig } from "../sync/testing/fixtures.mjs";

const limits = {
  lockTimeoutMs: 1_000, statementTimeoutMs: 1_500, idleInTransactionTimeoutMs: 1_500,
  transactionTimeoutMs: 2_000,
};
const config = createDemoSyncConfig();
let cluster, pool, lease, store, token;
const value = (result) => { assert.equal(result.kind, "committed"); return result.value; };
const deadline = () => new Date(Date.now() + 2_000).toISOString();
const compute = (text) => analyze(text, { now: () => 0, deadline: 20 });
const advance = async () => value(await store.advance(token, deadline(), targetId));
const inspect = async () => value(await store.inspect(token, deadline(), targetId));
const complete = async (candidate) => value(await store.complete(token, deadline(), candidate, compute(candidate.text)));
before(async () => {
  cluster = await createIsolatedPostgres();
  pool = cluster.pool;
  for (const file of readdirSync(path.join(root, "db/migrations")).filter((file) => file.endsWith(".sql")).sort()) {
    await inTransaction(pool, (client) => client.query(readFileSync(path.join(root, "db/migrations", file), "utf8")), limits);
  }
  lease = new PostgresLeaseStore(pool, limits);
  store = new PostgresAnalysisStore(lease);
});
after(async () => { await cluster?.dispose(); });
beforeEach(async () => {
  store = new PostgresAnalysisStore(lease);
  await pool.query("TRUNCATE watch_targets,posts,sync_jobs,sync_lease CASCADE");
  await pool.query("INSERT INTO sync_lease (singleton) VALUES (true)");
  await pool.query(
    "INSERT INTO watch_targets (id,platform,handle,external_user_id) VALUES ($1,'x','synthetic','500')", [targetId],
  );
  token = (await lease.beginJob(config, "demo")).token;
});

async function seed(ids = ["99", "100"], overrides = {}) {
  const plan = {
    ...page(), posts: ids.map((externalId) => post({
      externalId, authorExternalId: "600", text: "Synthetic good example", ...overrides[externalId],
    })),
    targetLinks: ids.map((postExternalId) => ({ targetId, postExternalId, relations: ["mention"], discoveredVia: "mentions" })),
    edges: [], scopes: [], ancestorLookups: [], rootEnrollments: [],
  };
  value(await lease.withLease(token, deadline(), (tx) => tx.repositories.commitPage(plan)));
}

async function durable() {
  const state = {};
  for (const table of ["analyses", "analysis_cursor", "analysis_attempts", "sync_jobs", "sync_lease"]) {
    state[table] = (await pool.query(`SELECT row_to_json(t) AS row FROM ${table} t ORDER BY row_to_json(t)::text`)).rows.map(({ row }) => row);
  }
  return state;
}

test("PG A21/A23 current version/hash backlog, UUID identity, numeric wrap and unchanged recovery", async () => {
  await seed();
  await pool.query(
    `INSERT INTO analyses (post_id,analyzer_version,text_hash,sentiment,validity)
     SELECT id,'old',text_hash,'positive','ok' FROM posts`,
  );
  assert.equal((await inspect()).count, 2);
  const first = (await advance()).candidate;
  const second = (await advance()).candidate;
  assert.deepEqual([first.postExternalId, second.postExternalId], ["99", "100"]);
  assert.equal((await advance()).candidate.postExternalId, "99");
  const row = (await pool.query("SELECT id,text_hash FROM posts WHERE external_id='99'")).rows[0];
  assert.equal(first.postId, row.id);
  assert.equal(first.textHash, row.text_hash);
  await complete(first);
  await complete(second);
  assert.equal((await inspect()).count, 0);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM analyses")).rows[0].n, 4);
});

test("PG A24 stale hash cannot overwrite current body; unchanged metrics do not requeue", async () => {
  await seed(["100"]);
  const old = (await advance()).candidate;
  value(await lease.withLease(token, deadline(), (tx) =>
    tx.repositories.enrichPost(post({ externalId: "100", text: "Synthetic broken example" }))));
  assert.equal((await complete(old)).outcome, "stale");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM analyses")).rows[0].n, 0);
  const current = (await advance()).candidate;
  assert.equal((await complete(current)).outcome, "persisted");
  value(await lease.withLease(token, deadline(), (tx) => tx.repositories.enrichPost(post({
    externalId: "100", text: "Synthetic broken example",
    metrics: { likeCount: 123, repostCount: 45, replyCount: 67, quoteCount: 8 },
  }))));
  assert.equal((await inspect()).count, 0);
  const saved = (await pool.query("SELECT * FROM analyses")).rows[0];
  assert.equal(saved.text_hash, current.textHash);
  assert.equal(saved.sentiment, "negative");
  assert.equal(saved.analyzer_version, ANALYZER_VERSION);
});

test("PG availability and job-version fencing prevent stale-result writes", async () => {
  await seed();
  const first = (await advance()).candidate;
  value(await lease.withLease(token, deadline(), (tx) =>
    tx.repositories.enrichPost(post({ externalId: first.postExternalId, text: null, availability: "unavailable" }))));
  assert.equal((await complete(first)).outcome, "stale");
  const second = (await advance()).candidate;
  value(await lease.withLease(token, deadline(), (tx) => tx.query(
    `UPDATE sync_jobs SET config_snapshot=jsonb_set(config_snapshot,'{analyzerVersion}','"next"') WHERE id=$1`,
    [token.jobId],
  )));
  assert.equal((await complete(second)).outcome, "stale");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM analyses")).rows[0].n, 0);
});

test("PG stale epoch blocks cursor, result and error, leaving successor and prior intent unchanged", async () => {
  await seed();
  const candidate = (await advance()).candidate;
  const old = token;
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second'");
  const successor = (await lease.beginJob(config, "demo")).token;
  const before = await durable();
  assert.equal((await store.advance(old, deadline(), targetId)).kind, "lease_lost");
  assert.equal((await store.complete(old, deadline(), candidate, compute(candidate.text))).kind, "lease_lost");
  assert.equal((await store.fail(old, deadline(), candidate, "invalid_analysis")).kind, "lease_lost");
  assert.deepEqual(await durable(), before);
  token = successor;
  assert.equal((await advance()).candidate.postExternalId, "100");
});

test("PG cursor/attempt same-client rollback and result/attempt rollback are atomic", async () => {
  await seed();
  const before = await durable();
  let called = 0;
  await assert.rejects(store.advance(token, deadline(), targetId, () => {
    if (++called === 2) throw new Error("explicit_precommit_fault");
  }), /explicit_precommit_fault/);
  assert.deepEqual(await durable(), before);
  const candidate = (await advance()).candidate;
  const advanced = await durable();
  called = 0;
  await assert.rejects(store.complete(token, deadline(), candidate, compute(candidate.text), () => {
    if (++called === 2) throw new Error("explicit_postwrite_fault");
  }), /explicit_postwrite_fault/);
  assert.deepEqual(await durable(), advanced);
  assert.equal((await complete(candidate)).outcome, "persisted");
  assert.equal((await complete(candidate)).outcome, "already_settled");
});

test("PG actual SIGKILL after acknowledged cursor commit preserves debt and resumes on successor", async (t) => {
  await seed();
  const child = fork(path.join(root, "src/lib/analyze/testing/cursor-crash-worker.mjs"), [], {
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); await exited; });
  const message = () => new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", received);
      child.off("error", failed);
      child.off("exit", ended);
    };
    const received = (row) => { cleanup(); resolve(row); };
    const failed = (error) => { cleanup(); reject(error); };
    const ended = () => failed(new Error("worker_exited_before_ack"));
    const timer = setTimeout(() => failed(new Error("worker_ack_timeout")), 10_000);
    child.once("message", received);
    child.once("error", failed);
    child.once("exit", ended);
  });
  const { host, port, user, password, database } = pool.options;
  const ready = message();
  child.send({ connection: { host, port, user, password, database, max: 1 }, build, token,
    targetId, limits });
  assert.equal((await ready).kind, "worker_ready");
  await delay(2_100);
  const committed = message();
  child.send({ deadline: deadline() });
  const ack = await committed;
  assert.equal(ack.kind, "cursor_committed", JSON.stringify(ack));
  const pending = (await pool.query("SELECT * FROM analysis_attempts WHERE id=$1", [ack.attemptId])).rows[0];
  assert.equal(pending.error_code, "analysis_not_run");
  assert.equal((await pool.query("SELECT last_external_id FROM analysis_cursor")).rows[0].last_external_id, "99");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM analyses")).rows[0].n, 0);
  child.kill("SIGKILL");
  assert.deepEqual(await exited, { code: null, signal: "SIGKILL" });
  assert.equal(stderr, "");
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second'");
  token = (await lease.beginJob(config, "demo")).token;
  assert.equal((await inspect()).count, 2);
  const next = (await advance()).candidate;
  assert.equal(next.postExternalId, "100");
  await complete(next);
  const retry = (await advance()).candidate;
  assert.equal(retry.postExternalId, "99");
  await complete(retry);
  assert.equal((await inspect()).count, 0);
  assert.equal((await pool.query("SELECT error_code FROM analysis_attempts WHERE id=$1", [ack.attemptId])).rows[0].error_code,
    "analysis_not_run");
});

test("PG corrupt cursor explicitly recovers minimum ordering key once, not silent completion", async () => {
  await seed();
  await pool.query("INSERT INTO analysis_cursor (watch_target_id,last_posted_at,last_external_id) VALUES ($1,null,'bad-id')", [targetId]);
  const selection = await advance();
  assert.equal(selection.cursorRecovered, true);
  assert.equal(selection.candidate.postExternalId, "99");
  assert.equal(selection.backlog.count, 2);
  assert.equal((await advance()).cursorRecovered, false);
  const errors = (await pool.query("SELECT sanitized_errors FROM sync_jobs WHERE id=$1", [token.jobId])).rows[0].sanitized_errors;
  assert.equal(errors.filter((error) => error.code === "cursor_recovery").length, 1);
});

test("PG non-finite persisted cursor timestamp is explicit corruption, not an incidental TypeError", async () => {
  await seed();
  await pool.query(
    "INSERT INTO analysis_cursor (watch_target_id,last_posted_at,last_external_id) VALUES ($1,'infinity','99')", [targetId],
  );
  const selection = await advance();
  assert.equal(selection.cursorRecovered, true);
  assert.equal(selection.candidate.postExternalId, "99");
  assert.equal((await advance()).cursorRecovered, false);
  assert.equal((await inspect()).count, 2);
});

test("PG A56 failed-first rotation and body-free stable attempt audit", async () => {
  await seed();
  const failed = (await advance()).candidate;
  value(await store.fail(token, deadline(), failed, "invalid_analysis"));
  const next = (await advance()).candidate;
  assert.equal(next.postExternalId, "100");
  await complete(next);
  assert.equal((await inspect()).count, 1);
  const retry = (await advance()).candidate;
  assert.equal(retry.postExternalId, "99");
  await complete(retry);
  const attempts = (await pool.query("SELECT row_to_json(a) AS row FROM analysis_attempts a")).rows.map(({ row }) => row);
  assert.equal(attempts.length, 3);
  assert.equal(attempts.find((row) => row.id === failed.attemptId).error_code, "invalid_analysis");
  assert.equal(JSON.stringify(attempts).includes("Synthetic"), false);
  assert.equal((await inspect()).recentErrors[0].id, failed.attemptId);
});

test("PG protected initial slice uses real production lease/store and commits before synthetic HTTP", async () => {
  await seed(["100"]);
  const startedAt = (await pool.query("SELECT started_at FROM sync_jobs WHERE id=$1", [token.jobId])).rows[0].started_at;
  const mono = performance.now() - (Date.now() - startedAt.getTime());
  const budget = new SyncBudget({
    config, token, startedAt: startedAt.toISOString(), startedMonotonicMs: mono,
    dueRootCount: 1, hasAnalysisBacklog: true, verifiedHostDeadline: null,
    verifyLease: (...args) => lease.checkLease(...args),
  });
  const result = await runInitialAnalysis({ store, budget, token, targetId });
  assert.equal(result.persisted, 1);
  assert.equal(result.backlog.count, 0);
  const request = await budget.reserveRequest(token, "discovery", "fetchPage", new Date().toISOString(), null);
  assert.equal(request.kind, "permitted");
  await budget.runRequest(request.permit, async () => {
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM analyses")).rows[0].n, 1);
    return "synthetic-only";
  });
  value(await lease.finishJob(token, "succeeded", { ...coverage, ...result.coverage }));
});

test("PR22 PG mixed dated/undated rows traverse numeric null partition, wrap and analyze without fake times", async () => {
  await seed(["100", "99", "10", "2"], {
    "100": { postedAt: "2026-01-02T00:00:00Z" }, "10": { postedAt: null }, "2": { postedAt: null },
  });
  assert.equal((await inspect()).count, 4);
  const selected = [];
  for (const id of ["99", "100", "2", "10", "99"]) {
    const item = await advance();
    assert.equal(item.cursorRecovered, false);
    assert.equal(item.candidate.postExternalId, id);
    const cursor = (await pool.query("SELECT last_posted_at,last_external_id FROM analysis_cursor")).rows[0];
    assert.equal(cursor.last_external_id, id);
    assert.equal(cursor.last_posted_at?.toISOString() ?? null, item.candidate.postedAt);
    if (["2", "10"].includes(id)) assert.equal(item.candidate.postedAt, null);
    selected.push(item.candidate);
    store = new PostgresAnalysisStore(lease);
  }
  await complete(selected[0]); await complete(selected[1]);
  const undated = await inspect();
  assert.equal(undated.count, 2);
  assert.equal(undated.undatedCount, 2);
  assert.equal(undated.oldestPostedAt, null);
  assert.equal(undated.oldestAgeMs, null);
  const budget = await makeBudget(config, true);
  const result = await runInitialAnalysis({ store, budget, token, targetId });
  assert.equal(result.reason, "drained");
  assert.equal(result.persisted, 2);
  assert.equal(result.collectionReady, true);
  assert.equal((await inspect()).count, 0);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM posts WHERE posted_at IS NULL")).rows[0].n, 2);
  assert.deepEqual((await pool.query("SELECT sanitized_errors FROM sync_jobs WHERE id=$1", [token.jobId])).rows[0].sanitized_errors, []);
});

async function makeBudget(currentConfig, hasAnalysisBacklog, signal) {
  const startedAt = (await pool.query("SELECT started_at FROM sync_jobs WHERE id=$1", [token.jobId])).rows[0].started_at;
  return new SyncBudget({
    config: currentConfig, token, startedAt: startedAt.toISOString(),
    startedMonotonicMs: performance.now() - (Date.now() - startedAt.getTime()),
    dueRootCount: 1, hasAnalysisBacklog, verifiedHostDeadline: null, signal,
    verifyLease: (...args) => lease.checkLease(...args),
  });
}

async function lockLease(t) {
  const connection = await pool.connect();
  await connection.query("BEGIN");
  await connection.query("SELECT * FROM sync_lease WHERE singleton FOR UPDATE");
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    try { await connection.query("ROLLBACK"); } finally { connection.release(); }
  };
  t.after(release);
  return release;
}

async function waitForLock() {
  for (let n = 0; n < 100; n++) {
    const count = (await pool.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
    )).rows[0].n;
    if (count > 0) return;
    await delay(5);
  }
  throw new Error("expected_real_analysis_inspection_lock_wait");
}

for (const hasBacklog of [false, true]) {
  test(`PR22 PG contended fallback times out at initial slice, not work cutoff (backlog=${hasBacklog})`, async (t) => {
    value(await lease.finishJob(token, "succeeded", coverage));
    const short = createDemoSyncConfig({ ...smallConfig, t11: {
      ...smallConfig.t11, perAnalysisBudgetMs: 150,
    } });
    token = (await lease.beginJob(short, "demo")).token;
    const budget = await makeBudget(short, hasBacklog);
    const startedAt = (await pool.query("SELECT started_at FROM sync_jobs WHERE id=$1", [token.jobId])).rows[0].started_at;
    const initialCutoff = startedAt.getTime() + 160;
    const release = await lockLease(t);
    const original = store.inspect.bind(store);
    let receivedDeadline;
    store.inspect = async (...args) => { receivedDeadline = args[1]; return original(...args); };
    const pending = runInitialAnalysis({ store, budget, token, targetId });
    await waitForLock();
    const result = await pending;
    await release();
    assert.ok(Date.parse(receivedDeadline) <= initialCutoff, "inspection must not borrow collection time");
    assert.equal(result.reason, "deadline_exceeded");
    assert.equal(result.collectionReady, false);
    assert.equal(result.scheduled, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM analysis_attempts")).rows[0].n, 0);
    assert.equal((await lease.checkLease(token, deadline())).kind, "committed", "work time must remain after slice timeout");
    value(await lease.finishJob(token, "partial", coverage));
    store = new PostgresAnalysisStore(lease);
  });
}

for (const cancellation of ["cancel", "external"]) {
  test(`PR22 PG pre-${cancellation} never inspects storage or transitions to collection`, async () => {
    const controller = new AbortController();
    const budget = await makeBudget(config, false, controller.signal);
    if (cancellation === "cancel") budget.cancel(); else controller.abort();
    let inspected = 0;
    const original = store.inspect.bind(store);
    store.inspect = async (...args) => { inspected++; return original(...args); };
    const before = await durable();
    const result = await runInitialAnalysis({ store, budget, token, targetId });
    assert.equal(result.reason, "cancelled");
    assert.equal(result.collectionReady, false);
    assert.deepEqual(result.errors.map((error) => error.code), ["request_cancelled"]);
    assert.equal(inspected, 0);
    assert.deepEqual(await durable(), before);
    assert.equal((await budget.snapshot(token)).discovery.remainingHttpAttempts, 0);
    store = new PostgresAnalysisStore(lease);
  });

  test(`PR22 PG ${cancellation} during real fallback lock wait never marks collection ready`, async (t) => {
    const controller = new AbortController();
    const budget = await makeBudget(config, false, controller.signal);
    const release = await lockLease(t);
    const pending = runInitialAnalysis({ store, budget, token, targetId });
    await waitForLock();
    if (cancellation === "cancel") budget.cancel(); else controller.abort();
    await release();
    const result = await pending;
    assert.equal(result.reason, "cancelled");
    assert.equal(result.collectionReady, false);
    assert.deepEqual(result.errors.map((error) => error.code), ["request_cancelled"]);
    assert.equal((await budget.snapshot(token)).discovery.remainingHttpAttempts, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM analysis_attempts")).rows[0].n, 0);
  });
}
