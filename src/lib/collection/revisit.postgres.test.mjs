import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { createIsolatedPostgres } from "../db/testing/postgres-cluster.mjs";
import {
  PostgresLeaseStore, createDemoSyncConfig, inTransaction, root, revisit, targetId,
} from "../sync/testing/orchestration.mjs";
import { coverage } from "../sync/testing/fixtures.mjs";

const limits = { lockTimeoutMs: 1000, statementTimeoutMs: 1500, idleInTransactionTimeoutMs: 1500, transactionTimeoutMs: 2000 };
const config = createDemoSyncConfig();
let cluster, pool, lease, lifecycle, token;
const deadline = () => new Date(Date.now() + 1500).toISOString();
const now = () => new Date().toISOString();
const identity = (rootExternalId) => ({ targetId, rootExternalId });
const rows = async () => (await pool.query("SELECT * FROM revisit_roots ORDER BY length(root_external_id),root_external_id")).rows;
async function snapshot() {
  const result = {};
  for (const table of ["revisit_roots", "sync_lease", "sync_jobs"]) result[table] = (await pool.query(
    `SELECT row_to_json(t) AS row FROM ${table} t ORDER BY row_to_json(t)::text`)).rows.map(({ row }) => row);
  return result;
}
async function enroll(ids, at = now()) {
  return lease.withLease(token, deadline(), (tx) => revisit.enrollPostgresRoots(tx, ids.map(identity), at));
}
before(async () => {
  cluster = await createIsolatedPostgres();
  pool = cluster.pool;
  for (const file of readdirSync(path.join(root, "db/migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    await inTransaction(pool, (client) => client.query(readFileSync(path.join(root, "db/migrations", file), "utf8")), limits);
  }
  lease = new PostgresLeaseStore(pool, limits);
  lifecycle = new revisit.PostgresRevisitStore(lease);
});
after(async () => { await cluster?.dispose(); });
beforeEach(async () => {
  await pool.query("TRUNCATE watch_targets,posts,sync_jobs,sync_lease CASCADE");
  await pool.query("INSERT INTO sync_lease(singleton) VALUES(true)");
  await pool.query("INSERT INTO watch_targets(id,platform,handle,external_user_id) VALUES($1,'x','synthetic','1')", [targetId]);
  token = (await lease.beginJob(config, "demo")).token;
});

test("A42 production enrollment replay preserves timestamps/streak; expiry never re-enrolls without discovery", async () => {
  await enroll(["100"]);
  const original = await rows();
  await enroll(["100"]);
  assert.deepEqual(await rows(), original);
  await lease.withLease(token, deadline(), async (tx) => {
    await tx.query("UPDATE revisit_roots SET expires_at=clock_timestamp()-interval '1 millisecond',empty_streak=3");
  });
  assert.deepEqual((await lifecycle.select(token, deadline(), targetId, 30)).value, []);
  assert.equal((await rows())[0].status, "expired");
  assert.equal((await lifecycle.attempt(token, deadline(), identity("100"))).value, null);
  assert.equal((await pool.query("SELECT revisit_attempt_sequence FROM sync_lease")).rows[0].revisit_attempt_sequence, "0");
  await enroll(["100"]);
  const restored = (await rows())[0];
  assert.equal(restored.status, "active");
  assert.equal(restored.empty_streak, 0);
  assert.equal(restored.expires_at - restored.enrolled_at, 14 * 86400_000);
});

test("A42 real PostgreSQL fixed 336-hour enrollment across DST is independent of session timezone", async () => {
  await lease.withLease(token, deadline(), async (tx) => {
    await tx.query("SET LOCAL TIME ZONE 'America/New_York'");
    await revisit.enrollPostgresRoots(tx, [identity("100")], "2026-03-01T12:00:00.000Z");
    const row = (await tx.query("SELECT extract(epoch FROM expires_at-enrolled_at)::int AS seconds FROM revisit_roots")).rows[0];
    assert.equal(row.seconds, 14 * 86400);
  });
});

test("A12/A13/A47 production empty backoff, failed outcome and engagement share the same fenced row", async () => {
  await enroll(["100"]);
  for (const hours of [12, 24, 48, 48]) {
    const attempt = (await lifecycle.attempt(token, deadline(), identity("100"))).value;
    assert.ok(attempt);
    assert.equal((await lifecycle.settle(token, deadline(), attempt, "empty")).value, true);
    const row = (await rows())[0];
    assert.equal(row.due_at - row.last_visit_at, hours * 3_600_000);
    assert.equal((await lifecycle.settle(token, deadline(), attempt, "empty")).value, false);
    await lease.withLease(token, deadline(), async (tx) => {
      await tx.query("UPDATE revisit_roots SET due_at=clock_timestamp()-interval '1 second',last_visit_at=clock_timestamp()-interval '1 second'");
    });
  }
  const before = (await rows())[0];
  const attempt = (await lifecycle.attempt(token, deadline(), identity("100"))).value;
  await lifecycle.settle(token, deadline(), attempt, "incomplete");
  assert.equal((await rows())[0].empty_streak, 4);
  assert.deepEqual((await rows())[0].due_at, before.due_at);
  await lifecycle.settle(token, deadline(), attempt, "engagement");
  const engaged = (await rows())[0];
  assert.equal(engaged.empty_streak, 0);
  assert.equal(engaged.due_at - engaged.last_visit_at, 12 * 3_600_000);
  assert.deepEqual(engaged.expires_at, before.expires_at);
});

test("A43/A55 production due order rotates a stable failing prefix; zero-slot and exclusions do not stamp", async () => {
  await enroll(["10", "2", "9007199254740993"]);
  assert.deepEqual((await lifecycle.select(token, deadline(), targetId, 0)).value, []);
  const selected = (await lifecycle.select(token, deadline(), targetId, 30, ["10"])).value;
  assert.deepEqual(selected.map((row) => row.rootExternalId), ["2", "9007199254740993"]);
  assert.ok((await rows()).every((row) => row.last_attempt_seq === "0"));
  const seen = [];
  for (let n = 0; n < 6; n++) {
    const row = (await lifecycle.select(token, deadline(), targetId, 1)).value[0];
    seen.push(row.rootExternalId);
    const attempt = (await lifecycle.attempt(token, deadline(), row)).value;
    await lifecycle.settle(token, deadline(), attempt, "incomplete");
  }
  assert.deepEqual(seen, ["2", "10", "9007199254740993", "2", "10", "9007199254740993"]);
});

test("real concurrent sequence allocation is lossless beyond JS safe integer and uses the singleton fence", async () => {
  await lease.withLease(token, deadline(), async (tx) => {
    await tx.query("UPDATE sync_lease SET revisit_attempt_sequence=9007199254740993");
  });
  const ids = Array.from({ length: 10 }, (_, n) => String(100 + n));
  await enroll(ids);
  const other = new revisit.PostgresRevisitStore(new PostgresLeaseStore(pool, limits));
  const attempts = await Promise.all(ids.map((id, i) => (i % 2 ? other : lifecycle).attempt(token, deadline(), identity(id))));
  assert.ok(attempts.every((row) => row.kind === "committed"));
  const sequences = attempts.map((row) => BigInt(row.value.lastAttemptSequence)).sort((a, b) => a < b ? -1 : 1);
  assert.deepEqual(sequences, ids.map((_, n) => 9007199254740994n + BigInt(n)));
  assert.equal((await pool.query("SELECT revisit_attempt_sequence FROM sync_lease")).rows[0].revisit_attempt_sequence, "9007199254741003");
});

test("production attempt stages sequence and membership on same client; thrown callback rolls both back", async () => {
  await enroll(["100"]);
  const before = await snapshot();
  const failing = new revisit.PostgresRevisitStore({
    withLease(owner, cutoff, operation) {
      return lease.withLease(owner, cutoff, async (tx) => {
        const result = await operation(tx);
        assert.equal(result.lastAttemptSequence, "1");
        const staged = (await tx.query(`SELECT r.last_attempt_seq::text AS root_seq,l.revisit_attempt_sequence::text AS lease_seq
          FROM revisit_roots r CROSS JOIN sync_lease l`)).rows[0];
        assert.deepEqual(staged, { root_seq: "1", lease_seq: "1" });
        throw new Error("after_actual_attempt_mutations");
      });
    },
  });
  await assert.rejects(failing.attempt(token, deadline(), identity("100")), /after_actual_attempt_mutations/);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await lifecycle.attempt(token, deadline(), identity("100"))).value.lastAttemptSequence, "1");
});

test("interrupted lease retains durable sequence; old settlement/finish cannot affect its successor", async () => {
  await enroll(["100", "200"]);
  const attempt = (await lifecycle.attempt(token, deadline(), identity("100"))).value;
  const old = token;
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second'");
  token = (await lease.beginJob(config, "demo")).token;
  const before = await snapshot();
  assert.equal((await lifecycle.settle(old, deadline(), attempt, "empty")).kind, "lease_lost");
  assert.equal((await lease.finishJob(old, "succeeded", coverage)).kind, "lease_lost");
  assert.deepEqual(await snapshot(), before);
  assert.equal((await lifecycle.select(token, deadline(), targetId, 1)).value[0].rootExternalId, "200");
  const jobs = (await pool.query("SELECT id,status FROM sync_jobs")).rows;
  assert.equal(jobs.find((row) => row.id === old.jobId).status, "interrupted");
  assert.equal(jobs.find((row) => row.id === token.jobId).status, "running");
});

test("concurrent later attempt fences stale successful settlement on the same membership", async () => {
  await enroll(["100"]);
  const first = (await lifecycle.attempt(token, deadline(), identity("100"))).value;
  const second = (await lifecycle.attempt(token, deadline(), identity("100"))).value;
  assert.equal((await lifecycle.settle(token, deadline(), first, "empty")).value, false);
  assert.equal((await lifecycle.settle(token, deadline(), second, "empty")).value, true);
  assert.equal((await rows())[0].empty_streak, 1);
});

test("expired write deadline cannot select/expire or allocate attempts", async () => {
  await enroll(["100"]);
  const before = await snapshot();
  const past = new Date(Date.now() - 10).toISOString();
  assert.equal((await lifecycle.select(token, past, targetId, 30)).kind, "deadline_exceeded");
  assert.equal((await lifecycle.attempt(token, past, identity("100"))).kind, "deadline_exceeded");
  assert.deepEqual(await snapshot(), before);
});

test("review: real PG cannot settle a selected membership without allocating an actual attempt", async () => {
  await enroll(["100"]);
  const selected = (await lifecycle.select(token, deadline(), targetId, 1)).value[0];
  const before = await snapshot();
  assert.equal((await lifecycle.settle(token, deadline(), selected, "empty")).value, false);
  assert.deepEqual(await snapshot(), before);
});

test("request guard failure after real PG sequence allocation rolls both staged writes back", async () => {
  await enroll(["100"]);
  const before = await snapshot();
  let checks = 0;
  await assert.rejects(lifecycle.attempt(token, deadline(), identity("100"),
    () => { if (++checks === 2) throw new Error("synthetic_admission_cancelled"); }), /synthetic_admission_cancelled/);
  assert.deepEqual(await snapshot(), before);
});
