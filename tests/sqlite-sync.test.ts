import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import initSqlJs from "sql.js";
import { LocalSqliteStore } from "../src/lib/sqlite/node-db.ts";
import {
  getDatabaseSummary,
  getFeedPage,
  getOverviewStats,
  getPostDetail,
} from "../src/lib/sqlite/queries.ts";
import type { SqlExecutor, SqlScalar } from "../src/lib/sqlite/schema.ts";
import { XApiClient } from "../src/lib/x/client.ts";
import { syncSatyaToSqlite } from "../src/lib/x/sync.ts";

describe("SQLite storage, X API v2 sync engine, and sql.js WASM parity", () => {
  it("syncs timeline, mentions, replies, quotes, and missing parents, and skips unchanged counts on incremental run", async () => {
    const buildRoot = path.resolve(process.cwd(), ".test-build");
    mkdirSync(buildRoot, { recursive: true });
    const tmpDir = mkdtempSync(path.join(buildRoot, "satya-sqlite-test-"));
    const dbFile = path.join(tmpDir, "satya.sqlite");
    const calls: string[] = [];

    const nowIso = new Date().toISOString();
    const rootTweetId = "2135897554567184725";
    const missingParentId = "2135897554567184800";
    const nestedReplyId = "2135897554567184900";
    const quoteTweetId = "2135897554567184950";
    const mentionTweetId = "2135897554567184999";

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      calls.push(`${url.pathname}?${url.searchParams.toString()}`);

      if (url.pathname === "/2/users/by/username/satyanadella") {
        return Response.json({
          data: {
            id: "20571756",
            username: "satyanadella",
            name: "Satya Nadella",
            verified_type: "blue",
            public_metrics: { followers_count: 9_500_000, following_count: 320, tweet_count: 2460 },
          },
        });
      }

      if (url.pathname === "/2/users/20571756/tweets") {
        if (url.searchParams.get("since_id") === rootTweetId) {
          // Empty X API v2 page omits `data` completely!
          return Response.json({ meta: { result_count: 0 } });
        }
        return Response.json({
          data: [
            {
              id: rootTweetId,
              author_id: "20571756",
              text: "Excited about the next wave of Azure AI and GitHub Copilot agents!",
              created_at: nowIso,
              conversation_id: rootTweetId,
              edit_history_tweet_ids: [rootTweetId],
              public_metrics: { like_count: 5000, retweet_count: 700, reply_count: 2, quote_count: 1 },
            },
          ],
          includes: { users: [{ id: "20571756", username: "satyanadella", name: "Satya Nadella" }] },
          meta: { result_count: 1, newest_id: rootTweetId, oldest_id: rootTweetId },
        });
      }

      if (url.pathname === "/2/users/20571756/mentions") {
        if (url.searchParams.get("since_id") === mentionTweetId) {
          return Response.json({ meta: { result_count: 0 } });
        }
        return Response.json({
          data: [
            {
              id: mentionTweetId,
              author_id: "9001",
              text: "@satyanadella Great momentum on Copilot and VS Code!",
              created_at: nowIso,
              conversation_id: mentionTweetId,
              public_metrics: { like_count: 42, retweet_count: 3, reply_count: 0, quote_count: 0 },
            },
          ],
          includes: { users: [{ id: "9001", username: "dev_ada", name: "Ada Dev" }] },
          meta: { result_count: 1, newest_id: mentionTweetId },
        });
      }

      if (url.pathname === "/2/tweets/search/recent") {
        // Verify since_id and start_time are NEVER sent simultaneously
        assert.ok(!(url.searchParams.has("since_id") && url.searchParams.has("start_time")));
        return Response.json({
          data: [
            {
              id: nestedReplyId,
              author_id: "9002",
              text: "@dev_bob Totally agree, Azure deployment is super smooth now.",
              created_at: nowIso,
              conversation_id: rootTweetId,
              referenced_tweets: [{ type: "replied_to", id: missingParentId }],
              public_metrics: { like_count: 15, retweet_count: 1, reply_count: 0, quote_count: 0 },
            },
          ],
          includes: { users: [{ id: "9002", username: "cloud_chen", name: "Chen Cloud" }] },
          meta: { result_count: 1, newest_id: nestedReplyId },
        });
      }

      if (url.pathname === `/2/tweets/${rootTweetId}/quote_tweets`) {
        // Verify quote_tweets never sends start_time / since_id
        assert.equal(url.searchParams.has("start_time"), false);
        assert.equal(url.searchParams.has("since_id"), false);
        return Response.json({
          data: [
            {
              id: quoteTweetId,
              author_id: "9003",
              text: "Big news for enterprise developers, though pricing is still expensive.",
              created_at: nowIso,
              conversation_id: quoteTweetId,
              referenced_tweets: [{ type: "quoted", id: rootTweetId }],
              public_metrics: { like_count: 88, retweet_count: 12, reply_count: 4, quote_count: 0 },
            },
          ],
          includes: { users: [{ id: "9003", username: "cto_sara", name: "Sara CTO" }] },
          meta: { result_count: 1, newest_id: quoteTweetId },
        });
      }

      if (url.pathname === "/2/tweets") {
        const requestedIds = (url.searchParams.get("ids") ?? "").split(",");
        const data = [];
        const users = [];
        if (requestedIds.includes(missingParentId)) {
          data.push({
            id: missingParentId,
            author_id: "9004",
            text: "@satyanadella Love the new Azure Foundry release!",
            created_at: nowIso,
            conversation_id: rootTweetId,
            referenced_tweets: [{ type: "replied_to", id: rootTweetId }],
            public_metrics: { like_count: 30, retweet_count: 2, reply_count: 1, quote_count: 0 },
          });
          users.push({ id: "9004", username: "dev_bob", name: "Bob Builder" });
        }
        if (requestedIds.includes(rootTweetId)) {
          // Incremental metrics refresh: reply_count (2) and quote_count (1) UNCHANGED!
          data.push({
            id: rootTweetId,
            author_id: "20571756",
            text: "Excited about the next wave of Azure AI and GitHub Copilot agents!",
            created_at: nowIso,
            conversation_id: rootTweetId,
            public_metrics: { like_count: 5200, retweet_count: 720, reply_count: 2, quote_count: 1 },
          });
          users.push({ id: "20571756", username: "satyanadella", name: "Satya Nadella" });
        }
        return Response.json({ data, includes: { users } });
      }

      throw new Error(`Unexpected mock URL: ${url.toString()}`);
    };

    let storeClosed = false;
    const store = new LocalSqliteStore(dbFile);
    try {
      // Run 1: Initial backfill
      const client1 = new XApiClient({ bearerToken: "test-token", fetchImpl: mockFetch });
      const run1 = await syncSatyaToSqlite(store, client1, { log: () => {} });
      assert.equal(run1.status, "succeeded");
      assert.equal(run1.httpRequests, 6);

      // Verify nested reply tree depth reconciliation after parent lookup!
      const detail = getPostDetail(store, rootTweetId);
      assert.ok(detail);
      assert.equal(detail.replies.length, 2);
      const depthByReply = new Map(detail.replies.map((r) => [r.id, r.replyDepth]));
      assert.equal(depthByReply.get(missingParentId), 1);
      assert.equal(depthByReply.get(nestedReplyId), 2);
      assert.equal(detail.quotes.length, 1);
      assert.equal(detail.quotes[0].id, quoteTweetId);

      // Run 2: Incremental sync when reply_count & quote_count did NOT increase
      calls.length = 0;
      const client2 = new XApiClient({ bearerToken: "test-token", fetchImpl: mockFetch });
      const run2 = await syncSatyaToSqlite(store, client2, { log: () => {} });
      assert.equal(run2.status, "succeeded");
      // Verify search/recent and quote_tweets were completely skipped!
      assert.equal(calls.some((c) => c.startsWith("/2/tweets/search/recent")), false);
      assert.equal(calls.some((c) => c.includes("/quote_tweets")), false);

      const nodeOverview = getOverviewStats(store);
      const nodeFeed = getFeedPage(store, { role: "all" }, 1, 20);
      const nodeSummary = getDatabaseSummary(store);
      store.close();
      storeClosed = true;

      // Verify sql.js WebAssembly reads the exact same SQLite file identically!
      const SQL = await initSqlJs();
      const bytes = readFileSync(dbFile);
      const wasmDb = new SQL.Database(bytes);
      const wasmExecutor: SqlExecutor = {
        queryAll<T extends Record<string, SqlScalar>>(sql: string, params: readonly SqlScalar[] = []): T[] {
          const stmt = wasmDb.prepare(sql);
          try {
            if (params.length) stmt.bind(params);
            const rows: T[] = [];
            while (stmt.step()) rows.push(stmt.getAsObject() as T);
            return rows;
          } finally {
            stmt.free();
          }
        },
        queryOne<T extends Record<string, SqlScalar>>(sql: string, params: readonly SqlScalar[] = []): T | null {
          return this.queryAll<T>(sql, params)[0] ?? null;
        },
      };

      const wasmOverview = getOverviewStats(wasmExecutor);
      const wasmFeed = getFeedPage(wasmExecutor, { role: "all" }, 1, 20);
      const wasmSummary = getDatabaseSummary(wasmExecutor);
      wasmDb.close();

      assert.equal(wasmOverview.totalPosts, nodeOverview.totalPosts);
      assert.equal(wasmOverview.authoredCount, 1);
      assert.equal(wasmOverview.feedbackCount, 4);
      assert.deepEqual(wasmOverview.feedbackSentiment, nodeOverview.feedbackSentiment);
      assert.equal(wasmFeed.totalCount, nodeFeed.totalCount);
      assert.equal(wasmSummary.recentRuns.length, 2);
    } finally {
      if (!storeClosed) store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
