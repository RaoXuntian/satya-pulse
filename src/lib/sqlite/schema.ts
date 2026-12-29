import type {
  AnalysisValidity,
  OpinionTagKey,
  ProductKey,
  Sentiment,
  ThemeKey,
} from "../analyze/analyzer.ts";

export type DataSource = "x" | "xhs";

export const SCHEMA_VERSION = "2";
export const TARGET_USERNAME = "satyanadella";
export const DEFAULT_TARGET_USER_ID = "20571756";

export const SQLITE_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'x',
  username TEXT,
  name TEXT,
  avatar_url TEXT,
  verified_type TEXT,
  followers_count INTEGER,
  following_count INTEGER,
  tweet_count INTEGER,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_username ON users (LOWER(username));

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  id_num INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'x',
  author_id TEXT REFERENCES users(id),
  title TEXT,
  text TEXT,
  lang TEXT,
  created_at TEXT,
  created_day TEXT,
  conversation_id TEXT,
  source_url TEXT,
  search_keyword TEXT,
  availability TEXT NOT NULL DEFAULT 'available',
  is_target_authored INTEGER NOT NULL DEFAULT 0,
  is_mention INTEGER NOT NULL DEFAULT 0,
  is_reply INTEGER NOT NULL DEFAULT 0,
  is_quote INTEGER NOT NULL DEFAULT 0,
  is_repost INTEGER NOT NULL DEFAULT 0,
  reply_to_id TEXT,
  quoted_id TEXT,
  root_post_id TEXT,
  reply_depth INTEGER,
  discovered_via TEXT NOT NULL,
  like_count INTEGER,
  repost_count INTEGER,
  reply_count INTEGER,
  quote_count INTEGER,
  bookmark_count INTEGER,
  impression_count INTEGER,
  sentiment TEXT NOT NULL DEFAULT 'neutral',
  sentiment_score REAL,
  analysis_validity TEXT NOT NULL DEFAULT 'ok',
  themes_json TEXT NOT NULL DEFAULT '[]',
  product_tags_json TEXT NOT NULL DEFAULT '[]',
  opinion_tags_json TEXT NOT NULL DEFAULT '[]',
  opinion_summary TEXT,
  analyzer_version TEXT NOT NULL,
  references_json TEXT NOT NULL DEFAULT '[]',
  collected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_created_order ON posts (created_at DESC, id_num DESC);
CREATE INDEX IF NOT EXISTS idx_posts_id_num ON posts (id_num DESC);
CREATE INDEX IF NOT EXISTS idx_posts_target_authored ON posts (is_target_authored, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_root ON posts (root_post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_posts_conversation ON posts (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_posts_reply_to ON posts (reply_to_id);
CREATE INDEX IF NOT EXISTS idx_posts_quoted ON posts (quoted_id);
CREATE INDEX IF NOT EXISTS idx_posts_sentiment ON posts (sentiment, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_created_day ON posts (created_day);

CREATE TABLE IF NOT EXISTS sync_cursors (
  stream_key TEXT PRIMARY KEY,
  since_id TEXT,
  next_token TEXT,
  last_known_count INTEGER,
  last_synced_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'complete',
  error_detail TEXT
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  http_requests INTEGER NOT NULL DEFAULT 0,
  posts_fetched INTEGER NOT NULL DEFAULT 0,
  posts_saved INTEGER NOT NULL DEFAULT 0,
  users_saved INTEGER NOT NULL DEFAULT 0,
  estimated_usd REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  summary TEXT
);
`;

// Indexes that reference v2 columns MUST run AFTER ALTER TABLE migrations on v1 databases.
export const SQLITE_V2_INDEXES_DDL = `
CREATE INDEX IF NOT EXISTS idx_posts_source_created ON posts (source, created_at DESC, id_num DESC);
CREATE INDEX IF NOT EXISTS idx_posts_source_sentiment ON posts (source, sentiment, created_at DESC);
`;

export type SqlScalar = string | number | null;

export interface SqlExecutor {
  queryAll<T extends Record<string, SqlScalar>>(sql: string, params?: readonly SqlScalar[]): T[];
  queryOne<T extends Record<string, SqlScalar>>(sql: string, params?: readonly SqlScalar[]): T | null;
}

export interface UserProfile {
  readonly id: string;
  readonly source?: DataSource;
  readonly username: string | null;
  readonly name: string | null;
  readonly avatarUrl: string | null;
  readonly verifiedType: string | null;
  readonly followersCount: number | null;
  readonly followingCount: number | null;
  readonly tweetCount: number | null;
}

export interface PostItem {
  readonly id: string;
  readonly source: DataSource;
  readonly authorId: string | null;
  readonly authorUsername: string | null;
  readonly authorName: string | null;
  readonly authorAvatarUrl: string | null;
  readonly authorVerifiedType: string | null;
  readonly title: string | null;
  readonly text: string | null;
  readonly lang: string | null;
  readonly createdAt: string | null;
  readonly createdDay: string | null;
  readonly conversationId: string | null;
  readonly sourceUrl: string | null;
  readonly searchKeyword: string | null;
  readonly availability: string;
  readonly isTargetAuthored: boolean;
  readonly isMention: boolean;
  readonly isReply: boolean;
  readonly isQuote: boolean;
  readonly isRepost: boolean;
  readonly replyToId: string | null;
  readonly quotedId: string | null;
  readonly rootPostId: string | null;
  readonly replyDepth: number | null;
  readonly discoveredVia: string;
  readonly metrics: {
    readonly likeCount: number | null;
    readonly repostCount: number | null;
    readonly replyCount: number | null;
    readonly quoteCount: number | null;
    readonly bookmarkCount: number | null;
    readonly impressionCount: number | null;
  };
  readonly sentiment: Sentiment;
  readonly sentimentScore: number | null;
  readonly analysisValidity: AnalysisValidity;
  readonly themes: readonly ThemeKey[];
  readonly products: readonly ProductKey[];
  readonly opinionTags: readonly OpinionTagKey[];
  readonly opinionSummary: string | null;
  readonly analyzerVersion: string;
}

export interface SyncCursorRecord {
  readonly streamKey: string;
  readonly sinceId: string | null;
  readonly nextToken: string | null;
  readonly lastKnownCount: number | null;
  readonly lastSyncedAt: string;
  readonly status: string;
  readonly errorDetail: string | null;
}

export interface SyncRunRecord {
  readonly id: number;
  readonly mode: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly httpRequests: number;
  readonly postsFetched: number;
  readonly postsSaved: number;
  readonly usersSaved: number;
  readonly estimatedUsd: number;
  readonly status: string;
  readonly summary: string | null;
}
