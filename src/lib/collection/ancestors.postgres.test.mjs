import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { createIsolatedPostgres } from "../db/testing/postgres-cluster.mjs";
import { PostgresLeaseStore, createDemoSyncConfig, inTransaction, root, pages, streams, ancestors, lifecycle } from "./testing/compiled.mjs";
import { targetId, post } from "./testing/fixtures.mjs";

const limits = { lockTimeoutMs: 1000, statementTimeoutMs: 1500, idleInTransactionTimeoutMs: 1500, transactionTimeoutMs: 2000 };
const config = createDemoSyncConfig();
let cluster, pool, lease, token;
const now = () => new Date().toISOString();
const deadline = () => new Date(Date.now() + 1500).toISOString();
const parent = (id, to, extra = {}) => post({
  externalId: id, conversationId: "1",
  references: to === null ? [] : [{ type: "replied_to", externalId: to }], ...extra,
});
const lookup = async (id = "150") => (await pool.query(
  "SELECT * FROM ancestor_lookups WHERE missing_external_id=$1", [id])).rows[0];
const apply = (posts, ids = ["150"]) => lease.withLease(token, deadline(), (tx) =>
  ancestors.applyPostgresLookupContinuation(tx, targetId, "100", ids, posts, now(), config));
const tables = ["posts", "post_edges", "edge_target_scopes", "post_target_links", "ancestor_lookups", "content_events", "sync_checkpoints"];
async function snapshot() {
  const result = {};
  for (const table of tables) result[table] = (await pool.query(
    `SELECT row_to_json(t) AS row FROM ${table} t ORDER BY row_to_json(t)::text`)).rows.map(({ row }) => row);
  return result;
}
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
  await pool.query("INSERT INTO sync_lease(singleton) VALUES(true)");
  await pool.query("INSERT INTO watch_targets(id,platform,handle,external_user_id) VALUES($1,'x','synthetic','500')", [targetId]);
  token = (await lease.beginJob(config, "demo")).token;
  const checkpoint = {
    cursorKind: "snowflake", completedThrough: { kind: "snowflake", value: "100" },
    openWindow: null, status: "complete", reason: null, updatedAt: now(),
  };
  const plan = {
    ...pages.emptyPagePlan(targetId, "mentions", null, checkpoint),
    posts: [parent("100", "1"), parent("200", "150")],
    targetLinks: [{ targetId, postExternalId: "100", relations: ["mention"], discoveredVia: "mentions" }],
    rootEnrollments: [{ targetId, rootExternalId: "100" }],
    ancestorLookups: [{ targetId, rootExternalId: "100", missingExternalId: "150" }],
    edges: [{ fromExternalId: "200", toExternalId: "150", type: "replied_to" }],
    scopes: [{ targetId, rootExternalId: "100", fromExternalId: "200", toExternalId: "150",
      type: "replied_to", attribution: "pending_ancestor", depth: null }],
  };
  await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, plan, null, now()));
});

test("A53 real same-client continuation stages all work then crash rolls every table back", async () => {
  const before = await snapshot();
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    await ancestors.stampPostgresLookupAttempt(tx, targetId, "100", ["150"], now());
    assert.equal(await ancestors.applyPostgresLookupContinuation(
      tx, targetId, "100", ["150"], [parent("150", "125")], now(), config), "continued");
    const staged = await tx.query("SELECT missing_external_id,state FROM ancestor_lookups ORDER BY missing_external_id");
    assert.deepEqual(staged.rows, [
      { missing_external_id: "125", state: "open" }, { missing_external_id: "150", state: "resolved" },
    ]);
    assert.equal((await tx.query("SELECT count(*)::int AS n FROM post_edges WHERE from_external_id='150'")).rows[0].n, 1);
    throw new Error("after_resolution_crash");
  }), /after_resolution_crash/);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await apply([parent("150", "125")])).value, "continued");
  assert.equal((await lookup()).state, "resolved");
  assert.equal((await lookup("125")).state, "open");
  await apply([parent("125", "100")], ["125"]);
  const scope = (await pool.query(`SELECT s.attribution,s.depth FROM edge_target_scopes s
    JOIN post_edges e ON s.edge_id=e.id WHERE e.from_external_id='200'`)).rows[0];
  assert.deepEqual(scope, { attribution: "in_focal", depth: 3 });
  assert.equal((await apply([parent("150", "125")])).value, "stale");
});

test("A17 real side-branch removal preserves independent mention and other root", async () => {
  await lease.withLease(token, deadline(), async (tx) => {
    await tx.repositories.enrichPost(parent("1", null));
    await tx.query(`INSERT INTO post_target_links(post_id,watch_target_id,relations,discovered_via)
      SELECT id,$1,ARRAY['mention'],'mentions' FROM posts WHERE external_id='200'`, [targetId]);
    await tx.repositories.applyRelationships({
      edges: [], pendingScopeRemovals: [], scopes: [{
        targetId, rootExternalId: "1", fromExternalId: "200", toExternalId: "150",
        type: "replied_to", attribution: "in_focal", depth: 2,
      }],
    });
  });
  await apply([parent("150", "1")]);
  const rows = (await pool.query("SELECT root_external_id FROM edge_target_scopes ORDER BY root_external_id")).rows;
  assert.deepEqual(rows, [{ root_external_id: "1" }]);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM post_target_links l
    JOIN posts p ON p.id=l.post_id WHERE p.external_id='200' AND 'mention'=ANY(l.relations)`)).rows[0].n, 1);
});

test("A28 real body/hash clearing, audit and stale non-resurrection reuse ST04 lifecycle", async () => {
  await lease.withLease(token, deadline(), (tx) => tx.repositories.enrichPost(parent("150", null)));
  const before = await snapshot();
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    await lifecycle.applyPostgresContent(tx, [parent("150", null, { availability: "deleted", text: null })], now());
    throw new Error("audit_failure");
  }), /audit_failure/);
  assert.deepEqual(await snapshot(), before);
  await apply([parent("150", null, { availability: "deleted", text: null })]);
  await lease.withLease(token, deadline(), (tx) => lifecycle.applyPostgresContent(tx, [parent("150", null)], now()));
  const saved = (await pool.query("SELECT text_body,text_hash,availability FROM posts WHERE external_id='150'")).rows[0];
  assert.deepEqual(saved, { text_body: null, text_hash: null, availability: "deleted" });
  assert.equal((await lookup()).state, "open");
  const audit = (await pool.query("SELECT * FROM content_events")).rows;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].post_external_id, "150");
  assert.deepEqual(Object.keys(audit[0]).sort(), ["availability", "job_id", "lease_epoch", "observed_at", "post_external_id"]);
});

test("real missing/mismatched IDs update sanitized debt only; no fabricated rows or scope changes", async () => {
  const before = await snapshot();
  assert.equal((await apply([parent("999", "100")])).value, "unresolved");
  assert.equal((await lookup()).state, "open");
  assert.equal((await lookup()).last_error_code, "invalid_payload");
  const after = await snapshot();
  for (const table of tables.filter((t) => t !== "ancestor_lookups")) assert.deepEqual(after[table], before[table]);
});

test("real unavailable reference proves focal ancestry without storing any body", async () => {
  await apply([parent("150", "100", { availability: "unavailable", text: null })]);
  assert.equal((await lookup()).state, "resolved");
  assert.equal((await pool.query("SELECT text_body FROM posts WHERE external_id='150'")).rows[0].text_body, null);
  const scope = (await pool.query(`SELECT s.attribution FROM edge_target_scopes s
    JOIN post_edges e ON s.edge_id=e.id WHERE e.from_external_id='200'`)).rows[0];
  assert.equal(scope.attribution, "in_focal");
});

test("A52 stale production epoch cannot write parent, audit, next hop or resolution", async () => {
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second'");
  await lease.beginJob(config, "demo");
  const before = await snapshot();
  assert.equal((await apply([parent("150", "125", { availability: "unavailable", text: null })])).kind, "lease_lost");
  assert.deepEqual(await snapshot(), before);
});

test("generic relationship primitive poisons caught domain errors and revokes closed handle", async () => {
  const before = await snapshot();
  let closed;
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    closed = tx.repositories;
    await tx.repositories.enrichPost(parent("150", "100"));
    try {
      await tx.repositories.applyRelationships({
        edges: [{ fromExternalId: "150", toExternalId: "100", type: "replied_to" }],
        scopes: [{ targetId, rootExternalId: "100", fromExternalId: "150", toExternalId: "100",
          type: "replied_to", attribution: "in_focal", depth: -1 }],
        pendingScopeRemovals: [],
      });
    } catch (error) { assert.equal(error.code, "23514"); }
  }), { code: "23514" });
  assert.deepEqual(await snapshot(), before);
  await assert.rejects(closed.applyRelationships({ edges: [], scopes: [], pendingScopeRemovals: [] }), /closed/);
});

test("real persisted recovery survives recreated PG consumer: exact token, rescan, manual generation, terminal", async () => {
  const resumedLease = new PostgresLeaseStore(pool, limits);
  const read = async () => (await resumedLease.withLease(token, deadline(),
    (tx) => pages.readPostgresCheckpoint(tx, targetId, "mentions"))).value;
  const write = async (previous, next) => {
    const result = await resumedLease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(
      tx, pages.emptyPagePlan(targetId, "mentions", previous, next), previous, now()));
    assert.equal(result.value, "committed");
    return read();
  };
  let cp = await read();
  cp = await write(cp, streams.openStreamWindow(cp, cp.completedThrough, now(), 1800000));
  const frozen = cp.openWindow.lowerBound;
  const windowId = cp.openWindow.windowId;
  cp = await write(cp, streams.pageCheckpoint(cp, {
    posts: [], nextToken: "opaque+/saved", candidateBoundary: { kind: "snowflake", value: "90071992547409930" },
  }, now()));
  assert.equal((await read()).openWindow.pageToken, "opaque+/saved");
  assert.equal(cp.completedThrough.value, "100");
  cp = await write(cp, streams.invalidTokenCheckpoint(cp, now()));
  assert.equal(cp.openWindow.candidateHighWater.value, "100");
  assert.equal(cp.openWindow.pageToken, null);
  cp = await write(cp, streams.pageCheckpoint(cp, {
    posts: [], nextToken: "expired-again", candidateBoundary: { kind: "snowflake", value: "200" },
  }, now()));
  cp = await write(cp, streams.invalidTokenCheckpoint(cp, now()));
  assert.equal(cp.status, "recovery_required");
  cp = await write(cp, streams.openStreamWindow(cp, cp.completedThrough, now(), 1800000, true));
  assert.equal(cp.openWindow.recoveryGeneration, 1);
  assert.equal(cp.openWindow.windowId, windowId);
  assert.deepEqual(cp.openWindow.lowerBound, frozen);
  assert.equal(cp.openWindow.candidateHighWater.value, "100");
  cp = await write(cp, streams.pageCheckpoint(cp, {
    posts: [], nextToken: null, candidateBoundary: { kind: "snowflake", value: null },
  }, now()));
  assert.equal(cp.openWindow, null);
  assert.equal(cp.status, "complete");
  assert.equal(cp.completedThrough.value, "100");
});

for (const availability of ["unavailable", "deleted"]) {
  test(`review real lifecycle-only ${availability}: excluded stored branch clear/audit/checkpoint roll back together`, async () => {
    const otherTarget = "00000000-0000-4000-8000-000000000002";
    await lease.withLease(token, deadline(), async (tx) => {
      await tx.repositories.enrichPost(parent("1", null));
      await tx.repositories.enrichPost(parent("300", "1"));
      await tx.query("INSERT INTO watch_targets(id,platform,handle,external_user_id) VALUES($1,'x','other','600')", [otherTarget]);
      await tx.query(`INSERT INTO post_target_links(post_id,watch_target_id,relations,discovered_via)
        SELECT id,$1,ARRAY['mention'],'mentions' FROM posts WHERE external_id='300'`, [otherTarget]);
      await tx.repositories.applyRelationships({
        edges: [], pendingScopeRemovals: [], scopes: [{
          targetId: otherTarget, rootExternalId: "1", fromExternalId: "300", toExternalId: "1",
          type: "replied_to", attribution: "in_focal", depth: 1,
        }],
      });
    });
    const previous = streams.openStreamWindow(null, { kind: "time", value: null }, now(), config.searchOverlapMs);
    const page = {
      posts: [parent("300", "1", { availability, text: null }), parent("400", "1", { availability, text: null })],
      nextToken: null, candidateBoundary: { kind: "time", value: "2026-01-02T00:00:00Z" },
    };
    const plan = {
      ...pages.buildPagePlan({
        target: { id: targetId, externalId: "500", handle: "synthetic" }, stream: "replies:100", rootExternalId: "100",
        page, previous, next: streams.pageCheckpoint(previous, page, now()), limits: config,
        snapshot: {
          posts: [parent("100", "1"), parent("200", "150"), parent("1", null), parent("300", "1")],
          links: [{ targetId, postExternalId: "100", relations: ["mention"] }], scopes: [],
        },
      }),
      expectedCheckpoint: pages.checkpointExpectation(targetId, "replies:100", null),
    };
    const before = await snapshot();
    assert.deepEqual(plan.posts, []);
    assert.deepEqual(plan.scopes, []);
    await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
      await pages.commitPostgresPage(tx, plan, null, now());
      const staged = (await tx.query("SELECT text_body,text_hash,availability FROM posts WHERE external_id='300'")).rows[0];
      assert.deepEqual(staged, { text_body: null, text_hash: null, availability });
      assert.equal((await tx.query("SELECT count(*)::int AS n FROM content_events")).rows[0].n, 1);
      throw new Error("excluded_lifecycle_crash");
    }), /excluded_lifecycle_crash/);
    assert.deepEqual(await snapshot(), before);
    assert.equal((await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, plan, null, now()))).value, "committed");
    const after = await snapshot();
    assert.equal(after.posts.find((p) => p.external_id === "300").text_body, null);
    assert.equal(after.posts.find((p) => p.external_id === "300").text_hash, null);
    assert.equal(after.posts.some((p) => p.external_id === "400"), false);
    for (const table of ["post_edges", "edge_target_scopes", "post_target_links", "ancestor_lookups"]) {
      assert.deepEqual(after[table], before[table]);
    }
    assert.deepEqual(plan.lifecycleObservations, [{ externalId: "300", availability }]);
    assert.equal(after.content_events.length, 1);
    assert.equal(after.sync_checkpoints.find((cp) => cp.stream_key === "replies:100").stream_status, "complete");
    await lease.withLease(token, deadline(), (tx) => tx.repositories.enrichPost(parent("300", "1")));
    assert.equal((await pool.query("SELECT text_body FROM posts WHERE external_id='300'")).rows[0].text_body, null);
  });
}

test("review real resolved next-hop reopens with history atomically and can be requested again", async () => {
  await lease.withLease(token, deadline(), async (tx) => {
    await tx.repositories.enrichPost(parent("125", null));
    await tx.query(`INSERT INTO ancestor_lookups
      (watch_target_id,root_external_id,missing_external_id,state,created_at,last_attempt_at,attempt_count,last_error_code)
      VALUES($1,'100','125','resolved','2025-12-01T00:00:00Z','2025-12-02T00:00:00Z',3,'request_timeout')`, [targetId]);
    await lifecycle.applyPostgresContent(tx, [parent("125", null, { availability: "unavailable", text: null })], now());
  });
  const history = await lookup("125");
  const before = await snapshot();
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    await ancestors.applyPostgresLookupContinuation(tx, targetId, "100", ["150"], [parent("150", "125")], now(), config);
    assert.equal((await tx.query("SELECT state FROM ancestor_lookups WHERE missing_external_id='125'")).rows[0].state, "open");
    throw new Error("reopen_crash");
  }), /reopen_crash/);
  assert.deepEqual(await snapshot(), before);
  await apply([parent("150", "125")]);
  assert.deepEqual(await lookup("125"), { ...history, state: "open" });
  assert.equal((await lookup()).state, "resolved");
  await lease.withLease(token, deadline(), async (tx) => {
    await ancestors.stampPostgresLookupAttempt(tx, targetId, "100", ["125"], now());
    await ancestors.applyPostgresLookupContinuation(tx, targetId, "100", ["125"],
      [parent("125", "100", { availability: "unavailable", text: null })], now(), config);
  });
  const resolved = await lookup("125");
  assert.equal(resolved.state, "resolved");
  assert.deepEqual(resolved.created_at, history.created_at);
  assert.equal(resolved.attempt_count, history.attempt_count + 1);
  const scope = (await pool.query(`SELECT s.attribution FROM edge_target_scopes s
    JOIN post_edges e ON s.edge_id=e.id WHERE e.from_external_id='200'`)).rows[0];
  assert.equal(scope.attribution, "in_focal");
});

test("review real page-created pending ancestry reopens resolved debt in the checkpoint transaction", async () => {
  await lease.withLease(token, deadline(), async (tx) => {
    await tx.repositories.enrichPost(parent("125", null, { availability: "unavailable", text: null }));
    await tx.query(`INSERT INTO ancestor_lookups
      (watch_target_id,root_external_id,missing_external_id,state,created_at,last_attempt_at,attempt_count,last_error_code)
      VALUES($1,'100','125','resolved','2025-12-01T00:00:00Z','2025-12-02T00:00:00Z',3,'request_timeout')`, [targetId]);
  });
  const history = await lookup("125");
  const previous = streams.openStreamWindow(null, { kind: "time", value: null }, now(), config.searchOverlapMs);
  const page = {
    posts: [parent("201", "125")], nextToken: null,
    candidateBoundary: { kind: "time", value: "2026-01-02T00:00:00Z" },
  };
  const plan = {
    ...pages.buildPagePlan({
      target: { id: targetId, externalId: "500", handle: "synthetic" }, stream: "replies:100", rootExternalId: "100",
      page, previous, next: streams.pageCheckpoint(previous, page, now()), limits: config,
      snapshot: {
        posts: [parent("100", "1"), parent("125", null, { availability: "unavailable", text: null })],
        links: [{ targetId, postExternalId: "100", relations: ["mention"] }], scopes: [],
      },
    }),
    expectedCheckpoint: pages.checkpointExpectation(targetId, "replies:100", null),
  };
  const before = await snapshot();
  await assert.rejects(lease.withLease(token, deadline(), async (tx) => {
    await pages.commitPostgresPage(tx, plan, null, now());
    assert.equal((await tx.query("SELECT state FROM ancestor_lookups WHERE missing_external_id='125'")).rows[0].state, "open");
    throw new Error("page_reopen_crash");
  }), /page_reopen_crash/);
  assert.deepEqual(await snapshot(), before);
  await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, plan, null, now()));
  assert.deepEqual(await lookup("125"), { ...history, state: "open" });
});

test("review real lifecycle field requires fenced composition and cannot create unseen content", async () => {
  const previous = (await lease.withLease(token, deadline(),
    (tx) => pages.readPostgresCheckpoint(tx, targetId, "mentions"))).value;
  const plan = {
    ...pages.emptyPagePlan(targetId, "mentions", previous, previous),
    lifecycleObservations: [{ externalId: "100", availability: "deleted" }, { externalId: "999", availability: "deleted" }],
  };
  const before = await snapshot();
  await assert.rejects(lease.withLease(token, deadline(), (tx) => tx.repositories.commitPage(plan)),
    /lifecycle_requires_fenced_page_commit/);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await lease.withLease(token, deadline(),
    (tx) => pages.commitPostgresPage(tx, plan, { ...previous, status: "failed" }, now()))).value, "stale");
  assert.deepEqual(await snapshot(), before);
  await assert.rejects(lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, {
    ...plan, lifecycleObservations: [{ externalId: "100", availability: "available" }],
  }, previous, now())), /invalid_lifecycle_observation/);
  assert.deepEqual(await snapshot(), before);
  await lease.withLease(token, deadline(), (tx) => pages.commitPostgresPage(tx, plan, previous, now()));
  const after = await snapshot();
  assert.equal(after.posts.find((p) => p.external_id === "100").text_body, null);
  assert.equal(after.posts.some((p) => p.external_id === "999"), false);
  assert.deepEqual(after.content_events.map((event) => event.post_external_id), ["100"]);
});
