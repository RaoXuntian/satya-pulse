import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const require = createRequire(import.meta.url);
const buildRoot = mkdtempSync(path.join(tmpdir(), "satya-pulse-st03-"));
const fetchCalls = [];
globalThis.fetch = () => {
  fetchCalls.push("fetch");
  throw new Error("synthetic fixtures must not call fetch");
};

const emitRoot = path.join(buildRoot, "emit");
writeFileSync(
  path.join(buildRoot, "tsconfig.json"),
  JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "commonjs",
      moduleResolution: "node",
      lib: ["ES2022", "DOM"],
      strict: true,
      skipLibCheck: true,
      rootDir: path.join(repoRoot, "src/lib"),
      outDir: emitRoot,
    },
    files: [
      path.join(repoRoot, "src/lib/contracts/index.ts"),
      path.join(repoRoot, "src/lib/platforms/x/fixtures/index.ts"),
    ],
  }),
);

execFileSync("tsc", ["--project", path.join(buildRoot, "tsconfig.json")], {
  cwd: repoRoot,
  stdio: "inherit",
});

const fixtures = require(path.join(emitRoot, "platforms/x/fixtures/index.js"));
const contracts = require(path.join(emitRoot, "contracts/index.js"));

after(() => rmSync(buildRoot, { recursive: true, force: true }));

function repliedTo(post) {
  return post.references.find((reference) => reference.type === "replied_to")?.externalId ?? null;
}

function page(response, kind) {
  const result = fixtures.mapCandidatePage(response, kind, fixtures.mappingNow);
  assert.equal(result.ok, true);
  return result.value;
}

function postById(posts, id) {
  const found = posts.find((post) => post.externalId === id);
  assert.ok(found, id);
  return found;
}

test("timeline drops pure reposts but keeps their snowflake in the boundary", () => {
  const mapped = page(fixtures.timelinePage, "snowflake");
  assert.deepEqual(mapped.posts.map((post) => post.externalId), ["100"]);
  assert.equal(mapped.posts[0].authorExternalId, "1");
  assert.equal(mapped.posts[0].authorHandle, "fixture_target");
  assert.equal(mapped.posts[0].text, "synthetic:timeline:100");
  assert.equal(mapped.posts[0].metrics.repostCount, 2);
  assert.equal(mapped.posts[0].url, null);
  assert.equal(mapped.nextToken, "synthetic-page-2");
  assert.deepEqual(mapped.candidateBoundary, { kind: "snowflake", value: "110" });
  assert.equal(JSON.stringify(mapped).includes("DO-NOT-RETAIN"), false);
  assert.equal(JSON.stringify(mapped).includes("marker-timeline"), false);
});

test("snowflake boundary orders 100 above 99", () => {
  const mapped = page(fixtures.snowflakeOrderPage, "snowflake");
  assert.equal(mapped.candidateBoundary.value, "100");
});

test("mention that is itself a reply keeps the parent and a different conversation id", () => {
  const mapped = page(fixtures.mentionReplyPage, "snowflake");
  const mention = mapped.posts[0];
  assert.equal(mention.externalId, "310");
  assert.equal(mention.conversationId, "100");
  assert.notEqual(mention.conversationId, mention.externalId);
  assert.equal(repliedTo(mention), "100");
  assert.equal(
    contracts.classifyAuthorIdentity(mention, {
      externalId: "1",
      handle: "fixture_other",
    }),
    "other",
  );
});

test("root quote remains a quote and is not treated as a repost", () => {
  const mapped = page(fixtures.rootQuotePage, "snowflake");
  assert.equal(mapped.posts.length, 1);
  assert.deepEqual(mapped.posts[0].references, [{ type: "quoted", externalId: "100" }]);
});

test("conversation payload retains focal chain, sibling, missing parent, and cycle", () => {
  const mapped = page(fixtures.conversationReplyPage, "time");
  const notes = fixtures.conversationBranchNotes;
  const ids = new Set(mapped.posts.map((post) => post.externalId));
  assert.equal(repliedTo(postById(mapped.posts, notes.directReply.id)), notes.directReply.parent);
  assert.equal(repliedTo(postById(mapped.posts, notes.depthTwo.id)), notes.depthTwo.parent);
  assert.equal(repliedTo(postById(mapped.posts, notes.depthThree.id)), notes.depthThree.parent);
  assert.equal(repliedTo(postById(mapped.posts, notes.depthFour.id)), notes.depthFour.parent);
  assert.equal(repliedTo(postById(mapped.posts, notes.sibling.id)), notes.sibling.parent);
  assert.equal(repliedTo(postById(mapped.posts, notes.missingAncestor.id)), notes.missingAncestor.parent);
  assert.equal(ids.has(notes.missingAncestor.parent), false);
  assert.equal(repliedTo(postById(mapped.posts, notes.cycle[0].id)), notes.cycle[0].parent);
  assert.equal(repliedTo(postById(mapped.posts, notes.cycle[1].id)), notes.cycle[1].parent);
  assert.equal(mapped.candidateBoundary.kind, "time");
  assert.equal(mapped.candidateBoundary.value, "2026-01-01T00:03:08.000Z");
  const blankHandle = postById(mapped.posts, "1300");
  assert.equal(blankHandle.authorExternalId, "3");
  assert.equal(blankHandle.authorHandle, null);
});

test("unknown, target, and other identity use the frozen contract function", () => {
  const unknown = page(fixtures.unknownAuthorPage, "snowflake").posts[0];
  const target = page(fixtures.timelinePage, "snowflake").posts[0];
  assert.equal(unknown.authorExternalId, null);
  assert.equal(unknown.authorHandle, null);
  assert.equal(
    contracts.classifyAuthorIdentity(unknown, {
      externalId: "1",
      handle: "fixture_target",
    }),
    "unknown",
  );
  assert.equal(
    contracts.classifyAuthorIdentity(target, {
      externalId: "1",
      handle: "not_the_author_handle",
    }),
    "target",
  );
});

test("sparse identity keeps stored author fields and enrichment can fill them", () => {
  const stored = page(fixtures.sparseStoredObservation, "snowflake").posts[0];
  const blank = page(fixtures.sparseBlankObservation, "snowflake").posts[0];
  const kept = fixtures.mergeSparseIdentity(stored, blank);
  assert.equal(kept.ok, true);
  assert.equal(kept.post.authorExternalId, "2");
  assert.equal(kept.post.authorHandle, "fixture_other");
  assert.equal(kept.post.text, stored.text);

  const before = page(fixtures.enrichedBefore, "snowflake").posts[0];
  const after = page(fixtures.enrichedObservation, "snowflake").posts[0];
  assert.equal(
    contracts.classifyAuthorIdentity(before, {
      externalId: "1",
      handle: "fixture_target",
    }),
    "unknown",
  );
  const enriched = fixtures.mergeSparseIdentity(before, after);
  assert.equal(enriched.ok, true);
  assert.equal(enriched.post.authorExternalId, "4");
  assert.equal(enriched.post.text, before.text);
  assert.equal(
    contracts.classifyAuthorIdentity(enriched.post, {
      externalId: "1",
      handle: "fixture_enriched",
    }),
    "other",
  );
  assert.equal(fixtures.mergeSparseIdentity(stored, after).ok, false);
});

test("lookup separates withheld, deleted, id-only, not-found, and pure reposts", () => {
  const withheld = fixtures.mapCandidateLookup(fixtures.withheldLookup, ["800"], fixtures.mappingNow);
  assert.equal(withheld.ok, true);
  assert.equal(withheld.value.posts[0].availability, "unavailable");
  assert.equal(withheld.value.posts[0].text, null);
  assert.equal(repliedTo(withheld.value.posts[0]), "100");
  assert.equal(JSON.stringify(withheld).includes("must-not-survive-withheld"), false);

  const deleted = fixtures.mapCandidateLookup(fixtures.deletedItemLookup, ["801"], fixtures.mappingNow);
  assert.equal(deleted.ok, true);
  assert.equal(deleted.value.posts[0].availability, "deleted");
  assert.equal(deleted.value.posts[0].text, null);

  const idOnly = fixtures.mapCandidateLookup(fixtures.idOnlyLookup, ["802"], fixtures.mappingNow);
  assert.equal(idOnly.ok, true);
  assert.equal(idOnly.value.posts[0].availability, "unknown");
  assert.equal(idOnly.value.posts[0].postedAt, null);
  assert.equal(idOnly.value.posts[0].text, null);

  const missing = fixtures.mapCandidateLookup(fixtures.notFoundLookup, ["803"], fixtures.mappingNow);
  assert.equal(missing.ok, true);
  assert.deepEqual(missing.value.posts, []);
  assert.deepEqual(missing.value.unresolvedIds, ["803"]);

  const partial = fixtures.mapCandidateLookup(fixtures.idOnlyLookup, ["802", "803"], fixtures.mappingNow);
  assert.equal(partial.ok, true);
  assert.deepEqual(partial.value.posts.map((post) => post.externalId), ["802"]);
  assert.deepEqual(partial.value.unresolvedIds, ["803"]);

  const empty = fixtures.mapCandidateLookup(fixtures.emptySuccessPage, ["805"], fixtures.mappingNow);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.value.unresolvedIds, ["805"]);

  const malformed = fixtures.mapCandidateLookup(
    { ...fixtures.idOnlyLookup, body: {} },
    ["805"],
    fixtures.mappingNow,
  );
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error.code, "invalid_payload");

  const unrequested = fixtures.mapCandidateLookup(fixtures.idOnlyLookup, ["999"], fixtures.mappingNow);
  assert.equal(unrequested.ok, false);
  assert.equal(unrequested.error.code, "invalid_payload");
  const unrequestedRepost = fixtures.mapCandidateLookup(fixtures.lookupRepost, ["999"], fixtures.mappingNow);
  assert.equal(unrequestedRepost.ok, false);
  assert.equal(unrequestedRepost.error.code, "invalid_payload");

  const repost = fixtures.mapCandidateLookup(fixtures.lookupRepost, ["804"], fixtures.mappingNow);
  assert.equal(repost.ok, true);
  assert.deepEqual(repost.value.posts, []);
  assert.deepEqual(repost.value.excludedPureRepostIds, ["804"]);

  const ambiguousNotFound = fixtures.mapCandidateLookup(
    {
      ...fixtures.notFoundLookup,
      body: {
        errors: [{
          title: "Not Found Error",
          detail: "The post could not be found; it may have been deleted.",
          resource_id: "803",
          resource_type: "tweet",
        }],
      },
    },
    ["803"],
    fixtures.mappingNow,
  );
  assert.equal(ambiguousNotFound.ok, true);
  assert.deepEqual(ambiguousNotFound.value.posts, []);
  assert.deepEqual(ambiguousNotFound.value.unresolvedIds, ["803"]);

  const userAvailabilityError = fixtures.mapCandidateLookup(
    {
      ...fixtures.notFoundLookup,
      body: {
        errors: [{
          title: "User suspended",
          resource_id: "800",
          resource_type: "user",
        }],
      },
    },
    ["800"],
    fixtures.mappingNow,
  );
  assert.equal(userAvailabilityError.ok, false);
  assert.equal(userAvailabilityError.error.code, "invalid_payload");

  const ambiguousDeletionError = fixtures.mapCandidateLookup(
    {
      ...fixtures.notFoundLookup,
      body: {
        errors: [{
          title: "Resource Error",
          detail: "The post may have been deleted",
          resource_id: "803",
          resource_type: "tweet",
        }],
      },
    },
    ["803"],
    fixtures.mappingNow,
  );
  assert.equal(ambiguousDeletionError.ok, false);
  assert.equal(ambiguousDeletionError.error.code, "invalid_payload");

  const serviceUnavailableError = fixtures.mapCandidateLookup(
    {
      ...fixtures.notFoundLookup,
      body: {
        errors: [{
          title: "Service Unavailable",
          detail: "The service is temporarily unavailable",
          resource_id: "803",
          resource_type: "tweet",
        }],
      },
    },
    ["803"],
    fixtures.mappingNow,
  );
  assert.equal(serviceUnavailableError.ok, false);
  assert.equal(serviceUnavailableError.error.code, "invalid_payload");

  const genericUnavailableDetail = fixtures.mapCandidateLookup(
    {
      ...fixtures.notFoundLookup,
      body: {
        errors: [{
          title: "Resource Error",
          detail: "The post is unavailable",
          resource_id: "803",
          resource_type: "tweet",
        }],
      },
    },
    ["803"],
    fixtures.mappingNow,
  );
  assert.equal(genericUnavailableDetail.ok, false);
  assert.equal(genericUnavailableDetail.error.code, "invalid_payload");
});

test("http failures stay distinct and do not become content deletion", () => {
  const denied = fixtures.mapCandidatePage(fixtures.permissionDenied, "snowflake", fixtures.mappingNow);
  const unauthorized = fixtures.mapCandidatePage(fixtures.unauthorized, "snowflake", fixtures.mappingNow);
  const limited = fixtures.mapCandidatePage(fixtures.rateLimited, "snowflake", fixtures.mappingNow);
  const oversizedRetryAfter = {
    ...fixtures.rateLimited,
    retryAfterHeader: "999999999999999999999",
  };
  const malformedDateRetryAfter = {
    ...fixtures.rateLimited,
    retryAfterHeader: "2027-01-01",
  };
  const httpDateRetryAfter = {
    ...fixtures.rateLimited,
    retryAfterHeader: "Thu, 01 Jan 2026 00:02:00 GMT",
  };
  const limitedWithOversizedRetryAfter = fixtures.mapCandidatePage(
    oversizedRetryAfter,
    "snowflake",
    fixtures.mappingNow,
  );
  const limitedWithMalformedDateRetryAfter = fixtures.mapCandidatePage(
    malformedDateRetryAfter,
    "snowflake",
    fixtures.mappingNow,
  );
  const limitedWithHttpDateRetryAfter = fixtures.mapCandidatePage(
    httpDateRetryAfter,
    "snowflake",
    fixtures.mappingNow,
  );
  const lookupWithOversizedRetryAfter = fixtures.mapCandidateLookup(
    oversizedRetryAfter,
    ["800"],
    fixtures.mappingNow,
  );
  const server = fixtures.mapCandidatePage(fixtures.upstream500, "snowflake", fixtures.mappingNow);
  const unavailable = fixtures.mapCandidatePage(fixtures.upstream503, "snowflake", fixtures.mappingNow);
  const expired = fixtures.mapCandidatePage(fixtures.expiredPageToken, "snowflake", fixtures.mappingNow);
  const generic = fixtures.mapCandidatePage(fixtures.genericBadRequest, "snowflake", fixtures.mappingNow);

  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "permission_denied");
  assert.equal(denied.error.httpStatus, 403);
  assert.equal(JSON.stringify(denied).includes("must-not-leak"), false);
  assert.equal(unauthorized.error.code, "permission_denied");
  assert.equal(unauthorized.error.httpStatus, 401);
  assert.equal(limited.error.code, "rate_limited");
  assert.equal(limited.error.retryAfter, "2026-01-01T00:02:00.000Z");
  assert.equal(limitedWithOversizedRetryAfter.error.code, "rate_limited");
  assert.equal(limitedWithOversizedRetryAfter.error.retryAfter, null);
  assert.equal(limitedWithMalformedDateRetryAfter.error.code, "rate_limited");
  assert.equal(limitedWithMalformedDateRetryAfter.error.retryAfter, null);
  assert.equal(limitedWithHttpDateRetryAfter.error.retryAfter, "2026-01-01T00:02:00.000Z");
  assert.equal(lookupWithOversizedRetryAfter.error.code, "rate_limited");
  assert.equal(lookupWithOversizedRetryAfter.error.retryAfter, null);
  assert.equal(server.error.code, "transient_upstream");
  assert.equal(server.error.httpStatus, 500);
  assert.equal(unavailable.error.code, "transient_upstream");
  assert.equal(unavailable.error.httpStatus, 503);
  assert.equal(expired.error.code, "page_token_invalid");
  assert.equal(generic.error.code, "invalid_payload");
  assert.notEqual(generic.error.code, "page_token_invalid");
});

test("malformed payloads and an empty page do not invent posts", () => {
  const impossibleDate = structuredClone(fixtures.timelinePage);
  impossibleDate.body.data[0].created_at = "2026-02-30T00:00:00.000Z";
  const malformedRepostAuthor = structuredClone(fixtures.timelinePage);
  malformedRepostAuthor.body.data[1].author_id = "not-a-canonical-id";
  const malformedRepostConversation = structuredClone(fixtures.timelinePage);
  malformedRepostConversation.body.data[1].conversation_id = "not-a-canonical-id";
  const missingRepostTimestamp = structuredClone(fixtures.timelinePage);
  delete missingRepostTimestamp.body.data[1].created_at;
  const malformedPageErrors = structuredClone(fixtures.emptySuccessPage);
  malformedPageErrors.body.errors = { title: "Error" };
  const opaqueInvalidToken = structuredClone(fixtures.emptySuccessPage);
  opaqueInvalidToken.body.meta.next_token = "invalid";
  for (const response of [
    fixtures.malformedIdentifier,
    fixtures.malformedMetric,
    fixtures.malformedTimestamp,
    impossibleDate,
    malformedRepostAuthor,
    malformedRepostConversation,
    missingRepostTimestamp,
    malformedPageErrors,
  ]) {
    const result = fixtures.mapCandidatePage(response, "snowflake", fixtures.mappingNow);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "invalid_payload");
  }
  const empty = page(fixtures.emptySuccessPage, "snowflake");
  assert.deepEqual(empty.posts, []);
  assert.equal(empty.nextToken, null);
  assert.deepEqual(empty.candidateBoundary, { kind: "snowflake", value: null });
  const opaqueTokenPage = page(opaqueInvalidToken, "snowflake");
  assert.deepEqual(opaqueTokenPage.posts, []);
  assert.equal(opaqueTokenPage.nextToken, "invalid");
});

test("one global edge can carry two target scopes", () => {
  const edgeKey = `${fixtures.sharedReplyEdge.type}:${fixtures.sharedReplyEdge.fromExternalId}:${fixtures.sharedReplyEdge.toExternalId}`;
  const scopeKeys = fixtures.sharedReplyScopes.map(
    (scope) =>
      `${scope.type}:${scope.fromExternalId}:${scope.toExternalId}:${scope.targetId}:${scope.rootExternalId}`,
  );
  assert.equal(new Set([edgeKey]).size, 1);
  assert.equal(fixtures.sharedReplyScopes.length, 2);
  assert.equal(new Set(scopeKeys).size, 2);
  assert.equal(fixtures.sharedReplyScopes[0].targetId !== fixtures.sharedReplyScopes[1].targetId, true);
});

test("fixture sources do not name live X hosts, credentials, or sockets", () => {
  const fixtureDir = path.join(repoRoot, "src/lib/platforms/x/fixtures");
  const files = readdirSync(fixtureDir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => readFileSync(path.join(fixtureDir, name), "utf8"));
  files.push(readFileSync(path.join(repoRoot, "docs/st-03-x-mapping.md"), "utf8"));
  const source = files.join("\n");
  for (const forbidden of [
    "api.x.com",
    "api.twitter.com",
    "x.com/",
    "bearer",
    "Bearer",
    "fetch(",
    "https.request",
    "net.connect",
  ]) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
  assert.deepEqual(fetchCalls, []);
});
