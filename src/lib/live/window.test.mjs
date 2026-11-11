import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";

const root = process.cwd();
const output = path.join(root, ".test-build", `live-window-${randomUUID()}`);
mkdirSync(output, { recursive: true });
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
  "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", output,
  "src/lib/live/window.ts", "src/lib/platforms/x/adapter.ts"], { stdio: "inherit" });
const require = createRequire(import.meta.url);
const { collectionRefreshFrom, planLiveCollectionWindow } = require(path.join(output, "lib/live/window.js"));
const { createNormalizedXAdapter } = require(path.join(output, "lib/platforms/x/adapter.js"));

const now = "2026-11-11T00:00:00.000Z";
const hour = 3_600_000;
const overlapMs = 1_800_000;
const frozen = new Date(Date.parse(now) - 24 * hour).toISOString();
const week = new Date(Date.parse(now) - 168 * hour).toISOString();
const searchFloor = new Date(Date.parse(now) - 7 * 24 * hour + 5 * 60 * 1000).toISOString();
const snowflakeEpochMs = 1288834974657n;
function snowflakeAt(iso) {
  return ((BigInt(Date.parse(iso)) - snowflakeEpochMs) << 22n).toString();
}
const recentHighWater = snowflakeAt("2026-11-10T12:00:00.000Z");

function mentionsCheckpoint(queryStartTime = frozen) {
  return {
    cursorKind: "snowflake",
    completedThrough: { kind: "snowflake", value: "9000" },
    status: "truncated",
    reason: "page_or_request_cap",
    updatedAt: "2026-11-10T00:00:00.000Z",
    openWindow: {
      windowId: "old-window", recoveryGeneration: 0,
      lowerBound: { kind: "snowflake", value: "9000" }, pageToken: "frozen-24h-token",
      candidateHighWater: { kind: "snowflake", value: "9000" }, pagesCommitted: 1,
      automaticRescanCount: 0, queryStartTime,
    },
  };
}

test("refresh instant is the later of now-minus-lookback and initialReplyFrom", () => {
  assert.equal(collectionRefreshFrom(Date.parse(now), 24 * hour, "2026-01-01T00:00:00.000Z"),
    new Date(Date.parse(now) - 24 * hour).toISOString());
  assert.equal(collectionRefreshFrom(Date.parse(now), 168 * hour, "2026-11-10T00:00:00.000Z"),
    "2026-11-10T00:00:00.000Z");
});

test("openStreamWindow resume keeps a truncated mentions token, so a longer lookback must replace the window", () => {
  const { openStreamWindow } = require(path.join(output, "lib/collection/streams.js"));
  const checkpoint = mentionsCheckpoint();
  const resumed = openStreamWindow(checkpoint, { kind: "snowflake", value: null }, now, overlapMs, true);
  assert.equal(resumed, checkpoint);
  assert.equal(resumed.openWindow.pageToken, "frozen-24h-token");
  assert.equal(resumed.openWindow.queryStartTime, frozen);
});

test("7-day lookback opens a new mentions window and can admit posts older than the frozen 24h cutoff", async () => {
  const planned = planLiveCollectionWindow({
    checkpoint: mentionsCheckpoint(), stream: "mentions", now, overlapMs, refreshFrom: week, windowId: "backfill-window",
  });
  assert.notEqual(planned, "invalid_checkpoint");
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.status, "in_progress");
  assert.equal(planned.checkpoint.openWindow.windowId, "backfill-window");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, week);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: null });
  assert.equal(planned.checkpoint.completedThrough.value, "9000");
  assert.ok(Date.parse(planned.checkpoint.openWindow.queryStartTime) < Date.parse(frozen));

  const calls = [];
  const adapter = createNormalizedXAdapter({
    async request(request) {
      calls.push(request);
      return { ok: true, value: { httpStatus: 200, retryAfterHeader: null, body: {
        data: [
          { id: "4000", text: "Synthetic older mention", author_id: "600", created_at: "2026-11-08T00:00:00.000Z", conversation_id: "4000" },
          { id: "3000", text: "Synthetic beyond lookback", author_id: "600", created_at: "2026-11-03T00:00:00.000Z", conversation_id: "3000" },
        ],
        includes: { users: [{ id: "600", username: "synthetic_other", name: "Synthetic other" }] },
        meta: { result_count: 2 },
      } } };
    },
  }, { clock: { now: () => Date.parse(now) }, frozenTargets: [], rootRelations: () => ["mention"] });
  const page = await adapter.fetchPage({
    targetExternalId: "500", stream: "mentions", rootExternalId: null, conversationId: null,
    lowerBound: planned.checkpoint.openWindow.lowerBound, pageToken: planned.checkpoint.openWindow.pageToken,
    requestedPageSize: 10, startTime: planned.checkpoint.openWindow.queryStartTime,
  }, { jobId: "job", epoch: "1", lane: "discovery", deadline: "2026-11-11T00:01:00.000Z", signal: new AbortController().signal });
  assert.equal(page.ok, true, JSON.stringify(page));
  assert.equal(calls[0].query.pagination_token, undefined);
  assert.equal(calls[0].query.since_id, undefined);
  assert.equal(calls[0].query.start_time, week);
  assert.deepEqual(page.value.posts.map(post => post.externalId), ["4000"]);
});

test("24h lookback resumes a truncated mentions window without moving its token or since_id", () => {
  const refreshFrom = new Date(Date.parse(now) - 23 * hour).toISOString();
  const planned = planLiveCollectionWindow({
    checkpoint: mentionsCheckpoint(), stream: "mentions", now, overlapMs, refreshFrom, windowId: "unused",
  });
  assert.equal(planned.resumed, true);
  assert.equal(planned.checkpoint.openWindow.windowId, "old-window");
  assert.equal(planned.checkpoint.openWindow.pageToken, "frozen-24h-token");
  assert.equal(planned.checkpoint.openWindow.queryStartTime, frozen);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: "9000" });
  assert.equal(planned.checkpoint.completedThrough.value, "9000");
});

test("a longer replies lookback replaces the time lower bound instead of keeping completedThrough", () => {
  const checkpoint = {
    cursorKind: "time",
    completedThrough: { kind: "time", value: "2026-11-10T12:00:00.000Z" },
    status: "truncated", reason: "page_or_request_cap", updatedAt: now,
    openWindow: {
      windowId: "reply-window", recoveryGeneration: 1,
      lowerBound: { kind: "time", value: frozen }, pageToken: "reply-token",
      candidateHighWater: { kind: "time", value: "2026-11-10T12:00:00.000Z" }, pagesCommitted: 2,
      automaticRescanCount: 0, queryStartTime: frozen,
    },
  };
  const planned = planLiveCollectionWindow({
    checkpoint, stream: "replies:100", now, overlapMs, refreshFrom: week, windowId: "reply-new",
  });
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.openWindow.windowId, "reply-new");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, searchFloor);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "time", value: searchFloor });
  assert.equal(planned.checkpoint.completedThrough.value, "2026-11-10T12:00:00.000Z");
});

test("a longer quote window keeps a local start and does not reuse the quote page token", async () => {
  const checkpoint = {
    ...mentionsCheckpoint(),
    openWindow: { ...mentionsCheckpoint().openWindow, windowId: "quote-window", pageToken: "quote-token" },
  };
  const planned = planLiveCollectionWindow({
    checkpoint, stream: "quotes:100", now, overlapMs, refreshFrom: week, windowId: "quote-new",
  });
  assert.equal(planned.checkpoint.openWindow.windowId, "quote-new");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, week);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: null });
  const calls = [];
  const adapter = createNormalizedXAdapter({
    async request(request) {
      calls.push(request);
      return { ok: true, value: { httpStatus: 200, retryAfterHeader: null, body: {
        data: [{
          id: "4500", text: "Synthetic older quote", author_id: "2", conversation_id: "4500",
          created_at: "2026-11-08T00:00:00.000Z", referenced_tweets: [{ type: "quoted", id: "100" }],
        }],
        includes: { users: [{ id: "2", username: "fixture_other", name: "Fixture Other" }] },
        meta: { result_count: 1 },
      } } };
    },
  }, { clock: { now: () => Date.parse(now) }, rootRelations: () => ["authored"] });
  const page = await adapter.fetchPage({
    targetExternalId: "500", stream: "quotes:100", rootExternalId: "100", conversationId: null,
    lowerBound: planned.checkpoint.openWindow.lowerBound, pageToken: planned.checkpoint.openWindow.pageToken,
    requestedPageSize: 10, startTime: planned.checkpoint.openWindow.queryStartTime,
  }, { jobId: "job", epoch: "1", lane: "discovery", deadline: "2026-11-11T00:01:00.000Z", signal: new AbortController().signal });
  assert.equal(page.ok, true, JSON.stringify(page));
  assert.equal("start_time" in calls[0].query, false);
  assert.equal("end_time" in calls[0].query, false);
  assert.equal(calls[0].query.pagination_token, undefined);
  assert.equal(calls[0].query.since_id, undefined);
  assert.deepEqual(page.value.posts.map(post => post.externalId), ["4500"]);
});

test("an open window without queryStartTime is rejected and not rewritten", () => {
  const checkpoint = mentionsCheckpoint();
  delete checkpoint.openWindow.queryStartTime;
  assert.equal(planLiveCollectionWindow({
    checkpoint, stream: "mentions", now, overlapMs, refreshFrom: week, windowId: "unused",
  }), "invalid_checkpoint");
});

test("recovery keeps the same window when the lookback is not earlier", () => {
  const checkpoint = mentionsCheckpoint();
  checkpoint.status = "recovery_required";
  checkpoint.reason = "recovery_required";
  checkpoint.openWindow.pageToken = "expired-token";
  const planned = planLiveCollectionWindow({
    checkpoint, stream: "mentions", now, overlapMs,
    refreshFrom: new Date(Date.parse(frozen) + hour).toISOString(), windowId: "unused",
  });
  assert.equal(planned.resumed, true);
  assert.equal(planned.checkpoint.openWindow.windowId, "old-window");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, frozen);
  assert.equal(planned.checkpoint.openWindow.recoveryGeneration, 1);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: "9000" });
});

test("a longer lookback replaces a recovery_required window instead of reusing its filter", () => {
  const checkpoint = mentionsCheckpoint();
  checkpoint.status = "recovery_required";
  checkpoint.openWindow.pageToken = "expired-token";
  const planned = planLiveCollectionWindow({
    checkpoint, stream: "mentions", now, overlapMs, refreshFrom: week, windowId: "recovered-backfill",
  });
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.openWindow.windowId, "recovered-backfill");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, week);
  assert.equal(planned.checkpoint.openWindow.recoveryGeneration, 0);
});

test("a finished high water already older than the lookback stays incremental", () => {
  const planned = planLiveCollectionWindow({
    checkpoint: {
      cursorKind: "snowflake", completedThrough: { kind: "snowflake", value: "9000" },
      openWindow: null, status: "complete", reason: null, updatedAt: now,
    },
    stream: "mentions", now, overlapMs, refreshFrom: week, windowId: "next-incremental",
  });
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.openWindow.windowId, "next-incremental");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, week);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: "9000" });
});

function finishedSnowflake(stream, highWater) {
  return planLiveCollectionWindow({
    checkpoint: {
      cursorKind: "snowflake", completedThrough: { kind: "snowflake", value: highWater },
      openWindow: null, status: "complete", reason: null, updatedAt: now,
    },
    stream, now, overlapMs, refreshFrom: week, windowId: `${stream}-backfill`,
  });
}

test("7-day lookback rewinds a finished authored_timeline instead of keeping since_id", () => {
  const planned = finishedSnowflake("authored_timeline", recentHighWater);
  assert.notEqual(planned, "invalid_checkpoint");
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.status, "in_progress");
  assert.equal(planned.checkpoint.openWindow.windowId, "authored_timeline-backfill");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, week);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: null });
  assert.equal(planned.checkpoint.completedThrough.value, recentHighWater);
  assert.ok(Date.parse(planned.checkpoint.openWindow.queryStartTime) < Date.parse(frozen));
});

test("7-day lookback rewinds a finished mentions stream the same way", () => {
  const planned = finishedSnowflake("mentions", recentHighWater);
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.openWindow.windowId, "mentions-backfill");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, week);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: null });
  assert.equal(planned.checkpoint.completedThrough.value, recentHighWater);
});

test("a finished authored_timeline with no high water still requests the longer start and omits since_id", () => {
  const planned = finishedSnowflake("authored_timeline", null);
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, week);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: null });
  assert.equal(planned.checkpoint.completedThrough.value, null);
});

test("a 24-hour refresh of a finished timeline stays incremental at since_id", () => {
  const planned = planLiveCollectionWindow({
    checkpoint: {
      cursorKind: "snowflake", completedThrough: { kind: "snowflake", value: recentHighWater },
      openWindow: null, status: "complete", reason: null, updatedAt: now,
    },
    stream: "authored_timeline", now, overlapMs, refreshFrom: frozen, windowId: "day-next",
  });
  assert.equal(planned.checkpoint.openWindow.windowId, "day-next");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, frozen);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "snowflake", value: recentHighWater });
});

test("7-day lookback rewinds a finished replies stream to the earlier time bound", () => {
  const planned = planLiveCollectionWindow({
    checkpoint: {
      cursorKind: "time", completedThrough: { kind: "time", value: "2026-11-10T12:00:00.000Z" },
      openWindow: null, status: "complete", reason: null, updatedAt: now,
    },
    stream: "replies:100", now, overlapMs, refreshFrom: week, windowId: "replies-backfill",
  });
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.openWindow.windowId, "replies-backfill");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, searchFloor);
  assert.deepEqual(planned.checkpoint.openWindow.lowerBound, { kind: "time", value: searchFloor });
  assert.equal(planned.checkpoint.completedThrough.value, "2026-11-10T12:00:00.000Z");
});

test("a new replies window is clamped to the recent-search floor", () => {
  const planned = planLiveCollectionWindow({
    checkpoint: null, stream: "replies:100", now, overlapMs, refreshFrom: week, windowId: "reply-first",
  });
  assert.equal(planned.checkpoint.cursorKind, "time");
  assert.equal(planned.checkpoint.openWindow.queryStartTime, searchFloor);
  assert.equal(planned.checkpoint.openWindow.lowerBound.value, searchFloor);
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
});

test("an in-progress replies window older than the recent-search floor drops its page token", () => {
  const planned = planLiveCollectionWindow({
    checkpoint: {
      cursorKind: "time",
      completedThrough: { kind: "time", value: "2026-11-10T12:00:00.000Z" },
      status: "in_progress", reason: null, updatedAt: now,
      openWindow: {
        windowId: "stale-replies", recoveryGeneration: 0,
        lowerBound: { kind: "time", value: week }, pageToken: "stale-page",
        candidateHighWater: { kind: "time", value: "2026-11-10T12:00:00.000Z" }, pagesCommitted: 1,
        automaticRescanCount: 0, queryStartTime: week,
      },
    },
    stream: "replies:100", now, overlapMs, refreshFrom: week, windowId: "replies-rewound",
  });
  assert.equal(planned.resumed, false);
  assert.equal(planned.checkpoint.openWindow.windowId, "replies-rewound");
  assert.equal(planned.checkpoint.openWindow.pageToken, null);
  assert.equal(planned.checkpoint.openWindow.queryStartTime, searchFloor);
  assert.equal(planned.checkpoint.openWindow.lowerBound.value, searchFloor);
});
