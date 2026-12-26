import { rmSync } from "node:fs";
import { LocalSqliteStore, resolveDefaultDbPath } from "../src/lib/sqlite/node-db.ts";
import { DEFAULT_TARGET_USER_ID, TARGET_USERNAME } from "../src/lib/sqlite/schema.ts";

const reset = process.argv.includes("--reset");
const customIdx = process.argv.indexOf("--db");
const customDb = customIdx >= 0 ? process.argv[customIdx + 1] : undefined;
const dbPath = resolveDefaultDbPath(customDb);

if (reset) {
  rmSync(dbPath, { force: true });
}

const store = new LocalSqliteStore(dbPath);
try {
  const runId = store.beginSyncRun("seed");

  const users = [
    {
      id: DEFAULT_TARGET_USER_ID,
      username: TARGET_USERNAME,
      name: "Satya Nadella",
      avatarUrl: null,
      verifiedType: "blue",
      followersCount: 9_564_530,
      followingCount: 327,
      tweetCount: 2_460,
    },
    {
      id: "100201",
      username: "alex_cloud_dev",
      name: "Alex Rivera",
      avatarUrl: null,
      verifiedType: "blue",
      followersCount: 14_200,
      followingCount: 510,
      tweetCount: 3_120,
    },
    {
      id: "100202",
      username: "lin_ai_research",
      name: "Lin Chen",
      avatarUrl: null,
      verifiedType: null,
      followersCount: 8_900,
      followingCount: 280,
      tweetCount: 1_540,
    },
    {
      id: "100203",
      username: "secops_maya",
      name: "Maya Patel",
      avatarUrl: null,
      verifiedType: "blue",
      followersCount: 29_400,
      followingCount: 640,
      tweetCount: 6_800,
    },
    {
      id: "100204",
      username: "gamer_kyle",
      name: "Kyle Vance",
      avatarUrl: null,
      verifiedType: null,
      followersCount: 1_250,
      followingCount: 400,
      tweetCount: 980,
    },
  ];

  const posts = [
    {
      id: "1900100000000000001",
      authorId: DEFAULT_TARGET_USER_ID,
      text: "Agentic AI workflows in GitHub Copilot and Azure AI Foundry are helping developers move from idea to production faster than ever.",
      lang: "en",
      createdAt: "2026-12-24T17:30:00.000Z",
      conversationId: "1900100000000000001",
      discoveredVia: "seed",
      metrics: { likeCount: 12_450, repostCount: 1_890, replyCount: 420, quoteCount: 215 },
    },
    {
      id: "1900100000000000002",
      authorId: "100201",
      text: "@satyanadella The new VS Code multi-file Copilot agent mode is genuinely impressive and super fast for TypeScript refactors!",
      lang: "en",
      createdAt: "2026-12-24T18:10:00.000Z",
      conversationId: "1900100000000000001",
      discoveredVia: "seed",
      isMention: true,
      references: [{ type: "replied_to" as const, id: "1900100000000000001" }],
      metrics: { likeCount: 184, repostCount: 19, replyCount: 8, quoteCount: 3 },
    },
    {
      id: "1900100000000000003",
      authorId: "100202",
      text: "@satyanadella Azure AI Foundry 模型部署体验确实很丝滑，大模型推理延迟下降了很多，期待更多开源生态支持！",
      lang: "zh",
      createdAt: "2026-12-24T19:05:00.000Z",
      conversationId: "1900100000000000001",
      discoveredVia: "seed",
      isMention: true,
      references: [{ type: "replied_to" as const, id: "1900100000000000001" }],
      metrics: { likeCount: 92, repostCount: 11, replyCount: 2, quoteCount: 1 },
    },
    {
      id: "1900100000000000004",
      authorId: DEFAULT_TARGET_USER_ID,
      text: "Security remains our top priority across Microsoft. Expanding Zero Trust defaults across Windows 11, Entra, and Azure cloud infrastructure.",
      lang: "en",
      createdAt: "2026-12-25T16:00:00.000Z",
      conversationId: "1900100000000000004",
      discoveredVia: "seed",
      metrics: { likeCount: 9_820, repostCount: 1_310, replyCount: 510, quoteCount: 165 },
    },
    {
      id: "1900100000000000005",
      authorId: "100203",
      text: "Glad to see Zero Trust defaults prioritized, but Windows 11 enterprise patch regressions last month were frustrating and slow to roll back.",
      lang: "en",
      createdAt: "2026-12-25T17:20:00.000Z",
      conversationId: "1900100000000000004",
      discoveredVia: "seed",
      references: [{ type: "quoted" as const, id: "1900100000000000004" }],
      metrics: { likeCount: 310, repostCount: 44, replyCount: 19, quoteCount: 5 },
    },
    {
      id: "1900100000000000006",
      authorId: "100204",
      text: "@satyanadella Xbox Game Pass cloud streaming latency has been terrible this week, keeps crashing on desktop PC.",
      lang: "en",
      createdAt: "2026-12-26T09:15:00.000Z",
      conversationId: "1900100000000000006",
      discoveredVia: "seed",
      isMention: true,
      metrics: { likeCount: 47, repostCount: 6, replyCount: 4, quoteCount: 0 },
    },
  ];

  store.transaction(() => {
    store.upsertUsers(users);
    store.upsertPosts(posts);
    store.saveCursor({ streamKey: "timeline", sinceId: "1900100000000000004", status: "complete" });
    store.saveCursor({ streamKey: "mentions", sinceId: "1900100000000000006", status: "complete" });
    store.finishSyncRun(runId, {
      status: "succeeded",
      httpRequests: 0,
      postsFetched: posts.length,
      postsSaved: posts.length,
      usersSaved: users.length,
      estimatedUsd: 0,
      summary: "Seeded local SQLite database with sample Satya conversation data.",
    });
  });
  store.compact();
  console.log(`Seeded ${posts.length} posts and ${users.length} users into ${dbPath}`);
} finally {
  store.close();
}
