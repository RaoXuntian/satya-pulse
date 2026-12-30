import {
  OPINION_TAG_DEFINITIONS,
  type AnalysisValidity,
  type OpinionTagKey,
  type ProductKey,
  type Sentiment,
  type ThemeKey,
} from "../analyze/analyzer.ts";
import { heat, summarizeReactions, THREAD_LIMIT, type ReactionSummary } from "../analyze/engagement.ts";
import { isMarketDay, marketBounds } from "../market/series.ts";
import {
  DEFAULT_TARGET_USER_ID,
  TARGET_USERNAME,
  type DataSource,
  type PostItem,
  type SqlExecutor,
  type SqlScalar,
  type SyncCursorRecord,
  type SyncRunRecord,
  type UserProfile,
} from "./schema.ts";

export type SourceFilter = "all" | "x" | "xhs";
export type PostRoleFilter =
  | "all"
  | "authored"
  | "msft"
  | "xhs_note"
  | "xhs_comment"
  | "feedback"
  | "mention"
  | "reply"
  | "quote";
export type PostSortOrder = "newest" | "engagement";

export interface DashboardFilters {
  readonly marketDay?: string;
  readonly source?: SourceFilter;
  readonly role?: PostRoleFilter;
  readonly sentiment?: Sentiment | "";
  readonly theme?: ThemeKey | "";
  readonly product?: ProductKey | "";
  readonly opinionTag?: OpinionTagKey | "";
  readonly from?: string;
  readonly through?: string;
  readonly search?: string;
  readonly sort?: PostSortOrder;
}

export interface DailyBucket {
  readonly utcDay: string;
  readonly authoredCount: number;
  readonly xhsNoteCount: number;
  readonly feedbackCount: number;
  readonly positiveCount: number;
  readonly neutralCount: number;
  readonly negativeCount: number;
}

export interface ProductSentimentRow {
  readonly product: ProductKey;
  readonly total: number;
  readonly noteCount: number;
  readonly commentCount: number;
  readonly positive: number;
  readonly neutral: number;
  readonly negative: number;
  readonly uncertain: number;
  readonly averageScore: number | null;
}

export interface OpinionTagCountRow {
  readonly tag: OpinionTagKey;
  readonly polarity: "positive" | "negative";
  readonly count: number;
}

export interface OverviewStats {
  readonly target: UserProfile;
  readonly lastUpdatedAt: string | null;
  readonly sourceCounts: {
    readonly all: number;
    readonly x: number;
    readonly xhs: number;
  };
  readonly totalPosts: number;
  readonly authoredCount: number;
  readonly feedbackCount: number;
  readonly mentionCount: number;
  readonly replyCount: number;
  readonly quoteCount: number;
  readonly authoredLikesTotal: number | null;
  readonly authoredRepostsTotal: number | null;
  readonly xhsStats: {
    readonly noteCount: number;
    readonly commentCount: number;
    readonly likesTotal: number;
    readonly bookmarksTotal: number;
    readonly noteAvgScore: number | null;
    readonly commentAvgScore: number | null;
  };
  readonly feedbackSentiment: {
    readonly positive: number;
    readonly neutral: number;
    readonly negative: number;
    readonly uncertain: number;
    readonly averageScore: number | null;
  };
  readonly authoredSentiment: {
    readonly positive: number;
    readonly neutral: number;
    readonly negative: number;
    readonly uncertain: number;
  };
  readonly themeCounts: Readonly<Record<string, number>>;
  readonly productBreakdown: readonly ProductSentimentRow[];
  readonly opinionTagCounts: readonly OpinionTagCountRow[];
  readonly dailyVolume: readonly DailyBucket[];
  readonly topAuthoredPosts: readonly PostItem[];
  readonly topXhsNotes: readonly PostItem[];
  readonly topFeedbackPosts: readonly PostItem[];
}

export interface FeedPageResult {
  readonly posts: readonly PostItem[];
  readonly totalCount: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
}

export interface PostDetailResult {
  readonly post: PostItem;
  readonly rootPost: PostItem | null;
  readonly parentChain: readonly PostItem[];
  readonly replies: readonly PostItem[];
  readonly quotes: readonly PostItem[];
  readonly conversation: {
    readonly sentiment: ReactionSummary;
    readonly repostTotal: number;
    readonly reposts: readonly PostItem[];
  } | null;
}

export interface DatabaseSummary {
  readonly target: UserProfile;
  readonly schemaVersion: string | null;
  readonly lastUpdatedAt: string | null;
  readonly counts: {
    readonly totalPosts: number;
    readonly xPosts: number;
    readonly xhsNotes: number;
    readonly xhsComments: number;
    readonly authoredPosts: number;
    readonly feedbackPosts: number;
    readonly mentionPosts: number;
    readonly replyPosts: number;
    readonly quotePosts: number;
    readonly totalUsers: number;
  };
  readonly earliestPostAt: string | null;
  readonly latestPostAt: string | null;
  readonly cursors: readonly SyncCursorRecord[];
  readonly recentRuns: readonly SyncRunRecord[];
}

type RawPostRow = {
  id: string;
  source: string | null;
  author_id: string | null;
  author_username: string | null;
  author_name: string | null;
  author_avatar_url: string | null;
  author_verified_type: string | null;
  title: string | null;
  text: string | null;
  lang: string | null;
  created_at: string | null;
  created_day: string | null;
  conversation_id: string | null;
  source_url: string | null;
  search_keyword: string | null;
  availability: string;
  is_target_authored: number;
  is_mention: number;
  is_reply: number;
  is_quote: number;
  is_repost: number;
  reply_to_id: string | null;
  quoted_id: string | null;
  root_post_id: string | null;
  reply_depth: number | null;
  discovered_via: string;
  like_count: number | null;
  repost_count: number | null;
  reply_count: number | null;
  quote_count: number | null;
  bookmark_count: number | null;
  impression_count: number | null;
  sentiment: string;
  sentiment_score: number | null;
  analysis_validity: string;
  themes_json: string;
  product_tags_json: string | null;
  opinion_tags_json: string | null;
  opinion_summary: string | null;
  analyzer_version: string;
};

const POST_SELECT_COLUMNS = `
  p.id,
  p.source,
  p.author_id,
  u.username AS author_username,
  u.name AS author_name,
  u.avatar_url AS author_avatar_url,
  u.verified_type AS author_verified_type,
  p.title,
  p.text,
  p.lang,
  p.created_at,
  p.created_day,
  p.conversation_id,
  p.source_url,
  p.search_keyword,
  p.availability,
  p.is_target_authored,
  p.is_mention,
  p.is_reply,
  p.is_quote,
  p.is_repost,
  p.reply_to_id,
  p.quoted_id,
  p.root_post_id,
  p.reply_depth,
  p.discovered_via,
  p.like_count,
  p.repost_count,
  p.reply_count,
  p.quote_count,
  p.bookmark_count,
  p.impression_count,
  p.sentiment,
  p.sentiment_score,
  p.analysis_validity,
  p.themes_json,
  p.product_tags_json,
  p.opinion_tags_json,
  p.opinion_summary,
  p.analyzer_version
`;

// Match heat() for X cards, while retaining the existing RedNote ordering.
const ENGAGEMENT_ORDER_SQL = `(
  COALESCE(p.like_count, 0) + COALESCE(p.reply_count, 0) + 2 * COALESCE(p.repost_count, 0)
  + CASE WHEN p.source = 'x' THEN 2 * (COALESCE(p.bookmark_count, 0) + COALESCE(p.quote_count, 0))
    ELSE COALESCE(p.bookmark_count, 0) END
) DESC, p.id_num DESC`;

const OPINION_POLARITY_MAP = new Map<string, "positive" | "negative">(
  OPINION_TAG_DEFINITIONS.map((def) => [def.key, def.polarity]),
);

function parseStringArray<T extends string>(raw: string | null): readonly T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed.filter((item) => typeof item === "string") as T[]) : [];
  } catch {
    return [];
  }
}

function mapPostRow(row: RawPostRow): PostItem {
  const source: DataSource = row.source === "xhs" ? "xhs" : "x";
  return {
    id: String(row.id),
    source,
    authorId: row.author_id,
    authorUsername: row.author_username,
    authorName: row.author_name,
    authorAvatarUrl: row.author_avatar_url,
    authorVerifiedType: row.author_verified_type,
    title: row.title,
    text: row.text,
    lang: row.lang,
    createdAt: row.created_at,
    createdDay: row.created_day,
    conversationId: row.conversation_id,
    sourceUrl: row.source_url,
    searchKeyword: row.search_keyword,
    availability: row.availability,
    isTargetAuthored: Boolean(row.is_target_authored),
    isMention: Boolean(row.is_mention),
    isReply: Boolean(row.is_reply),
    isQuote: Boolean(row.is_quote),
    isRepost: Boolean(row.is_repost),
    replyToId: row.reply_to_id,
    quotedId: row.quoted_id,
    rootPostId: row.root_post_id,
    replyDepth: row.reply_depth,
    discoveredVia: row.discovered_via,
    metrics: {
      likeCount: row.like_count,
      repostCount: row.repost_count,
      replyCount: row.reply_count,
      quoteCount: row.quote_count,
      bookmarkCount: row.bookmark_count,
      impressionCount: row.impression_count,
    },
    sentiment: row.sentiment as Sentiment,
    sentimentScore: row.sentiment_score,
    analysisValidity: row.analysis_validity as AnalysisValidity,
    themes: parseStringArray<ThemeKey>(row.themes_json),
    products: parseStringArray<ProductKey>(row.product_tags_json),
    opinionTags: parseStringArray<OpinionTagKey>(row.opinion_tags_json),
    opinionSummary: row.opinion_summary,
    analyzerVersion: row.analyzer_version,
  };
}

const INCLUDED_POST = `(p.is_target_authored = 1 OR (p.is_repost = 0 AND
  (p.discovered_via <> 'oembed:context' OR p.is_mention = 1 OR p.is_reply = 1 OR p.is_quote = 1 OR p.search_keyword = '$MSFT')))`;

function buildWhereClause(
  filters: DashboardFilters,
  options: { includeRole?: boolean; includeSource?: boolean } = {},
): {
  readonly whereSql: string;
  readonly params: SqlScalar[];
} {
  const includeRole = options.includeRole ?? true;
  const includeSource = options.includeSource ?? true;
  const conditions: string[] = [INCLUDED_POST];
  const params: SqlScalar[] = [];

  if (includeSource && filters.source && filters.source !== "all") {
    conditions.push("p.source = ?");
    params.push(filters.source);
  }

  if (includeRole && filters.role && filters.role !== "all") {
    switch (filters.role) {
      case "authored":
        conditions.push("p.is_target_authored = 1");
        break;
      case "msft":
        conditions.push("p.source = 'x' AND p.search_keyword = '$MSFT' AND p.is_repost = 0 AND p.availability = 'available'");
        break;
      case "xhs_note":
        conditions.push("p.source = 'xhs' AND p.is_reply = 0");
        break;
      case "xhs_comment":
        conditions.push("p.source = 'xhs' AND p.is_reply = 1");
        break;
      case "feedback":
        conditions.push("p.is_target_authored = 0");
        break;
      case "mention":
        conditions.push("p.is_mention = 1 AND p.is_target_authored = 0");
        break;
      case "reply":
        conditions.push("p.is_reply = 1 AND p.is_target_authored = 0");
        break;
      case "quote":
        conditions.push("p.is_quote = 1 AND p.is_target_authored = 0");
        break;
    }
  }

  if (filters.marketDay && filters.role === "msft" && filters.source !== "xhs" && isMarketDay(filters.marketDay)) {
    conditions.push("p.created_at >= ? AND p.created_at < ?");
    params.push(...marketBounds(filters.marketDay));
  }
  if (filters.sentiment) {
    conditions.push("p.sentiment = ?");
    params.push(filters.sentiment);
  }

  if (filters.theme) {
    conditions.push("p.themes_json LIKE ?");
    params.push(`%"${filters.theme}"%`);
  }

  if (filters.product) {
    conditions.push("p.product_tags_json LIKE ?");
    params.push(`%"${filters.product}"%`);
  }

  if (filters.opinionTag) {
    conditions.push("p.opinion_tags_json LIKE ?");
    params.push(`%"${filters.opinionTag}"%`);
  }

  if (filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from)) {
    conditions.push("p.created_day >= ?");
    params.push(filters.from);
  }

  if (filters.through && /^\d{4}-\d{2}-\d{2}$/.test(filters.through)) {
    conditions.push("p.created_day <= ?");
    params.push(filters.through);
  }

  const trimmedSearch = filters.search?.trim();
  if (trimmedSearch) {
    const pattern = `%${trimmedSearch.toLowerCase()}%`;
    conditions.push(
      `(LOWER(COALESCE(p.text, '')) LIKE ? OR LOWER(COALESCE(p.title, '')) LIKE ? OR LOWER(COALESCE(p.opinion_summary, '')) LIKE ? OR LOWER(COALESCE(u.username, '')) LIKE ? OR LOWER(COALESCE(u.name, '')) LIKE ?)`,
    );
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

export function getMetaValue(db: SqlExecutor, key: string): string | null {
  const row = db.queryOne<{ value: string }>("SELECT value FROM app_meta WHERE key = ?", [key]);
  return row?.value ?? null;
}

export function getTargetProfile(db: SqlExecutor): UserProfile {
  const targetId = getMetaValue(db, "target_user_id") ?? DEFAULT_TARGET_USER_ID;
  const row = db.queryOne<{
    id: string;
    source: string | null;
    username: string | null;
    name: string | null;
    avatar_url: string | null;
    verified_type: string | null;
    followers_count: number | null;
    following_count: number | null;
    tweet_count: number | null;
  }>(
    `SELECT id, source, username, name, avatar_url, verified_type, followers_count, following_count, tweet_count
     FROM users
     WHERE id = ? OR LOWER(username) = ?
     ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END
     LIMIT 1`,
    [targetId, TARGET_USERNAME, targetId],
  );

  if (!row) {
    return {
      id: targetId,
      source: "x",
      username: TARGET_USERNAME,
      name: "Satya Nadella",
      avatarUrl: null,
      verifiedType: "blue",
      followersCount: null,
      followingCount: null,
      tweetCount: null,
    };
  }

  return {
    id: row.id,
    source: row.source === "xhs" ? "xhs" : "x",
    username: row.username ?? TARGET_USERNAME,
    name: row.name ?? "Satya Nadella",
    avatarUrl: row.avatar_url,
    verifiedType: row.verified_type,
    followersCount: row.followers_count,
    followingCount: row.following_count,
    tweetCount: row.tweet_count,
  };
}

export function getSourceCounts(
  db: SqlExecutor,
  filters: Pick<DashboardFilters, "from" | "through" | "search"> = {},
): { readonly all: number; readonly x: number; readonly xhs: number } {
  const { whereSql, params } = buildWhereClause(filters, { includeRole: false, includeSource: false });
  const row = db.queryOne<{ all_cnt: number; x_cnt: number; xhs_cnt: number }>(
    `SELECT
       COUNT(*) AS all_cnt,
       SUM(CASE WHEN p.source = 'x' THEN 1 ELSE 0 END) AS x_cnt,
       SUM(CASE WHEN p.source = 'xhs' THEN 1 ELSE 0 END) AS xhs_cnt
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${whereSql}`,
    params,
  );
  return {
    all: Number(row?.all_cnt ?? 0),
    x: Number(row?.x_cnt ?? 0),
    xhs: Number(row?.xhs_cnt ?? 0),
  };
}

export function getOverviewStats(db: SqlExecutor, filters: DashboardFilters = {}): OverviewStats {
  const target = getTargetProfile(db);
  const lastUpdatedAt = getMetaValue(db, "last_updated_at");
  const sourceCounts = getSourceCounts(db, filters);
  const { whereSql, params } = buildWhereClause(filters, { includeRole: true, includeSource: true });

  const summary = db.queryOne<{
    total_posts: number;
    authored_count: number;
    feedback_count: number;
    mention_count: number;
    reply_count: number;
    quote_count: number;
    authored_likes: number | null;
    authored_reposts: number | null;
    xhs_notes: number;
    xhs_comments: number;
    xhs_likes: number;
    xhs_bookmarks: number;
    xhs_note_avg_score: number | null;
    xhs_comment_avg_score: number | null;
    fb_pos: number;
    fb_neu: number;
    fb_neg: number;
    fb_unc: number;
    fb_avg_score: number | null;
    au_pos: number;
    au_neu: number;
    au_neg: number;
    au_unc: number;
  }>(
    `SELECT
       COUNT(*) AS total_posts,
       SUM(CASE WHEN p.is_target_authored = 1 THEN 1 ELSE 0 END) AS authored_count,
       SUM(CASE WHEN p.is_target_authored = 0 THEN 1 ELSE 0 END) AS feedback_count,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.is_mention = 1 THEN 1 ELSE 0 END) AS mention_count,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.is_reply = 1 THEN 1 ELSE 0 END) AS reply_count,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.is_quote = 1 THEN 1 ELSE 0 END) AS quote_count,
       SUM(CASE WHEN p.is_target_authored = 1 THEN p.like_count END) AS authored_likes,
       SUM(CASE WHEN p.is_target_authored = 1 THEN p.repost_count END) AS authored_reposts,
       SUM(CASE WHEN p.source = 'xhs' AND p.is_reply = 0 THEN 1 ELSE 0 END) AS xhs_notes,
       SUM(CASE WHEN p.source = 'xhs' AND p.is_reply = 1 THEN 1 ELSE 0 END) AS xhs_comments,
       SUM(CASE WHEN p.source = 'xhs' AND p.is_reply = 0 THEN COALESCE(p.like_count, 0) ELSE 0 END) AS xhs_likes,
       SUM(CASE WHEN p.source = 'xhs' AND p.is_reply = 0 THEN COALESCE(p.bookmark_count, 0) ELSE 0 END) AS xhs_bookmarks,
       AVG(CASE WHEN p.source = 'xhs' AND p.is_reply = 0 AND p.analysis_validity = 'ok' THEN p.sentiment_score ELSE NULL END) AS xhs_note_avg_score,
       AVG(CASE WHEN p.source = 'xhs' AND p.is_reply = 1 AND p.analysis_validity = 'ok' THEN p.sentiment_score ELSE NULL END) AS xhs_comment_avg_score,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.sentiment = 'positive' THEN 1 ELSE 0 END) AS fb_pos,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.sentiment = 'neutral' THEN 1 ELSE 0 END) AS fb_neu,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.sentiment = 'negative' THEN 1 ELSE 0 END) AS fb_neg,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.sentiment = 'uncertain' THEN 1 ELSE 0 END) AS fb_unc,
       AVG(CASE WHEN p.is_target_authored = 0 AND p.analysis_validity = 'ok' THEN p.sentiment_score ELSE NULL END) AS fb_avg_score,
       SUM(CASE WHEN p.is_target_authored = 1 AND p.sentiment = 'positive' THEN 1 ELSE 0 END) AS au_pos,
       SUM(CASE WHEN p.is_target_authored = 1 AND p.sentiment = 'neutral' THEN 1 ELSE 0 END) AS au_neu,
       SUM(CASE WHEN p.is_target_authored = 1 AND p.sentiment = 'negative' THEN 1 ELSE 0 END) AS au_neg,
       SUM(CASE WHEN p.is_target_authored = 1 AND p.sentiment = 'uncertain' THEN 1 ELSE 0 END) AS au_unc
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${whereSql}`,
    params,
  );

  const dailyRows = db.queryAll<{
    utc_day: string;
    authored_count: number;
    xhs_note_count: number;
    feedback_count: number;
    positive_count: number;
    neutral_count: number;
    negative_count: number;
  }>(
    `SELECT
       p.created_day AS utc_day,
       SUM(CASE WHEN p.is_target_authored = 1 THEN 1 ELSE 0 END) AS authored_count,
       SUM(CASE WHEN p.source = 'xhs' AND p.is_reply = 0 THEN 1 ELSE 0 END) AS xhs_note_count,
       SUM(CASE WHEN p.is_target_authored = 0 THEN 1 ELSE 0 END) AS feedback_count,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.sentiment = 'positive' THEN 1 ELSE 0 END) AS positive_count,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.sentiment = 'neutral' THEN 1 ELSE 0 END) AS neutral_count,
       SUM(CASE WHEN p.is_target_authored = 0 AND p.sentiment = 'negative' THEN 1 ELSE 0 END) AS negative_count
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${whereSql ? `${whereSql} AND p.created_day IS NOT NULL` : "WHERE p.created_day IS NOT NULL"}
     GROUP BY p.created_day
     ORDER BY p.created_day ASC`,
    params,
  );

  const tagRows = db.queryAll<{
    source: string | null;
    is_reply: number;
    sentiment: string;
    sentiment_score: number | null;
    analysis_validity: string;
    themes_json: string;
    product_tags_json: string | null;
    opinion_tags_json: string | null;
  }>(
    `SELECT
       p.source,
       p.is_reply,
       p.sentiment,
       p.sentiment_score,
       p.analysis_validity,
       p.themes_json,
       p.product_tags_json,
       p.opinion_tags_json
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${whereSql}`,
    params,
  );

  const themeCounts: Record<string, number> = {};
  const productAgg = new Map<
    ProductKey,
    {
      total: number;
      noteCount: number;
      commentCount: number;
      positive: number;
      neutral: number;
      negative: number;
      uncertain: number;
      scoreSum: number;
      scoreCount: number;
    }
  >();
  const opinionCounts = new Map<OpinionTagKey, number>();

  for (const row of tagRows) {
    for (const theme of parseStringArray<ThemeKey>(row.themes_json)) {
      if (theme === "general" && tagRows.length > 5) continue;
      themeCounts[theme] = (themeCounts[theme] ?? 0) + 1;
    }

    const isXhsNote = row.source === "xhs" && !row.is_reply;
    const isXhsComment = row.source === "xhs" && Boolean(row.is_reply);
    for (const product of parseStringArray<ProductKey>(row.product_tags_json)) {
      let bucket = productAgg.get(product);
      if (!bucket) {
        bucket = {
          total: 0,
          noteCount: 0,
          commentCount: 0,
          positive: 0,
          neutral: 0,
          negative: 0,
          uncertain: 0,
          scoreSum: 0,
          scoreCount: 0,
        };
        productAgg.set(product, bucket);
      }
      bucket.total++;
      if (isXhsNote) bucket.noteCount++;
      if (isXhsComment) bucket.commentCount++;
      if (row.sentiment === "positive") bucket.positive++;
      else if (row.sentiment === "negative") bucket.negative++;
      else if (row.sentiment === "uncertain") bucket.uncertain++;
      else bucket.neutral++;

      if (row.analysis_validity === "ok" && row.sentiment_score !== null && row.sentiment_score !== undefined) {
        bucket.scoreSum += Number(row.sentiment_score);
        bucket.scoreCount++;
      }
    }

    for (const tag of parseStringArray<OpinionTagKey>(row.opinion_tags_json)) {
      opinionCounts.set(tag, (opinionCounts.get(tag) ?? 0) + 1);
    }
  }

  if (Object.keys(themeCounts).length === 0) {
    for (const row of tagRows) {
      for (const theme of parseStringArray<ThemeKey>(row.themes_json)) {
        themeCounts[theme] = (themeCounts[theme] ?? 0) + 1;
      }
    }
  }

  const productBreakdown: ProductSentimentRow[] = Array.from(productAgg.entries())
    .map(([product, agg]) => ({
      product,
      total: agg.total,
      noteCount: agg.noteCount,
      commentCount: agg.commentCount,
      positive: agg.positive,
      neutral: agg.neutral,
      negative: agg.negative,
      uncertain: agg.uncertain,
      averageScore: agg.scoreCount > 0 ? Number((agg.scoreSum / agg.scoreCount).toFixed(3)) : null,
    }))
    .sort((a, b) => b.total - a.total);

  const opinionTagCounts: OpinionTagCountRow[] = Array.from(opinionCounts.entries())
    .map(([tag, count]) => ({
      tag,
      polarity: OPINION_POLARITY_MAP.get(tag) ?? "negative",
      count,
    }))
    .sort((a, b) => b.count - a.count);

  const baseFilterNoRole = buildWhereClause(filters, { includeRole: false, includeSource: true });
  const topAuthoredRows = db.queryAll<RawPostRow>(
    `SELECT ${POST_SELECT_COLUMNS}
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${baseFilterNoRole.whereSql} AND p.is_target_authored = 1 AND p.availability = 'available'
     ORDER BY ${ENGAGEMENT_ORDER_SQL}
     LIMIT 3`,
    baseFilterNoRole.params,
  );

  const topXhsNoteRows = db.queryAll<RawPostRow>(
    `SELECT ${POST_SELECT_COLUMNS}
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${baseFilterNoRole.whereSql} AND p.source = 'xhs' AND p.is_reply = 0 AND p.availability = 'available'
     ORDER BY ${ENGAGEMENT_ORDER_SQL}
     LIMIT 3`,
    baseFilterNoRole.params,
  );

  const topFeedbackClause = filters.source === "xhs"
    ? `${baseFilterNoRole.whereSql} AND p.source = 'xhs' AND p.is_reply = 1 AND p.availability = 'available'`
    : `${baseFilterNoRole.whereSql} AND p.is_target_authored = 0 AND p.availability = 'available'`;

  const topFeedbackRows = db.queryAll<RawPostRow>(
    `SELECT ${POST_SELECT_COLUMNS}
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${topFeedbackClause}
     ORDER BY ${ENGAGEMENT_ORDER_SQL}
     LIMIT 4`,
    baseFilterNoRole.params,
  );

  return {
    target,
    lastUpdatedAt,
    sourceCounts,
    totalPosts: Number(summary?.total_posts ?? 0),
    authoredCount: Number(summary?.authored_count ?? 0),
    feedbackCount: Number(summary?.feedback_count ?? 0),
    mentionCount: Number(summary?.mention_count ?? 0),
    replyCount: Number(summary?.reply_count ?? 0),
    quoteCount: Number(summary?.quote_count ?? 0),
    authoredLikesTotal: summary?.authored_likes ?? null,
    authoredRepostsTotal: summary?.authored_reposts ?? null,
    xhsStats: {
      noteCount: Number(summary?.xhs_notes ?? 0),
      commentCount: Number(summary?.xhs_comments ?? 0),
      likesTotal: Number(summary?.xhs_likes ?? 0),
      bookmarksTotal: Number(summary?.xhs_bookmarks ?? 0),
      noteAvgScore: summary?.xhs_note_avg_score !== null && summary?.xhs_note_avg_score !== undefined
        ? Number(Number(summary.xhs_note_avg_score).toFixed(3))
        : null,
      commentAvgScore: summary?.xhs_comment_avg_score !== null && summary?.xhs_comment_avg_score !== undefined
        ? Number(Number(summary.xhs_comment_avg_score).toFixed(3))
        : null,
    },
    feedbackSentiment: {
      positive: Number(summary?.fb_pos ?? 0),
      neutral: Number(summary?.fb_neu ?? 0),
      negative: Number(summary?.fb_neg ?? 0),
      uncertain: Number(summary?.fb_unc ?? 0),
      averageScore: summary?.fb_avg_score !== null && summary?.fb_avg_score !== undefined
        ? Number(Number(summary.fb_avg_score).toFixed(3))
        : null,
    },
    authoredSentiment: {
      positive: Number(summary?.au_pos ?? 0),
      neutral: Number(summary?.au_neu ?? 0),
      negative: Number(summary?.au_neg ?? 0),
      uncertain: Number(summary?.au_unc ?? 0),
    },
    themeCounts,
    productBreakdown,
    opinionTagCounts,
    dailyVolume: dailyRows.map((row) => ({
      utcDay: row.utc_day,
      authoredCount: Number(row.authored_count),
      xhsNoteCount: Number(row.xhs_note_count),
      feedbackCount: Number(row.feedback_count),
      positiveCount: Number(row.positive_count),
      neutralCount: Number(row.neutral_count),
      negativeCount: Number(row.negative_count),
    })),
    topAuthoredPosts: topAuthoredRows.map(mapPostRow),
    topXhsNotes: topXhsNoteRows.map(mapPostRow),
    topFeedbackPosts: topFeedbackRows.map(mapPostRow),
  };
}

export function getFeedPage(
  db: SqlExecutor,
  filters: DashboardFilters = {},
  page: number = 1,
  pageSize: number = 20,
): FeedPageResult {
  const safePageSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
  const safePage = Math.max(1, Math.floor(page));
  const { whereSql, params } = buildWhereClause(filters, { includeRole: true, includeSource: true });

  const countRow = db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${whereSql}`,
    params,
  );
  const totalCount = Number(countRow?.cnt ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
  const currentPage = Math.min(safePage, totalPages);
  const offset = (currentPage - 1) * safePageSize;

  const orderBy = filters.sort === "engagement"
    ? ENGAGEMENT_ORDER_SQL
    : "COALESCE(p.created_at, '') DESC, p.id_num DESC";

  const rows = db.queryAll<RawPostRow>(
    `SELECT ${POST_SELECT_COLUMNS}
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${whereSql}
     ORDER BY ${orderBy}
     LIMIT ? OFFSET ?`,
    [...params, safePageSize, offset],
  );

  return {
    posts: rows.map(mapPostRow),
    totalCount,
    page: currentPage,
    pageSize: safePageSize,
    totalPages,
  };
}

// Select across the whole thread before applying display limits. A quoted post can
// belong to a different conversation, and a parent ID alone is not a retweet.
function getXConversation(db: SqlExecutor, id: string) {
  const rows = db.queryAll<RawPostRow & { references_json: string }>(
    `SELECT ${POST_SELECT_COLUMNS}, p.references_json
     FROM posts p LEFT JOIN users u ON u.id = p.author_id
     WHERE p.source = 'x' AND p.id <> ? AND p.is_target_authored = 0 AND p.availability = 'available'
       AND ((p.is_reply = 1 AND (p.reply_to_id = ? OR p.root_post_id = ? OR p.conversation_id = ?))
         OR p.quoted_id = ? OR (p.is_repost = 1 AND instr(p.references_json, ?) > 0))
     ORDER BY p.id_num DESC`,
    [id, id, id, id, id, id],
  );
  const replies: PostItem[] = [];
  const reposts: PostItem[] = [];
  for (const row of rows) {
    if (row.is_repost) {
      try {
        const refs = JSON.parse(row.references_json);
        if (Array.isArray(refs) && refs.some((ref) => ref?.type === "retweeted" && ref.id === id)) {
          reposts.push(mapPostRow(row));
        }
      } catch { /* An invalid reference cannot establish a connection. */ }
      continue;
    }
    const post = mapPostRow(row);
    // Resolve overlap before counting or ranking. A reply can also quote the
    // original, including when it falls outside the 50 displayed replies.
    const isReplyHere = post.isReply && (
      post.replyToId === id || post.conversationId === id ||
      (post.rootPostId === id && post.quotedId !== id)
    );
    if (isReplyHere) {
      replies.push(post);
    } else if (post.quotedId === id) {
      reposts.push(post);
    }
  }
  // Stable sorting retains descending Snowflake order for ties.
  const hottest = (a: PostItem, b: PostItem) => heat(b.metrics) - heat(a.metrics);
  const topReplies = replies.sort(hottest).slice(0, THREAD_LIMIT);
  const topReposts = reposts.sort(hottest).slice(0, THREAD_LIMIT);
  return {
    replies: topReplies,
    quotes: topReposts.filter(p => p.isQuote),
    conversation: { sentiment: summarizeReactions(replies), repostTotal: reposts.length, reposts: topReposts },
  };
}

export function getPostDetail(db: SqlExecutor, postId: string): PostDetailResult | null {
  const trimmed = postId.trim();
  if (!trimmed) return null;

  const focalRow = db.queryOne<RawPostRow>(
    `SELECT ${POST_SELECT_COLUMNS}
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     WHERE p.id = ?`,
    [trimmed],
  );
  if (!focalRow) return null;
  const post = mapPostRow(focalRow);

  // Walk upward through reply_to_id / quoted_id up to 10 hops to build ancestor chain.
  const parentChain: PostItem[] = [];
  const visited = new Set<string>([post.id]);
  let cursorParentId = post.replyToId ?? post.quotedId;
  while (cursorParentId && !visited.has(cursorParentId) && parentChain.length < 10) {
    visited.add(cursorParentId);
    const parentRow = db.queryOne<RawPostRow>(
      `SELECT ${POST_SELECT_COLUMNS}
       FROM posts p
       LEFT JOIN users u ON u.id = p.author_id
       WHERE p.id = ?`,
      [cursorParentId],
    );
    if (!parentRow) break;
    const mapped = mapPostRow(parentRow);
    parentChain.unshift(mapped);
    cursorParentId = mapped.replyToId;
  }

  let rootPost: PostItem | null = null;
  if (post.rootPostId && post.rootPostId !== post.id) {
    const existingInChain = parentChain.find((item) => item.id === post.rootPostId);
    if (existingInChain) {
      rootPost = existingInChain;
    } else {
      const rootRow = db.queryOne<RawPostRow>(
        `SELECT ${POST_SELECT_COLUMNS}
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id
         WHERE p.id = ?`,
        [post.rootPostId],
      );
      if (rootRow) rootPost = mapPostRow(rootRow);
    }
  }

  if (post.source === "x") {
    const thread = post.isTargetAuthored && !post.isRepost
      ? getXConversation(db, post.id)
      : { replies: [], quotes: [], conversation: null };
    return { post, rootPost, parentChain, ...thread };
  }
  const conversationAnchor = post.isReply ? (post.conversationId ?? post.rootPostId ?? post.id) : post.id;

  const replyRows = db.queryAll<RawPostRow>(
    `SELECT ${POST_SELECT_COLUMNS}
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     WHERE p.id != ?
       AND p.source = 'xhs'
       AND p.is_repost = 0
       AND p.is_reply = 1
       AND (
         p.reply_to_id = ?
         OR p.root_post_id = ?
         OR p.conversation_id = ?
       )
     ORDER BY COALESCE(p.created_at, '') ASC, p.id_num ASC
     LIMIT 200`,
    [post.id, post.id, post.id, conversationAnchor],
  );

  const quoteRows = db.queryAll<RawPostRow>(
    `SELECT ${POST_SELECT_COLUMNS}
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     WHERE p.source = 'xhs' AND p.quoted_id = ? AND p.is_repost = 0
     ORDER BY ${ENGAGEMENT_ORDER_SQL}
     LIMIT 100`,
    [post.id],
  );

  return {
    post,
    rootPost,
    parentChain,
    replies: replyRows.map(mapPostRow),
    quotes: quoteRows.map(mapPostRow),
    conversation: null,
  };
}

export function getDatabaseSummary(db: SqlExecutor): DatabaseSummary {
  const target = getTargetProfile(db);
  const schemaVersion = getMetaValue(db, "schema_version");
  const lastUpdatedAt = getMetaValue(db, "last_updated_at");

  const stats = db.queryOne<{
    total_posts: number;
    x_posts: number;
    xhs_notes: number;
    xhs_comments: number;
    authored_posts: number;
    feedback_posts: number;
    mention_posts: number;
    reply_posts: number;
    quote_posts: number;
    earliest_at: string | null;
    latest_at: string | null;
  }>(
    `SELECT
       COUNT(*) AS total_posts,
       SUM(CASE WHEN source = 'x' THEN 1 ELSE 0 END) AS x_posts,
       SUM(CASE WHEN source = 'xhs' AND is_reply = 0 THEN 1 ELSE 0 END) AS xhs_notes,
       SUM(CASE WHEN source = 'xhs' AND is_reply = 1 THEN 1 ELSE 0 END) AS xhs_comments,
       SUM(CASE WHEN is_target_authored = 1 THEN 1 ELSE 0 END) AS authored_posts,
       SUM(CASE WHEN is_target_authored = 0 AND ${INCLUDED_POST} THEN 1 ELSE 0 END) AS feedback_posts,
       SUM(CASE WHEN is_mention = 1 AND is_target_authored = 0 AND is_repost = 0 THEN 1 ELSE 0 END) AS mention_posts,
       SUM(CASE WHEN is_reply = 1 AND is_target_authored = 0 AND is_repost = 0 THEN 1 ELSE 0 END) AS reply_posts,
       SUM(CASE WHEN is_quote = 1 AND is_target_authored = 0 AND is_repost = 0 THEN 1 ELSE 0 END) AS quote_posts,
       MIN(created_at) AS earliest_at,
       MAX(created_at) AS latest_at
     FROM posts p`,
  );

  const userCountRow = db.queryOne<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM users");

  const cursorRows = db.queryAll<{
    stream_key: string;
    since_id: string | null;
    next_token: string | null;
    last_known_count: number | null;
    last_synced_at: string;
    status: string;
    error_detail: string | null;
  }>("SELECT * FROM sync_cursors ORDER BY last_synced_at DESC, stream_key ASC");

  const runRows = db.queryAll<{
    id: number;
    mode: string;
    started_at: string;
    finished_at: string | null;
    http_requests: number;
    posts_fetched: number;
    posts_saved: number;
    users_saved: number;
    estimated_usd: number;
    status: string;
    summary: string | null;
  }>("SELECT * FROM sync_runs ORDER BY COALESCE(finished_at, started_at) DESC, id DESC LIMIT 20");

  return {
    target,
    schemaVersion,
    lastUpdatedAt,
    counts: {
      totalPosts: Number(stats?.total_posts ?? 0),
      xPosts: Number(stats?.x_posts ?? 0),
      xhsNotes: Number(stats?.xhs_notes ?? 0),
      xhsComments: Number(stats?.xhs_comments ?? 0),
      authoredPosts: Number(stats?.authored_posts ?? 0),
      feedbackPosts: Number(stats?.feedback_posts ?? 0),
      mentionPosts: Number(stats?.mention_posts ?? 0),
      replyPosts: Number(stats?.reply_posts ?? 0),
      quotePosts: Number(stats?.quote_posts ?? 0),
      totalUsers: Number(userCountRow?.cnt ?? 0),
    },
    earliestPostAt: stats?.earliest_at ?? null,
    latestPostAt: stats?.latest_at ?? null,
    cursors: cursorRows.map((row) => ({
      streamKey: row.stream_key,
      sinceId: row.since_id,
      nextToken: row.next_token,
      lastKnownCount: row.last_known_count,
      lastSyncedAt: row.last_synced_at,
      status: row.status,
      errorDetail: row.error_detail,
    })),
    recentRuns: runRows.map((row) => ({
      id: Number(row.id),
      mode: row.mode,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      httpRequests: Number(row.http_requests),
      postsFetched: Number(row.posts_fetched),
      postsSaved: Number(row.posts_saved),
      usersSaved: Number(row.users_saved),
      estimatedUsd: Number(row.estimated_usd),
      status: row.status,
      summary: row.summary,
    })),
  };
}
