import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const rootPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
mkdirSync(path.join(rootPath, ".test-build"), { recursive: true });
const out = mkdtempSync(path.join(rootPath, ".test-build/classification-"));
after(() => rmSync(out, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(rootPath, "node_modules/typescript/bin/tsc"), "--target", "ES2022",
  "--module", "commonjs", "--moduleResolution", "node", "--strict", "--skipLibCheck",
  "--outDir", out, "--rootDir", path.join(rootPath, "src"),
  path.join(rootPath, "src/lib/collection/classify-focal.ts"),
  path.join(rootPath, "src/lib/collection/identity.ts"),
  path.join(rootPath, "src/lib/platforms/x/fixtures/index.ts"),
], { stdio: "inherit" });
const require = createRequire(import.meta.url);
const { classifyFocal, classifyRootQuote } = require(path.join(out, "lib/collection/classify-focal.js"));
const { classifyDiscoveryPost, classifyAuthorIdentity, validateResolvedIdentity, isPureRepost } =
  require(path.join(out, "lib/collection/identity.js"));
const { mapCandidatePage, conversationReplyPage, conversationRootsPage } =
  require(path.join(out, "lib/platforms/x/fixtures/index.js"));
const page = mapCandidatePage(conversationReplyPage, "time");
const roots = mapCandidatePage(conversationRootsPage, "snowflake");
assert.equal(page.ok, true);
assert.equal(roots.ok, true);
const posts = new Map([...roots.value.posts, ...page.value.posts].map((post) => [post.externalId, post]));
const focal = posts.get("1100");
assert.ok(focal);
const limits = { maxReplyDepth: 3, parentSafetyHops: 30 };

for (const [id, expected, depth] of [
  ["1100", "is_focal", 0], ["1201", "in_focal", 1],
  ["1202", "in_focal", 2], ["1203", "in_focal", 3],
  ["1204", "beyond_depth", 4], ["1300", "out_of_focal", null],
  ["1400", "pending_ancestor", null], ["1501", "pending_ancestor", null],
]) {
  test(`A01/A41 focal branch ${id} -> ${expected}`, () => {
    const result = classifyFocal(posts.get(id), focal, posts, limits);
    assert.equal(result.classification, expected);
    assert.equal(result.depth, depth);
  });
}
test("A01 true conversation is not focal ID and a sibling cannot remove another root's scope", () => {
  assert.notEqual(focal.conversationId, focal.externalId);
  assert.equal(classifyFocal(posts.get("1300"), posts.get("1000"), posts, limits).classification, "in_focal");
  assert.equal(classifyFocal({ ...posts.get("1201"), conversationId: "999" }, focal, posts, limits).classification, "different_conversation");
});
test("Missing ancestry, cycles, unavailable placeholders and safety cap never prove beyond-depth/outside", () => {
  assert.deepEqual(classifyFocal(posts.get("1400"), focal, posts, limits).missingExternalIds, ["1399"]);
  assert.equal(classifyFocal(posts.get("1501"), focal, posts, limits).reason, "cycle");
  assert.equal(classifyFocal(posts.get("1204"), focal, posts, { ...limits, parentSafetyHops: 2 }).reason, "safety_limit");
  const unknown = { ...posts.get("1300"), references: [], availability: "unknown", text: null };
  assert.equal(classifyFocal(unknown, focal, posts, limits).classification, "pending_ancestor");
  const unavailable = { ...posts.get("1201"), availability: "unavailable", text: null };
  assert.equal(classifyFocal(unavailable, focal, posts, limits).classification, "in_focal");
});
test("A29/A30 pure reposts and recursive/reply-only quote roots are excluded", () => {
  const post = posts.get("1201");
  assert.equal(isPureRepost({ ...post, references: [{ type: "retweeted", externalId: "1100" }] }), true);
  const quote = { ...post, references: [{ type: "quoted", externalId: "1100" }] };
  const link = { targetId: "t", postExternalId: "1100", relations: ["mention"], discoveredVia: "mentions" };
  assert.equal(classifyRootQuote(quote, "t", "1100", [link]).type, "quoted");
  assert.equal(classifyRootQuote(quote, "other-target", "1100", [link]), null);
  assert.equal(classifyRootQuote(quote, "t", "1100", []), null);
});
test("A45/A60 identity remains shared, target-relative and stronger IDs override cached handles", () => {
  const target = { externalId: "1", handle: "same" };
  const post = { ...focal, authorExternalId: "2", authorHandle: "same" };
  assert.equal(classifyAuthorIdentity(post, target), "other");
  assert.equal(classifyDiscoveryPost(post, target, "authored_timeline").reason, "identity_anomaly");
  assert.deepEqual(classifyDiscoveryPost(post, target, "mentions").relations, ["mention"]);
  const unknown = { ...post, authorExternalId: null, authorHandle: " \t" };
  assert.equal(classifyDiscoveryPost(unknown, target, "mentions").identity, "unknown");
  assert.deepEqual(classifyDiscoveryPost(unknown, target, "authored_timeline").relations, []);
  assert.equal(validateResolvedIdentity(target, "2"), "identity_conflict");
  assert.equal(validateResolvedIdentity(target, "1"), null);
  assert.equal(validateResolvedIdentity({ ...target, externalId: null }, "2"), null);
});
test("Authored discovery links use both matching IDs and normalized handle fallback", () => {
  for (const [target, authorExternalId, authorHandle] of [
    [{ externalId: "1", handle: "same" }, "1", "different"],
    [{ externalId: "1", handle: "same" }, null, " \tSAME\n"],
    [{ externalId: null, handle: " same " }, "999", "SAME"],
  ]) {
    const post = { ...focal, authorExternalId, authorHandle };
    const timeline = classifyDiscoveryPost(post, target, "authored_timeline");
    const mention = classifyDiscoveryPost(post, target, "mentions");
    assert.equal(timeline.identity, "target");
    assert.equal(timeline.reason, null);
    assert.deepEqual(timeline.relations, ["authored"]);
    assert.deepEqual(mention.relations, ["mention", "authored"]);
  }
});
test("Safety boundary inspects the last loaded terminal node without traversing another edge", () => {
  assert.equal(classifyFocal(posts.get("1300"), focal, posts, { ...limits, parentSafetyHops: 1 }).classification, "out_of_focal");
  assert.equal(classifyFocal(posts.get("1202"), focal, posts, { ...limits, parentSafetyHops: 1 }).reason, "safety_limit");
  const chain = new Map(Array.from({ length: 31 }, (_, index) => {
    const externalId = String(2000 + index);
    return [externalId, { ...focal, externalId, references: index === 30 ? [] : [{ type: "replied_to", externalId: String(2001 + index) }] }];
  }));
  assert.equal(classifyFocal(chain.get("2000"), focal, chain, limits).classification, "out_of_focal");
  assert.equal(classifyFocal(chain.get("2000"), focal, chain, { ...limits, parentSafetyHops: 29 }).reason, "safety_limit");
  chain.set("2030", { ...chain.get("2030"), references: [{ type: "replied_to", externalId: focal.externalId }] });
  assert.equal(classifyFocal(chain.get("2000"), focal, chain, limits).reason, "safety_limit");
});
