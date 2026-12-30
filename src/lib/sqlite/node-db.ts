import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  ANALYZER_VERSION,
  analyzePostText,
  detectOpinionTags,
  detectProducts,
  type OpinionTagKey,
  type ProductKey,
  type Sentiment,
} from "../analyze/analyzer.ts";
import {
  DEFAULT_TARGET_USER_ID,
  SCHEMA_VERSION,
  SQLITE_SCHEMA_DDL,
  SQLITE_V2_INDEXES_DDL,
  TARGET_USERNAME,
  type DataSource,
  type SqlExecutor,
  type SqlScalar,
  type SyncCursorRecord,
  type UserProfile,
} from "./schema.ts";

export interface PostReferenceInput {
  readonly type: "replied_to" | "quoted" | "retweeted";
  readonly id: string;
}

export interface PostAnalysisOverride {
  readonly sentiment?: Sentiment;
  readonly score?: number | null;
  readonly products?: readonly ProductKey[];
  readonly opinionTags?: readonly OpinionTagKey[];
  readonly opinionSummary?: string | null;
  readonly analyzerVersion?: string;
}

export interface UpsertPostInput {
  readonly id: string;
  readonly source?: DataSource;
  readonly authorId: string | null;
  readonly title?: string | null;
  readonly text: string | null;
  readonly lang?: string | null;
  readonly createdAt: string | null;
  readonly conversationId?: string | null;
  readonly sourceUrl?: string | null;
  readonly searchKeyword?: string | null;
  readonly availability?: "available" | "unavailable" | "deleted" | "unknown";
  readonly discoveredVia: string;
  readonly isMention?: boolean;
  /** X can display a reply recipient without a parent post ID. */
  readonly isReply?: boolean;
  readonly rootPostId?: string | null;
  readonly references?: readonly PostReferenceInput[];
  readonly analysisOverride?: PostAnalysisOverride;
  readonly metrics?: {
    readonly likeCount?: number | null;
    readonly repostCount?: number | null;
    readonly replyCount?: number | null;
    readonly quoteCount?: number | null;
    readonly bookmarkCount?: number | null;
    readonly impressionCount?: number | null;
  };
}

export function resolveDefaultDbPath(customPath?: string): string {
  const configured = customPath ?? process.env.SATYA_PULSE_DB_PATH ?? "public/data/satya.sqlite";
  return path.resolve(process.cwd(), configured);
}

export function resolveDefaultXhsDbPath(customPath?: string): string {
  const configured = customPath ?? process.env.SATYA_PULSE_XHS_DB_PATH ?? "public/data/xhs.sqlite";
  return path.resolve(process.cwd(), configured);
}

export function computePostIdNum(id: string, createdAt: string | null): bigint {
  if (/^\d+$/.test(id)) {
    return BigInt(id);
  }
  if (createdAt) {
    const parsedMs = Date.parse(createdAt);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return BigInt(Math.floor(parsedMs));
    }
  }
  const hexMatch = /^(?:xhs(?:_c)?:)?([0-9a-f]{8})/i.exec(id);
  if (hexMatch) {
    const sec = Number.parseInt(hexMatch[1], 16);
    if (Number.isFinite(sec) && sec > 0) {
      return BigInt(sec) * 1000n;
    }
  }
  let hash = 2166136261n;
  for (let i = 0; i < id.length; i++) {
    hash ^= BigInt(id.charCodeAt(i));
    hash = (hash * 16777619n) & 0xffffffffn;
  }
  return hash === 0n ? 1n : hash;
}

export class LocalSqliteStore implements SqlExecutor {
  readonly db: DatabaseSync;
  readonly dbPath: string;

  constructor(dbPath: string = ":memory:", { readOnly = false } = {}) {
    this.dbPath = dbPath;
    if (readOnly) {
      this.db = new DatabaseSync(dbPath, { readOnly: true });
      return;
    }
    if (dbPath !== ":memory:") {
      mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    // Use DELETE journal mode so satya.sqlite is always a single self-contained file for static browser fetches.
    this.db.exec("PRAGMA journal_mode = DELETE;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec(SQLITE_SCHEMA_DDL);
    this.migrateToV2();
    this.setMetaIfAbsent("schema_version", SCHEMA_VERSION);
    this.setMetaIfAbsent("target_username", TARGET_USERNAME);
    this.setMetaIfAbsent("target_user_id", DEFAULT_TARGET_USER_ID);
  }

  private migrateToV2(): void {
    const userCols = new Set(
      this.queryAll<{ name: string }>("PRAGMA table_info(users)").map((c) => c.name),
    );
    if (!userCols.has("source")) {
      this.db.exec("ALTER TABLE users ADD COLUMN source TEXT NOT NULL DEFAULT 'x';");
    }

    const postCols = new Set(
      this.queryAll<{ name: string }>("PRAGMA table_info(posts)").map((c) => c.name),
    );
    const additions: readonly [string, string][] = [
      ["source", "ALTER TABLE posts ADD COLUMN source TEXT NOT NULL DEFAULT 'x';"],
      ["title", "ALTER TABLE posts ADD COLUMN title TEXT;"],
      ["source_url", "ALTER TABLE posts ADD COLUMN source_url TEXT;"],
      ["search_keyword", "ALTER TABLE posts ADD COLUMN search_keyword TEXT;"],
      ["product_tags_json", "ALTER TABLE posts ADD COLUMN product_tags_json TEXT NOT NULL DEFAULT '[]';"],
      ["opinion_tags_json", "ALTER TABLE posts ADD COLUMN opinion_tags_json TEXT NOT NULL DEFAULT '[]';"],
      ["opinion_summary", "ALTER TABLE posts ADD COLUMN opinion_summary TEXT;"],
    ];

    let schemaChanged = false;
    for (const [col, ddl] of additions) {
      if (!postCols.has(col)) {
        this.db.exec(ddl);
        schemaChanged = true;
      }
    }

    // Create v2 indexes AFTER all ALTER TABLE statements have run.
    this.db.exec(SQLITE_V2_INDEXES_DDL);

    const prevVersion = this.getMeta("schema_version");
    const needsBackfill = schemaChanged || (prevVersion !== null && prevVersion !== SCHEMA_VERSION);

    if (needsBackfill) {
      const rows = this.queryAll<{
        id: string;
        title: string | null;
        text: string | null;
        search_keyword: string | null;
        product_tags_json: string;
        opinion_tags_json: string;
        analyzer_version: string;
      }>(
        `SELECT id, title, text, search_keyword, product_tags_json, opinion_tags_json, analyzer_version
         FROM posts
         WHERE (product_tags_json = '[]' OR opinion_tags_json = '[]')
           AND analyzer_version != ?`,
        [ANALYZER_VERSION],
      );

      if (rows.length > 0) {
        const updateStmt = this.db.prepare(
          `UPDATE posts
           SET product_tags_json = ?, opinion_tags_json = ?
           WHERE id = ?`,
        );
        this.transaction(() => {
          for (const row of rows) {
            const combined = row.title && row.text
              ? `${row.title}\n${row.text}`
              : (row.title ?? row.text ?? "");
            const products = detectProducts(combined, row.search_keyword);
            const opinionTags = detectOpinionTags(combined);
            updateStmt.run(JSON.stringify(products), JSON.stringify(opinionTags), row.id);
          }
        });
      }

      this.setMeta("schema_version", SCHEMA_VERSION);
    }
  }

  close(): void {
    this.db.close();
  }

  compact(): void {
    this.db.exec("VACUUM;");
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  queryAll<T extends Record<string, SqlScalar>>(sql: string, params: readonly SqlScalar[] = []): T[] {
    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...params) as Record<string, unknown>[];
    return rows.map((row) => {
      const plain: Record<string, SqlScalar> = {};
      for (const [k, v] of Object.entries(row)) {
        plain[k] = typeof v === "bigint" ? Number(v) : (v as SqlScalar);
      }
      return plain as T;
    });
  }

  queryOne<T extends Record<string, SqlScalar>>(sql: string, params: readonly SqlScalar[] = []): T | null {
    const stmt = this.db.prepare(sql);
    const row = stmt.get(...params) as Record<string, unknown> | undefined;
    if (!row) return null;
    const plain: Record<string, SqlScalar> = {};
    for (const [k, v] of Object.entries(row)) {
      plain[k] = typeof v === "bigint" ? Number(v) : (v as SqlScalar);
    }
    return plain as T;
  }

  getMeta(key: string): string | null {
    const row = this.queryOne<{ value: string }>("SELECT value FROM app_meta WHERE key = ?", [key]);
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  private setMetaIfAbsent(key: string, value: string): void {
    this.db
      .prepare("INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING")
      .run(key, value);
  }

  getTargetUserId(): string {
    return this.getMeta("target_user_id") ?? DEFAULT_TARGET_USER_ID;
  }

  upsertUsers(users: readonly UserProfile[], nowIso = new Date().toISOString()): number {
    if (users.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO users (
        id, source, username, name, avatar_url, verified_type,
        followers_count, following_count, tweet_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        source = COALESCE(excluded.source, users.source),
        username = COALESCE(excluded.username, users.username),
        name = COALESCE(excluded.name, users.name),
        avatar_url = COALESCE(excluded.avatar_url, users.avatar_url),
        verified_type = COALESCE(excluded.verified_type, users.verified_type),
        followers_count = COALESCE(excluded.followers_count, users.followers_count),
        following_count = COALESCE(excluded.following_count, users.following_count),
        tweet_count = COALESCE(excluded.tweet_count, users.tweet_count),
        updated_at = excluded.updated_at
    `);

    let count = 0;
    for (const user of users) {
      if (!user.id) continue;
      stmt.run(
        user.id,
        user.source ?? (user.id.startsWith("xhs_u:") ? "xhs" : "x"),
        user.username,
        user.name,
        user.avatarUrl,
        user.verifiedType,
        user.followersCount,
        user.followingCount,
        user.tweetCount,
        nowIso,
      );
      count++;
    }
    return count;
  }

  upsertPosts(posts: readonly UpsertPostInput[], nowIso = new Date().toISOString(), { reconcile = true } = {}): number {
    if (posts.length === 0) return 0;
    const targetUserId = this.getTargetUserId();

    // Ensure stub user rows exist for any author_id referenced by posts so FK constraints never fail.
    const ensureAuthorStmt = this.db.prepare(`
      INSERT INTO users (id, source, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `);

    const upsertPostStmt = this.db.prepare(`
      INSERT INTO posts (
        id, id_num, source, author_id, title, text, lang, created_at, created_day,
        conversation_id, source_url, search_keyword, availability,
        is_target_authored, is_mention, is_reply, is_quote, is_repost,
        reply_to_id, quoted_id, root_post_id, reply_depth, discovered_via,
        like_count, repost_count, reply_count, quote_count, bookmark_count, impression_count,
        sentiment, sentiment_score, analysis_validity, themes_json,
        product_tags_json, opinion_tags_json, opinion_summary, analyzer_version,
        references_json, collected_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        source = COALESCE(excluded.source, posts.source),
        author_id = COALESCE(excluded.author_id, posts.author_id),
        title = COALESCE(excluded.title, posts.title),
        text = COALESCE(excluded.text, posts.text),
        lang = COALESCE(excluded.lang, posts.lang),
        created_at = COALESCE(excluded.created_at, posts.created_at),
        created_day = COALESCE(excluded.created_day, posts.created_day),
        conversation_id = COALESCE(excluded.conversation_id, posts.conversation_id),
        source_url = COALESCE(excluded.source_url, posts.source_url),
        search_keyword = COALESCE(excluded.search_keyword, posts.search_keyword),
        availability = CASE
          WHEN posts.availability = 'deleted' THEN 'deleted'
          WHEN excluded.availability = 'unknown' THEN posts.availability
          ELSE excluded.availability
        END,
        is_target_authored = MAX(posts.is_target_authored, excluded.is_target_authored),
        is_mention = MAX(posts.is_mention, excluded.is_mention),
        is_reply = MAX(posts.is_reply, excluded.is_reply),
        is_quote = MAX(posts.is_quote, excluded.is_quote),
        is_repost = MAX(posts.is_repost, excluded.is_repost),
        reply_to_id = COALESCE(excluded.reply_to_id, posts.reply_to_id),
        quoted_id = COALESCE(excluded.quoted_id, posts.quoted_id),
        root_post_id = COALESCE(excluded.root_post_id, posts.root_post_id),
        reply_depth = COALESCE(excluded.reply_depth, posts.reply_depth),
        like_count = COALESCE(excluded.like_count, posts.like_count),
        repost_count = COALESCE(excluded.repost_count, posts.repost_count),
        reply_count = COALESCE(excluded.reply_count, posts.reply_count),
        quote_count = COALESCE(excluded.quote_count, posts.quote_count),
        bookmark_count = COALESCE(excluded.bookmark_count, posts.bookmark_count),
        impression_count = COALESCE(excluded.impression_count, posts.impression_count),
        sentiment = CASE
          WHEN excluded.analyzer_version LIKE 'llm:%' THEN excluded.sentiment
          WHEN posts.analyzer_version LIKE 'llm:%' AND excluded.analyzer_version NOT LIKE 'llm:%' THEN posts.sentiment
          WHEN excluded.text IS NOT NULL OR excluded.title IS NOT NULL THEN excluded.sentiment
          ELSE posts.sentiment
        END,
        sentiment_score = CASE
          WHEN excluded.analyzer_version LIKE 'llm:%' THEN excluded.sentiment_score
          WHEN posts.analyzer_version LIKE 'llm:%' AND excluded.analyzer_version NOT LIKE 'llm:%' THEN posts.sentiment_score
          WHEN excluded.text IS NOT NULL OR excluded.title IS NOT NULL THEN excluded.sentiment_score
          ELSE posts.sentiment_score
        END,
        analysis_validity = CASE
          WHEN excluded.analyzer_version LIKE 'llm:%' THEN excluded.analysis_validity
          WHEN posts.analyzer_version LIKE 'llm:%' AND excluded.analyzer_version NOT LIKE 'llm:%' THEN posts.analysis_validity
          WHEN excluded.text IS NOT NULL OR excluded.title IS NOT NULL THEN excluded.analysis_validity
          ELSE posts.analysis_validity
        END,
        themes_json = CASE WHEN excluded.text IS NOT NULL OR excluded.title IS NOT NULL THEN excluded.themes_json ELSE posts.themes_json END,
        product_tags_json = CASE
          WHEN excluded.analyzer_version LIKE 'llm:%' THEN excluded.product_tags_json
          WHEN posts.analyzer_version LIKE 'llm:%' AND excluded.analyzer_version NOT LIKE 'llm:%' THEN posts.product_tags_json
          WHEN excluded.text IS NOT NULL OR excluded.title IS NOT NULL THEN excluded.product_tags_json
          ELSE posts.product_tags_json
        END,
        opinion_tags_json = CASE
          WHEN excluded.analyzer_version LIKE 'llm:%' THEN excluded.opinion_tags_json
          WHEN posts.analyzer_version LIKE 'llm:%' AND excluded.analyzer_version NOT LIKE 'llm:%' THEN posts.opinion_tags_json
          WHEN excluded.text IS NOT NULL OR excluded.title IS NOT NULL THEN excluded.opinion_tags_json
          ELSE posts.opinion_tags_json
        END,
        opinion_summary = COALESCE(excluded.opinion_summary, posts.opinion_summary),
        analyzer_version = CASE
          WHEN excluded.analyzer_version LIKE 'llm:%' THEN excluded.analyzer_version
          WHEN posts.analyzer_version LIKE 'llm:%' AND excluded.analyzer_version NOT LIKE 'llm:%' THEN posts.analyzer_version
          WHEN excluded.text IS NOT NULL OR excluded.title IS NOT NULL THEN excluded.analyzer_version
          ELSE posts.analyzer_version
        END,
        references_json = CASE WHEN excluded.references_json != '[]' THEN excluded.references_json ELSE posts.references_json END,
        updated_at = excluded.updated_at
    `);

    let saved = 0;
    for (const post of posts) {
      const trimmedId = post.id?.trim();
      if (!trimmedId) continue;

      const source: DataSource = post.source ?? (trimmedId.startsWith("xhs") ? "xhs" : "x");
      if (post.authorId) {
        ensureAuthorStmt.run(post.authorId, source, nowIso);
      }

      const refs = post.references ?? [];
      const replyRef = refs.find((r) => r.type === "replied_to");
      const quoteRef = refs.find((r) => r.type === "quoted");
      const repostRef = refs.find((r) => r.type === "retweeted");

      const isRepost = Boolean(repostRef && !replyRef && !quoteRef);
      const isTargetAuthored = source === "x" && post.authorId === targetUserId;
      const mentionsHandle = source === "x" && Boolean(post.text && /@satyanadella\b/iu.test(post.text));
      const isMention = Boolean(post.isMention || mentionsHandle);
      const isReply = Boolean(replyRef || post.isReply);
      const isQuote = Boolean(quoteRef);

      const availability = post.availability ?? "available";
      const baseAnalysis = analyzePostText(post.text, availability, {
        title: post.title,
        searchKeyword: post.searchKeyword,
      });

      const override = post.analysisOverride;
      const sentiment: Sentiment = override?.sentiment ?? baseAnalysis.sentiment;
      const sentimentScore = override?.score !== undefined ? override.score : baseAnalysis.score;
      const products = override?.products && override.products.length > 0
        ? Array.from(new Set([...baseAnalysis.products, ...override.products]))
        : baseAnalysis.products;
      const opinionTags = override?.opinionTags && override.opinionTags.length > 0
        ? Array.from(new Set([...baseAnalysis.opinionTags, ...override.opinionTags]))
        : baseAnalysis.opinionTags;
      const opinionSummary = override?.opinionSummary ?? null;
      const analyzerVersion = override?.analyzerVersion ?? baseAnalysis.analyzerVersion;

      const createdDay = post.createdAt ? post.createdAt.slice(0, 10) : null;

      let rootPostId = post.rootPostId ?? null;
      let replyDepth: number | null = null;
      if (isTargetAuthored && !isReply && !isRepost) {
        rootPostId = rootPostId ?? trimmedId;
        replyDepth = 0;
      } else if (source === "xhs" && !isReply && !isQuote && !isRepost) {
        rootPostId = rootPostId ?? trimmedId;
        replyDepth = 0;
      } else if (replyRef && replyRef.id === rootPostId) {
        replyDepth = 1;
      } else if (!rootPostId && quoteRef && !isReply) {
        rootPostId = quoteRef.id;
        replyDepth = 1;
      }

      upsertPostStmt.run(
        trimmedId,
        computePostIdNum(trimmedId, post.createdAt),
        source,
        post.authorId,
        post.title ?? null,
        post.text,
        post.lang ?? (source === "xhs" ? "zh" : null),
        post.createdAt,
        createdDay,
        post.conversationId ?? null,
        post.sourceUrl ?? null,
        post.searchKeyword ?? null,
        availability,
        isTargetAuthored ? 1 : 0,
        isMention ? 1 : 0,
        isReply ? 1 : 0,
        isQuote ? 1 : 0,
        isRepost ? 1 : 0,
        replyRef?.id ?? null,
        quoteRef?.id ?? null,
        rootPostId,
        replyDepth,
        post.discoveredVia,
        post.metrics?.likeCount ?? null,
        post.metrics?.repostCount ?? null,
        post.metrics?.replyCount ?? null,
        post.metrics?.quoteCount ?? null,
        post.metrics?.bookmarkCount ?? null,
        post.metrics?.impressionCount ?? null,
        sentiment,
        sentimentScore,
        override?.sentiment ? "ok" : baseAnalysis.validity,
        JSON.stringify(baseAnalysis.themes),
        JSON.stringify(products),
        JSON.stringify(opinionTags),
        opinionSummary,
        analyzerVersion,
        JSON.stringify(refs),
        nowIso,
        nowIso,
      );
      saved++;
    }

    if (reconcile) this.reconcileReplyTree();
    this.setMeta("last_updated_at", nowIso);
    return saved;
  }

  /**
   * Propagates root_post_id and reply_depth down reply chains rooted at Satya's posts
   * or Xiaohongshu root notes.
   */
  reconcileReplyTree(): void {
    // Anchor root posts (Satya-authored roots & XHS root notes have depth 0).
    this.db.exec(`
      UPDATE posts
      SET root_post_id = id, reply_depth = 0
      WHERE is_reply = 0 AND is_repost = 0
        AND (is_target_authored = 1 OR source = 'xhs')
        AND (root_post_id IS NULL OR reply_depth IS NULL);
    `);

    // Direct replies to any root post (depth 0) have depth 1.
    this.db.exec(`
      UPDATE posts
      SET
        root_post_id = COALESCE(
          (SELECT parent.root_post_id FROM posts parent WHERE parent.id = posts.reply_to_id),
          posts.reply_to_id
        ),
        reply_depth = 1
      WHERE is_reply = 1
        AND reply_to_id IN (SELECT id FROM posts WHERE is_target_authored = 1 OR (source = 'xhs' AND is_reply = 0));
    `);

    // Propagate up to 6 hops down nested reply threads.
    for (let depth = 2; depth <= 6; depth++) {
      const changes = this.db
        .prepare(
          `UPDATE posts
           SET
             root_post_id = (SELECT parent.root_post_id FROM posts parent WHERE parent.id = posts.reply_to_id),
             reply_depth = ?
           WHERE is_reply = 1
             AND (reply_depth IS NULL OR reply_depth > ?)
             AND reply_to_id IN (
               SELECT id FROM posts WHERE root_post_id IS NOT NULL AND reply_depth = ?
             )`,
        )
        .run(depth, depth, depth - 1).changes;
      if (changes === 0) break;
    }

    // Fallback: if conversation_id matches a known root post, link root_post_id even when an intermediate parent is missing.
    this.db.exec(`
      UPDATE posts
      SET root_post_id = conversation_id
      WHERE root_post_id IS NULL
        AND conversation_id IS NOT NULL
        AND conversation_id IN (SELECT id FROM posts WHERE is_target_authored = 1 OR (source = 'xhs' AND is_reply = 0));
    `);
  }

  findMissingParentIds(limit = 100): string[] {
    const rows = this.queryAll<{ parent_id: string }>(
      `SELECT DISTINCT p.reply_to_id AS parent_id
       FROM posts p
       LEFT JOIN posts parent ON parent.id = p.reply_to_id
       WHERE p.source = 'x'
         AND p.reply_to_id IS NOT NULL
         AND parent.id IS NULL
       LIMIT ?`,
      [limit],
    );
    return rows.map((r) => r.parent_id);
  }

  getProfileUpdatedAt(userId: string): string | null {
    const row = this.queryOne<{ updated_at: string }>(
      `SELECT updated_at FROM users WHERE id = ?
       AND COALESCE(avatar_url, verified_type, followers_count, following_count, tweet_count) IS NOT NULL`,
      [userId],
    );
    return row?.updated_at ?? null;
  }

  findPostsWithMissingAuthorInfo(limit = 40): {
    readonly postId: string;
    readonly authorId: string;
  }[] {
    const rows = this.queryAll<{ post_id: string; author_id: string }>(
      `SELECT p.id AS post_id, p.author_id AS author_id
       FROM posts p
       LEFT JOIN users u ON u.id = p.author_id
       WHERE p.source = 'x'
         AND p.author_id IS NOT NULL
         AND (u.username IS NULL OR u.username = '')
       GROUP BY p.author_id
       HAVING MAX(COALESCE(p.like_count, 0) + COALESCE(p.repost_count, 0) * 2) >= 0
       ORDER BY MAX(COALESCE(p.like_count, 0) + COALESCE(p.repost_count, 0) * 2) DESC,
                MAX(p.id_num) DESC
       LIMIT ?`,
      [limit],
    );
    return rows.map((row) => ({
      postId: String(row.post_id),
      authorId: String(row.author_id),
    }));
  }

  getRecentAuthoredRoots(withinDays = 15, nowMs = Date.now()): {
    readonly id: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly likeCount: number;
    readonly repostCount: number;
    readonly replyCount: number;
    readonly quoteCount: number;
  }[] {
    const cutoffIso = new Date(nowMs - withinDays * 86_400_000).toISOString();
    const rows = this.queryAll<{
      id: string;
      conversation_id: string | null;
      created_at: string;
      like_count: number | null;
      repost_count: number | null;
      reply_count: number | null;
      quote_count: number | null;
    }>(
      `SELECT id, conversation_id, created_at, like_count, repost_count, reply_count, quote_count
       FROM posts
       WHERE source = 'x'
         AND is_target_authored = 1
         AND is_repost = 0
         AND created_at IS NOT NULL
         AND created_at >= ?
       ORDER BY id_num DESC`,
      [cutoffIso],
    );
    return rows.map((row) => ({
      id: row.id,
      conversationId: row.conversation_id ?? row.id,
      createdAt: row.created_at,
      likeCount: Number(row.like_count ?? 0),
      repostCount: Number(row.repost_count ?? 0),
      replyCount: Number(row.reply_count ?? 0),
      quoteCount: Number(row.quote_count ?? 0),
    }));
  }

  getExistingPostReplyCount(postId: string): number {
    const row = this.queryOne<{ cnt: number }>(
      "SELECT COUNT(*) AS cnt FROM posts WHERE root_post_id = ? AND is_reply = 1",
      [postId],
    );
    return Number(row?.cnt ?? 0);
  }

  getCursor(streamKey: string): SyncCursorRecord | null {
    const row = this.queryOne<{
      stream_key: string;
      since_id: string | null;
      next_token: string | null;
      last_known_count: number | null;
      last_synced_at: string;
      status: string;
      error_detail: string | null;
    }>("SELECT * FROM sync_cursors WHERE stream_key = ?", [streamKey]);
    if (!row) return null;
    return {
      streamKey: row.stream_key,
      sinceId: row.since_id,
      nextToken: row.next_token,
      lastKnownCount: row.last_known_count,
      lastSyncedAt: row.last_synced_at,
      status: row.status,
      errorDetail: row.error_detail,
    };
  }

  saveCursor(input: {
    readonly streamKey: string;
    readonly sinceId?: string | null;
    readonly nextToken?: string | null;
    readonly lastKnownCount?: number | null;
    readonly status?: "complete" | "partial" | "error";
    readonly errorDetail?: string | null;
    readonly nowIso?: string;
  }): void {
    const existing = this.getCursor(input.streamKey);
    const mergedSinceId = input.streamKey.startsWith("xhs:")
      ? (input.sinceId ?? existing?.sinceId ?? null)
      : maxSnowflake(existing?.sinceId ?? null, input.sinceId ?? null);
    const nowIso = input.nowIso ?? new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO sync_cursors (
           stream_key, since_id, next_token, last_known_count, last_synced_at, status, error_detail
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(stream_key) DO UPDATE SET
           since_id = excluded.since_id,
           next_token = excluded.next_token,
           last_known_count = COALESCE(excluded.last_known_count, sync_cursors.last_known_count),
           last_synced_at = excluded.last_synced_at,
           status = excluded.status,
           error_detail = excluded.error_detail`,
      )
      .run(
        input.streamKey,
        mergedSinceId,
        input.nextToken ?? null,
        input.lastKnownCount ?? existing?.lastKnownCount ?? null,
        nowIso,
        input.status ?? "complete",
        input.errorDetail ?? null,
      );
  }

  beginSyncRun(mode: string, startedAt = new Date().toISOString()): number {
    const res = this.db
      .prepare("INSERT INTO sync_runs (mode, started_at, status) VALUES (?, ?, 'running')")
      .run(mode, startedAt);
    return Number(res.lastInsertRowid);
  }

  finishSyncRun(
    runId: number,
    result: {
      readonly status: "succeeded" | "partial" | "failed";
      readonly httpRequests: number;
      readonly postsFetched: number;
      readonly postsSaved: number;
      readonly usersSaved: number;
      readonly estimatedUsd: number;
      readonly summary: string;
    },
    finishedAt = new Date().toISOString(),
  ): void {
    this.db
      .prepare(
        `UPDATE sync_runs
         SET finished_at = ?, status = ?, http_requests = ?,
             posts_fetched = ?, posts_saved = ?, users_saved = ?,
             estimated_usd = ?, summary = ?
         WHERE id = ?`,
      )
      .run(
        finishedAt,
        result.status,
        result.httpRequests,
        result.postsFetched,
        result.postsSaved,
        result.usersSaved,
        Number(result.estimatedUsd.toFixed(4)),
        result.summary,
        runId,
      );
  }
}

export function maxSnowflake(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  if (!/^\d+$/.test(a)) return b;
  if (!/^\d+$/.test(b)) return a;
  return BigInt(a) >= BigInt(b) ? a : b;
}
