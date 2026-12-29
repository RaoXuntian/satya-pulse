import { rmSync } from "node:fs";
import {
  LocalSqliteStore,
  resolveDefaultDbPath,
  resolveDefaultXhsDbPath,
} from "../src/lib/sqlite/node-db.ts";
import { DEFAULT_TARGET_USER_ID, TARGET_USERNAME } from "../src/lib/sqlite/schema.ts";

const reset = process.argv.includes("--reset");
const customIdx = process.argv.indexOf("--db");
const customDb = customIdx >= 0 ? process.argv[customIdx + 1] : undefined;
const customXhsIdx = process.argv.indexOf("--xhs-db");
const customXhsDb = customXhsIdx >= 0 ? process.argv[customXhsIdx + 1] : undefined;

const xDbPath = resolveDefaultDbPath(customDb);
const xhsDbPath = resolveDefaultXhsDbPath(customXhsDb);

if (reset) {
  rmSync(xDbPath, { force: true });
  rmSync(xhsDbPath, { force: true });
}

const xUsers = [
  {
    id: DEFAULT_TARGET_USER_ID,
    source: "x" as const,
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
    source: "x" as const,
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
    source: "x" as const,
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
    source: "x" as const,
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
    source: "x" as const,
    username: "gamer_kyle",
    name: "Kyle Vance",
    avatarUrl: null,
    verifiedType: null,
    followersCount: 1_250,
    followingCount: 400,
    tweetCount: 980,
  },
];

const xPosts = [
  {
    id: "1900100000000000001",
    source: "x" as const,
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
    source: "x" as const,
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
    source: "x" as const,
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
    source: "x" as const,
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
    source: "x" as const,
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
    source: "x" as const,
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

const xhsUsers = [
  {
    id: "xhs_u:u_tech_momo",
    source: "xhs" as const,
    username: "u_tech_momo",
    name: "外企打工人Momo",
    avatarUrl: null,
    verifiedType: null,
    followersCount: null,
    followingCount: null,
    tweetCount: null,
  },
  {
    id: "xhs_u:u_coder_kai",
    source: "xhs" as const,
    username: "u_coder_kai",
    name: "前端小凯",
    avatarUrl: null,
    verifiedType: null,
    followersCount: null,
    followingCount: null,
    tweetCount: null,
  },
  {
    id: "xhs_u:u_surface_fan",
    source: "xhs" as const,
    username: "u_surface_fan",
    name: "数码控小鱼",
    avatarUrl: null,
    verifiedType: null,
    followersCount: null,
    followingCount: null,
    tweetCount: null,
  },
];

const xhsPosts = [
  {
    id: "xhs:676900010000000001001",
    source: "xhs" as const,
    authorId: "xhs_u:u_tech_momo",
    title: "外企办公半年真实感受：Teams 自动纪要真香，但内存占用太高",
    text: "每天开会用 Microsoft Teams + Copilot 自动纪要真的提效省时，生产力拉满！但是 Windows 11 上占内存巨卡，偶尔转圈圈 [哭惹R]",
    lang: "zh",
    createdAt: "2026-12-25T10:30:00.000Z",
    conversationId: "xhs:676900010000000001001",
    sourceUrl: "https://www.xiaohongshu.com/explore/676900010000000001001",
    searchKeyword: "Microsoft Teams",
    discoveredVia: "seed",
    metrics: { likeCount: 2450, bookmarkCount: 1120, replyCount: 2, repostCount: 180 },
  },
  {
    id: "xhs_c:c_teams_001",
    source: "xhs" as const,
    authorId: "xhs_u:u_coder_kai",
    text: "Teams 搜聊天记录真的反人类，经常搜不到半年前的文件，不过开会画质确实丝滑",
    lang: "zh",
    createdAt: "2026-12-25T12:15:00.000Z",
    conversationId: "xhs:676900010000000001001",
    sourceUrl: "https://www.xiaohongshu.com/explore/676900010000000001001",
    searchKeyword: "Microsoft Teams",
    discoveredVia: "seed",
    references: [{ type: "replied_to" as const, id: "xhs:676900010000000001001" }],
    metrics: { likeCount: 168, replyCount: 1 },
  },
  {
    id: "xhs_c:c_outlook_001",
    source: "xhs" as const,
    authorId: "xhs_u:u_surface_fan",
    text: "别提 Outlook 了，新版经常同步失败还闪退，避雷 [抓狂R]",
    lang: "zh",
    createdAt: "2026-12-25T14:20:00.000Z",
    conversationId: "xhs:676900010000000001001",
    sourceUrl: "https://www.xiaohongshu.com/explore/676900010000000001001",
    searchKeyword: "Outlook 邮箱",
    discoveredVia: "seed",
    references: [{ type: "replied_to" as const, id: "xhs_c:c_teams_001" }],
    metrics: { likeCount: 94, replyCount: 0 },
  },
  {
    id: "xhs:676900020000000002002",
    source: "xhs" as const,
    authorId: "xhs_u:u_surface_fan",
    title: "Surface 续航和颜值太绝了！配合 Office 365 办公刚需",
    text: "新款 Surface 颜值高质感好，搭配 Word/Excel 全家桶多端协同太香了 [赞R] 强烈安利给经常出差的小伙伴",
    lang: "zh",
    createdAt: "2026-12-26T08:00:00.000Z",
    conversationId: "xhs:676900020000000002002",
    sourceUrl: "https://www.xiaohongshu.com/explore/676900020000000002002",
    searchKeyword: "Surface 笔记本",
    discoveredVia: "seed",
    metrics: { likeCount: 1830, bookmarkCount: 740, replyCount: 1, repostCount: 95 },
  },
  {
    id: "xhs_c:c_copilot_001",
    source: "xhs" as const,
    authorId: "xhs_u:u_coder_kai",
    text: "M365 Copilot 一键生成 PPT 大纲确实神器，就是订阅太贵了，个人续费有点肉疼",
    lang: "zh",
    createdAt: "2026-12-26T10:15:00.000Z",
    conversationId: "xhs:676900020000000002002",
    sourceUrl: "https://www.xiaohongshu.com/explore/676900020000000002002",
    searchKeyword: "Microsoft Copilot",
    discoveredVia: "seed",
    references: [{ type: "replied_to" as const, id: "xhs:676900020000000002002" }],
    metrics: { likeCount: 76, replyCount: 0 },
  },
];

const xStore = new LocalSqliteStore(xDbPath);
try {
  const runId = xStore.beginSyncRun("seed");
  xStore.transaction(() => {
    xStore.upsertUsers(xUsers);
    xStore.upsertPosts(xPosts);
    xStore.saveCursor({ streamKey: "timeline", sinceId: "1900100000000000004", status: "complete" });
    xStore.saveCursor({ streamKey: "mentions", sinceId: "1900100000000000006", status: "complete" });
    xStore.finishSyncRun(runId, {
      status: "succeeded",
      httpRequests: 0,
      postsFetched: xPosts.length,
      postsSaved: xPosts.length,
      usersSaved: xUsers.length,
      estimatedUsd: 0,
      summary: "Seeded local X SQLite database with sample Satya conversation data.",
    });
  });
  xStore.compact();
  console.log(`Seeded ${xPosts.length} X posts and ${xUsers.length} users into ${xDbPath}`);
} finally {
  xStore.close();
}

const xhsStore = new LocalSqliteStore(xhsDbPath);
try {
  const runId = xhsStore.beginSyncRun("xhs-seed");
  xhsStore.transaction(() => {
    xhsStore.upsertUsers(xhsUsers);
    xhsStore.upsertPosts(xhsPosts);
    xhsStore.saveCursor({
      streamKey: "xhs:search:Microsoft Teams",
      sinceId: "676900010000000001001",
      lastKnownCount: 1,
      status: "complete",
    });
    xhsStore.saveCursor({
      streamKey: "xhs:search:Surface 笔记本",
      sinceId: "676900020000000002002",
      lastKnownCount: 1,
      status: "complete",
    });
    xhsStore.finishSyncRun(runId, {
      status: "succeeded",
      httpRequests: 0,
      postsFetched: xhsPosts.length,
      postsSaved: xhsPosts.length,
      usersSaved: xhsUsers.length,
      estimatedUsd: 0,
      summary: "Seeded local Xiaohongshu SQLite database with sample Microsoft topic notes and comments.",
    });
  });
  xhsStore.compact();
  console.log(`Seeded ${xhsPosts.length} XHS posts and ${xhsUsers.length} users into ${xhsDbPath}`);
} finally {
  xhsStore.close();
}
