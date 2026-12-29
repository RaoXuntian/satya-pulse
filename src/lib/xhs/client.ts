export interface XhsNormalizedUser {
  readonly id: string;
  readonly nickname: string | null;
  readonly avatarUrl: string | null;
}

export interface XhsNormalizedComment {
  readonly id: string;
  readonly parentId: string | null;
  readonly content: string;
  readonly createdAt: string | null;
  readonly likeCount: number;
  readonly user: XhsNormalizedUser | null;
  readonly subComments: readonly XhsNormalizedComment[];
}

export interface XhsNormalizedNote {
  readonly id: string;
  readonly xsecToken: string | null;
  readonly title: string | null;
  readonly desc: string;
  readonly createdAt: string | null;
  readonly sourceUrl: string | null;
  readonly user: XhsNormalizedUser | null;
  readonly metrics: {
    readonly likeCount: number;
    readonly bookmarkCount: number;
    readonly replyCount: number;
    readonly repostCount: number;
  };
  readonly comments: readonly XhsNormalizedComment[];
}

export interface XhsLoginStatus {
  readonly isLoggedIn: boolean;
  readonly userId: string | null;
  readonly nickname: string | null;
}

export interface XhsLoginQrcode {
  readonly isLoggedIn: boolean;
  readonly timeoutSeconds: number;
  readonly imageDataUrl: string | null;
}

export interface XhsSearchFilters {
  readonly sort_by?: "综合" | "最新" | "最多点赞" | "最多评论" | "最多收藏";
  readonly publish_time?: "不限" | "一天内" | "一周内" | "半年内";
  readonly note_type?: "不限" | "视频" | "图文";
}

export interface XhsMcpClientOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

export function inferTimestampFromXhsObjectId(id: string, nowMs = Date.now()): string | null {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const seconds = Number.parseInt(id.slice(0, 8), 16);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const ms = seconds * 1000;
  const minMs = Date.UTC(2018, 0, 1);
  const maxMs = nowMs + 7 * 86_400_000;
  if (ms < minMs || ms > maxMs) return null;
  return new Date(ms).toISOString();
}

export function parseXhsCount(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  }
  if (typeof raw !== "string") return 0;

  const trimmed = raw.trim().replaceAll(",", "").replaceAll("+", "");
  if (!trimmed) return 0;

  // Placeholder UI labels on Xiaohongshu when a count is zero.
  if (/^(?:赞|点赞|收藏|评论|分享|抢首评|喜欢)$/u.test(trimmed)) {
    return 0;
  }

  const wanMatch = /^(\d+(?:\.\d+)?)\s*(?:万|w|W)$/u.exec(trimmed);
  if (wanMatch) {
    return Math.round(Number(wanMatch[1]) * 10_000);
  }

  const kMatch = /^(\d+(?:\.\d+)?)\s*(?:千|k|K)$/u.exec(trimmed);
  if (kMatch) {
    return Math.round(Number(kMatch[1]) * 1_000);
  }

  const plainMatch = /^\d+(?:\.\d+)?$/u.exec(trimmed);
  if (plainMatch) {
    return Math.round(Number(plainMatch[0]));
  }

  return 0;
}

export function parseXhsTimestamp(raw: unknown, nowMs = Date.now()): string | null {
  if (raw === null || raw === undefined || raw === "") return null;

  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : null;
    if (ms !== null) return new Date(ms).toISOString();
    return null;
  }

  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number(trimmed);
    const ms = num > 1e12 ? num : num * 1000;
    return new Date(ms).toISOString();
  }

  if (trimmed === "刚刚") {
    return new Date(nowMs).toISOString();
  }

  const minMatch = /^(\d+)\s*分钟前$/u.exec(trimmed);
  if (minMatch) {
    return new Date(nowMs - Number(minMatch[1]) * 60_000).toISOString();
  }

  const hourMatch = /^(\d+)\s*小时前$/u.exec(trimmed);
  if (hourMatch) {
    return new Date(nowMs - Number(hourMatch[1]) * 3_600_000).toISOString();
  }

  const dayMatch = /^(\d+)\s*天前$/u.exec(trimmed);
  if (dayMatch) {
    return new Date(nowMs - Number(dayMatch[1]) * 86_400_000).toISOString();
  }

  const relDayMatch = /^(昨天|前天)(?:\s+(\d{1,2}):(\d{2}))?$/u.exec(trimmed);
  if (relDayMatch) {
    const offsetDays = relDayMatch[1] === "昨天" ? 1 : 2;
    const base = new Date(nowMs - offsetDays * 86_400_000);
    if (relDayMatch[2] !== undefined && relDayMatch[3] !== undefined) {
      base.setUTCHours(Number(relDayMatch[2]), Number(relDayMatch[3]), 0, 0);
    }
    return base.toISOString();
  }

  const monthDayMatch = /^(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/u.exec(trimmed);
  if (monthDayMatch) {
    const now = new Date(nowMs);
    const year = now.getUTCFullYear();
    const month = Number(monthDayMatch[1]) - 1;
    const day = Number(monthDayMatch[2]);
    const hour = monthDayMatch[3] ? Number(monthDayMatch[3]) : 0;
    const minute = monthDayMatch[4] ? Number(monthDayMatch[4]) : 0;
    let candidate = new Date(Date.UTC(year, month, day, hour, minute, 0));
    if (candidate.getTime() > nowMs + 86_400_000) {
      candidate = new Date(Date.UTC(year - 1, month, day, hour, minute, 0));
    }
    return candidate.toISOString();
  }

  const dateOnlyMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(trimmed);
  if (dateOnlyMatch) {
    return new Date(
      Date.UTC(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]), 0, 0, 0),
    ).toISOString();
  }

  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString();
  }

  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickString(obj: Record<string, unknown> | null, keys: readonly string[]): string | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.length > 0) return val;
  }
  return null;
}

function pickValue(obj: Record<string, unknown> | null, keys: readonly string[]): unknown {
  if (!obj) return undefined;
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}

function normalizeUser(raw: unknown): XhsNormalizedUser | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = pickString(rec, ["userId", "user_id", "id"]);
  if (!id) return null;
  const nickname = pickString(rec, ["nickname", "nickName", "nick_name", "name"]);
  const avatarUrl = pickString(rec, ["avatar", "avatarUrl", "avatar_url", "image"]);
  return { id, nickname, avatarUrl };
}

export function normalizeXhsComment(
  raw: unknown,
  parentId: string | null = null,
  nowMs = Date.now(),
): XhsNormalizedComment | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = pickString(rec, ["id", "commentId", "comment_id"]);
  if (!id) return null;

  const content = (pickString(rec, ["content", "text"]) ?? "").trim();
  const createdAt = parseXhsTimestamp(
    pickValue(rec, ["createTime", "create_time", "createdAt", "created_at", "time"]),
    nowMs,
  );
  const likeCount = parseXhsCount(pickValue(rec, ["likeCount", "like_count", "likedCount", "liked_count", "likes"]));
  const user = normalizeUser(pickValue(rec, ["userInfo", "user_info", "user"]));

  const rawSubs = pickValue(rec, ["subComments", "sub_comments", "replies"]);
  const subComments: XhsNormalizedComment[] = [];
  if (Array.isArray(rawSubs)) {
    for (const sub of rawSubs) {
      const normalized = normalizeXhsComment(sub, id, nowMs);
      if (normalized) subComments.push(normalized);
    }
  }

  return { id, parentId, content, createdAt, likeCount, user, subComments };
}

export function buildXhsNoteUrl(feedId: string, xsecToken: string | null): string {
  const base = `https://www.xiaohongshu.com/explore/${encodeURIComponent(feedId)}`;
  if (!xsecToken) return base;
  // Preserve xsec_token verbatim including trailing '=' Base64 padding via URLSearchParams.
  const qs = new URLSearchParams({
    xsec_token: xsecToken,
    xsec_source: "pc_search",
  });
  return `${base}?${qs.toString()}`;
}

export function normalizeXhsNote(
  raw: unknown,
  options: { nowMs?: number; fallbackFeedId?: string; fallbackXsecToken?: string | null } = {},
): XhsNormalizedNote | null {
  const nowMs = options.nowMs ?? Date.now();
  const outer = asRecord(raw);
  if (!outer) return null;

  // Reject non-note divider/placeholder cards returned by /api/sns/web/v2/search/notes (e.g. hot_query, rec_query)
  const modelType = pickString(outer, ["model_type", "modelType"]);
  if (modelType && modelType !== "note") return null;
  if (
    outer.hot_query !== undefined &&
    outer.note_card === undefined &&
    outer.noteCard === undefined
  ) {
    return null;
  }

  // Handle nested { feed_id, data: { noteCard/note_card, comments } } wrapper from /api/v1/feeds/detail
  const innerData = asRecord(outer.data) ?? outer;
  const noteCard =
    asRecord(innerData.noteCard) ??
    asRecord(innerData.note_card) ??
    asRecord(innerData.note) ??
    asRecord(outer.noteCard) ??
    asRecord(outer.note_card) ??
    innerData;

  const id =
    pickString(outer, ["feed_id", "feedId", "id", "note_id", "noteId"]) ??
    pickString(innerData, ["noteId", "note_id", "id"]) ??
    pickString(noteCard, ["noteId", "note_id", "id"]) ??
    options.fallbackFeedId ??
    null;

  if (!id || id.includes("#")) return null;

  // Preserve exact xsec_token string (do NOT trim '=' padding!)
  const xsecToken =
    pickString(outer, ["xsec_token", "xsecToken", "xSecToken"]) ??
    pickString(innerData, ["xsec_token", "xsecToken", "xSecToken"]) ??
    pickString(noteCard, ["xsec_token", "xsecToken", "xSecToken"]) ??
    options.fallbackXsecToken ??
    null;

  const title = pickString(noteCard, ["displayTitle", "display_title", "title"]) ??
    pickString(outer, ["title", "displayTitle", "display_title"]);
  const desc = pickString(noteCard, ["desc", "description", "content", "text"]) ??
    pickString(outer, ["desc", "content", "text"]) ??
    "";

  const cornerTagsRaw = pickValue(noteCard, ["cornerTagInfo", "corner_tag_info"]);
  let cornerPublishTime: string | null = null;
  if (Array.isArray(cornerTagsRaw)) {
    for (const tag of cornerTagsRaw) {
      const rec = asRecord(tag);
      if (rec?.type === "publish_time" && typeof rec.text === "string") {
        cornerPublishTime = rec.text;
        break;
      }
    }
  }

  const createdAt =
    parseXhsTimestamp(
      pickValue(noteCard, ["time", "createTime", "create_time", "createdAt", "created_at", "lastUpdateTime"]) ??
        pickValue(outer, ["time", "createTime", "create_time", "createdAt", "created_at"]) ??
        cornerPublishTime,
      nowMs,
    ) ?? inferTimestampFromXhsObjectId(id, nowMs);

  const user =
    normalizeUser(pickValue(noteCard, ["user", "userInfo", "user_info"])) ??
    normalizeUser(pickValue(outer, ["user", "userInfo", "user_info"]));

  const interact =
    asRecord(pickValue(noteCard, ["interactInfo", "interact_info"])) ??
    asRecord(pickValue(outer, ["interactInfo", "interact_info"])) ??
    noteCard;

  const likeCount = parseXhsCount(pickValue(interact, ["likedCount", "liked_count", "likeCount", "like_count", "likes"]));
  const bookmarkCount = parseXhsCount(pickValue(interact, ["collectedCount", "collected_count", "collectCount", "collect_count", "bookmarks"]));
  const replyCount = parseXhsCount(pickValue(interact, ["commentCount", "comment_count", "comments_count"]));
  const repostCount = parseXhsCount(pickValue(interact, ["sharedCount", "shared_count", "shareCount", "share_count", "shares"]));

  const rawCommentsContainer = pickValue(innerData, ["comments"]) ?? pickValue(outer, ["comments"]);
  const rawCommentList = Array.isArray(rawCommentsContainer)
    ? rawCommentsContainer
    : Array.isArray(asRecord(rawCommentsContainer)?.list)
      ? (asRecord(rawCommentsContainer)?.list as unknown[])
      : [];

  const comments: XhsNormalizedComment[] = [];
  for (const item of rawCommentList) {
    const normalized = normalizeXhsComment(item, null, nowMs);
    if (normalized) comments.push(normalized);
  }

  const rawUrl = pickString(outer, ["sourceUrl", "source_url", "url"]);
  const sourceUrl = rawUrl ?? buildXhsNoteUrl(id, xsecToken);

  return {
    id,
    xsecToken,
    title: title ? title.trim() : null,
    desc: desc.trim(),
    createdAt,
    sourceUrl,
    user,
    metrics: {
      likeCount,
      bookmarkCount,
      replyCount: Math.max(replyCount, comments.length),
      repostCount,
    },
    comments,
  };
}

export class XhsMcpClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly timeoutMs: number;
  requestCount = 0;

  constructor(options: XhsMcpClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.XHS_MCP_URL ?? "http://127.0.0.1:18060")
      .trim()
      .replace(/\/+$/u, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 45_000;
  }

  private async requestJson(
    pathname: string,
    init: RequestInit = {},
    timeoutOverrideMs?: number,
  ): Promise<Record<string, unknown>> {
    this.requestCount++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutOverrideMs ?? this.timeoutMs);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${pathname}`, {
          ...init,
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            ...(init.headers ?? {}),
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Cannot reach xiaohongshu-mcp at ${this.baseUrl} (${msg}). Make sure the xiaohongshu-mcp service is running.`,
        );
      }
      const text = await response.text();
      let payload: Record<string, unknown> = {};
      if (text) {
        try {
          payload = JSON.parse(text) as Record<string, unknown>;
        } catch {
          throw new Error(`Invalid JSON from ${pathname} (HTTP ${response.status}): ${text.slice(0, 160)}`);
        }
      }
      if (!response.ok || payload.success === false) {
        const msg = pickString(payload, ["error", "message", "details"]) ?? `HTTP ${response.status}`;
        throw new Error(`xiaohongshu-mcp ${pathname} failed: ${msg}`);
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  async checkLoginStatus(): Promise<XhsLoginStatus> {
    const payload = await this.requestJson("/api/v1/login/status", { method: "GET" });
    const data = asRecord(payload.data) ?? payload;
    return {
      isLoggedIn: Boolean(data.is_logged_in ?? data.isLoggedIn ?? data.logged_in),
      userId: pickString(data, ["user_id", "userId"]),
      nickname: pickString(data, ["nickname", "nickName", "nick_name", "username"]),
    };
  }

  async getLoginQrcode(): Promise<XhsLoginQrcode> {
    const payload = await this.requestJson(
      "/api/v1/login/qrcode",
      { method: "GET" },
      120_000,
    );
    const data = asRecord(payload.data) ?? payload;
    const rawTimeout = Number(data.timeout ?? 300);
    return {
      isLoggedIn: Boolean(data.is_logged_in ?? data.isLoggedIn ?? data.logged_in),
      timeoutSeconds: Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.round(rawTimeout) : 300,
      imageDataUrl: pickString(data, ["img", "image", "qrcode"]),
    };
  }

  async searchFeeds(
    keyword: string,
    filters?: XhsSearchFilters,
  ): Promise<XhsNormalizedNote[]> {
    const payload = await this.requestJson("/api/v1/feeds/search", {
      method: "POST",
      body: JSON.stringify(filters ? { keyword, filters } : { keyword }),
    });
    const rawData = payload.data;
    const list = Array.isArray(rawData)
      ? rawData
      : Array.isArray(asRecord(rawData)?.feeds)
        ? (asRecord(rawData)?.feeds as unknown[])
        : Array.isArray(asRecord(rawData)?.items)
          ? (asRecord(rawData)?.items as unknown[])
          : [];

    const notes: XhsNormalizedNote[] = [];
    for (const item of list) {
      const normalized = normalizeXhsNote(item);
      if (normalized) notes.push(normalized);
    }
    return notes;
  }

  async getFeedDetail(
    feedId: string,
    xsecToken: string,
    loadAllComments = true,
  ): Promise<XhsNormalizedNote | null> {
    const payload = await this.requestJson("/api/v1/feeds/detail", {
      method: "POST",
      body: JSON.stringify({
        feed_id: feedId,
        xsec_token: xsecToken,
        load_all_comments: loadAllComments,
      }),
    });
    return normalizeXhsNote(payload.data ?? payload, {
      fallbackFeedId: feedId,
      fallbackXsecToken: xsecToken,
    });
  }
}
