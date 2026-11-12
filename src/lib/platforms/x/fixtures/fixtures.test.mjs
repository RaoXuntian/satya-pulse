import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import dns from "node:dns";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, mock } from "node:test";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const require = createRequire(import.meta.url);
const buildRoot = path.join(repoRoot, ".test-build", `st03-${process.pid}`);
mkdirSync(buildRoot, { recursive: true });
after(() => rmSync(buildRoot, { recursive: true, force: true }));
const fetchCalls = [];
const denyNetwork = () => {
  fetchCalls.push("network");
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
      path.join(repoRoot, "src/lib/platforms/x/fixtures/contract-compatibility.typecheck.ts"),
    ],
  }),
);

execFileSync(process.execPath, [
  path.join(repoRoot, "node_modules/typescript/bin/tsc"),
  "--project", path.join(buildRoot, "tsconfig.json"),
], {
  cwd: repoRoot,
  stdio: "inherit",
});

for (const [object, method] of [
  [globalThis, "fetch"],
  [http, "request"], [http, "get"],
  [https, "request"], [https, "get"],
  [http2, "connect"],
  [net, "connect"], [net, "createConnection"], [net.Socket.prototype, "connect"],
  [tls, "connect"], [dgram.Socket.prototype, "send"],
  [dns, "lookup"], [dns, "resolve"],
  [dns.promises, "lookup"], [dns.promises, "resolve"],
]) {
  mock.method(object, method, denyNetwork);
}
syncBuiltinESMExports();
after(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual(fetchCalls, [], "including fixture module initialization");
});

const fixtures = require(path.join(emitRoot, "platforms/x/fixtures/index.js"));
const contracts = require(path.join(emitRoot, "contracts/index.js"));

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
  const mixed = structuredClone(fixtures.rootQuotePage);
  mixed.body.data[0].referenced_tweets.push(
    { type: "quoted", id: "100" },
    { type: "replied_to", id: "310" },
  );
  assert.deepEqual(page(mixed, "snowflake").posts[0].references, [
    { type: "quoted", externalId: "100" },
    { type: "replied_to", externalId: "310" },
  ]);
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
  assert.equal(missing.value.posts.length, 1);
  assert.equal(missing.value.posts[0].availability, "deleted");
  assert.equal(missing.value.posts[0].text, null);
  assert.equal(missing.value.posts[0].postedAt, null);
  assert.deepEqual(missing.value.unresolvedIds, []);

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
  assert.equal(ambiguousNotFound.value.posts[0].availability, "deleted");
  assert.equal(ambiguousNotFound.value.posts[0].text, null);
  assert.deepEqual(ambiguousNotFound.value.unresolvedIds, []);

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
  ]) {
    const result = fixtures.mapCandidatePage(response, "snowflake", fixtures.mappingNow);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "invalid_payload");
  }
  const nonArrayErrors = fixtures.mapCandidatePage(malformedPageErrors, "snowflake", fixtures.mappingNow);
  assert.equal(nonArrayErrors.ok, true);
  assert.deepEqual(nonArrayErrors.value.posts, []);
  assert.deepEqual(nonArrayErrors.value.partialErrors, [{ httpStatus: 200 }]);
  const empty = page(fixtures.emptySuccessPage, "snowflake");
  assert.deepEqual(empty.posts, []);
  assert.equal(empty.nextToken, null);
  assert.deepEqual(empty.candidateBoundary, { kind: "snowflake", value: null });
  const opaqueTokenPage = page(opaqueInvalidToken, "snowflake");
  assert.deepEqual(opaqueTokenPage.posts, []);
  assert.equal(opaqueTokenPage.nextToken, "invalid");
});

test("a 200 page that omits data when result_count is 0 is an empty success", () => {
  const response = {
    httpStatus: 200,
    body: { meta: { result_count: 0 } },
    retryAfterHeader: null,
  };
  for (const kind of ["snowflake", "time"]) {
    assert.deepEqual(fixtures.mapCandidatePage(response, kind, fixtures.mappingNow), {
      ok: true,
      value: {
        posts: [],
        authors: [],
        returnedPostIds: [],
        resultCount: 0,
        oldestPostAt: null,
        nextToken: null,
        candidateBoundary: { kind, value: null },
      },
    });
  }
  for (const body of [
    { meta: {} },
    { meta: { result_count: 1 } },
    { meta: { result_count: "0" } },
    {},
    { data: null, meta: { result_count: 0 } },
  ]) {
    assertInvalid(fixtures.mapCandidatePage(
      { httpStatus: 200, body, retryAfterHeader: null },
      "snowflake",
    ));
  }
  assertInvalid(fixtures.mapCandidateLookup(
    { httpStatus: 200, body: { meta: { result_count: 0 } }, retryAfterHeader: null },
    ["100"],
  ));
  const warnedEmpty = fixtures.mapCandidatePage({
    httpStatus: 200, retryAfterHeader: null, body: { meta: { result_count: 0 }, errors: [] },
  }, "snowflake");
  assert.equal(warnedEmpty.ok, true);
  assert.equal(warnedEmpty.value.posts.length, 0);
  assert.equal(warnedEmpty.value.partialErrors, undefined);
});

test("200 with errors keeps usable posts and records a sanitized warning", () => {
  const authored = fixtures.timelinePage.body.data[0];
  const mapped = fixtures.mapCandidatePage({
    httpStatus: 200,
    retryAfterHeader: null,
    body: {
      data: [authored],
      includes: fixtures.timelinePage.body.includes,
      errors: [{
        title: "Not Found Error",
        type: "https://api.x.com/2/problems/resource-not-found",
        resource_type: "tweet",
        resource_id: "803",
        detail: "secret-token-value",
        parameter: "ids",
      }],
      meta: { result_count: 1 },
    },
  }, "snowflake", fixtures.mappingNow);
  assert.equal(mapped.ok, true);
  assert.equal(mapped.value.posts[0].externalId, authored.id);
  assert.equal(mapped.value.partialErrors[0].httpStatus, 200);
  assert.equal(mapped.value.partialErrors[0].errorTitle, "Not Found Error");
  assert.equal(mapped.value.partialErrors[0].errorType, "resource-not-found");
  assert.deepEqual(mapped.value.partialErrors[0].parameters, ["ids"]);
  const serialized = JSON.stringify(mapped.value.partialErrors);
  assert.equal(serialized.includes("803"), false);
  assert.equal(serialized.includes("secret-token-value"), false);
});

test("404 and protected lookups are availability results", () => {
  const missing = fixtures.mapCandidatePage({
    httpStatus: 404, retryAfterHeader: null,
    body: {
      title: "Not Found Error",
      type: "https://api.x.com/2/problems/resource-not-found",
      resource_id: "803",
    },
  }, "snowflake");
  assert.equal(missing.ok, true);
  assert.equal(missing.value.unavailableResource, "deleted");
  assert.equal(missing.value.nextToken, null);
  assert.equal(JSON.stringify(missing.value.partialErrors).includes("803"), false);
  const protectedLookup = fixtures.mapCandidateLookup({
    httpStatus: 200, retryAfterHeader: null,
    body: { errors: [{
      title: "Authorization Error",
      type: "https://api.x.com/2/problems/not-authorized-for-resource",
      resource_type: "tweet", resource_id: "803", value: "token",
    }] },
  }, ["803"]);
  assert.equal(protectedLookup.ok, true);
  assert.equal(protectedLookup.value.posts[0].availability, "unavailable");
  assert.equal(protectedLookup.value.unresolvedIds.length, 0);
  assert.equal(JSON.stringify(protectedLookup.value).includes("token"), false);
});

test("edit_history_tweet_ids does not reject a page and is not stored", () => {
  const authored = fixtures.timelinePage.body.data[0];
  const response = {
    httpStatus: 200,
    body: {
      data: [
        {
          ...authored,
          created_at: "2026-01-01T00:00:10Z",
          edit_history_tweet_ids: ["99", "100"],
        },
        {
          id: "310",
          text: "synthetic:mention:310",
          author_id: "2",
          lang: "en",
          created_at: "2026-01-01T00:01:00.120Z",
          conversation_id: "100",
          public_metrics: { like_count: 1, retweet_count: 0, reply_count: 0, quote_count: 0 },
          referenced_tweets: [{ type: "replied_to", id: "100" }],
          edit_history_tweet_ids: ["310"],
        },
      ],
      includes: {
        users: [
          { id: "1", username: "fixture_target", name: "Fixture Target" },
          { id: "2", username: "fixture_other", name: "Fixture Other" },
        ],
      },
      meta: { result_count: 2 },
    },
    retryAfterHeader: null,
  };
  const mapped = page(response, "snowflake");
  assert.deepEqual(mapped.posts.map((post) => post.externalId), ["100", "310"]);
  assert.equal(mapped.posts[0].text, authored.text);
  assert.equal(mapped.posts[0].postedAt, "2026-01-01T00:00:10Z");
  assert.equal(mapped.posts[0].authorHandle, "fixture_target");
  assert.equal(mapped.posts[1].lang, "en");
  assert.equal(mapped.posts[1].postedAt, "2026-01-01T00:01:00.120Z");
  assert.deepEqual(mapped.posts[1].references, [{ type: "replied_to", externalId: "100" }]);
  assert.equal(mapped.posts[1].metrics.likeCount, 1);
  assert.equal(mapped.nextToken, null);
  assert.equal(JSON.stringify(mapped).includes("edit_history"), false);
  assert.equal("editHistoryTweetIds" in mapped.posts[0], false);
  const extraField = fixtures.mapCandidatePage(responseWithItem({
    ...authored,
    edit_history_tweet_ids: ["100"],
    source: "web",
  }), "snowflake");
  assert.equal(extraField.ok, true);
  assert.equal(extraField.value.posts[0].externalId, authored.id);
  assert.equal(JSON.stringify(extraField.value).includes("edit_history"), false);
  assert.equal(JSON.stringify(extraField.value).includes("\"source\""), false);
  assertInvalid(fixtures.mapCandidatePage(responseWithItem({
    id: "100",
    edit_history_tweet_ids: ["100"],
  }), "snowflake"));
  const lookup = fixtures.mapCandidateLookup(responseWithItem({
    ...authored,
    edit_history_tweet_ids: ["100"],
  }, fixtures.timelinePage.body.includes), ["100"]);
  assert.equal(lookup.ok, true);
  assert.equal(lookup.value.posts[0].externalId, "100");
  assert.equal(lookup.value.posts[0].text, authored.text);
  assert.equal(JSON.stringify(lookup.value).includes("edit_history"), false);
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

function responseWithItem(item, includes) {
  return {
    httpStatus: 200,
    body: { data: [item], ...(includes === undefined ? {} : { includes }) },
    retryAfterHeader: null,
  };
}

function assertInvalid(result) {
  assert.deepEqual(result, {
    ok: false,
    error: { code: "invalid_payload", httpStatus: 200, retryAfter: null },
  });
}

test("repost exclusion cannot bypass text validation or swallow mixed quote references", () => {
  const original = fixtures.timelinePage.body.data[1];
  for (const text of [42, {}, null]) {
    const response = responseWithItem({ ...original, text });
    assertInvalid(fixtures.mapCandidatePage(response, "snowflake"));
    assertInvalid(fixtures.mapCandidateLookup(response, ["110"]));
  }
  const mixed = responseWithItem({
    ...original,
    referenced_tweets: [
      { type: "retweeted", id: "80" },
      { type: "quoted", id: "100" },
    ],
  });
  assertInvalid(fixtures.mapCandidatePage(mixed, "snowflake"));
  assertInvalid(fixtures.mapCandidateLookup(mixed, ["110"]));
});

test("conflicting duplicate users and malformed expansion fields never invent identity", () => {
  const original = fixtures.timelinePage.body.data[0];
  for (const users of [
    [{ id: "1", username: "fixture_target" }, { id: "1", username: "fixture_other" }],
    [{ id: "1", name: 7 }],
    [{ id: "999", username: 7 }],
  ]) {
    const response = responseWithItem(original, { users });
    assertInvalid(fixtures.mapCandidatePage(response, "snowflake"));
    assertInvalid(fixtures.mapCandidateLookup(response, ["100"]));
  }
});

test("sparse null author fields preserve absence without weakening canonical ID checks", () => {
  const item = fixtures.timelinePage.body.data[0];
  const nullAuthor = page(responseWithItem({ ...item, author_id: null }), "snowflake").posts[0];
  assert.equal(nullAuthor.authorExternalId, null);
  assert.equal(nullAuthor.authorHandle, null);
  const nullExpansion = page(responseWithItem(item, {
    users: [{ id: "1", username: null, name: null }],
  }), "snowflake").posts[0];
  assert.equal(nullExpansion.authorExternalId, "1");
  assert.equal(nullExpansion.authorHandle, null);
  assert.equal(nullExpansion.authorName, null);
  assertInvalid(fixtures.mapCandidatePage(responseWithItem({ ...item, author_id: "01" }), "snowflake"));
});

test("unsafe metrics and conflicting page IDs or parent pointers fail the entire page", () => {
  const item = fixtures.timelinePage.body.data[0];
  for (const badItem of [
    { ...item, public_metrics: { like_count: Number.MAX_SAFE_INTEGER + 1 } },
    { ...item, referenced_tweets: [{ type: "replied_to", id: "80" }, { type: "replied_to", id: "90" }] },
    { ...item, deleted: true, withheld: null },
  ]) {
    const response = responseWithItem(badItem);
    assertInvalid(fixtures.mapCandidatePage(response, "snowflake"));
    assertInvalid(fixtures.mapCandidateLookup(response, ["100"]));
  }
  const duplicate = responseWithItem(item);
  duplicate.body.data.push({ ...item, author_id: "2" });
  assertInvalid(fixtures.mapCandidatePage(duplicate, "snowflake"));
  assertInvalid(fixtures.mapCandidateLookup(duplicate, ["100"]));
});

test("malformed or mixed token parameters do not masquerade as confirmed token expiry", () => {
  for (const errors of [
    [{ parameters: { pagination_token: null } }],
    [{ parameters: { pagination_token: [] } }],
    [{ parameters: { pagination_token: ["synthetic"], query: ["synthetic"] } }],
    [{ parameters: { pagination_token: ["synthetic"] } }, { parameters: { query: ["synthetic"] } }],
  ]) {
    const response = { ...fixtures.expiredPageToken, body: { errors } };
    for (const result of [
      fixtures.mapCandidatePage(response, "snowflake"),
      fixtures.mapCandidateLookup(response, ["800"]),
    ]) {
      assert.equal(result.ok, false);
      assert.equal(result.error.code, "invalid_payload");
    }
  }
});

test("sparse merge rejects contradictory known authors without mixing identity fields", () => {
  const stored = page(fixtures.sparseStoredObservation, "snowflake").posts[0];
  const observed = { ...stored, authorExternalId: "1", authorHandle: null, authorName: null };
  const snapshot = structuredClone(stored);
  assert.deepEqual(fixtures.mergeSparseIdentity(stored, observed), {
    ok: false,
    reason: "author_id_conflict",
  });
  assert.deepEqual(stored, snapshot);
});

test("unknown enrichment to target or other is idempotent and strictly identity-only", () => {
  const before = page(fixtures.enrichedBefore, "snowflake").posts[0];
  const target = { externalId: "1", handle: "fixture_target" };
  assert.equal(contracts.classifyAuthorIdentity(before, target), "unknown");
  for (const [response, expected] of [
    [fixtures.enrichedObservation, "other"],
    [fixtures.enrichedTargetObservation, "target"],
  ]) {
    const observed = page(response, "snowflake").posts[0];
    const result = fixtures.mergeSparseIdentity(before, {
      ...observed, text: "synthetic:ignored-change", availability: "deleted", references: [],
    });
    assert.equal(result.ok, true);
    assert.equal(contracts.classifyAuthorIdentity(result.post, target), expected);
    for (const key of Object.keys(before).filter((key) => !key.startsWith("author"))) {
      assert.deepEqual(result.post[key], before[key], key);
    }
    assert.deepEqual(fixtures.mergeSparseIdentity(result.post, observed), result);
    assert.deepEqual(fixtures.mergeSparseIdentity(result.post, before), result);
    assert.equal(contracts.classifyAuthorIdentity(before, target), "unknown");
  }
});

test("unknown mention/reply and quote fixtures use shared membership, never default to other", () => {
  for (const [response, type, hasMention] of [
    [fixtures.unknownMentionReplyPage, "replied_to", true],
    [fixtures.unknownQuotePage, "quoted", false],
  ]) {
    const post = page(response, "snowflake").posts[0];
    assert.deepEqual(post.references, [{ type, externalId: "100" }]);
    const identity = contracts.classifyAuthorIdentity(post, { externalId: "1", handle: "fixture_target" });
    const evidence = {
      identity,
      hasTargetLink: hasMention,
      hasTargetMentionLink: hasMention,
      scopedEdges: [{ type, attribution: "in_focal" }],
    };
    assert.equal(identity, "unknown");
    assert.equal(contracts.isUnknownIdentityMember(evidence), true);
    assert.equal(contracts.isConfirmedFeedbackMember(evidence), false);
    assert.equal(post.availability, "available");
  }
});

test("a single normalized post is target-relative and uses all shared identity vectors", () => {
  const post = page(fixtures.timelinePage, "snowflake").posts[0];
  for (const [target, expected] of [
    [{ externalId: "1", handle: "different_cached_handle" }, "target"],
    [{ externalId: "2", handle: post.authorHandle }, "other"],
    [{ externalId: null, handle: null }, "unknown"],
    [{ externalId: null, handle: " FIXTURE_TARGET " }, "target"],
    [{ externalId: null, handle: "fixture_other" }, "other"],
  ]) {
    assert.equal(contracts.classifyAuthorIdentity(post, target), expected);
  }
  assert.equal("authorIdentity" in post, false);
  for (const vector of contracts.authorIdentityVectors) {
    assert.equal(
      contracts.classifyAuthorIdentity(vector.evidence.post, vector.evidence.target),
      vector.expected,
      vector.name,
    );
  }
});

test("branch context and ancestor lookup supply facts without claiming focal classification", () => {
  const roots = page(fixtures.conversationRootsPage, "snowflake").posts;
  const focal = postById(roots, fixtures.conversationBranchNotes.focalRoot);
  assert.equal(focal.conversationId, "1000");
  assert.equal(repliedTo(focal), "1000");
  assert.equal(repliedTo(postById(roots, "1000")), null);
  const mapped = fixtures.mapCandidateLookup(fixtures.missingAncestorLookup, ["1399"]);
  assert.equal(mapped.ok, true);
  assert.equal(repliedTo(mapped.value.posts[0]), focal.externalId);
  assert.deepEqual(mapped.value.unresolvedIds, []);
  assert.equal("attribution" in mapped.value.posts[0], false);
});

test("lookup result partitions requested IDs with no fabricated posts or shared DTO additions", () => {
  const response = {
    httpStatus: 200,
    body: {
      data: [
        ...fixtures.withheldLookup.body.data,
        ...fixtures.deletedItemLookup.body.data,
        ...fixtures.idOnlyLookup.body.data,
        ...fixtures.lookupRepost.body.data,
      ],
      errors: fixtures.notFoundLookup.body.errors,
    },
    retryAfterHeader: null,
  };
  const result = fixtures.mapCandidateLookup(response, ["800", "801", "802", "803", "804", "805", "805"]);
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.value).sort(), ["excludedPureRepostIds", "posts", "unresolvedIds"]);
  assert.deepEqual(result.value.posts.map((post) => [post.externalId, post.availability]), [
    ["800", "unavailable"], ["801", "deleted"], ["802", "unknown"], ["803", "deleted"],
  ]);
  assert.deepEqual(result.value.unresolvedIds, ["805"]);
  assert.deepEqual(result.value.excludedPureRepostIds, ["804"]);
  assert.deepEqual(response.body.data[0], fixtures.withheldLookup.body.data[0]);
  assert.deepEqual(Object.keys(result.value.posts[0]).sort(), [
    "authorExternalId", "authorHandle", "authorName", "availability", "conversationId",
    "externalId", "lang", "metrics", "postedAt", "references", "text", "url",
  ].sort());
  const conflicting = structuredClone(response);
  conflicting.body.errors.push({ title: "Not Found Error", resource_type: "tweet", resource_id: "800" });
  assertInvalid(fixtures.mapCandidateLookup(conflicting, ["800", "801", "802", "803", "804"]));
});

test("well-formed empty lookup differs from malformed containers and preserves sanitized errors", () => {
  for (const body of [null, [], {}, { meta: {} }, { data: null }, { errors: {} }, { data: [], errors: null }]) {
    assertInvalid(fixtures.mapCandidateLookup({ ...fixtures.idOnlyLookup, body }, ["802"]));
  }
  for (const body of [{ data: [] }, { errors: [] }, { data: [], errors: [] }]) {
    const result = fixtures.mapCandidateLookup({ ...fixtures.idOnlyLookup, body }, ["802"]);
    assert.deepEqual(result, {
      ok: true, value: { posts: [], unresolvedIds: ["802"], excludedPureRepostIds: [] },
    });
  }
  for (const response of [fixtures.permissionDenied, fixtures.unauthorized, fixtures.rateLimited, fixtures.upstream500, fixtures.upstream503]) {
    const result = fixtures.mapCandidateLookup(response, ["802"], fixtures.mappingNow);
    assert.deepEqual(result, fixtures.mapCandidatePage(response, "snowflake", fixtures.mappingNow));
  }
});

test("large snowflakes, exact decoded text, and repost time boundaries remain lossless", () => {
  const item = fixtures.timelinePage.body.data[0];
  const response = responseWithItem({
    ...item, id: "9007199254740993", text: "  synthetic:保留\\n\n e\u0301 😀  ",
  });
  response.body.data.push({ ...item, id: "9007199254740992" });
  const mapped = page(response, "snowflake");
  assert.equal(mapped.candidateBoundary.value, "9007199254740993");
  assert.equal(mapped.posts[0].text, response.body.data[0].text);
  assert.equal(page(fixtures.timelinePage, "time").candidateBoundary.value, "2026-01-01T00:00:11.000Z");
  const emptyBody = page(responseWithItem({ ...item, text: "" }), "time").posts[0];
  assert.equal(emptyBody.availability, "available");
  assert.equal(emptyBody.text, "");
  const missingTime = { ...item };
  delete missingTime.created_at;
  assertInvalid(fixtures.mapCandidateLookup(responseWithItem(missingTime), ["100"]));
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
