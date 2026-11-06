import assert from "node:assert/strict";
import test from "node:test";
import {
  commitCheckpointPage,
  getFeedbackPostIds,
  restartCheckpointRange,
  selectAnalysisCatchUp,
  type Checkpoint,
} from "./contracts.ts";
import { demoAnalyses, demoEdges, demoLinks, demoPosts, demoTarget } from "./demo-data.ts";

test("feedback set unions mentions and target-scoped reply/quote edges once", () => {
  const ids = getFeedbackPostIds(demoPosts, demoLinks, demoEdges, demoTarget);
  assert.deepEqual(new Set(ids), new Set([
    "post-reply-mention",
    "post-reply",
    "post-multi-relation",
    "post-quote",
  ]));
  assert.equal(ids.length, 4);
});

test("feedback set excludes target-authored posts and edges for other targets", () => {
  const otherTargetEdge = {
    ...demoEdges[3],
    watchTargetId: "another-target",
  };
  const targetAuthoredEdge = {
    ...demoEdges[0],
    fromPostId: "post-root-1",
  };
  assert.deepEqual(
    new Set(
      getFeedbackPostIds(
        demoPosts,
        demoLinks,
        [...demoEdges, otherTargetEdge, targetAuthoredEdge],
        demoTarget,
      ),
    ),
    new Set(["post-reply-mention", "post-reply", "post-multi-relation", "post-quote"]),
  );
});

test("high water advances only after the final page commits", () => {
  const initial: Checkpoint = {
    completedHighWater: "100",
    range: {
      id: "run-1",
      lowerBound: "100",
      upperBound: "300",
      candidateHighWater: null,
    },
    nextPageToken: null,
  };
  const firstPage = commitCheckpointPage(initial, {
    rangeId: "run-1",
    nextPageToken: "page-2",
    highestSeenId: "300",
  });
  assert.equal(firstPage.completedHighWater, "100");
  assert.equal(firstPage.nextPageToken, "page-2");

  const resumed = commitCheckpointPage(firstPage, {
    rangeId: "run-1",
    nextPageToken: null,
    highestSeenId: "200",
  });
  assert.equal(resumed.completedHighWater, "300");
  assert.equal(resumed.range, null);
});

test("invalid page token restarts the same range without advancing high water", () => {
  const active = commitCheckpointPage(
    {
      completedHighWater: "100",
      range: { id: "run-2", lowerBound: "100", upperBound: "300", candidateHighWater: null },
      nextPageToken: null,
    },
    { rangeId: "run-2", nextPageToken: "expired-token", highestSeenId: "300" },
  );
  const restarted = restartCheckpointRange(active);
  assert.equal(restarted.completedHighWater, "100");
  assert.deepEqual(restarted.range, active.range);
  assert.equal(restarted.nextPageToken, null);
});

test("analysis catch-up selects missing or outdated analyses regardless of text changes", () => {
  const selected = selectAnalysisCatchUp(demoPosts, demoAnalyses, "heuristic-v1");
  assert.deepEqual(
    selected.map((post) => post.id),
    ["post-root-1", "post-reply", "post-quote"],
  );
  assert.deepEqual(
    selectAnalysisCatchUp(demoPosts, demoAnalyses, "heuristic-v2").map((post) => post.id),
    demoPosts.map((post) => post.id),
  );
});
