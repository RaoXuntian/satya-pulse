import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyAuthorIdentity,
  isConfirmedFeedbackMember,
  isUnknownIdentityMember,
} from "../src/lib/contracts/identity.ts";
import { createValidatedConfigSnapshot } from "../src/lib/contracts/config.ts";
import {
  authorIdentityVectors,
  membershipVectors,
} from "../src/lib/contracts/test-vectors/identity.ts";

test("identity vectors cover ID precedence, handle fallback, and unknown evidence", () => {
  for (const { name, evidence, expected } of authorIdentityVectors) {
    assert.equal(
      classifyAuthorIdentity(evidence.post, evidence.target),
      expected,
      name,
    );
  }
});

test("membership vectors enforce disjoint confirmed feedback C and unknown U", () => {
  for (const {
    name,
    evidence,
    inFeedbackC,
    inUnknownIdentityU,
  } of membershipVectors) {
    assert.equal(isConfirmedFeedbackMember(evidence), inFeedbackC, name);
    assert.equal(isUnknownIdentityMember(evidence), inUnknownIdentityU, name);
  }

  const unknownWithValidAnalysis = {
    identity: "unknown",
    hasTargetLink: true,
    hasTargetMentionLink: true,
    scopedEdges: [{ type: "replied_to", attribution: "in_focal" }],
    availability: "available",
    analysisValidity: "ok",
  };
  assert.equal(isConfirmedFeedbackMember(unknownWithValidAnalysis), false);
  assert.equal(isUnknownIdentityMember(unknownWithValidAnalysis), true);
});

test("unknown mention, reply, and quote relations remain outside C", () => {
  const unknownMemberships = [
    {
      identity: "unknown",
      hasTargetLink: true,
      hasTargetMentionLink: true,
      scopedEdges: [],
    },
    {
      identity: "unknown",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [{ type: "replied_to", attribution: "in_focal" }],
    },
    {
      identity: "unknown",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [{ type: "quoted", attribution: "in_focal" }],
    },
  ];

  for (const evidence of unknownMemberships) {
    assert.equal(isConfirmedFeedbackMember(evidence), false);
    assert.equal(isUnknownIdentityMember(evidence), true);
  }
});

test("identity enrichment flips membership without changing the post body", () => {
  const target = { externalId: "100", handle: "target" };
  const originalPost = {
    authorExternalId: null,
    authorHandle: null,
    text: "synthetic body remains unchanged",
  };
  const mention = {
    hasTargetLink: true,
    hasTargetMentionLink: true,
    scopedEdges: [],
  };

  for (const [enrichedAuthorId, expectedIdentity, expectedFeedback] of [
    ["200", "other", true],
    ["100", "target", false],
  ]) {
    const enrichedPost = {
      ...originalPost,
      authorExternalId: enrichedAuthorId,
    };
    const identity = classifyAuthorIdentity(enrichedPost, target);
    const membership = { ...mention, identity };

    assert.equal(enrichedPost.text, originalPost.text);
    assert.equal(identity, expectedIdentity);
    assert.equal(isConfirmedFeedbackMember(membership), expectedFeedback);
    assert.equal(isUnknownIdentityMember(membership), false);
  }

  assert.equal(classifyAuthorIdentity(originalPost, target), "unknown");
  assert.equal(
    isUnknownIdentityMember({ ...mention, identity: "unknown" }),
    true,
  );
});

function validConfig() {
  return {
    mode: "demo",
    maxReplyDepth: 3,
    expandQuoteReplies: false,
    maxNewRoots: 4,
    maxRevisitRoots: 4,
    maxPagesPerStream: 5,
    revisitTtlMs: 3600000,
    baseVisitIntervalMs: 1000,
    maxVisitIntervalMs: 2000,
    searchOverlapMs: 100,
    analyzerVersion: "test",
    maxRuntimeMs: 10000,
    finalizeReserveMs: 1000,
    leaseGraceMs: 100,
    maxHttpAttempts: 3,
    maxAnalyses: 4,
    maxLookupIdsPerRoot: 10,
    parentSafetyHops: 3,
    requestedPageSize: 100,
    feedPageSize: 20,
    threadPageSize: 20,
    initialAnalysisShare: 0.2,
    t11: {
      perAnalysisBudgetMs: 100,
      requestCapMs: {
        resolveTarget: 1000,
        fetchPage: 1000,
        lookupPosts: 1000,
      },
      commitGuardMs: 100,
    },
  };
}

const t11Fields = [
  ["perAnalysisBudgetMs", (t11, value) => (t11.perAnalysisBudgetMs = value)],
  ["commitGuardMs", (t11, value) => (t11.commitGuardMs = value)],
  ...["resolveTarget", "fetchPage", "lookupPosts"].map((endpoint) => [
    `requestCapMs.${endpoint}`,
    (t11, value) => (t11.requestCapMs[endpoint] = value),
  ]),
];

for (const [field, setValue] of t11Fields) {
  for (const invalidValue of [0, -1]) {
    test(`T11 ${field} rejects ${invalidValue}`, () => {
      const input = validConfig();
      setValue(input.t11, invalidValue);
      assert.throws(
        () => createValidatedConfigSnapshot(input),
        { code: "invalid_config" },
      );
    });
  }
}

test("validated config snapshots and nested T11 limits are frozen", () => {
  const snapshot = createValidatedConfigSnapshot(validConfig());

  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.t11), true);
  assert.equal(Object.isFrozen(snapshot.t11.requestCapMs), true);
  assert.throws(() => {
    snapshot.t11.requestCapMs.fetchPage = 1;
  }, TypeError);
});
