import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const testBuildRoot = path.join(root, ".test-build");
mkdirSync(testBuildRoot, { recursive: true });
const buildRoot = mkdtempSync(path.join(testBuildRoot, "store-"));
after(() => rmSync(buildRoot, { recursive: true, force: true }));

execFileSync(
  process.execPath,
  [
    path.join(root, "node_modules/typescript/bin/tsc"),
    "--target", "ES2022",
    "--module", "commonjs",
    "--moduleResolution", "node",
    "--strict",
    "--skipLibCheck",
    "--rootDir", path.join(root, "src"),
    "--outDir", buildRoot,
    path.join(root, "src/lib/store/index.ts"),
    path.join(root, "src/lib/db/repositories.ts"),
  ],
  { cwd: root, stdio: "inherit" },
);

const require = createRequire(import.meta.url);
const { createDemoStore } = require(path.join(buildRoot, "lib/store/index.js"));
const { inTransaction, sha256Text, PostgresRepositories } = require(
  path.join(buildRoot, "lib/db/repositories.js"),
);

function post(overrides = {}) {
  return {
    externalId: "100",
    authorExternalId: null,
    authorHandle: null,
    authorName: null,
    text: null,
    lang: null,
    url: null,
    postedAt: null,
    conversationId: null,
    availability: "available",
    references: [],
    metrics: {
      likeCount: null,
      repostCount: null,
      replyCount: null,
      quoteCount: null,
    },
    ...overrides,
  };
}

function plan(overrides = {}) {
  return {
    posts: [post()],
    targetLinks: [],
    edges: [],
    scopes: [],
    pendingScopeRemovals: [],
    rootEnrollments: [],
    ancestorLookups: [],
    expectedCheckpoint: {
      targetId: "target-a",
      stream: "authored_timeline",
      windowId: null,
      recoveryGeneration: null,
    },
    nextCheckpoint: {
      cursorKind: "snowflake",
      completedThrough: { kind: "snowflake", value: "100" },
      openWindow: {
        windowId: "window-1",
        recoveryGeneration: 0,
        lowerBound: { kind: "snowflake", value: "1" },
        pageToken: null,
        candidateHighWater: null,
        pagesCommitted: 1,
        automaticRescanCount: 0,
      },
      status: "in_progress",
      reason: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    ...overrides,
  };
}

test("exact UTF-8 body hashes preserve case, whitespace, and present empty text", async () => {
  const store = createDemoStore();
  await store.transaction((transaction) => {
    transaction.upsertPost(post({ externalId: "1", text: " Hello\n" }));
    transaction.upsertPost(post({ externalId: "2", text: "" }));
    transaction.upsertPost(post({ externalId: "3", text: null, availability: "unknown" }));
  });
  assert.equal(store.textHash("1"), sha256Text(" Hello\n", "available"));
  assert.equal(store.textHash("2"), sha256Text("", "available"));
  assert.notEqual(store.textHash("1"), sha256Text("hello\n", "available"));
  assert.equal(store.textHash("3"), null);
  assert.throws(() => {
    store.posts[0].text = "mutated";
  }, TypeError);
});

test("global edge uniqueness and target/root scopes remain isolated and idempotent", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: "alpha" });
  await store.addTarget({ id: "target-b", externalId: "600", handle: "beta" });
  const first = plan({
    posts: [post({ externalId: "100" })],
    edges: [{ fromExternalId: "100", toExternalId: "200", type: "replied_to" }],
    scopes: [
      {
        fromExternalId: "100",
        toExternalId: "200",
        type: "replied_to",
        targetId: "target-a",
        rootExternalId: "10",
        attribution: "in_focal",
        depth: 1,
      },
      {
        fromExternalId: "100",
        toExternalId: "200",
        type: "replied_to",
        targetId: "target-b",
        rootExternalId: "20",
        attribution: "pending_ancestor",
        depth: null,
      },
    ],
  });
  assert.equal(await store.commitPage(first), "committed");
  const replay = {
    ...first,
    expectedCheckpoint: {
      ...first.expectedCheckpoint,
      windowId: "window-1",
      recoveryGeneration: 0,
    },
  };
  assert.equal(await store.commitPage(replay), "committed");
  assert.deepEqual(store.counts(), { posts: 1, links: 0, edges: 1, scopes: 2 });
  assert.deepEqual(
    store.snapshot().scopes.map(({ targetId, rootExternalId }) => [targetId, rootExternalId]),
    [["target-a", "10"], ["target-b", "20"]],
  );
});

test("transaction failure rolls back every staged mutation", async () => {
  const store = createDemoStore();
  await assert.rejects(
    store.transaction((transaction) => {
      transaction.upsertPost(post({ externalId: "1" }));
      transaction.upsertEdge({
        fromExternalId: "1",
        toExternalId: "2",
        type: "quoted",
      });
      throw new Error("injected failure");
    }),
    /injected failure/,
  );
  assert.deepEqual(store.counts(), { posts: 0, links: 0, edges: 0, scopes: 0 });
});

test("caught Demo repository errors still abort the entire transaction", async () => {
  const store = createDemoStore();
  await assert.rejects(store.transaction((tx) => {
    tx.upsertPost(post());
    try { tx.upsertTargetLink({
      postExternalId: "100", targetId: "missing", relations: ["mention"], discoveredVia: "mentions",
    }); } catch {}
  }), /Unknown target/);
  assert.equal(store.posts.length, 0);
});

test("transaction handles close after commit and Demo foreign keys roll back invalid pages", async () => {
  const store = createDemoStore();
  const transaction = await store.transaction((active) => {
    active.upsertPost(post({ externalId: "1" }));
    return active;
  });
  assert.throws(() => transaction.upsertPost(post({ externalId: "2" })), /closed/);
  assert.equal(store.posts.length, 1);
  await assert.rejects(store.commitPage(plan()), /Unknown target/);
  assert.equal(store.posts.length, 1);
});

test("sparse re-fetch preserves identity and enrichment reconciles authored only", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: "alpha" });
  await store.addTarget({ id: "target-b", externalId: "600", handle: "beta" });
  await store.transaction((transaction) => {
    transaction.upsertPost(post({
      externalId: "1",
      authorHandle: "alpha",
      text: "original",
    }));
    transaction.upsertTargetLink({
      postExternalId: "1",
      targetId: "target-a",
      relations: ["mention"],
      discoveredVia: "mentions",
    });
    transaction.upsertTargetLink({
      postExternalId: "1",
      targetId: "target-b",
      relations: ["mention"],
      discoveredVia: "mentions",
    });
    transaction.upsertScope({
      fromExternalId: "1",
      toExternalId: "2",
      type: "quoted",
      targetId: "target-a",
      rootExternalId: "9",
      attribution: "in_focal",
      depth: 1,
    });
  });
  await store.enrichPost(post({ externalId: "1" }));
  assert.equal(store.posts[0].authorExternalId, null);
  assert.equal(store.posts[0].authorHandle, "alpha");
  assert.equal(store.posts[0].text, "original");
  assert.deepEqual(
    store.snapshot().links.map(({ targetId, relations }) => [targetId, relations]),
    [["target-a", ["mention", "authored"]], ["target-b", ["mention"]]],
  );
  assert.equal(store.snapshot().scopes.length, 1);
  await store.enrichPost(post({ externalId: "1", authorExternalId: "700", authorHandle: null }));
  assert.deepEqual(
    store.snapshot().links.map(({ targetId, relations }) => [targetId, relations]),
    [["target-a", ["mention"]], ["target-b", ["mention"]]],
  );
  assert.equal(store.snapshot().scopes.length, 1);
});

test("enrichment prefers a usable normalized incoming handle", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: null, handle: "alpha" });
  await store.transaction((transaction) => {
    transaction.upsertPost(post({ externalId: "1", authorHandle: "old_handle" }));
    transaction.upsertTargetLink({
      postExternalId: "1",
      targetId: "target-a",
      relations: ["mention"],
      discoveredVia: "timeline",
    });
  });
  await store.enrichPost(post({ externalId: "1", authorHandle: "  ALPHA  " }));
  assert.equal(store.posts[0].authorHandle, "ALPHA");
  await store.enrichPost(post({ externalId: "1", authorHandle: "\t\n" }));
  assert.equal(store.posts[0].authorHandle, "ALPHA");
  assert.deepEqual(store.snapshot().links, [
    { postExternalId: "1", targetId: "target-a", relations: ["mention", "authored"] },
  ]);
});

test("unknown placeholders preserve evidence and stale available bodies cannot resurrect", async () => {
  const store = createDemoStore();
  const knownReference = { type: "replied_to", externalId: "0" };
  await store.enrichPost(post({
    externalId: "1",
    text: "known body",
    references: [knownReference],
  }));
  const originalHash = store.textHash("1");
  await store.enrichPost(post({ externalId: "1", text: null, availability: "unknown" }));
  assert.equal(store.posts[0].availability, "available");
  assert.equal(store.posts[0].text, "known body");
  assert.equal(store.textHash("1"), originalHash);
  assert.deepEqual(store.posts[0].references, [knownReference]);

  await store.enrichPost(post({ externalId: "1", text: null, availability: "deleted" }));
  await store.enrichPost(post({ externalId: "1", text: "stale body" }));
  assert.equal(store.posts[0].availability, "deleted");
  assert.equal(store.posts[0].text, null);
  assert.equal(store.textHash("1"), null);
  await store.enrichPost(post({ externalId: "1", availability: "unavailable" }));
  assert.equal(store.posts[0].availability, "deleted");
});

test("incomplete checkpoint tuples fail after staged writes and preserve the prior Demo state", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: "alpha" });
  const page = plan();
  page.nextCheckpoint.openWindow = { windowId: "incomplete", recoveryGeneration: 0 };
  await assert.rejects(store.commitPage(page), /invalid_checkpoint/);
  assert.equal(store.posts.length, 0);
  assert.equal(await store.transaction((tx) => tx.getCheckpoint("target-a", "authored_timeline")), undefined);
});

test("Demo targets reject duplicate normalized handles and external IDs", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: " Alpha " });
  await assert.rejects(
    store.addTarget({ id: "target-b", externalId: "600", handle: "alpha" }),
    /duplicate_target_identity/,
  );
  await assert.rejects(
    store.addTarget({ id: "target-c", externalId: "500", handle: "gamma" }),
    /duplicate_target_identity/,
  );
  await assert.rejects(
    store.addTarget({ id: "target-c", externalId: "700", handle: "\tALPHA\n" }),
    /duplicate_target_identity/,
  );
  await assert.rejects(
    store.addTarget({ id: "target-c", externalId: "700", handle: "\t\n" }),
    /duplicate_target_identity/,
  );
  await store.addTarget({ id: "target-b", externalId: "600", handle: "beta" });
  await store.transaction((transaction) => transaction.requireTarget("target-b"));

  const migration = readFileSync(path.join(root, "db/migrations/001_initial.sql"), "utf8");
  assert.match(migration, /length\(btrim\(handle,\s*U&'\\0009\\000A\\000B\\000C\\000D\\0020/);
  assert.match(migration, /lower\(btrim\(handle,\s*U&'\\0009\\000A\\000B\\000C\\000D\\0020/);
});

test("Demo rejects invalid metric counts and scope depths without partial page commits", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: "alpha" });
  for (const likeCount of [-1, 0.5]) {
    await assert.rejects(
      store.commitPage(plan({
        posts: [
          post({ externalId: "1" }),
          post({
            externalId: "2",
            metrics: { likeCount, repostCount: null, replyCount: null, quoteCount: null },
          }),
        ],
      })),
      /invalid_metric_count/,
    );
    assert.deepEqual(store.counts(), { posts: 0, links: 0, edges: 0, scopes: 0 });
  }

  for (const depth of [-1, 0.5, 2_147_483_648]) {
    await assert.rejects(
      store.commitPage(plan({
        posts: [post({ externalId: "1" })],
        scopes: [{
          fromExternalId: "1",
          toExternalId: "2",
          type: "replied_to",
          targetId: "target-a",
          rootExternalId: "9",
          attribution: "in_focal",
          depth,
        }],
      })),
      /invalid_scope_depth/,
    );
    assert.deepEqual(store.counts(), { posts: 0, links: 0, edges: 0, scopes: 0 });
  }
});

test("Demo rejects noncanonical external IDs at every mutation boundary and rolls back", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: "alpha" });
  await store.enrichPost(post({ externalId: "1" }));
  const edge = { fromExternalId: "1", toExternalId: "2", type: "replied_to" };
  const scope = { ...edge, targetId: "target-a", rootExternalId: "3", attribution: "pending_ancestor", depth: null };
  const operations = [
    ["target", (tx, id) => tx.addTarget({ id: "target-b", externalId: id, handle: "beta" })],
    ["post", (tx, id) => tx.upsertPost(post({ externalId: id }))],
    ["author", (tx, id) => tx.upsertPost(post({ authorExternalId: id }))],
    ["conversation", (tx, id) => tx.upsertPost(post({ conversationId: id }))],
    ["link", (tx, id) => tx.upsertTargetLink({
      postExternalId: id, targetId: "target-a", relations: ["mention"], discoveredVia: "mentions",
    })],
    ...["fromExternalId", "toExternalId"].map((key) =>
      [`edge ${key}`, (tx, id) => tx.upsertEdge({ ...edge, [key]: id })]),
    ...["fromExternalId", "toExternalId", "rootExternalId"].flatMap((key) => [
      [`scope ${key}`, (tx, id) => tx.upsertScope({ ...scope, [key]: id })],
      [`removal ${key}`, (tx, id) => tx.removePendingScope({ ...scope, [key]: id })],
    ]),
    ["enrollment", (tx, id) => tx.enrollRoot("target-a", id)],
    ["lookup root", (tx, id) => tx.addLookup("target-a", id, "2")],
    ["lookup missing", (tx, id) => tx.addLookup("target-a", "3", id)],
  ];
  const before = store.snapshot();
  for (const id of ["01", "00", "-1", "1.5", "1e2", "+1", " 1", "1 ", "1\n", "1\r", "", "١", 1, undefined]) {
    for (const [label, operation] of operations) {
      await assert.rejects(store.transaction((tx) => {
        tx.upsertPost(post({ externalId: "99" }));
        operation(tx, id);
      }), /invalid_external_id/, `${label}: ${JSON.stringify(id)}`);
      assert.deepEqual(store.snapshot(), before);
    }
  }
  assert.deepEqual(store.posts.map(({ externalId }) => externalId), ["1"]);
});

test("Demo accepts zero, large canonical decimals and nullable IDs without numeric coercion", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: null, handle: "alpha" });
  const ids = ["0", "1", "9007199254740993123456789"];
  for (const externalId of ids) {
    await store.enrichPost(post({ externalId, authorExternalId: externalId, conversationId: externalId }));
    await store.enrichPost(post({ externalId, authorExternalId: null, conversationId: null }));
  }
  assert.deepEqual(store.posts.map(({ externalId }) => externalId), ids);
  assert.deepEqual(store.posts.map(({ authorExternalId }) => authorExternalId), ids);
});

test("lookup observations preserve established authored-link provenance", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: "alpha" });
  await store.transaction((transaction) => {
    transaction.upsertPost(post({ externalId: "1", authorExternalId: "500" }));
    transaction.upsertTargetLink({
      postExternalId: "1",
      targetId: "target-a",
      relations: ["authored"],
      discoveredVia: "timeline",
    });
  });
  await store.transaction((transaction) => {
    transaction.upsertTargetLink({
      postExternalId: "1",
      targetId: "target-a",
      relations: ["authored"],
      discoveredVia: "lookup",
    });
  });
  assert.deepEqual(store.snapshot().links, [
    { postExternalId: "1", targetId: "target-a", relations: ["authored"] },
  ]);
});

test("scope-only target-authored posts gain and lose derived authored links", async () => {
  const store = createDemoStore();
  await store.addTarget({ id: "target-a", externalId: "500", handle: "alpha" });
  const scope = {
    fromExternalId: "1",
    toExternalId: "2",
    type: "replied_to",
    targetId: "target-a",
    rootExternalId: "9",
    attribution: "pending_ancestor",
    depth: null,
  };
  await store.transaction((transaction) => {
    transaction.upsertPost(post({ externalId: "1", authorExternalId: "500" }));
    transaction.upsertScope(scope);
  });
  assert.deepEqual(store.snapshot().links, [
    { postExternalId: "1", targetId: "target-a", relations: ["authored"] },
  ]);
  await store.transaction((transaction) => {
    transaction.removePendingScope({
      fromExternalId: "1",
      toExternalId: "2",
      type: "replied_to",
      targetId: "target-a",
      rootExternalId: "9",
      attribution: "pending_ancestor",
    });
  });
  assert.deepEqual(store.snapshot().links, []);
});

test("resolving a missing parent fills the same global edge", async () => {
  const store = createDemoStore();
  await store.transaction((transaction) => {
    transaction.upsertPost(post({ externalId: "1" }));
    transaction.upsertEdge({
      fromExternalId: "1",
      toExternalId: "2",
      type: "replied_to",
    });
  });
  const edgeId = store.snapshot().edges[0].toPostId;
  assert.equal(edgeId, null);
  await store.resolveMissingParent(post({ externalId: "2", text: "parent" }));
  const resolved = store.snapshot();
  assert.equal(resolved.edges.length, 1);
  assert.notEqual(resolved.edges[0].toPostId, null);
});

test("resolving a self-referencing edge preserves both endpoint IDs", async () => {
  const store = createDemoStore();
  await store.transaction((transaction) => {
    transaction.upsertEdge({
      fromExternalId: "1",
      toExternalId: "1",
      type: "replied_to",
    });
  });
  assert.deepEqual(
    [store.snapshot().edges[0].fromPostId, store.snapshot().edges[0].toPostId],
    [null, null],
  );
  await store.resolveMissingParent(post({ externalId: "1" }));
  const edge = store.snapshot().edges[0];
  assert.ok(edge.fromPostId);
  assert.equal(edge.fromPostId, edge.toPostId);
});

test("SQL repository transactions rollback and always release a failed connection", async () => {
  const events = [];
  const pool = {
    async connect() {
      return {
        async query(text) {
          events.push(text);
          if (text === "FAIL") throw new Error("query failed");
          return { rows: [] };
        },
        release() {
          events.push("RELEASE");
        },
      };
    },
  };
  await assert.rejects(
    inTransaction(pool, async (client) => {
      await client.query("FAIL");
    }),
    /query failed/,
  );
  assert.deepEqual(events, ["BEGIN ISOLATION LEVEL READ COMMITTED", "FAIL", "ROLLBACK", "RELEASE"]);
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("page commits and enrichment serialize repairs across an incident-edge chain", async () => {
  const parentRepairReached = deferred();
  const releaseParent = deferred();
  const pageWaitingForRepair = deferred();
  let endpointRepairOwner = null;
  const endpointRepairWaiters = [];
  let connectionIndex = 0;
  let activeEndpointUpdates = 0;
  let maximumConcurrentEndpointUpdates = 0;
  const acquireEndpointRepair = async (connectionId) => {
    if (endpointRepairOwner === null) {
      endpointRepairOwner = connectionId;
      return;
    }
    if (connectionId === 1) pageWaitingForRepair.resolve();
    await new Promise((resolve) => endpointRepairWaiters.push({ connectionId, resolve }));
    endpointRepairOwner = connectionId;
  };
  const releaseEndpointRepair = (connectionId) => {
    if (endpointRepairOwner !== connectionId) return;
    const next = endpointRepairWaiters.shift();
    endpointRepairOwner = next?.connectionId ?? null;
    next?.resolve();
  };
  const posts = new Map();
  const edges = new Map([
    [JSON.stringify(["30", "20", "replied_to"]), {
      id: "edge-30-20",
      fromExternalId: "30",
      toExternalId: "20",
      fromPostId: null,
      toPostId: null,
    }],
    [JSON.stringify(["20", "10", "replied_to"]), {
      id: "edge-20-10",
      fromExternalId: "20",
      toExternalId: "10",
      fromPostId: null,
      toPostId: null,
    }],
  ]);
  const pool = {
    async connect() {
      const connectionId = connectionIndex++;
      const txPosts = new Map();
      const txEdges = new Map();
      return {
        async query(text, values = []) {
          if (text === "BEGIN") return { rows: [] };
          if (text === "COMMIT") {
            for (const [externalId, postId] of txPosts) posts.set(externalId, postId);
            for (const [key, edge] of txEdges) edges.set(key, edge);
            releaseEndpointRepair(connectionId);
            return { rows: [] };
          }
          if (text.includes("satya-pulse:endpoint-repair")) {
            await acquireEndpointRepair(connectionId);
            return { rows: [] };
          }
          if (text.includes("pg_advisory_xact_lock") || text.includes("SELECT window_id")) {
            return { rows: [] };
          }
          if (text.includes("INSERT INTO posts")) {
            const externalId = values[0];
            const postId = `post-${externalId}`;
            txPosts.set(externalId, postId);
            return {
              rows: [{
                id: postId,
                external_id: externalId,
                author_external_id: values[1],
                author_handle: values[2],
              }],
            };
          }
          if (text.includes("UPDATE post_edges SET")) {
            activeEndpointUpdates += 1;
            maximumConcurrentEndpointUpdates = Math.max(
              maximumConcurrentEndpointUpdates,
              activeEndpointUpdates,
            );
            if (connectionId === 0 && !parentRepairReached.done) {
              parentRepairReached.done = true;
              parentRepairReached.resolve();
              await releaseParent.promise;
            }
            activeEndpointUpdates -= 1;
            return { rows: [] };
          }
          if (text.includes("SELECT id FROM posts")) {
            const externalId = values[0];
            const postId = txPosts.get(externalId) ?? posts.get(externalId);
            return { rows: postId ? [{ id: postId }] : [] };
          }
          if (text.includes("INSERT INTO post_edges")) {
            const [fromExternalId, toExternalId, type, fromPostId, toPostId] = values;
            const key = JSON.stringify([fromExternalId, toExternalId, type]);
            txEdges.set(key, {
              id: `edge-${key}`,
              fromExternalId,
              toExternalId,
              fromPostId,
              toPostId,
            });
            return { rows: [{ id: `edge-${key}` }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const repositories = new PostgresRepositories(pool);
  const parent = repositories.enrichPost(post({ externalId: "20", text: "parent" }));
  await parentRepairReached.promise;
  const page = repositories.commitPage(plan({
    posts: [post({ externalId: "30" }), post({ externalId: "10" })],
    edges: [
      { fromExternalId: "30", toExternalId: "20", type: "replied_to" },
      { fromExternalId: "20", toExternalId: "10", type: "replied_to" },
    ],
  }));
  await pageWaitingForRepair.promise;
  assert.equal(activeEndpointUpdates, 1);
  releaseParent.resolve();
  await Promise.all([parent, page]);
  assert.equal(maximumConcurrentEndpointUpdates, 1);
  assert.deepEqual(
    [...edges.values()].map(({ fromPostId, toPostId }) => [fromPostId, toPostId]),
    [["post-30", "post-20"], ["post-20", "post-10"]],
  );
});

test("database constraints reject valid uncertain analyses and roots start due", async () => {
  const migration = readFileSync(path.join(root, "db/migrations/001_initial.sql"), "utf8");
  assert.match(migration, /CHECK \(validity <> 'ok' OR sentiment IN \('positive', 'neutral', 'negative'\)\)/);

  const statements = [];
  const pool = {
    async connect() {
      return {
        async query(text, values) {
          statements.push({ text, values });
          if (text.includes("SELECT window_id")) return { rows: [] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const repositories = new PostgresRepositories(pool);
  const rootPlan = plan({
    posts: [],
    rootEnrollments: [{ targetId: "target-a", rootExternalId: "50" }],
  });
  assert.equal(await repositories.commitPage(rootPlan), "committed");
  const enrollment = statements.find(({ text }) => text.includes("INSERT INTO revisit_roots"));
  assert.match(enrollment.text, /expires_at, due_at, status\)\s+VALUES \(\$1, \$2, now\(\), now\(\) \+ interval '14 days', now\(\), 'active'\)/);
});

test("Postgres upserts lock normalized post IDs and merge identity and availability safely", async () => {
  const statements = [];
  const pool = {
    async connect() {
      return {
        async query(text, values) {
          statements.push({ text, values });
          if (text.includes("INSERT INTO posts")) {
            return {
              rows: [{
                id: "post-1",
                external_id: values[0],
                author_external_id: values[1],
                author_handle: values[2]?.trim() || null,
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const repositories = new PostgresRepositories(pool);
  await repositories.enrichPost(post({ externalId: "1", authorHandle: "  Alpha  " }));
  await repositories.enrichPost(post({ externalId: "1", authorHandle: "\t\n" }));
  const lockIndex = statements.findIndex(({ text }) => text.includes("hashtextextended"));
  const upsertIndex = statements.findIndex(({ text }) => text.includes("INSERT INTO posts"));
  assert.ok(lockIndex >= 0 && lockIndex < upsertIndex);
  const whitespaceUpdate = statements.filter(({ text }) => text.includes("INSERT INTO posts"))[1];
  assert.equal(whitespaceUpdate.values[2], null);
  const upsert = statements[upsertIndex].text;
  assert.match(upsert, /author_handle = COALESCE\(EXCLUDED\.author_handle, posts\.author_handle\)/);
  assert.match(upsert, /WHEN EXCLUDED\.availability = 'unknown' THEN posts\.text_body/);
  assert.match(upsert, /posts\.availability IN \('unavailable', 'deleted'\)/);
});

test("Postgres lookup updates preserve established non-lookup provenance", async () => {
  const statements = [];
  const pool = {
    async connect() {
      return {
        async query(text, values) {
          statements.push({ text, values });
          if (text.includes("INSERT INTO posts")) {
            return {
              rows: [{
                id: "post-1",
                external_id: values[0],
                author_external_id: values[1],
                author_handle: values[2]?.trim() || null,
              }],
            };
          }
          if (text.includes("FROM posts WHERE id")) {
            return { rows: [{ id: "post-1", external_id: "1", author_external_id: "500", author_handle: null }] };
          }
          if (text.includes("FROM watch_targets")) {
            return { rows: [{ external_user_id: "500", handle: "alpha" }] };
          }
          if (text.includes("SELECT relations FROM post_target_links")) {
            return { rows: [{ relations: ["authored"] }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const repositories = new PostgresRepositories(pool);
  await repositories.commitPage(plan({
    posts: [post({ externalId: "1", authorExternalId: "500" })],
    targetLinks: [{
      postExternalId: "1",
      targetId: "target-a",
      relations: ["authored"],
      discoveredVia: "lookup",
    }],
  }));
  const upsert = statements.find(({ text }) => text.includes("INSERT INTO post_target_links"));
  assert.match(upsert.text, /WHEN post_target_links\.discovered_via <> 'lookup'\s+AND EXCLUDED\.discovered_via = 'lookup'/);
});

test("Postgres reconciles a fresh lookup-only authored link before commit", async () => {
  const statements = [];
  let linkInserted = false;
  const pool = {
    async connect() {
      return {
        async query(text) {
          statements.push(text);
          if (text.includes("INSERT INTO posts")) {
            return {
              rows: [{
                id: "post-1",
                external_id: "1",
                author_external_id: "500",
                author_handle: null,
              }],
            };
          }
          if (text.includes("FROM posts WHERE id")) {
            return { rows: [{ id: "post-1", external_id: "1", author_external_id: "500", author_handle: null }] };
          }
          if (text.includes("FROM watch_targets")) {
            return { rows: [{ external_user_id: "500", handle: "alpha" }] };
          }
          if (text.includes("SELECT relations FROM post_target_links")) return { rows: [] };
          if (text.includes("SELECT associations.watch_target_id")) {
            return {
              rows: linkInserted
                ? [{
                    watch_target_id: "target-a",
                    relations: ["authored"],
                    discovered_via: "lookup",
                    has_scope: false,
                  }]
                : [],
            };
          }
          if (text.includes("INSERT INTO post_target_links")) linkInserted = true;
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const repositories = new PostgresRepositories(pool);
  await repositories.commitPage(plan({
    posts: [post({ externalId: "1", authorExternalId: "500" })],
    targetLinks: [{
      postExternalId: "1",
      targetId: "target-a",
      relations: ["authored"],
      discoveredVia: "lookup",
    }],
  }));
  const insertIndex = statements.findIndex((text) => text.includes("INSERT INTO post_target_links"));
  const deleteIndex = statements.findIndex((text) => text.includes("DELETE FROM post_target_links"));
  assert.ok(insertIndex >= 0);
  assert.ok(deleteIndex > insertIndex);
});
