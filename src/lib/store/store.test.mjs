import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
const { inTransaction, sha256Text } = require(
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
  assert.deepEqual(events, ["BEGIN", "FAIL", "ROLLBACK", "RELEASE"]);
});
