import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createIsolatedPostgres } from "./testing/postgres-cluster.mjs";
import { leaseContract } from "./testing/lease-contract.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const build = path.join(root, ".test-build", `postgres-${randomUUID()}`);
mkdirSync(build, { recursive: true });
let cluster;
after(async () => {
  try { await cluster?.dispose(); } finally { rmSync(build, { recursive: true, force: true }); }
});
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"),
  "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node",
  "--strict", "--skipLibCheck", "--rootDir", path.join(root, "src"), "--outDir", build,
  path.join(root, "src/lib/db/repositories.ts"), path.join(root, "src/lib/store/index.ts"),
], { cwd: root, stdio: "inherit" });
const require = createRequire(import.meta.url);
const { PostgresRepositories, inTransaction, limitTransactionTime, withPostgresRepositories, sha256Text } =
  require(path.join(build, "lib/db/repositories.js"));
const { createDemoStore } = require(path.join(build, "lib/store/index.js"));
const limits = { lockTimeoutMs: 2000, statementTimeoutMs: 3000, idleInTransactionTimeoutMs: 3000 };
const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
let pool, repositories, lease;
const migrations = readdirSync(path.join(root, "db/migrations")).filter((file) => file.endsWith(".sql")).sort()
  .map((file) => readFileSync(path.join(root, "db/migrations", file), "utf8"));
const tables = ["watch_targets", "posts", "post_target_links", "post_edges", "edge_target_scopes",
  "analyses", "sync_checkpoints", "revisit_roots", "sync_jobs", "sync_lease", "ancestor_lookups",
  "analysis_cursor", "analysis_attempts", "content_events", "deployment_identity",
  "http_authorization_ledger", "sync_rate_limit", "read_credit_balances", "x_oauth_states",
  "x_login_sessions", "x_refresh_limits", "cold_start_jobs", "cold_start_streams", "collection_job_lock",
  "cold_start_budget", "cold_start_requests", "cold_start_resources", "cold_start_authors",
  "cold_start_stream_posts", "cold_start_author_queue"];

before(async () => {
  cluster = await createIsolatedPostgres();
  pool = cluster.pool;
  for (const migration of migrations) await inTransaction(pool, (client) => client.query(migration), limits);
  repositories = new PostgresRepositories(pool, limits);
  lease = leaseContract({ pool, inTransaction, withPostgresRepositories, limits });
});
beforeEach(async () => {
  await pool.query(`TRUNCATE ${tables.join(", ")} CASCADE`);
  await pool.query("INSERT INTO sync_lease (singleton) VALUES (true)");
  await pool.query(
    "INSERT INTO watch_targets (id, platform, handle, external_user_id) VALUES ($1,'x','alpha','500'), ($2,'x','beta','600')",
    [a, b],
  );
});
function post(overrides = {}) {
  return {
    externalId: "100", authorExternalId: null, authorHandle: null, authorName: null,
    text: "synthetic ST04 body", lang: "en", url: null, postedAt: "2026-01-01T00:00:00Z",
    conversationId: null, availability: "available", references: [],
    metrics: { likeCount: null, repostCount: null, replyCount: null, quoteCount: null },
    ...overrides,
  };
}
function plan(overrides = {}) {
  return {
    posts: [post()], targetLinks: [], edges: [], scopes: [], pendingScopeRemovals: [],
    rootEnrollments: [], ancestorLookups: [],
    expectedCheckpoint: { targetId: a, stream: "authored_timeline", windowId: null, recoveryGeneration: null },
    nextCheckpoint: {
      cursorKind: "snowflake", completedThrough: { kind: "snowflake", value: "100" },
      openWindow: null, status: "complete", reason: null, updatedAt: "2026-01-01T00:00:00Z",
    },
    ...overrides,
  };
}
function candidateCheckpoint(kind, candidate) {
  return {
    ...plan().nextCheckpoint, cursorKind: kind, completedThrough: { kind, value: null },
    status: "in_progress",
    openWindow: {
      windowId: "candidate-window", recoveryGeneration: 0, lowerBound: { kind, value: null },
      pageToken: null, candidateHighWater: candidate, pagesCommitted: 1, automaticRescanCount: 0,
    },
  };
}
async function writeCheckpointDirectly(checkpoint) {
  return pool.query(
    `INSERT INTO sync_checkpoints
       (watch_target_id,stream_key,cursor_kind,completed_through,open_window,window_id,recovery_generation,stream_status)
     VALUES ($1,'authored_timeline',$2,$3,$4,'candidate-window',0,'in_progress')
     ON CONFLICT (watch_target_id,stream_key) DO UPDATE SET cursor_kind=EXCLUDED.cursor_kind,
       completed_through=EXCLUDED.completed_through,open_window=EXCLUDED.open_window`,
    [a, checkpoint.cursorKind, JSON.stringify(checkpoint.completedThrough), JSON.stringify(checkpoint.openWindow)],
  );
}
const edge = { fromExternalId: "100", toExternalId: "200", type: "replied_to" };
const scope = { ...edge, targetId: a, rootExternalId: "10", attribution: "pending_ancestor", depth: null };
function fullPage(overrides = {}) {
  return plan({
    targetLinks: [{ postExternalId: "100", targetId: a, relations: ["mention"], discoveredVia: "mentions" }],
    edges: [edge], scopes: [scope],
    rootEnrollments: [{ targetId: a, rootExternalId: "100" }],
    ancestorLookups: [{ targetId: a, rootExternalId: "10", missingExternalId: "200" }],
    ...overrides,
  });
}
async function snapshot() {
  const state = {};
  for (const table of tables) state[table] = (await pool.query(
    `SELECT row_to_json(row) AS value FROM ${table} row ORDER BY row_to_json(row)::text`,
  )).rows.map(({ value }) => value);
  return state;
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
function instrument(afterQuery) {
  return {
    async connect() {
      const client = await pool.connect();
      const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      return {
        async query(text, values) {
          const result = await client.query(text, values);
          await afterQuery({ text, values, pid, result });
          return result;
        },
        release: (destroy) => client.release(destroy),
      };
    },
  };
}
async function waitForLock() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await pool.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
    );
    if (result.rows[0].n > 0) return;
    await delay(10);
  }
  assert.fail("A real PostgreSQL lock wait was not observed");
}

test("migrations apply and replay, singleton is unique, required tables and indexes exist", async () => {
  for (const migration of migrations) await inTransaction(pool, (client) => client.query(migration), limits);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM sync_lease")).rows[0].n, 1);
  assert.equal((await pool.query(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'",
  )).rows[0].n, tables.length);
  assert.deepEqual((await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name",
  )).rows.map((row) => row.table_name), [...tables].sort());
  assert.ok((await pool.query("SELECT indexname FROM pg_indexes WHERE schemaname='public'")).rows.length >= 30);
  await assert.rejects(pool.query("INSERT INTO sync_lease(singleton) VALUES(false)"), { code: "23514" });
});

test("a failed migration transaction leaves no partial DDL or data", async () => {
  const before = await snapshot();
  await assert.rejects(inTransaction(pool, async (client) => {
    await client.query("CREATE TABLE st04_failed_migration (id integer PRIMARY KEY)");
    await client.query("INSERT INTO st04_failed_migration VALUES (1), (1)");
  }, limits), { code: "23505" });
  assert.equal((await pool.query("SELECT to_regclass('st04_failed_migration') AS name")).rows[0].name, null);
  assert.deepEqual(await snapshot(), before);
});

test("PostgreSQL and Demo normalize every ECMAScript trim character for handle uniqueness", async () => {
  const whitespace = "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
  const demo = createDemoStore();
  await demo.addTarget({ id: a, handle: "alpha", externalId: "500" });
  for (const character of whitespace) {
    await assert.rejects(pool.query(
      "INSERT INTO watch_targets(platform,handle) VALUES('x',$1)", [`${character}ALPHA${character}`],
    ), { code: "23505" });
    await assert.rejects(demo.addTarget({ id: b, handle: `${character}ALPHA${character}`, externalId: null }), /duplicate/);
    await assert.rejects(pool.query("INSERT INTO watch_targets(platform,handle) VALUES('x',$1)", [character]), { code: "23514" });
    await assert.rejects(demo.addTarget({ id: b, handle: character, externalId: null }), /duplicate/);
  }
  await assert.rejects(pool.query(
    "INSERT INTO watch_targets(platform,handle,external_user_id) VALUES('x','gamma','500')",
  ), { code: "23505" });
});

test("constraints reject invalid IDs, body/hash state, FK, relations, analyses and partial checkpoint tuples", async () => {
  await repositories.enrichPost(post());
  const id = (await pool.query("SELECT id FROM posts")).rows[0].id;
  const invalid = [
    ["INSERT INTO posts(platform,external_id,availability) VALUES('x','01','unknown')", [], "23514"],
    ["UPDATE posts SET availability='deleted'", [], "23514"],
    ["UPDATE posts SET text_hash='bad'", [], "23514"],
    ["INSERT INTO post_target_links VALUES($1,$2,'{}','mentions')", [id, a], "23514"],
    ["INSERT INTO post_target_links VALUES($1,$2,'{reply}','mentions')", [id, a], "23514"],
    ["INSERT INTO post_target_links VALUES($1,$2,'{mention}','mentions')", [randomUUID(), a], "23503"],
    ["INSERT INTO analyses(post_id,analyzer_version,text_hash,sentiment,validity) VALUES($1,'v',$2,'uncertain','ok')", [id, "a".repeat(64)], "23514"],
    ["INSERT INTO analyses(post_id,analyzer_version,text_hash,sentiment,validity,score) VALUES($1,'v',$2,'neutral','ok',$3)", [id, "a".repeat(64), "NaN"], "23514"],
    ["INSERT INTO sync_checkpoints(watch_target_id,stream_key,cursor_kind,completed_through,stream_status,window_id) VALUES($1,'mentions','snowflake','{\"kind\":\"snowflake\",\"value\":null}','in_progress','partial')", [a], "23514"],
    ["INSERT INTO sync_checkpoints(watch_target_id,stream_key,cursor_kind,completed_through,stream_status) VALUES($1,'mentions','snowflake','{}','complete')", [a], "23514"],
  ];
  for (const [sql, values, code] of invalid) await assert.rejects(pool.query(sql, values), { code });
});

test("direct SQL and Demo reject malformed candidate boundaries and accept matching nullable string values", async () => {
  for (const kind of ["snowflake", "time"]) {
    await writeCheckpointDirectly(candidateCheckpoint(kind, null));
    const before = await snapshot();
    const invalid = [
      {}, { kind }, { value: null }, { kind: null, value: null },
      { kind: kind === "snowflake" ? "time" : "snowflake", value: null },
      ...[1, false, [], {}].map((value) => ({ kind, value })),
      [], false, 1, "invalid",
      ...(kind === "snowflake" ? [{ kind, value: "01" }, { kind, value: "1\n" }] : []),
    ];
    for (const candidate of invalid) {
      const checkpoint = candidateCheckpoint(kind, candidate);
      await assert.rejects(writeCheckpointDirectly(checkpoint), { code: "23514" });
      assert.deepEqual(await snapshot(), before);
      const demo = createDemoStore();
      await demo.addTarget({ id: a, externalId: null, handle: "alpha" });
      await assert.rejects(demo.commitPage(plan({ nextCheckpoint: checkpoint })), /invalid_checkpoint/);
      assert.equal(demo.posts.length, 0);
    }
    for (const candidate of [null, { kind, value: null },
      { kind, value: kind === "snowflake" ? "0" : "2026-01-01T00:00:00Z" },
      { kind, value: kind === "snowflake" ? "9007199254740993123456789" : "2026-01-02T00:00:00Z" }]) {
      const checkpoint = candidateCheckpoint(kind, candidate);
      await writeCheckpointDirectly(checkpoint);
      const demo = createDemoStore();
      await demo.addTarget({ id: a, externalId: null, handle: "alpha" });
      assert.equal(await demo.commitPage(plan({ nextCheckpoint: checkpoint })), "committed");
    }
  }
});

test("additive candidate migration upgrades applied 002 and refuses preexisting malformed rows", async () => {
  await pool.query("ALTER TABLE sync_checkpoints DROP CONSTRAINT checkpoint_candidate_boundary");
  await writeCheckpointDirectly(candidateCheckpoint("snowflake", {}));
  const migration = readFileSync(path.join(root, "db/migrations/003_checkpoint_candidate_boundary.sql"), "utf8");
  await assert.rejects(inTransaction(pool, (client) => client.query(migration), limits), { code: "23514" });
  assert.equal((await pool.query(
    "SELECT count(*)::int AS n FROM pg_constraint WHERE conname='checkpoint_candidate_boundary'",
  )).rows[0].n, 0);
  await pool.query("DELETE FROM sync_checkpoints");
  for (let replay = 0; replay < 2; replay += 1) {
    await inTransaction(pool, (client) => client.query(migration), limits);
  }
  await assert.rejects(writeCheckpointDirectly(candidateCheckpoint("snowflake", {})), { code: "23514" });
});

test("all trim-empty author names remain missing until enrichment; usable names are preserved exactly", async () => {
  const whitespace = "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
  const demo = createDemoStore();
  let index = 0;
  for (const authorName of [null, "", "\t\n", ...whitespace]) {
    const externalId = String(1000 + index++);
    for (const store of [repositories, demo]) await store.enrichPost(post({ externalId, authorName }));
    assert.equal((await pool.query("SELECT author_name FROM posts WHERE external_id=$1", [externalId])).rows[0].author_name, null);
    assert.equal(demo.posts.find((saved) => saved.externalId === externalId).authorName, null);
    const usable = " \tSynthetic Name \n ";
    for (const store of [repositories, demo]) {
      await store.enrichPost(post({ externalId, authorName: usable }));
      await store.enrichPost(post({ externalId, authorName }));
      await store.enrichPost(post({ externalId, authorName: "do not replace known name" }));
    }
    assert.equal((await pool.query("SELECT author_name FROM posts WHERE external_id=$1", [externalId])).rows[0].author_name, usable);
    assert.equal(demo.posts.find((saved) => saved.externalId === externalId).authorName, usable);
  }
  await pool.query("UPDATE posts SET author_name=$1 WHERE external_id='1000'", ["\t\n\uFEFF"]);
  await repositories.enrichPost(post({ externalId: "1000", authorName: "repaired legacy name" }));
  assert.equal((await pool.query("SELECT author_name FROM posts WHERE external_id='1000'")).rows[0].author_name, "repaired legacy name");
});

test("noncanonical IDs in every persisted external-ID position roll back PostgreSQL and Demo pages", async () => {
  const demo = createDemoStore();
  await demo.addTarget({ id: a, handle: "alpha", externalId: "500" });
  const before = await snapshot();
  const cases = [
    ...["externalId", "authorExternalId", "conversationId"].map((key) =>
      [key, (id) => fullPage({ posts: [post({ externalId: "99" }), post({ [key]: id })] })]),
    ...["fromExternalId", "toExternalId"].map((key) =>
      [`edge ${key}`, (id) => fullPage({ edges: [{ ...edge, [key]: id }] })]),
    ...["fromExternalId", "toExternalId", "rootExternalId"].map((key) =>
      [`scope ${key}`, (id) => fullPage({ scopes: [{ ...scope, [key]: id }] })]),
    ["enrollment", (id) => fullPage({ rootEnrollments: [{ targetId: a, rootExternalId: id }] })],
    ["lookup root", (id) => fullPage({ ancestorLookups: [{ targetId: a, rootExternalId: id, missingExternalId: "200" }] })],
    ["lookup missing", (id) => fullPage({ ancestorLookups: [{ targetId: a, rootExternalId: "10", missingExternalId: id }] })],
  ];
  for (const id of ["01", "00", "-1", "1.5", "1e2", "+1", "", " 1", "1 ", "1\n", "1\r", "١"]) {
    for (const [label, makePage] of cases) {
      const page = makePage(id);
      await assert.rejects(repositories.commitPage(page), { code: "23514" }, label);
      await assert.rejects(demo.commitPage(page), /invalid_external_id/, label);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(demo.counts(), { posts: 0, links: 0, edges: 0, scopes: 0 });
      assert.equal(await demo.transaction((tx) => tx.getCheckpoint(a, "authored_timeline")), undefined);
    }
    await assert.rejects(inTransaction(pool, async (client) => {
      await withPostgresRepositories(client, (tx) => tx.enrichPost(post()));
      await client.query("INSERT INTO watch_targets(platform,handle,external_user_id) VALUES('x','gamma',$1)", [id]);
    }, limits), { code: "23514" });
    await assert.rejects(demo.transaction((tx) => {
      tx.upsertPost(post());
      tx.addTarget({ id: "target-c", handle: "gamma", externalId: id });
    }), /invalid_external_id/);
    assert.deepEqual(await snapshot(), before);
    assert.equal(demo.posts.length, 0);
  }
});

test("zero and large decimal IDs round-trip exactly; 01 cannot coexist with 1 in either store", async () => {
  const demo = createDemoStore();
  for (const externalId of ["0", "1", "9007199254740993123456789"]) {
    for (const store of [repositories, demo]) {
      await store.enrichPost(post({ externalId, authorExternalId: externalId, conversationId: externalId }));
      await store.enrichPost(post({ externalId, authorExternalId: null, conversationId: null }));
    }
  }
  const before = await snapshot();
  await assert.rejects(repositories.enrichPost(post({ externalId: "01" })), { code: "23514" });
  await assert.rejects(demo.enrichPost(post({ externalId: "01" })), /invalid_external_id/);
  assert.deepEqual(await snapshot(), before);
  const actual = (await pool.query("SELECT external_id,author_external_id,conversation_id FROM posts ORDER BY external_id")).rows;
  assert.deepEqual(actual, demo.posts.map((saved) => ({
    external_id: saved.externalId, author_external_id: saved.authorExternalId, conversation_id: saved.conversationId,
  })));
});

test("sparse identity, references=[] and exact UTF-8/empty hashes agree across stores", async () => {
  const demo = createDemoStore();
  const original = post({ text: " 空白\n", authorExternalId: "700", authorHandle: " Other ",
    references: [{ type: "replied_to", externalId: "200" }, { type: "quoted", externalId: "300" }],
    metrics: { likeCount: 0, repostCount: 7, replyCount: null, quoteCount: null } });
  for (const store of [repositories, demo]) {
    await store.enrichPost(original);
    await store.enrichPost(post({ availability: "unknown", text: null }));
  }
  const saved = (await pool.query("SELECT * FROM posts")).rows[0];
  assert.deepEqual(saved.post_references, original.references);
  assert.equal(saved.text_body, original.text);
  assert.equal(saved.text_hash, sha256Text(original.text, "available"));
  assert.equal(saved.text_hash, demo.textHash("100"));
  assert.equal(saved.author_external_id, "700");
  assert.equal(saved.author_handle, "Other");
  assert.equal(saved.like_count, "0");
  assert.deepEqual(demo.posts[0].references, original.references);
  await repositories.enrichPost(post({ text: "" }));
  assert.equal((await pool.query("SELECT text_hash FROM posts")).rows[0].text_hash, sha256Text("", "available"));
});

test("unavailable/deleted content never resurrects and non-available incoming bodies are cleared", async () => {
  for (const status of ["unknown", "unavailable", "deleted"]) {
    const externalId = { unknown: "1", unavailable: "2", deleted: "3" }[status];
    await repositories.enrichPost(post({ externalId, availability: status, text: "must not retain" }));
    assert.equal((await pool.query("SELECT text_body FROM posts WHERE external_id=$1", [externalId])).rows[0].text_body, null);
  }
  for (const status of ["unavailable", "deleted"]) {
    const demo = createDemoStore();
    for (const store of [repositories, demo]) {
      await store.enrichPost(post());
      await store.enrichPost(post({ availability: status, text: null }));
      await store.enrichPost(post({ availability: "unknown" }));
      await store.enrichPost(post({ text: "stale body" }));
    }
    const saved = (await pool.query("SELECT * FROM posts WHERE external_id='100'")).rows[0];
    assert.equal(saved.availability, demo.posts[0].availability);
    assert.equal(saved.text_body, null);
    assert.equal(saved.text_hash, null);
  }
  await repositories.enrichPost(post({ availability: "unavailable", text: null }));
  assert.equal((await pool.query("SELECT availability FROM posts WHERE external_id='100'")).rows[0].availability, "deleted");
});

test("invalid metrics in every counter roll back the entire PostgreSQL and Demo page", async () => {
  const demo = createDemoStore();
  await demo.addTarget({ id: a, handle: "alpha", externalId: "500" });
  const initial = await snapshot();
  for (const name of ["likeCount", "repostCount", "replyCount", "quoteCount"]) {
    for (const value of [-1, 0.5, NaN, Infinity, 2 ** 63]) {
      const page = fullPage({ posts: [
        post({ externalId: "99" }), post({ metrics: { ...post().metrics, [name]: value } }),
      ] });
      const code = value === -1 ? "23514" : value === 2 ** 63 ? "22003" : "22P02";
      await assert.rejects(repositories.commitPage(page), { code });
      await assert.rejects(demo.commitPage(page), /invalid_metric_count/);
      assert.deepEqual(await snapshot(), initial);
      assert.deepEqual(demo.counts(), { posts: 0, links: 0, edges: 0, scopes: 0 });
      assert.equal(await demo.transaction((tx) => tx.getCheckpoint(a, "authored_timeline")), undefined);
    }
  }
});

test("invalid depth rolls back all page writes; null, zero and int32 maximum are accepted", async () => {
  const demo = createDemoStore();
  await demo.addTarget({ id: a, handle: "alpha", externalId: "500" });
  const initial = await snapshot();
  for (const depth of [-1, 0.5, 2_147_483_648, NaN, Infinity]) {
    const page = fullPage({ scopes: [{ ...scope, depth }] });
    const code = depth === -1 ? "23514" : depth === 2_147_483_648 ? "22003" : "22P02";
    await assert.rejects(repositories.commitPage(page), { code });
    await assert.rejects(demo.commitPage(page), /invalid_scope_depth/);
    assert.deepEqual(await snapshot(), initial);
    assert.deepEqual(demo.counts(), { posts: 0, links: 0, edges: 0, scopes: 0 });
  }
  for (const depth of [null, 0, 2_147_483_647]) {
    const page = fullPage({ scopes: [{ ...scope, depth }] });
    assert.equal(await repositories.commitPage(page), "committed");
    assert.equal(await demo.commitPage(page), "committed");
  }
});

test("identity enrichment and lookup provenance preserve independent mentions and scopes", async () => {
  await repositories.commitPage(fullPage({
    posts: [post({ authorHandle: "old" })],
    scopes: [{ ...scope, targetId: b }],
    targetLinks: [
      { postExternalId: "100", targetId: a, relations: ["mention"], discoveredVia: "mentions" },
      { postExternalId: "100", targetId: b, relations: ["mention"], discoveredVia: "mentions" },
    ],
  }));
  await repositories.enrichPost(post({ authorHandle: "\tALPHA\n" }));
  await repositories.enrichPost(post({ authorHandle: "\t\n" }));
  assert.deepEqual((await pool.query("SELECT relations FROM post_target_links WHERE watch_target_id=$1", [a])).rows[0].relations.sort(), ["authored", "mention"]);
  await repositories.enrichPost(post({ authorExternalId: "700", authorHandle: null }));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM post_target_links WHERE relations='{mention}'")).rows[0].n, 2);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM edge_target_scopes")).rows[0].n, 1);
  const before = await snapshot();
  await assert.rejects(repositories.enrichPost(post({ authorExternalId: "500" })), /identity_conflict/);
  assert.deepEqual(await snapshot(), before);
});

test("fresh lookup-only links disappear; lookup refresh cannot erase timeline provenance", async () => {
  const link = { postExternalId: "100", targetId: a, relations: ["authored"], discoveredVia: "lookup" };
  await repositories.commitPage(plan({ posts: [post({ authorExternalId: "500" })], targetLinks: [link] }));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM post_target_links")).rows[0].n, 0);
  await repositories.commitPage(plan({ posts: [], targetLinks: [{ ...link, discoveredVia: "timeline" }] }));
  await repositories.commitPage(plan({ posts: [], targetLinks: [link] }));
  await repositories.enrichPost(post({ availability: "unknown", text: null }));
  assert.equal((await pool.query("SELECT discovered_via FROM post_target_links")).rows[0].discovered_via, "timeline");
});

test("global edge identity, scoped removal and parent resolution are idempotent and target-isolated", async () => {
  const page = fullPage({ scopes: [scope, { ...scope, targetId: b, rootExternalId: "20" }] });
  await repositories.commitPage(page);
  await repositories.commitPage(page);
  const original = (await pool.query("SELECT * FROM post_edges")).rows[0];
  assert.equal(original.to_post_id, null);
  await repositories.resolveMissingParent("200", post({ externalId: "200" }));
  await repositories.resolveMissingParent("200", post({ externalId: "200" }));
  const edges = (await pool.query("SELECT * FROM post_edges")).rows;
  assert.equal(edges.length, 1);
  assert.equal(edges[0].id, original.id);
  assert.ok(edges[0].to_post_id);
  await repositories.commitPage(plan({ posts: [], pendingScopeRemovals: [{ ...scope, reason: "out_of_focal" }] }));
  assert.deepEqual((await pool.query("SELECT watch_target_id,root_external_id FROM edge_target_scopes")).rows,
    [{ watch_target_id: b, root_external_id: "20" }]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM posts")).rows[0].n, 2);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM post_edges")).rows[0].n, 1);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM ancestor_lookups")).rows[0].n, 1);
});

test("new roots are immediately due and replay preserves membership and follow-up work", async () => {
  await repositories.commitPage(fullPage());
  const rootBefore = (await pool.query("SELECT * FROM revisit_roots")).rows[0];
  assert.equal(+rootBefore.due_at, +rootBefore.enrolled_at);
  assert.equal(+rootBefore.expires_at - +rootBefore.enrolled_at, 14 * 86400_000);
  await repositories.commitPage(fullPage());
  assert.deepEqual((await pool.query("SELECT * FROM revisit_roots")).rows, [rootBefore]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM ancestor_lookups")).rows[0].n, 1);
  assert.equal((await pool.query("SELECT open_window IS NULL AS closed FROM sync_checkpoints")).rows[0].closed, true);
});

test("stale window/generation returns stale without changing any persisted row", async () => {
  const first = plan();
  first.nextCheckpoint.openWindow = {
    windowId: "w1", recoveryGeneration: 2, lowerBound: { kind: "snowflake", value: null },
    pageToken: "page2", candidateHighWater: null, pagesCommitted: 1, automaticRescanCount: 0,
  };
  first.nextCheckpoint.status = "in_progress";
  await repositories.commitPage(first);
  const before = await snapshot();
  assert.equal(await repositories.commitPage(fullPage()), "stale");
  assert.equal(await repositories.commitPage(fullPage(), { ...first.expectedCheckpoint, targetId: b }), "stale");
  assert.deepEqual(await snapshot(), before);
});

test("late checkpoint validation failure rolls back posts, links, scopes, enrollment and lookup", async () => {
  const before = await snapshot();
  const demo = createDemoStore();
  await demo.addTarget({ id: a, handle: "alpha", externalId: "500" });
  const page = fullPage();
  page.nextCheckpoint.openWindow = { windowId: "broken", recoveryGeneration: 0 };
  await assert.rejects(repositories.commitPage(page), /invalid_checkpoint/);
  await assert.rejects(demo.commitPage(page), /invalid_checkpoint/);
  assert.deepEqual(demo.counts(), { posts: 0, links: 0, edges: 0, scopes: 0 });
  assert.equal(await demo.transaction((tx) => tx.getCheckpoint(a, "authored_timeline")), undefined);
  assert.deepEqual(await snapshot(), before);
});

test("failure after the actual checkpoint INSERT rolls back every page table and permits retry", async () => {
  const before = await snapshot();
  const failing = new PostgresRepositories(instrument(async ({ text }) => {
    if (text.includes("INSERT INTO sync_checkpoints")) throw new Error("injected post-checkpoint failure");
  }), limits);
  await assert.rejects(failing.commitPage(fullPage()), /injected post-checkpoint failure/);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await repositories.commitPage(fullPage()), "committed");
  for (const table of ["posts", "post_edges", "post_target_links", "edge_target_scopes",
    "sync_checkpoints", "revisit_roots", "ancestor_lookups"]) {
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, 1, table);
  }
});

test("caller-owned transaction atomically composes pages, parent resolution and follow-up failure", async () => {
  const before = await snapshot();
  await assert.rejects(repositories.transaction(async (tx) => {
    await tx.commitPage(fullPage());
    await tx.resolveMissingParent("200", post({ externalId: "200" }));
    throw new Error("follow-up failure");
  }), /follow-up failure/);
  assert.deepEqual(await snapshot(), before);
  const handle = await repositories.transaction(async (tx) => { await tx.commitPage(fullPage()); return tx; });
  await assert.rejects(handle.enrichPost(post()), /closed/);
});

test("repository handles reject autocommit clients and caught domain errors still poison the transaction", async () => {
  const rawClient = await pool.connect();
  try {
    await assert.rejects(withPostgresRepositories(rawClient, (tx) => tx.commitPage(fullPage())), /require inTransaction/);
  } finally { rawClient.release(); }
  await repositories.enrichPost(post({ authorExternalId: "500" }));
  const before = await snapshot();
  await assert.rejects(inTransaction(pool, async (client) => {
    try {
      await withPostgresRepositories(client, async (tx) => {
        try { await tx.enrichPost(post({ authorExternalId: "700", text: "must roll back" })); } catch {}
      });
    } catch {}
  }, limits), /identity_conflict/);
  assert.deepEqual(await snapshot(), before);
});

test("transaction isolation is READ COMMITTED even when the borrowed session defaults to a snapshot", async () => {
  const client = await pool.connect();
  try {
    await client.query("SET default_transaction_isolation='repeatable read'");
    const sameConnection = { connect: async () => ({
      query: (text, values) => client.query(text, values), release() {},
    }) };
    const result = await inTransaction(sameConnection, (tx) => tx.query("SHOW transaction_isolation"), limits);
    assert.equal(result.rows[0].transaction_isolation, "read committed");
  } finally {
    await client.query("SET default_transaction_isolation='read committed'");
    client.release();
  }
});

test("a PostgreSQL backend crash before COMMIT exposes none of the complete staged page", async () => {
  const before = await snapshot();
  let staged = false, terminated = false, pid, destroyed = false;
  const connectionErrors = [];
  const crashPool = {
    async connect() {
      const raw = await pool.connect();
      raw.on("error", error => connectionErrors.push(error));
      return {
        query: (text, values) => raw.query(text, values),
        release(destroy) { destroyed = destroy; raw.release(destroy); },
      };
    },
  };
  const isConnectionFailure = error => !(error instanceof TypeError) && (
    error.code === "57P01" || [
      "Connection terminated unexpectedly",
      "Connection terminated",
      "Client has encountered a connection error and is not queryable",
    ].includes(error.message)
  );
  await assert.rejects(inTransaction(crashPool, async (client) => {
    assert.equal(await withPostgresRepositories(client, (tx) => tx.commitPage(fullPage())), "committed");
    assert.equal((await client.query("SELECT count(*)::int AS n FROM sync_checkpoints")).rows[0].n, 1);
    staged = true;
    pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const result = await pool.query(
      `SELECT pg_terminate_backend(pid, 1000) AS terminated FROM pg_stat_activity
       WHERE pid=$1 AND datname=current_database() AND application_name LIKE 'st04-pg-%'`,
      [pid],
    );
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].terminated, true);
    terminated = true;
    await client.query("SELECT 1");
  }, limits), isConnectionFailure);
  assert.equal(staged, true);
  assert.equal(terminated, true);
  assert.equal(destroyed, true);
  assert.ok(connectionErrors.some(isConnectionFailure));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0].n, 0);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await repositories.commitPage(fullPage()), "committed");
});

test("synchronous CPU delay after staging cannot publish past a tightened transaction deadline", async () => {
  const before = await snapshot();
  const commands = [];
  let staged = false;
  const recordingPool = {
    async connect() {
      const raw = await pool.connect();
      return {
        query(text, values) { commands.push(text); return raw.query(text, values); },
        release: destroy => raw.release(destroy),
      };
    },
  };
  await assert.rejects(inTransaction(recordingPool, async (client) => {
    assert.equal(await withPostgresRepositories(client, tx => tx.commitPage(fullPage())), "committed");
    staged = true;
    limitTransactionTime(client, 20);
    const until = performance.now() + 40;
    while (performance.now() < until) { /* Deliberately starve the timer phase. */ }
  }, { ...limits, transactionTimeoutMs: 2_000 }), /transaction_timeout/);
  assert.equal(staged, true);
  assert.equal(commands.includes("COMMIT"), false, "expired transaction must not even send COMMIT");
  assert.deepEqual(await snapshot(), before);
});

test("swallowed SQL failure must not report a rolled-back transaction as committed", async () => {
  const before = await snapshot();
  await assert.rejects(inTransaction(pool, async (client) => {
    await withPostgresRepositories(client, (tx) => tx.commitPage(fullPage()));
    try { await client.query("SELECT 1/0"); } catch {}
  }, limits), /transaction_aborted/);
  assert.deepEqual(await snapshot(), before);
});

test("parent/edge interleaving waits on a real lock and resolves both possible commit orders", async () => {
  for (const parentFirst of [true, false]) {
    await pool.query("TRUNCATE posts, post_edges CASCADE");
    const reached = deferred(), release = deferred();
    let paused = false;
    const held = new PostgresRepositories(instrument(async ({ text }) => {
      if (!paused && text.includes(parentFirst ? "INSERT INTO posts" : "INSERT INTO post_edges")) {
        paused = true; reached.resolve(); await release.promise;
      }
    }), limits);
    const edgePlan = plan({ posts: [], edges: [edge] });
    const first = parentFirst ? held.enrichPost(post({ externalId: "200" })) : held.commitPage(edgePlan);
    await reached.promise;
    const second = parentFirst ? repositories.commitPage(edgePlan) : repositories.enrichPost(post({ externalId: "200" }));
    try { await waitForLock(); } finally { release.resolve(); }
    await Promise.all([first, second]);
    assert.ok((await pool.query("SELECT to_post_id FROM post_edges")).rows[0].to_post_id);
  }
});

test("incident chain 30→20→10 repairs serialize without deadlock; self-reference fills both IDs", async () => {
  await repositories.commitPage(plan({ posts: [], edges: [
    { ...edge, fromExternalId: "30", toExternalId: "20" },
    { ...edge, fromExternalId: "20", toExternalId: "10" },
    { ...edge, fromExternalId: "40", toExternalId: "40" },
  ] }));
  const reached = deferred(), release = deferred();
  let paused = false;
  const held = new PostgresRepositories(instrument(async ({ text }) => {
    if (!paused && text.includes("UPDATE post_edges SET")) {
      paused = true; reached.resolve(); await release.promise;
    }
  }), limits);
  const middle = held.enrichPost(post({ externalId: "20" }));
  await reached.promise;
  const ends = repositories.commitPage(plan({ posts: [post({ externalId: "30" }), post({ externalId: "10" })] }));
  try { await waitForLock(); } finally { release.resolve(); }
  await Promise.all([middle, ends]);
  await repositories.enrichPost(post({ externalId: "40" }));
  const edges = (await pool.query("SELECT * FROM post_edges")).rows;
  assert.equal(edges.length, 3);
  assert.ok(edges.every((row) => row.from_post_id && row.to_post_id));
  const self = edges.find((row) => row.from_external_id === "40");
  assert.equal(self.from_post_id, self.to_post_id);
});

test("concurrent begin protocol inserts exactly one owner/job and returns Busy to the loser", async () => {
  const results = await Promise.all([lease.begin(), lease.begin()]);
  assert.deepEqual(results.map(({ kind }) => kind).sort(), ["busy", "started"]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM sync_jobs")).rows[0].n, 1);
  assert.equal((await pool.query("SELECT epoch FROM sync_lease")).rows[0].epoch, "1");
});

test("begin reads the advancing database clock after waiting for the singleton row lock", async () => {
  const old = await lease.begin(120);
  const holder = await pool.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT * FROM sync_lease FOR UPDATE");
  const next = lease.begin();
  try {
    await waitForLock();
    await holder.query("SELECT pg_sleep(0.18)");
  } finally { await holder.query("COMMIT"); holder.release(); }
  const current = await next;
  assert.equal(current.kind, "started");
  assert.equal(current.token.epoch, "2");
  assert.equal((await pool.query("SELECT status FROM sync_jobs WHERE id=$1", [old.token.jobId])).rows[0].status, "interrupted");
});

test("old epochs cannot write pages, resolve parents, heartbeat or finish a successor", async () => {
  const old = await lease.begin();
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()-interval '1 second'");
  const current = await lease.begin();
  const before = await snapshot();
  const future = new Date(Date.now() + 10_000).toISOString();
  await assert.rejects(lease.write(old.token, future, (tx) => tx.commitPage(fullPage())), /lease_lost/);
  await assert.rejects(lease.write(old.token, future, (tx) => tx.resolveMissingParent("200", post({ externalId: "200" }))), /lease_lost/);
  await assert.rejects(lease.write(old.token, future, (_, client) => client.query(
    "UPDATE sync_lease SET expires_at=clock_timestamp()+interval '1 hour'",
  )), /lease_lost/);
  await assert.rejects(lease.finish(old.token, future), /lease_lost/);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await lease.write(current.token, future, (tx) => tx.commitPage(fullPage())), "committed");
  await lease.finish(current.token, future);
});

test("a matching owner and epoch still cannot write for a non-running job", async () => {
  const owner = await lease.begin();
  await pool.query("UPDATE sync_jobs SET status='failed',finished_at=clock_timestamp() WHERE id=$1", [owner.token.jobId]);
  const before = await snapshot();
  await assert.rejects(lease.write(owner.token, new Date(Date.now() + 10_000).toISOString(),
    (tx) => tx.commitPage(fullPage())), /lease_lost/);
  assert.deepEqual(await snapshot(), before);
});

test("content deadline and lease expiry are rechecked after staging and roll back all writes", async () => {
  const owner = await lease.begin();
  const before = await snapshot();
  await assert.rejects(lease.write(owner.token, new Date(Date.now() + 180).toISOString(), async (tx, client) => {
    await tx.commitPage(fullPage());
    await client.query("SELECT pg_sleep(0.22)");
  }), /deadline_exceeded/);
  assert.deepEqual(await snapshot(), before);
  await pool.query("UPDATE sync_lease SET expires_at=clock_timestamp()+interval '180 milliseconds'");
  const expiring = await snapshot();
  await assert.rejects(lease.write(owner.token, new Date(Date.now() + 10_000).toISOString(), async (tx, client) => {
    await tx.commitPage(fullPage());
    await client.query("SELECT pg_sleep(0.22)");
  }), /lease_lost/);
  assert.deepEqual(await snapshot(), expiring);
});

test("fenced writer waiting beyond its deadline cannot commit using transaction-start time", async () => {
  const owner = await lease.begin();
  const before = await snapshot();
  const holder = await pool.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT * FROM sync_lease FOR UPDATE");
  const writer = lease.write(owner.token, new Date(Date.now() + 120).toISOString(), (tx) => tx.commitPage(fullPage()));
  const rejected = assert.rejects(writer, /deadline_exceeded/);
  try { await waitForLock(); await holder.query("SELECT pg_sleep(0.18)"); }
  finally { await holder.query("COMMIT"); holder.release(); }
  await rejected;
  assert.deepEqual(await snapshot(), before);
});

test("bounded lock and statement waits abort and release transactions without leaking settings", async () => {
  const holder = await pool.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT * FROM sync_lease FOR UPDATE");
  try {
    await assert.rejects(inTransaction(pool, (client) => client.query("SELECT * FROM sync_lease FOR UPDATE"),
      { ...limits, lockTimeoutMs: 80 }), { code: "55P03" });
  } finally { await holder.query("ROLLBACK"); holder.release(); }
  await assert.rejects(inTransaction(pool, async (client) => {
    await withPostgresRepositories(client, (tx) => tx.commitPage(fullPage()));
    await client.query("SELECT pg_sleep(0.2)");
  }, { ...limits, statementTimeoutMs: 80 }), { code: "57014" });
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM posts")).rows[0].n, 0);
  assert.equal((await pool.query("SHOW statement_timeout")).rows[0].statement_timeout, "5s");
});
