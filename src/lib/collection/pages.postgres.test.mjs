import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createIsolatedPostgres } from "../db/testing/postgres-cluster.mjs";
import { PostgresLeaseStore, createDemoSyncConfig, inTransaction, root, streams, pages } from "./testing/compiled.mjs";
import { targetId, post } from "./testing/fixtures.mjs";

const limits = { lockTimeoutMs: 1000, statementTimeoutMs: 1500, idleInTransactionTimeoutMs: 1500, transactionTimeoutMs: 2000 };
const config = createDemoSyncConfig();
let cluster, pool, lease, token;
before(async () => {
  cluster = await createIsolatedPostgres();
  pool = cluster.pool;
  for (const file of readdirSync(path.join(root, "db/migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    await inTransaction(pool, (client) => client.query(readFileSync(path.join(root, "db/migrations", file), "utf8")), limits);
  }
  lease = new PostgresLeaseStore(pool, limits);
});
after(async () => { await cluster?.dispose(); });
beforeEach(async () => {
  await pool.query("TRUNCATE watch_targets,posts,sync_jobs,sync_lease CASCADE");
  await pool.query("INSERT INTO sync_lease(singleton,revisit_attempt_sequence) VALUES(true,7)");
  await pool.query("INSERT INTO watch_targets(id,platform,handle,external_user_id) VALUES($1,'x','synthetic','500')", [targetId]);
  token = (await lease.beginJob(config, "demo")).token;
});
const deadline = () => new Date(Date.now() + 1500).toISOString();
const now = () => new Date().toISOString();
function plan() {
  const previous = streams.openStreamWindow(null, { kind: "snowflake", value: "10" }, now(), 1800000);
  const page = { posts: [post()], nextToken: "T", candidateBoundary: { kind: "snowflake", value: "100" } };
  const built = pages.buildPagePlan({
    target: { id: targetId, externalId: "500", handle: "synthetic" }, stream: "mentions",
    rootExternalId: null, page, snapshot: { posts: [], links: [], scopes: [] },
    previous, next: streams.pageCheckpoint(previous, page, now()), limits: config,
  });
  return {
    ...built, expectedCheckpoint: pages.checkpointExpectation(targetId, "mentions", null),
    edges: [{ fromExternalId: "100", toExternalId: "50", type: "quoted" }],
    scopes: [{ fromExternalId: "100", toExternalId: "50", type: "quoted", targetId,
      rootExternalId: "50", attribution: "in_focal", depth: 1 }],
    ancestorLookups: [{ targetId, rootExternalId: "100", missingExternalId: "90" }],
  };
}
async function counts() {
  const result = {};
  for (const table of ["posts", "post_target_links", "post_edges", "edge_target_scopes",
    "revisit_roots", "ancestor_lookups", "sync_checkpoints"]) {
    result[table] = (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
  }
  return result;
}

test("A35/A39/A40 real same-client rollback after checkpoint removes page, scope, enrollment and lookup", async () => {
  const before = await counts();
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    assert.equal(await pages.commitPostgresPage(tx, plan(), null, now()), "committed");
    const staged = await tx.query("SELECT count(*)::int AS n FROM sync_checkpoints");
    assert.equal(staged.rows[0].n, 1);
    throw new Error("crash_after_checkpoint");
  }), /crash_after_checkpoint/);
  assert.deepEqual(await counts(), before);
});

test("A51 real commit has full 14-day due membership and durable lookup; retry stale/idempotent", async () => {
  const page = plan();
  assert.equal((await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, page, null, now()))).value, "committed");
  const before = await counts();
  assert.deepEqual(Object.values(before), [1, 1, 1, 1, 1, 1, 1]);
  const root = (await pool.query("SELECT * FROM revisit_roots")).rows[0];
  assert.equal(root.expires_at - root.enrolled_at, 14 * 86400000);
  assert.equal(+root.due_at, +root.enrolled_at);
  assert.equal(root.last_attempt_seq, "7");
  assert.equal((await pool.query("SELECT state FROM ancestor_lookups")).rows[0].state, "open");
  assert.equal((await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, page, null, now()))).value, "stale");
  assert.deepEqual(await counts(), before);
});

test("A03 same-window stale page-token continuation rejected, not merely generation-checked", async () => {
  const page = plan();
  await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, page, null, now()));
  const previous = page.nextCheckpoint;
  const wrong = { ...previous, openWindow: { ...previous.openWindow, pageToken: "older" } };
  const stale = pages.emptyPagePlan(targetId, "mentions", wrong, { ...previous, openWindow: null, status: "complete" });
  assert.equal((await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, stale, wrong, now()))).value, "stale");
  assert.equal((await pool.query("SELECT open_window FROM sync_checkpoints")).rows[0].open_window.pageToken, "T");
});

test("A37 stale production epoch never invokes page composition", async () => {
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second'");
  await lease.beginJob(config, "demo");
  assert.equal((await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, plan(), null, now()))).kind, "lease_lost");
  assert.equal((await counts()).posts, 0);
});

test("expired rediscovery resets full membership; active membership remains unchanged", async () => {
  const first = plan();
  await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, first, null, now()));
  await pool.query("UPDATE revisit_roots SET expires_at=clock_timestamp()-interval '1 second',empty_streak=3");
  const next = { ...first, expectedCheckpoint: pages.checkpointExpectation(targetId, "mentions", first.nextCheckpoint) };
  await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, next, first.nextCheckpoint, now()));
  const root = (await pool.query("SELECT * FROM revisit_roots")).rows[0];
  assert.equal(root.empty_streak, 0);
  assert.equal(root.status, "active");
  assert.equal(root.expires_at - root.enrolled_at, 14 * 86400000);
});

test("review: repair-before-checkpoint order coexists with concurrent standalone page lock", async () => {
  const first = plan();
  await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, first, null, now()));
  const other = await pool.connect();
  await other.query("BEGIN");
  await other.query("SET LOCAL lock_timeout='100ms'");
  await other.query("SELECT pg_advisory_xact_lock(0, hashtext('satya-pulse:endpoint-repair'))");
  const next = pages.emptyPagePlan(targetId, "mentions", first.nextCheckpoint, first.nextCheckpoint);
  const pending = lease.withLease(token, deadline(),
    (tx) => pages.commitPostgresPage(tx, next, first.nextCheckpoint, now()));
  try {
    let waiting = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%endpoint-repair%'`);
      if (result.rows[0].n > 0) { waiting = true; break; }
      await delay(5);
    }
    assert.equal(waiting, true, "observed actual repair-lock wait");
    await other.query("SELECT * FROM sync_checkpoints FOR UPDATE");
  } finally {
    await other.query("ROLLBACK");
    other.release();
    assert.equal((await pending).kind, "committed");
  }
});

for (const enrolledAt of ["2026-03-01T00:00:00-05:00", "2026-10-25T00:00:00-04:00"]) {
  test(`review: fixed 336-hour enrollment across DST at ${enrolledAt}`, async () => {
    await lease.withLease(token, deadline(), async (tx) => {
      await tx.query("SET LOCAL TIME ZONE 'America/New_York'");
      assert.equal(await pages.commitPostgresPage(tx, plan(), null, enrolledAt), "committed");
    });
    const root = (await pool.query("SELECT * FROM revisit_roots")).rows[0];
    assert.equal(root.expires_at - root.enrolled_at, 336 * 3600000);
  });
}
