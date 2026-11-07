import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
mkdirSync(path.join(root, ".test-build"), { recursive: true });
const out = mkdtempSync(path.join(root, ".test-build/queries-"));
after(() => rmSync(out, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"), "--target", "ES2022",
  "--module", "commonjs", "--moduleResolution", "node", "--strict", "--skipLibCheck",
  "--rootDir", path.join(root, "src"), "--outDir", out,
  path.join(root, "src/lib/queries/index.ts"),
], { stdio: "inherit" });
const require = createRequire(import.meta.url);
const { classify, readFeed, readOverview, readDetail, QueryValidationError } = require(path.join(out, "lib/queries/index.js"));
const { DemoStore } = require(path.join(out, "lib/store/index.js"));
const { sha256Text } = require(path.join(out, "lib/db/repositories.js"));
const target = { id: "synthetic-target", externalId: "1", handle: "synthetic" };
const coverage = {
  streams: [], pendingAncestorCount: 0, beyondDepthCount: 0, unvisitedRootCount: 0,
  openAncestorLookupCount: 0, analysisBacklogCount: 0, oldestAnalysisBacklogAt: null,
};
const page = { cursor: null, pageSize: 20 };
const makePost = (externalId, changes = {}) => ({
  externalId, authorExternalId: "2", authorHandle: null, authorName: null,
  text: `Synthetic text ${externalId}`, lang: "en", url: null,
  postedAt: "2026-01-02T00:00:00.000Z", conversationId: "100",
  availability: "available", references: [],
  metrics: { likeCount: 5, repostCount: 0, replyCount: 3, quoteCount: 2 },
  ...changes,
});
async function fixture() {
  const store = new DemoStore();
  await store.addTarget(target);
  await store.addTarget({ id: "isolated-target", externalId: "9", handle: "isolated" });
  const posts = [
    makePost("100", { authorExternalId: "1" }), makePost("101"), makePost("102"),
    makePost("103"), makePost("104", { authorExternalId: null }),
    makePost("105", { availability: "unavailable", text: null }),
    makePost("106", { availability: "unknown", text: null, postedAt: null }),
    makePost("107", { text: "" }), makePost("108"), makePost("109"),
    makePost("110", { authorExternalId: "1" }),
    makePost("111"), makePost("112"),
  ];
  await store.transaction((tx) => {
    for (const post of posts) tx.upsertPost(post);
    for (const id of ["100", "110"]) tx.upsertTargetLink({
      targetId: target.id, postExternalId: id, relations: ["authored"], discoveredVia: "timeline",
    });
    for (const id of ["101", "104", "105", "106", "107", "108", "109", "110", "111", "112"]) {
      tx.upsertTargetLink({ targetId: target.id, postExternalId: id, relations: ["mention"], discoveredVia: "mentions" });
    }
    for (const [id, type, attribution] of [
      ["101", "quoted", "in_focal"], ["102", "replied_to", "in_focal"],
      ["103", "replied_to", "beyond_depth"], ["104", "replied_to", "in_focal"],
    ]) {
      tx.upsertEdge({ fromExternalId: id, toExternalId: "100", type });
      tx.upsertScope({ targetId: target.id, rootExternalId: "100", fromExternalId: id,
        toExternalId: "100", type, attribution, depth: attribution === "beyond_depth" ? 4 : 1 });
    }
  });
  const analyses = [
    ["101", "ok", "positive", ["azure/cloud", "ai/copilot", "ai/copilot"]],
    ["102", "low_confidence", "uncertain", ["ai/copilot"]],
    ["104", "ok", "positive", ["security"]],
    ["107", "empty", "uncertain", []],
    ["108", "unsupported_lang", "uncertain", ["other"]],
    ["111", "ok", "neutral", ["other"]],
    ["112", "ok", "negative", ["security"]],
  ].map(([postExternalId, validity, sentiment, themes]) => ({
    postExternalId, validity, sentiment, themes, score: null, language: "en",
    analyzerVersion: "heuristic-lexicon-1",
    textHash: store.textHash(postExternalId),
  }));
  const postIds = new Map(posts.map((post) => [post.externalId, `00000000-0000-4000-8000-${post.externalId.padStart(12, "0")}`]));
  const snapshot = () => ({ mode: "demo", target, store: store.snapshot(), postIds, analyzerVersion: "heuristic-lexicon-1", analyses, coverage });
  return { store, snapshot, analyses, posts };
}
test("A02/A19/A20/A22/A34/A46/A58/A61 one shared distinct C/U and exhaustive categories", async () => {
  const { snapshot } = await fixture();
  const data = readOverview(snapshot(), { filter: "all" }).data;
  const feed = readFeed(snapshot(), { filter: "feedback" }, page).data;
  assert.equal(data.feedbackCount, 9);
  assert.equal(data.authoredCount, 2);
  assert.equal(data.unknownIdentityCount, 1);
  assert.equal(feed.unknownIdentityCount, 1);
  assert.deepEqual(feed.posts.map((post) => post.externalId).sort(),
    ["101", "102", "105", "106", "107", "108", "109", "111", "112"]);
  assert.equal(feed.posts.length, data.feedbackCount);
  assert.deepEqual(data.sentimentCounts, { positive: 1, neutral: 1, negative: 1 });
  assert.deepEqual(data.unscoredCounts, {
    withheld: 1, unknown_availability: 1, missing: 1, empty: 1,
    unsupported_lang: 1, low_confidence: 1, invalid_analysis: 0,
  });
  assert.equal(Object.values(data.unscoredCounts).reduce((a, b) => a + b, 0) +
    Object.values(data.sentimentCounts).reduce((a, b) => a + b, 0), data.feedbackCount);
  assert.equal(data.themeCounts["ai/copilot"], 2);
  assert.equal(data.themeCounts["security"], 1);
  assert.equal(data.themeCounts["azure/cloud"], 1);
  assert.equal(data.feedbackWithoutTimestampCount, 1);
  assert.deepEqual(data.dailyFeedback, [{ utcDay: "2026-01-02", count: 8 }]);
  assert.equal(readFeed(snapshot(), { filter: "unknown_identity" }, page).data.posts[0].externalId, "104");
});
test("A18 pending/depth rows remain visible but not reply/feedback; unknown structural replies remain explicit", async () => {
  const { snapshot } = await fixture();
  assert.ok(readFeed(snapshot(), { filter: "all" }, page).data.posts.some((post) => post.externalId === "103"));
  const replies = readFeed(snapshot(), { filter: "reply" }, page).data.posts;
  assert.deepEqual(replies.map((post) => post.externalId).sort(), ["102", "104"]);
  const detail = readDetail(snapshot(), "100", page).data;
  assert.equal(detail.collectedReplyCount, 2);
  assert.equal(detail.collectedQuoteCount, 1);
  assert.equal(detail.unknownIdentityCount, 1);
  assert.equal(detail.thread.find((post) => post.externalId === "103").attribution, "beyond_depth");
});
test("A62 enrichment changes all surfaces without reanalysis; sparse refresh preserves it", async () => {
  for (const authorExternalId of ["2", "1"]) {
    const { store, snapshot, posts, analyses } = await fixture();
    const unknown = posts.find((post) => post.externalId === "104");
    const hash = store.textHash("104");
    await store.enrichPost({ ...unknown, authorExternalId });
    await store.enrichPost({ ...unknown, authorExternalId });
    await store.enrichPost({ ...unknown, availability: "unknown", text: null, references: [] });
    const overview = readOverview(snapshot(), { filter: "all" }).data;
    assert.equal(overview.unknownIdentityCount, 0);
    assert.equal(overview.feedbackCount, authorExternalId === "2" ? 10 : 9);
    assert.equal(readFeed(snapshot(), { filter: "feedback" }, page).data.posts.some((post) => post.externalId === "104"), authorExternalId === "2");
    assert.equal(readDetail(snapshot(), "100", page).data.unknownIdentityCount, 0);
    assert.equal(store.textHash("104"), hash);
    assert.equal(analyses.find((analysis) => analysis.postExternalId === "104").textHash, hash);
  }
});
test("A21/A24 old versions and stale hashes cannot supply current sentiment", async () => {
  const { snapshot, analyses } = await fixture();
  analyses[0] = { ...analyses[0], analyzerVersion: "old" };
  analyses[5] = { ...analyses[5], textHash: sha256Text("changed", "available") };
  const data = readOverview(snapshot(), { filter: "all" }).data;
  assert.equal(data.unscoredCounts.missing, 3);
  assert.equal(data.sentimentCounts.positive, 0);
  assert.equal(data.sentimentCounts.neutral, 0);
});
test("Deterministic bounded keysets bind mode/target/filter/root and handle numeric IDs and null timestamps", async () => {
  const { snapshot } = await fixture();
  const seen = [];
  let cursor = null;
  do {
    const result = readFeed(snapshot(), { filter: "all" }, { cursor, pageSize: 2 });
    seen.push(...result.data.posts.map((post) => post.externalId));
    cursor = result.nextCursor;
  } while (cursor);
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.at(-1), "106");
  assert.equal(seen[0], "112");
  const first = readFeed(snapshot(), { filter: "all" }, { cursor: null, pageSize: 2 });
  assert.throws(() => readFeed(snapshot(), { filter: "feedback" }, { cursor: first.nextCursor, pageSize: 2 }), QueryValidationError);
  assert.throws(() => readFeed({ ...snapshot(), mode: "live" }, { filter: "all" }, { cursor: first.nextCursor, pageSize: 2 }), QueryValidationError);
  assert.throws(() => readDetail(snapshot(), "100", { cursor: first.nextCursor, pageSize: 2 }), QueryValidationError);
  for (const pageSize of [0, 21, 1.5, NaN]) assert.throws(() => readFeed(snapshot(), { filter: "all" }, { cursor: null, pageSize }), QueryValidationError);
  for (const invalid of ["garbage", "!!!", Buffer.from('{"identity":1}').toString("base64url")]) {
    assert.throws(() => readFeed(snapshot(), { filter: "all" }, { cursor: invalid, pageSize: 2 }), QueryValidationError);
  }
});
test("Filters keep Feed and Overview consistent; scope/target isolation and UTC validation", async () => {
  const { snapshot } = await fixture();
  for (const query of [
    { filter: "feedback", theme: "ai/copilot" }, { filter: "feedback", sentiment: "negative" },
    { filter: "feedback", search: "101" }, { filter: "feedback", relation: "quoted" },
    { filter: "feedback", from: "2026-01-01T00:00:00.000Z", through: "2026-01-03T00:00:00.000Z" },
  ]) assert.equal(readFeed(snapshot(), query, page).data.posts.length, readOverview(snapshot(), query).data.feedbackCount);
  const isolated = { ...snapshot(), target: { id: "isolated-target", externalId: "9", handle: "isolated" } };
  assert.equal(readFeed(isolated, { filter: "all" }, page).data.posts.length, 0);
  assert.equal(readDetail(isolated, "100", page), null);
  assert.throws(() => readOverview(snapshot(), { filter: "all", from: "2026-02-30T00:00:00Z" }), QueryValidationError);
  assert.throws(() => readOverview(snapshot(), { filter: "all", from: "2026-02-01T00:00:00Z", through: "2026-01-01T00:00:00Z" }), QueryValidationError);
});
test("A28 unavailable bodies stay hidden and malformed effective analysis is visible integrity debt", async () => {
  const { snapshot, analyses } = await fixture();
  analyses[0] = { ...analyses[0], sentiment: "uncertain" };
  const result = readOverview(snapshot(), { filter: "all" });
  assert.equal(result.data.unscoredCounts.invalid_analysis, 1);
  assert.ok(result.coverage.errors.some((error) => error.code === "invalid_analysis"));
  assert.equal(readFeed(snapshot(), { filter: "withheld" }, page).data.posts[0].text, null);
});
test("A17 Detail attribution is root-local even when another root confirms the same global post", async () => {
  const { store, snapshot } = await fixture();
  await store.transaction((tx) => {
    tx.upsertEdge({ fromExternalId: "103", toExternalId: "101", type: "replied_to" });
    tx.upsertScope({ fromExternalId: "103", toExternalId: "101", type: "replied_to",
      targetId: target.id, rootExternalId: "101", attribution: "in_focal", depth: 1 });
  });
  assert.ok(readFeed(snapshot(), { filter: "feedback" }, page).data.posts.some((post) => post.externalId === "103"));
  const detail = readDetail(snapshot(), "100", page).data;
  const capped = detail.thread.find((post) => post.externalId === "103");
  assert.equal(capped.attribution, "beyond_depth");
  assert.equal(capped.relations.includes("reply"), false);
  assert.notEqual(capped.id, capped.externalId);
});
test("Reviewed invalid analyses never enter sentiment or theme filtered results", async () => {
    const { snapshot, analyses } = await fixture();
    for (const score of [2, NaN, Infinity]) {
      analyses[0] = { ...analyses[0], score };
      for (const query of [
        { filter: "positive" }, { filter: "feedback", sentiment: "positive" },
        { filter: "feedback", theme: "azure/cloud" }, { filter: "ok" },
      ]) {
        assert.equal(readFeed(snapshot(), query, page).data.posts.some((post) => post.externalId === "101"), false);
      }
      assert.equal(readOverview(snapshot(), { filter: "all" }).data.unscoredCounts.invalid_analysis, 1);
    }
});
test("Snapshot indexing reads links, scopes and analyses once, not once per post", async () => {
    const { snapshot } = await fixture();
    const state = snapshot();
    const reads = { links: 0, scopes: 0, analyses: 0 };
    const count = (rows, key) => new Proxy(rows, {
      get(target, property, receiver) {
        if (typeof property === "string" && /^\d+$/u.test(property)) reads[key]++;
        return Reflect.get(target, property, receiver);
      },
    });

    const indexed = {
      ...state, analyses: count(state.analyses, "analyses"),
      store: { ...state.store, links: count(state.store.links, "links"), scopes: count(state.store.scopes, "scopes") },
    };
    classify(indexed);
    assert.equal(reads.links, state.store.links.length);
    assert.equal(reads.scopes, state.store.scopes.length);
    assert.equal(reads.analyses, state.analyses.length);
});
test("Effective analysis DTO excludes persistence keys and hashes", async () => {
  const { snapshot } = await fixture();
  const analysis = readFeed(snapshot(), { filter: "positive" }, page).data.posts[0].effectiveAnalysis;
  assert.deepEqual(Object.keys(analysis).sort(), [
    "analyzerVersion", "language", "score", "sentiment", "themes", "validity",
  ]);
});
