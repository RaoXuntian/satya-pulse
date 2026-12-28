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

describe("SQLite storage, cost-optimized X API v2 + oEmbed sync, and sql.js WASM parity", () => {
  it("disables paid author expansions by default, enriches via free oEmbed, includes Satya reposts, and catches 15d re-viral posts", async () => {
    const buildRoot = path.resolve(process.cwd(), ".test-build");
    mkdirSync(buildRoot, { recursive: true });
    const tmpDir = mkdtempSync(path.join(buildRoot, "satya-sqlite-daily-"));
    const dbFile = path.join(tmpDir, "satya.sqlite");
    const calls: string[] = [];

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const tenDaysAgoIso = new Date(nowMs - 10 * 86_400_000).toISOString();

    const oldViralRootId = "2130000000000000100";
    const rootTweetId = "2135897554567184725";
    const satyaRepostId = "2135897554567184750";
    const communityRtId = "2135897554567184760";
    const replyTweetId = "2135897554567184900";
    const quoteTweetId = "2135897554567184950";
    const oldViralQuoteId = "2135897554567184960";
    const mentionTweetId = "2135897554567184999";

    let oldRootQuoteCount = 1;
    let runPhase: "initial" | "daily-reviral" = "initial";

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = new URL(String(input));

      // Free official oEmbed endpoint ($0.00)
      if (url.hostname === "publish.twitter.com" && url.pathname === "/oembed") {
        const targetUrl = url.searchParams.get("url") ?? "";
        const idMatch = /\/status\/(\d+)/.exec(targetUrl);
        const tweetId = idMatch?.[1] ?? "";
        const authors: Record<string, { author_name: string; author_url: string }> = {
          [replyTweetId]: { author_name: "Chen Cloud", author_url: "https://x.com/cloud_chen" },
          [quoteTweetId]: { author_name: "Sara CTO", author_url: "https://x.com/cto_sara" },
          [oldViralQuoteId]: { author_name: "Dave Analyst", author_url: "https://x.com/dave_tech" },
          [mentionTweetId]: { author_name: "Ada Dev", author_url: "https://x.com/dev_ada" },
        };
        const hit = authors[tweetId];
        if (!hit) return new Response("Not Found", { status: 404 });
        return Response.json(hit);
      }

      calls.push(`${url.pathname}?${url.searchParams.toString()}`);

      // Verify paid expansions=author_id is NOT sent on any X API v2 request!
      assert.equal(
        url.searchParams.has("expansions"),
        false,
        `Unexpected paid expansions on ${url.pathname}`,
      );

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
        // Satya's reposts MUST be included (exclude=retweets must NOT be sent)
        assert.equal(url.searchParams.has("exclude"), false);
        if (runPhase === "daily-reviral") {
          return Response.json({ meta: { result_count: 0 } });
        }
        return Response.json({
          data: [
            {
              id: satyaRepostId,
              author_id: "20571756",
              text: "RT @Azure: Major milestone for global cloud resilience!",
              created_at: nowIso,
              conversation_id: satyaRepostId,
              referenced_tweets: [{ type: "retweeted", id: "2135000000000000001" }],
              public_metrics: { like_count: 0, retweet_count: 420, reply_count: 0, quote_count: 0 },
            },
            {
              id: rootTweetId,
              author_id: "20571756",
              text: "Excited about the next wave of Azure AI and GitHub Copilot agents!",
              created_at: nowIso,
              conversation_id: rootTweetId,
              public_metrics: { like_count: 5000, retweet_count: 700, reply_count: 2, quote_count: 1 },
            },
            {
              id: oldViralRootId,
              author_id: "20571756",
              text: "AI safety and cybersecurity require industry-wide collaboration.",
              created_at: tenDaysAgoIso,
              conversation_id: oldViralRootId,
              public_metrics: { like_count: 1200, retweet_count: 200, reply_count: 10, quote_count: oldRootQuoteCount },
            },
          ],
          meta: { result_count: 3, newest_id: satyaRepostId, oldest_id: oldViralRootId },
        });
      }

      if (url.pathname === "/2/users/20571756/mentions") {
        if (runPhase === "daily-reviral") {
          return Response.json({ meta: { result_count: 0 } });
        }
        return Response.json({
          data: [
            {
              id: communityRtId,
              author_id: "9099",
              text: "RT @satyanadella: AI safety matters",
              created_at: nowIso,
              conversation_id: communityRtId,
              referenced_tweets: [{ type: "retweeted", id: oldViralRootId }],
              public_metrics: { like_count: 0, retweet_count: 50, reply_count: 0, quote_count: 0 },
            },
            {
              id: mentionTweetId,
              author_id: "9001",
              text: "@satyanadella Great momentum on Copilot and VS Code!",
              created_at: nowIso,
              conversation_id: mentionTweetId,
              public_metrics: { like_count: 42, retweet_count: 3, reply_count: 0, quote_count: 0 },
            },
          ],
          meta: { result_count: 2, newest_id: mentionTweetId },
        });
      }

      if (url.pathname === "/2/tweets/search/recent") {
        assert.ok(!(url.searchParams.has("since_id") && url.searchParams.has("start_time")));
        return Response.json({
          data: [
            {
              id: replyTweetId,
              author_id: "9002",
              text: "@satyanadella Totally agree, Azure deployment is super smooth now.",
              created_at: nowIso,
              conversation_id: rootTweetId,
              referenced_tweets: [{ type: "replied_to", id: rootTweetId }],
              public_metrics: { like_count: 15, retweet_count: 1, reply_count: 0, quote_count: 0 },
            },
          ],
          meta: { result_count: 1, newest_id: replyTweetId },
        });
      }

      if (url.pathname === `/2/tweets/${rootTweetId}/quote_tweets`) {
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
          meta: { result_count: 1, newest_id: quoteTweetId },
        });
      }

      if (url.pathname === `/2/tweets/${oldViralRootId}/quote_tweets`) {
        if (runPhase === "initial") {
          return Response.json({ meta: { result_count: 0 } });
        }
        return Response.json({
          data: [
            {
              id: oldViralQuoteId,
              author_id: "9005",
              text: "This 10-day-old Satya post on cybersecurity is suddenly going viral!",
              created_at: nowIso,
              conversation_id: oldViralQuoteId,
              referenced_tweets: [{ type: "quoted", id: oldViralRootId }],
              public_metrics: { like_count: 540, retweet_count: 95, reply_count: 22, quote_count: 0 },
            },
          ],
          meta: { result_count: 1, newest_id: oldViralQuoteId },
        });
      }

      if (url.pathname === "/2/tweets") {
        return Response.json({
          data: [
            {
              id: rootTweetId,
              author_id: "20571756",
              text: "Excited about the next wave of Azure AI and GitHub Copilot agents!",
              created_at: nowIso,
              conversation_id: rootTweetId,
              // Only +1 reply, below daily minReplyDelta (5) -> replies MUST be skipped on Run 2!
              public_metrics: { like_count: 5200, retweet_count: 720, reply_count: 3, quote_count: 1 },
            },
            {
              id: oldViralRootId,
              author_id: "20571756",
              text: "AI safety and cybersecurity require industry-wide collaboration.",
              created_at: tenDaysAgoIso,
              conversation_id: oldViralRootId,
              // Unchanged during initial run; spikes on daily-reviral run (+800 likes, +15 quotes!)
              public_metrics: runPhase === "initial"
                ? { like_count: 1200, retweet_count: 200, reply_count: 10, quote_count: oldRootQuoteCount }
                : { like_count: 2000, retweet_count: 310, reply_count: 35, quote_count: oldRootQuoteCount },
            },
          ],
        });
      }

      throw new Error(`Unexpected mock URL: ${url.toString()}`);
    };

    let storeClosed = false;
    const store = new LocalSqliteStore(dbFile);
    try {
      // Run 1: Daily economy preset initial backfill
      const client1 = new XApiClient({ bearerToken: "test-token", fetchImpl: mockFetch });
      const run1 = await syncSatyaToSqlite(store, client1, {
        preset: "daily",
        maxUsd: 0.5,
        log: () => {},
      });
      assert.equal(run1.status, "succeeded");
      assert.equal(run1.preset, "daily");
      assert.equal(run1.oembedResolved, 3); // reply, quote, mention enriched at $0.00
      assert.equal(client1.stats.userResourcesRead.size, 1); // Only @satyanadella profile itself!
      assert.ok(run1.estimatedUsd < 0.1, `Expected daily cost < $0.10, got $${run1.estimatedUsd}`);

      // Verify free oEmbed populated author handles & names in SQLite
      const ada = store.queryOne<{ username: string; name: string }>(
        "SELECT username, name FROM users WHERE id = '9001'",
      );
      assert.deepEqual(ada, { username: "dev_ada", name: "Ada Dev" });

      // Verify Satya's repost IS included in Overview/Feed, while community RT is excluded
      const overview1 = getOverviewStats(store);
      assert.equal(overview1.authoredCount, 3); // rootTweetId + oldViralRootId + satyaRepostId
      const authoredFeed = getFeedPage(store, { role: "authored" }, 1, 20);
      assert.ok(authoredFeed.posts.some((p) => p.id === satyaRepostId && p.isRepost));
      const allFeed = getFeedPage(store, { role: "all" }, 1, 20);
      assert.equal(allFeed.posts.some((p) => p.id === communityRtId), false);

      // Run 2: 10-day-old post goes viral (+15 quotes, +800 likes)
      runPhase = "daily-reviral";
      oldRootQuoteCount = 16;
      calls.length = 0;
      const client2 = new XApiClient({ bearerToken: "test-token", fetchImpl: mockFetch });
      const run2 = await syncSatyaToSqlite(store, client2, {
        preset: "daily",
        refreshWindowDays: 15,
        maxUsd: 0.5,
        log: () => {},
      });
      assert.equal(run2.status, "succeeded");
      // Cached @satyanadella profile MUST be reused (skip /2/users/by/username)
      assert.equal(calls.some((c) => c.startsWith("/2/users/by/username")), false);
      // Replies for rootTweetId MUST be skipped (delta +1 < 5) and oldViralRootId is > 7d old
      assert.equal(calls.some((c) => c.startsWith("/2/tweets/search/recent")), false);
      // Quotes for 10-day-old viral root MUST be fetched!
      assert.equal(calls.some((c) => c.includes(`/2/tweets/${oldViralRootId}/quote_tweets`)), true);
      // Quotes for unchanged rootTweetId MUST be skipped!
      assert.equal(calls.some((c) => c.includes(`/2/tweets/${rootTweetId}/quote_tweets`)), false);
      // Trending roots must report oldViralRootId jump
      const viralTrend = run2.trendingRoots.find((r) => r.id === oldViralRootId);
      assert.ok(viralTrend);
      assert.equal(viralTrend.likeDelta, 800);
      assert.equal(viralTrend.quoteDelta, 15);
      // New viral quote author resolved via free oEmbed!
      assert.equal(run2.oembedResolved, 1);

      const nodeOverview = getOverviewStats(store);
      const nodeFeed = getFeedPage(store, { role: "all" }, 1, 20);
      const nodeSummary = getDatabaseSummary(store);
      store.close();
      storeClosed = true;

      // Verify sql.js WebAssembly reads the exact same SQLite file identically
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
      const wasmDetail = getPostDetail(wasmExecutor, oldViralRootId);
      wasmDb.close();

      assert.equal(wasmOverview.totalPosts, nodeOverview.totalPosts);
      assert.equal(wasmOverview.authoredCount, 3);
      assert.deepEqual(wasmOverview.feedbackSentiment, nodeOverview.feedbackSentiment);
      assert.equal(wasmFeed.totalCount, nodeFeed.totalCount);
      assert.equal(wasmSummary.counts.authoredPosts, 3);
      assert.equal(wasmSummary.recentRuns.length, 2);
      assert.ok(wasmDetail);
      assert.equal(wasmDetail.quotes.length, 1);
      assert.equal(wasmDetail.quotes[0].authorUsername, "dave_tech");
    } finally {
      if (!storeClosed) store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("stops optional paid streams gracefully when maxUsd budget ceiling is reached", async () => {
    const buildRoot = path.resolve(process.cwd(), ".test-build");
    mkdirSync(buildRoot, { recursive: true });
    const tmpDir = mkdtempSync(path.join(buildRoot, "satya-sqlite-budget-"));
    const dbFile = path.join(tmpDir, "satya.sqlite");
    const calls: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "publish.twitter.com") {
        return new Response("Not Found", { status: 404 });
      }
      calls.push(url.pathname);
      if (url.pathname === "/2/users/by/username/satyanadella") {
        return Response.json({
          data: { id: "20571756", username: "satyanadella", name: "Satya Nadella" },
        });
      }
      if (url.pathname === "/2/users/20571756/tweets") {
        const posts = Array.from({ length: 10 }, (_, idx) => ({
          id: String(2135897554567180000n + BigInt(idx)),
          author_id: "20571756",
          text: `Update #${idx}`,
          created_at: new Date().toISOString(),
          conversation_id: String(2135897554567180000n + BigInt(idx)),
          public_metrics: { like_count: 10, retweet_count: 1, reply_count: 10, quote_count: 5 },
        }));
        return Response.json({ data: posts, meta: { result_count: posts.length } });
      }
      throw new Error(`Optional stream should have been stopped by maxUsd: ${url.pathname}`);
    };

    const store = new LocalSqliteStore(dbFile);
    try {
      const client = new XApiClient({ bearerToken: "test-token", fetchImpl: mockFetch });
      // Profile ($0.01) + 10 timeline posts ($0.05) = $0.06 >= maxUsd ($0.05)
      const outcome = await syncSatyaToSqlite(store, client, {
        preset: "daily",
        maxUsd: 0.05,
        maxOembedAuthors: 0,
        log: () => {},
      });
      assert.equal(outcome.budgetStopped, true);
      assert.equal(outcome.status, "partial");
      assert.equal(calls.includes("/2/users/20571756/mentions"), false);
      assert.equal(calls.includes("/2/tweets/search/recent"), false);
    } finally {
      store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
