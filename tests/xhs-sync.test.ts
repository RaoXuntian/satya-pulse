import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import initSqlJs from "sql.js";
import { mergeSecondaryDatabase } from "../src/lib/sqlite/browser-db.ts";
import { LocalSqliteStore } from "../src/lib/sqlite/node-db.ts";
import {
  getDatabaseSummary,
  getFeedPage,
  getOverviewStats,
  getPostDetail,
} from "../src/lib/sqlite/queries.ts";
import type { SqlExecutor, SqlScalar } from "../src/lib/sqlite/schema.ts";
import {
  inferTimestampFromXhsObjectId,
  parseXhsCount,
  parseXhsTimestamp,
  XhsMcpClient,
} from "../src/lib/xhs/client.ts";
import { DEFAULT_XHS_KEYWORDS, syncXhsToSqlite } from "../src/lib/xhs/sync.ts";

describe("Xiaohongshu dual-SQLite architecture, Option A xiaohongshu-mcp sync & WASM merge", () => {
  it("parses Xiaohongshu counts and timestamps accurately", () => {
    assert.equal(parseXhsCount("1.2万"), 12_000);
    assert.equal(parseXhsCount("3.5w"), 35_000);
    assert.equal(parseXhsCount("10万+"), 100_000);
    assert.equal(parseXhsCount("赞"), 0);
    assert.equal(parseXhsCount("收藏"), 0);
    assert.equal(parseXhsCount("评论"), 0);
    assert.equal(parseXhsCount("分享"), 0);
    assert.equal(parseXhsCount("1,234"), 1_234);

    const fixedNow = Date.parse("2026-12-29T08:00:00.000Z");
    assert.equal(parseXhsTimestamp(1766995200000, fixedNow), new Date(1766995200000).toISOString());
    assert.equal(parseXhsTimestamp(1766995200, fixedNow), new Date(1766995200 * 1000).toISOString());
    assert.equal(parseXhsTimestamp("刚刚", fixedNow), new Date(fixedNow).toISOString());
    assert.equal(parseXhsTimestamp("2小时前", fixedNow), new Date(fixedNow - 2 * 3_600_000).toISOString());
    assert.equal(parseXhsTimestamp("3天前", fixedNow), new Date(fixedNow - 3 * 86_400_000).toISOString());
    assert.equal(parseXhsTimestamp("2026-12-20", fixedNow), "2026-12-20T00:00:00.000Z");

    const fiveDaysAgoSec = Math.floor((fixedNow - 5 * 86_400_000) / 1000);
    const fiveDaysAgoId = `${fiveDaysAgoSec.toString(16).padStart(8, "0")}0000000000000001`;
    assert.equal(
      inferTimestampFromXhsObjectId(fiveDaysAgoId, fixedNow),
      new Date(fiveDaysAgoSec * 1000).toISOString(),
    );
    assert.equal(inferTimestampFromXhsObjectId("not-an-object-id", fixedNow), null);
    assert.deepEqual(DEFAULT_XHS_KEYWORDS, ["Microsoft", "Copilot", "Teams", "Outlook"]);
  });

  it("filters out notes older than --days 30 before calling detail endpoint", async () => {
    const buildRoot = path.resolve(process.cwd(), ".test-build");
    mkdirSync(buildRoot, { recursive: true });
    const tmpDir = mkdtempSync(path.join(buildRoot, "xhs-window-"));
    const xhsDbFile = path.join(tmpDir, "xhs.sqlite");
    const fixedNow = Date.parse("2026-12-29T12:00:00.000Z");
    const recentId = `${Math.floor((fixedNow - 5 * 86_400_000) / 1000).toString(16).padStart(8, "0")}0000000000000001`;
    const oldId = `${Math.floor((fixedNow - 90 * 86_400_000) / 1000).toString(16).padStart(8, "0")}0000000000000002`;
    const detailIds: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/login/status") {
        return Response.json({ success: true, data: { is_logged_in: true } });
      }
      if (url.pathname === "/api/v1/feeds/search") {
        return Response.json({
          success: true,
          data: [
            {
              id: recentId,
              xsec_token: "tok1=",
              noteCard: { displayTitle: "Copilot 近期实测", desc: "很好用", interactInfo: { likedCount: "10", commentCount: "0" } },
            },
            {
              id: oldId,
              xsec_token: "tok2=",
              noteCard: { displayTitle: "三个月前的旧帖", desc: "Teams 评测", interactInfo: { likedCount: "99", commentCount: "5" } },
            },
            {
              id: "82131011-a000-4d1d-9b3e-a0caf8786714#1798558830913",
              model_type: "hot_query",
              hot_query: { queries: [{ name: "Copilot 教程" }] },
            },
          ],
        });
      }
      if (url.pathname === "/api/v1/feeds/detail") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { feed_id: string };
        detailIds.push(body.feed_id);
        return Response.json({
          success: true,
          data: {
            feed_id: body.feed_id,
            data: {
              noteCard: { displayTitle: "Copilot 近期实测", desc: "很好用", interactInfo: { likedCount: "10", commentCount: "0" } },
              comments: { list: [] },
            },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url.toString()}`);
    };

    const store = new LocalSqliteStore(xhsDbFile);
    try {
      const client = new XhsMcpClient({ baseUrl: "http://127.0.0.1:18060", fetchImpl: mockFetch });
      const res = await syncXhsToSqlite(store, client, {
        keywords: ["Copilot"],
        days: 30,
        nowMs: fixedNow,
        delayMs: 0,
        jitterMs: 0,
        log: () => {},
      });
      assert.equal(res.notesSaved, 1);
      assert.ok(res.skippedOutOfWindow >= 1);
      assert.deepEqual(detailIds, [recentId]);
    } finally {
      store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("aborts cleanly without dirtying xhs.sqlite when xiaohongshu-mcp is unreachable or logged out", async () => {
    const buildRoot = path.resolve(process.cwd(), ".test-build");
    mkdirSync(buildRoot, { recursive: true });
    const tmpDir = mkdtempSync(path.join(buildRoot, "xhs-preflight-"));
    const xhsDbFile = path.join(tmpDir, "xhs.sqlite");
    const store = new LocalSqliteStore(xhsDbFile);

    try {
      const unreachableClient = new XhsMcpClient({
        baseUrl: "http://127.0.0.1:19999",
        fetchImpl: async () => {
          throw new TypeError("fetch failed");
        },
      });
      await assert.rejects(
        () => syncXhsToSqlite(store, unreachableClient, { delayMs: 0, log: () => {} }),
        /Cannot reach xiaohongshu-mcp at http:\/\/127\.0\.0\.1:19999/,
      );

      const loggedOutClient = new XhsMcpClient({
        baseUrl: "http://127.0.0.1:18060",
        fetchImpl: async () =>
          Response.json({ success: true, data: { is_logged_in: false } }),
      });
      await assert.rejects(
        () => syncXhsToSqlite(store, loggedOutClient, { delayMs: 0, log: () => {} }),
        /is not logged in/,
      );

      const summary = getDatabaseSummary(store);
      assert.equal(summary.counts.totalPosts, 0);
      assert.equal(summary.recentRuns.length, 0);
    } finally {
      store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("syncs Xiaohongshu into a dedicated xhs.sqlite with optional LLM summaries and merges cleanly with a v1-migrated satya.sqlite in WASM", async () => {
    const buildRoot = path.resolve(process.cwd(), ".test-build");
    mkdirSync(buildRoot, { recursive: true });
    const tmpDir = mkdtempSync(path.join(buildRoot, "xhs-dual-merge-"));
    const xDbFile = path.join(tmpDir, "satya.sqlite");
    const xhsDbFile = path.join(tmpDir, "xhs.sqlite");
    const tokenWithPadding = "ABCmq75qJ5JZlYMjGbzhA3EhY7qT73-jIoEHoUGCD9qjc=";
    const detailCalls: string[] = [];

    // 1. Create a genuine v1 satya.sqlite (new v2 columns will sit at the END via ALTER TABLE)
    const v1 = new DatabaseSync(xDbFile);
    v1.exec(`
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO app_meta (key, value) VALUES ('schema_version', '1');
      INSERT INTO app_meta (key, value) VALUES ('last_updated_at', '2026-12-20T12:05:00.000Z');
      CREATE TABLE users (
        id TEXT PRIMARY KEY, username TEXT, name TEXT, avatar_url TEXT,
        verified_type TEXT, followers_count INTEGER, following_count INTEGER,
        tweet_count INTEGER, updated_at TEXT NOT NULL
      );
      INSERT INTO users VALUES ('20571756', 'satyanadella', 'Satya Nadella', NULL, 'blue', 100, 10, 50, '2026-12-20T00:00:00.000Z');
      CREATE TABLE posts (
        id TEXT PRIMARY KEY, id_num INTEGER NOT NULL, author_id TEXT REFERENCES users(id),
        text TEXT, lang TEXT, created_at TEXT, created_day TEXT, conversation_id TEXT,
        availability TEXT NOT NULL DEFAULT 'available',
        is_target_authored INTEGER NOT NULL DEFAULT 0, is_mention INTEGER NOT NULL DEFAULT 0,
        is_reply INTEGER NOT NULL DEFAULT 0, is_quote INTEGER NOT NULL DEFAULT 0,
        is_repost INTEGER NOT NULL DEFAULT 0,
        reply_to_id TEXT, quoted_id TEXT, root_post_id TEXT, reply_depth INTEGER,
        discovered_via TEXT NOT NULL,
        like_count INTEGER, repost_count INTEGER, reply_count INTEGER,
        quote_count INTEGER, bookmark_count INTEGER, impression_count INTEGER,
        sentiment TEXT NOT NULL DEFAULT 'neutral', sentiment_score REAL,
        analysis_validity TEXT NOT NULL DEFAULT 'ok',
        themes_json TEXT NOT NULL DEFAULT '[]',
        analyzer_version TEXT NOT NULL DEFAULT 'heuristic-lexicon-2',
        references_json TEXT NOT NULL DEFAULT '[]',
        collected_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE sync_cursors (
        stream_key TEXT PRIMARY KEY, since_id TEXT, next_token TEXT,
        last_known_count INTEGER, last_synced_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'complete', error_detail TEXT
      );
      INSERT INTO sync_cursors VALUES ('timeline', '1900100000000000001', NULL, 1, '2026-12-20T12:05:00.000Z', 'complete', NULL);
      CREATE TABLE sync_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT NOT NULL,
        started_at TEXT NOT NULL, finished_at TEXT, http_requests INTEGER NOT NULL DEFAULT 0,
        posts_fetched INTEGER NOT NULL DEFAULT 0, posts_saved INTEGER NOT NULL DEFAULT 0,
        users_saved INTEGER NOT NULL DEFAULT 0, estimated_usd REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL, summary TEXT
      );
      INSERT INTO sync_runs (mode, started_at, finished_at, posts_fetched, posts_saved, users_saved, status, summary)
      VALUES ('daily', '2026-12-20T12:00:00.000Z', '2026-12-20T12:05:00.000Z', 1, 1, 1, 'succeeded', 'X sync');
      INSERT INTO posts (
        id, id_num, author_id, text, lang, created_at, created_day, conversation_id,
        is_target_authored, root_post_id, reply_depth, discovered_via, like_count,
        sentiment, sentiment_score, themes_json, analyzer_version, collected_at, updated_at
      ) VALUES (
        '1900100000000000001', 1900100000000000001, '20571756',
        'Microsoft Copilot and Teams are transforming workplace productivity.',
        'en', '2026-12-20T12:00:00.000Z', '2026-12-20', '1900100000000000001',
        1, '1900100000000000001', 0, 'timeline', 500,
        'positive', 0.5, '["ai/copilot"]', 'heuristic-lexicon-2',
        '2026-12-20T12:05:00.000Z', '2026-12-20T12:05:00.000Z'
      );
    `);
    v1.close();

    // Open xDbFile so LocalSqliteStore migrates v1 -> v2 (columns appended at end)
    const xStore = new LocalSqliteStore(xDbFile);
    assert.equal(getDatabaseSummary(xStore).schemaVersion, "2");
    xStore.close();

    // 2. Sync Xiaohongshu into a fresh v2 xhs.sqlite (columns in middle) via Option A MCP client
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/login/status") {
        return Response.json({
          success: true,
          data: { is_logged_in: true, user_id: "u_me", nickname: "Tester" },
        });
      }
      if (url.pathname === "/api/v1/feeds/search") {
        return Response.json({
          success: true,
          data: [
            {
              id: "6769abcd0000000001001",
              xsec_token: tokenWithPadding,
              noteCard: {
                displayTitle: "外企办公：Teams 自动纪要真香，但 Outlook 经常同步失败",
                desc: "Microsoft Copilot 提效明显，但是 Teams 有点卡顿 [哭惹R]",
                user: { userId: "u_101", nickname: "外企小陈" },
                interactInfo: {
                  likedCount: "1.2万",
                  collectedCount: "3.5k",
                  commentCount: "2",
                  sharedCount: "分享",
                },
                time: 1766900000000,
              },
            },
          ],
        });
      }
      if (url.pathname === "/api/v1/feeds/detail") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          feed_id: string;
          xsec_token: string;
        };
        assert.equal(body.xsec_token, tokenWithPadding);
        detailCalls.push(body.feed_id);
        return Response.json({
          success: true,
          data: {
            feed_id: body.feed_id,
            data: {
              noteCard: {
                displayTitle: "外企办公：Teams 自动纪要真香，但 Outlook 经常同步失败",
                desc: "Microsoft Copilot 提效明显，但是 Teams 有点卡顿 [哭惹R]",
                user: { userId: "u_101", nickname: "外企小陈" },
                interactInfo: {
                  likedCount: "1.2万",
                  collectedCount: "3500",
                  commentCount: "2",
                  sharedCount: "0",
                },
                time: 1766900000000,
              },
              comments: {
                list: [
                  {
                    id: "c_001",
                    content: "Teams 搜索功能真的反人类，经常搜不到！",
                    likeCount: "88",
                    createTime: 1766903600000,
                    userInfo: { userId: "u_102", nickname: "打工人A" },
                    subComments: [
                      {
                        id: "c_002",
                        content: "同感，Outlook 也老是闪退避雷 [抓狂R]",
                        likeCount: "赞",
                        createTime: 1766907200000,
                        userInfo: { userId: "u_103", nickname: "打工人B" },
                      },
                    ],
                  },
                ],
              },
            },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url.toString()}`);
    };

    const llmFetch: typeof globalThis.fetch = async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                results: [
                  {
                    id: "xhs:6769abcd0000000001001",
                    sentiment: "neutral",
                    score: 0.05,
                    products: ["copilot", "teams", "outlook"],
                    opinionTags: ["ai_efficiency", "lag_perf"],
                    opinionSummary: "认可 Copilot 纪要提效，但吐槽 Teams 卡顿与 Outlook 同步失败。",
                  },
                ],
              }),
            },
          },
        ],
      });

    const xhsStore = new LocalSqliteStore(xhsDbFile);
    let xhsClosed = false;
    try {
      const client = new XhsMcpClient({ baseUrl: "http://127.0.0.1:18060", fetchImpl: mockFetch });
      const run1 = await syncXhsToSqlite(xhsStore, client, {
        keywords: ["Microsoft Teams"],
        days: 30,
        nowMs: 1766950000000,
        maxNotesPerKeyword: 5,
        delayMs: 0,
        jitterMs: 0,
        llmConfig: {
          apiKey: "test",
          baseUrl: "https://mock.llm/v1",
          model: "mock-model",
          fetchImpl: llmFetch,
          log: () => {},
        },
        log: () => {},
      });
      assert.equal(run1.status, "succeeded");
      assert.equal(run1.notesSaved, 1);
      assert.equal(run1.commentsSaved, 2);
      assert.equal(run1.llmAnalyzed, 1);
      assert.equal(detailCalls.length, 1);

      // Repeat sync with unchanged comment count should delta-gate and skip detail fetch
      const run2 = await syncXhsToSqlite(xhsStore, client, {
        keywords: ["Microsoft Teams"],
        days: 30,
        nowMs: 1766950000000,
        maxNotesPerKeyword: 5,
        minCommentDelta: 2,
        delayMs: 0,
        jitterMs: 0,
        log: () => {},
      });
      assert.equal(run2.status, "succeeded");
      assert.equal(detailCalls.length, 1);
      assert.equal(
        getPostDetail(xhsStore, "xhs:6769abcd0000000001001")?.post.opinionSummary,
        "认可 Copilot 纪要提效，但吐槽 Teams 卡顿与 Outlook 同步失败。",
      );
      xhsStore.close();
      xhsClosed = true;

      // 3. Merge BOTH physical SQLite files in memory via sql.js ATTACH (different column orders!)
      const SQL = await initSqlJs();
      const mainDb = new SQL.Database(readFileSync(xDbFile));
      const extDb = new SQL.Database(readFileSync(xhsDbFile));
      mergeSecondaryDatabase(mainDb, extDb);
      extDb.close();

      const wasmExec: SqlExecutor = {
        queryAll<T extends Record<string, SqlScalar>>(sql: string, params: readonly SqlScalar[] = []): T[] {
          const stmt = mainDb.prepare(sql);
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

      const allOverview = getOverviewStats(wasmExec, { source: "all" });
      assert.deepEqual(allOverview.sourceCounts, { all: 4, x: 1, xhs: 3 });

      const xhsOverview = getOverviewStats(wasmExec, { source: "xhs" });
      assert.equal(xhsOverview.xhsStats.noteCount, 1);
      assert.equal(xhsOverview.xhsStats.commentCount, 2);
      assert.ok(xhsOverview.productBreakdown.some((r) => r.product === "teams"));
      assert.ok(xhsOverview.productBreakdown.some((r) => r.product === "outlook"));
      assert.ok(xhsOverview.productBreakdown.some((r) => r.product === "copilot"));
      assert.ok(xhsOverview.opinionTagCounts.some((t) => t.tag === "search_ux"));

      const xhsDetail = getPostDetail(wasmExec, "xhs:6769abcd0000000001001");
      assert.ok(xhsDetail);
      assert.equal(xhsDetail.post.metrics.likeCount, 12_000);
      assert.equal(xhsDetail.post.metrics.bookmarkCount, 3_500);
      assert.ok(xhsDetail.post.sourceUrl?.includes(encodeURIComponent(tokenWithPadding)));
      assert.equal(xhsDetail.post.opinionSummary, "认可 Copilot 纪要提效，但吐槽 Teams 卡顿与 Outlook 同步失败。");
      assert.equal(xhsDetail.replies.length, 2);
      assert.equal(xhsDetail.replies[0].replyDepth, 1);
      assert.equal(xhsDetail.replies[1].replyDepth, 2);

      const xDetail = getPostDetail(wasmExec, "1900100000000000001");
      assert.ok(xDetail);
      assert.equal(xDetail.post.source, "x");
      assert.ok(xDetail.post.products.includes("copilot"));

      const summary = getDatabaseSummary(wasmExec);
      assert.equal(summary.counts.totalPosts, 4);
      assert.equal(summary.counts.xPosts, 1);
      assert.equal(summary.counts.xhsNotes, 1);
      assert.equal(summary.counts.xhsComments, 2);
      assert.equal(summary.recentRuns.length, 3); // 1 X run + 2 XHS runs, no id collision!
      assert.ok(summary.cursors.some((c) => c.streamKey === "timeline"));
      assert.ok(summary.cursors.some((c) => c.streamKey === "xhs:search:Microsoft Teams"));

      const outlookFeed = getFeedPage(wasmExec, { source: "xhs", product: "outlook" }, 1, 20);
      assert.ok(outlookFeed.totalCount >= 1);

      mainDb.close();
    } finally {
      if (!xhsClosed) xhsStore.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
