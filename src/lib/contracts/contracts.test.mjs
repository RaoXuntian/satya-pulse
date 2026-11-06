import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const contractsRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const require = createRequire(import.meta.url);
const testBuildRoot = path.join(contractsRoot, ".test-build");
mkdirSync(testBuildRoot, { recursive: true });
const buildRoot = mkdtempSync(path.join(testBuildRoot, "contracts-"));

execFileSync(
  "tsc",
  [
    "--project",
    path.join(contractsRoot, "tsconfig.contracts.json"),
    "--noEmit",
    "false",
    "--module",
    "commonjs",
    "--moduleResolution",
    "node",
    "--rootDir",
    path.join(contractsRoot, "src/lib/contracts"),
    "--outDir",
    buildRoot,
  ],
  { cwd: contractsRoot, stdio: "inherit" },
);

const contracts = require(path.join(buildRoot, "index.js"));
const {
  authorIdentityVectors,
  membershipVectors,
  outOfFocalPendingScopeRemoval,
  pendingScopeRemovalScopes,
} = require(path.join(buildRoot, "test-vectors/index.js"));

after(() => rmSync(buildRoot, { recursive: true, force: true }));

function validConfig(overrides = {}) {
  return {
    mode: "demo",
    maxReplyDepth: 3,
    expandQuoteReplies: false,
    maxNewRoots: 10,
    maxRevisitRoots: 10,
    maxPagesPerStream: 10,
    revisitTtlMs: 60_000,
    baseVisitIntervalMs: 1_000,
    maxVisitIntervalMs: 60_000,
    searchOverlapMs: 1_000,
    analyzerVersion: "test",
    maxRuntimeMs: 25_000,
    finalizeReserveMs: 2_000,
    leaseGraceMs: 5_000,
    maxHttpAttempts: 2,
    maxAnalyses: 10,
    maxLookupIdsPerRoot: 20,
    parentSafetyHops: 30,
    requestedPageSize: 100,
    feedPageSize: 20,
    threadPageSize: 20,
    initialAnalysisShare: 0.2,
    t11: {
      perAnalysisBudgetMs: 100,
      requestCapMs: {
        resolveTarget: 1_000,
        fetchPage: 1_000,
        lookupPosts: 1_000,
      },
      commitGuardMs: 100,
    },
    ...overrides,
  };
}

test("A60 identity vectors cover evidence precedence and missing identity", () => {
  assert.equal(authorIdentityVectors.length, 6);
  for (const { name, evidence, expected } of authorIdentityVectors) {
    assert.equal(
      contracts.classifyAuthorIdentity(evidence.post, evidence.target),
      expected,
      name,
    );
  }
});

test("A61 unknown mentions, replies, and quotes remain in U, not C", () => {
  for (const {
    name,
    evidence,
    inFeedbackC,
    inUnknownIdentityU,
  } of membershipVectors) {
    assert.equal(
      contracts.isConfirmedFeedbackMember(evidence),
      inFeedbackC,
      name,
    );
    assert.equal(
      contracts.isUnknownIdentityMember(evidence),
      inUnknownIdentityU,
      name,
    );
    assert.equal(inFeedbackC && inUnknownIdentityU, false, name);
  }
});

test("A62 identity enrichment changes membership without changing relationship evidence", () => {
  const relationship = {
    hasTargetLink: true,
    hasTargetMentionLink: true,
    scopedEdges: [],
  };
  const target = { externalId: "target-1", handle: "satya" };
  const post = { authorExternalId: null, authorHandle: null };
  const unknown = {
    ...relationship,
    identity: contracts.classifyAuthorIdentity(post, target),
  };
  const enriched = {
    ...relationship,
    identity: contracts.classifyAuthorIdentity(
      { authorExternalId: "other-1", authorHandle: "someone" },
      target,
    ),
  };

  assert.equal(contracts.isUnknownIdentityMember(unknown), true);
  assert.equal(contracts.isConfirmedFeedbackMember(unknown), false);
  assert.equal(contracts.isUnknownIdentityMember(enriched), false);
  assert.equal(contracts.isConfirmedFeedbackMember(enriched), true);
});

test("A63 author identity is classified relative to each target", () => {
  const post = { authorExternalId: "author-1", authorHandle: "same-handle" };

  assert.equal(
    contracts.classifyAuthorIdentity(post, {
      externalId: "author-1",
      handle: "different-handle",
    }),
    "target",
  );
  assert.equal(
    contracts.classifyAuthorIdentity(post, {
      externalId: "target-2",
      handle: "same-handle",
    }),
    "other",
  );
});

test("T11 limits are required, positive, bounded, and frozen", () => {
  const config = contracts.createValidatedConfigSnapshot(validConfig());

  assert.equal(Object.isFrozen(config), true);
  assert.equal(Object.isFrozen(config.t11), true);
  assert.equal(Object.isFrozen(config.t11.requestCapMs), true);
  const validT11 = validConfig().t11;
  for (const [field, t11] of [
    ["perAnalysisBudgetMs", { ...validT11, perAnalysisBudgetMs: 0 }],
    ["commitGuardMs", { ...validT11, commitGuardMs: 0 }],
    [
      "requestCapMs.resolveTarget",
      {
        ...validT11,
        requestCapMs: { ...validT11.requestCapMs, resolveTarget: 0 },
      },
    ],
    [
      "requestCapMs.fetchPage",
      {
        ...validT11,
        requestCapMs: { ...validT11.requestCapMs, fetchPage: 0 },
      },
    ],
    [
      "requestCapMs.lookupPosts",
      {
        ...validT11,
        requestCapMs: { ...validT11.requestCapMs, lookupPosts: 0 },
      },
    ],
  ]) {
    assert.throws(
      () => contracts.createValidatedConfigSnapshot(validConfig({ t11 })),
      (error) =>
        error.code === "invalid_config" && error.field === `t11.${field}`,
    );
  }
  assert.throws(
    () =>
      contracts.createValidatedConfigSnapshot(
        validConfig({
          t11: {
            ...validConfig().t11,
            requestCapMs: {
              ...validConfig().t11.requestCapMs,
              fetchPage: 23_000,
            },
          },
        }),
      ),
    (error) => error.code === "invalid_config" && error.field === "t11",
  );
});

test("runtime config validation rejects values outside supported modes", () => {
  assert.throws(
    () =>
      contracts.createValidatedConfigSnapshot(
        validConfig({ mode: "staging" }),
      ),
    (error) => error.code === "invalid_config" && error.field === "mode",
  );
});

test("out_of_focal removes only the matching pending scope and preserves other roots", () => {
  const removal = outOfFocalPendingScopeRemoval;
  const remainingScopes = pendingScopeRemovalScopes.filter(
    (scope) =>
      !(
        scope.attribution === removal.attribution &&
        scope.targetId === removal.targetId &&
        scope.rootExternalId === removal.rootExternalId &&
        scope.fromExternalId === removal.fromExternalId &&
        scope.toExternalId === removal.toExternalId &&
        scope.type === removal.type
      ),
  );

  assert.equal(remainingScopes.length, 2);
  assert.equal(
    remainingScopes.some((scope) => scope.rootExternalId === "root-2"),
    true,
  );
  assert.equal(
    remainingScopes.some((scope) => scope.fromExternalId === "reply-2"),
    true,
  );
});
