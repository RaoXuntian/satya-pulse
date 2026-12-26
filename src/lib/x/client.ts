import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PostReferenceInput, UpsertPostInput } from "../sqlite/node-db.ts";
import type { UserProfile } from "../sqlite/schema.ts";

const X_API_ORIGIN = "https://api.x.com";
const RECENT_SEARCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const RECENT_SEARCH_SAFETY_MARGIN_MS = 5 * 60 * 1000;

const TWEET_FIELDS = [
  "id",
  "text",
  "author_id",
  "lang",
  "created_at",
  "conversation_id",
  "referenced_tweets",
  "public_metrics",
  "withheld",
].join(",");

const USER_FIELDS = [
  "id",
  "username",
  "name",
  "profile_image_url",
  "public_metrics",
  "verified_type",
].join(",");

export type XApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "credits_exhausted"
  | "rate_limited"
  | "bad_request"
  | "upstream_error"
  | "network_error";

export class XApiError extends Error {
  readonly status: number;
  readonly code: XApiErrorCode;
  readonly retryAtMs: number | null;

  constructor(
    status: number,
    code: XApiErrorCode,
    message: string,
    retryAtMs: number | null = null,
  ) {
    super(message);
    this.name = "XApiError";
    this.status = status;
    this.code = code;
    this.retryAtMs = retryAtMs;
  }
}

export interface XPageResponse {
  readonly posts: readonly UpsertPostInput[];
  readonly users: readonly UserProfile[];
  readonly nextToken: string | null;
  readonly newestId: string | null;
  readonly oldestId: string | null;
  readonly resultCount: number;
}

export interface XClientStats {
  httpRequests: number;
  oembedRequests: number;
  postResourcesRead: Set<string>;
  userResourcesRead: Set<string>;
}

export interface XApiClientOptions {
  bearerToken: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  envFilePath?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof globalThis.fetch;
}

interface RawXUser {
  id?: string;
  username?: string;
  name?: string;
  profile_image_url?: string;
  verified_type?: string;
  public_metrics?: {
    followers_count?: number;
    following_count?: number;
    tweet_count?: number;
  };
}

interface RawXTweet {
  id?: string;
  text?: string;
  author_id?: string;
  lang?: string;
  created_at?: string;
  conversation_id?: string;
  withheld?: Record<string, unknown>;
  referenced_tweets?: { type?: string; id?: string }[];
  public_metrics?: {
    like_count?: number;
    retweet_count?: number;
    reply_count?: number;
    quote_count?: number;
    bookmark_count?: number;
    impression_count?: number;
  };
}

export function clampRecentSearchStartTime(startTimeIso: string, nowMs = Date.now()): string {
  const floorMs = nowMs - RECENT_SEARCH_WINDOW_MS + RECENT_SEARCH_SAFETY_MARGIN_MS;
  const parsed = Date.parse(startTimeIso);
  if (!Number.isFinite(parsed) || parsed < floorMs) {
    return new Date(floorMs).toISOString();
  }
  return new Date(parsed).toISOString();
}

function mapRawUser(raw: RawXUser): UserProfile | null {
  if (!raw.id || !/^\d+$/.test(raw.id)) return null;
  return {
    id: raw.id,
    username: raw.username?.trim() || null,
    name: raw.name?.trim() || null,
    avatarUrl: raw.profile_image_url?.trim() || null,
    verifiedType: raw.verified_type?.trim() || null,
    followersCount: typeof raw.public_metrics?.followers_count === "number" ? raw.public_metrics.followers_count : null,
    followingCount: typeof raw.public_metrics?.following_count === "number" ? raw.public_metrics.following_count : null,
    tweetCount: typeof raw.public_metrics?.tweet_count === "number" ? raw.public_metrics.tweet_count : null,
  };
}

function mapRawTweet(raw: RawXTweet, discoveredVia: string, extras?: { isMention?: boolean; rootPostId?: string }): UpsertPostInput | null {
  if (!raw.id || !/^\d+$/.test(raw.id)) return null;
  const references: PostReferenceInput[] = (raw.referenced_tweets ?? [])
    .filter((ref): ref is { type: "replied_to" | "quoted" | "retweeted"; id: string } =>
      Boolean(ref.id && /^\d+$/.test(ref.id) && (ref.type === "replied_to" || ref.type === "quoted" || ref.type === "retweeted")),
    )
    .map((ref) => ({ type: ref.type, id: ref.id }));

  const withheld = raw.withheld !== undefined && raw.withheld !== null;
  return {
    id: raw.id,
    authorId: raw.author_id && /^\d+$/.test(raw.author_id) ? raw.author_id : null,
    text: withheld ? null : (typeof raw.text === "string" ? raw.text : null),
    lang: raw.lang?.trim() || null,
    createdAt: raw.created_at ?? null,
    conversationId: raw.conversation_id && /^\d+$/.test(raw.conversation_id) ? raw.conversation_id : null,
    availability: withheld ? "unavailable" : "available",
    discoveredVia,
    isMention: extras?.isMention,
    rootPostId: extras?.rootPostId ?? null,
    references,
    metrics: {
      likeCount: typeof raw.public_metrics?.like_count === "number" ? raw.public_metrics.like_count : null,
      repostCount: typeof raw.public_metrics?.retweet_count === "number" ? raw.public_metrics.retweet_count : null,
      replyCount: typeof raw.public_metrics?.reply_count === "number" ? raw.public_metrics.reply_count : null,
      quoteCount: typeof raw.public_metrics?.quote_count === "number" ? raw.public_metrics.quote_count : null,
      bookmarkCount: typeof raw.public_metrics?.bookmark_count === "number" ? raw.public_metrics.bookmark_count : null,
      impressionCount: typeof raw.public_metrics?.impression_count === "number" ? raw.public_metrics.impression_count : null,
    },
  };
}

export class XApiClient {
  private bearerToken: string;
  private refreshToken?: string;
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private readonly envFilePath?: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof globalThis.fetch;

  readonly stats: XClientStats = {
    httpRequests: 0,
    oembedRequests: 0,
    postResourcesRead: new Set<string>(),
    userResourcesRead: new Set<string>(),
  };

  constructor(options: XApiClientOptions) {
    if (!options.bearerToken?.trim()) {
      throw new Error("X_BEARER_TOKEN is required");
    }
    this.bearerToken = options.bearerToken.trim();
    this.refreshToken = options.refreshToken?.trim() || undefined;
    this.clientId = options.clientId?.trim() || undefined;
    this.clientSecret = options.clientSecret?.trim() || undefined;
    this.envFilePath = options.envFilePath;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /** Estimated UTC-day deduplicated X Pay-Per-Use spend ($0.005/post, $0.010/user). */
  get estimatedUsd(): number {
    return this.stats.postResourcesRead.size * 0.005 + this.stats.userResourcesRead.size * 0.01;
  }

  async resolveUserByUsername(username: string): Promise<UserProfile> {
    const clean = username.replace(/^@/, "").trim();
    const body = await this.getJson<{ data?: RawXUser }>(`/2/users/by/username/${encodeURIComponent(clean)}`, {
      "user.fields": USER_FIELDS,
    });
    const profile = body.data ? mapRawUser(body.data) : null;
    if (!profile) {
      throw new XApiError(200, "upstream_error", `User @${clean} returned empty or invalid payload`);
    }
    this.stats.userResourcesRead.add(profile.id);
    return profile;
  }

  async fetchUserTweets(
    userId: string,
    options: {
      sinceId?: string | null;
      startTime?: string;
      paginationToken?: string | null;
      maxResults?: number;
      includeAuthors?: boolean;
      includeReposts?: boolean;
    } = {},
  ): Promise<XPageResponse> {
    const query: Record<string, string> = {
      max_results: String(Math.max(5, Math.min(100, options.maxResults ?? 100))),
      "tweet.fields": TWEET_FIELDS,
    };
    if (options.includeReposts === false) query.exclude = "retweets";
    if (options.includeAuthors === true) {
      query.expansions = "author_id";
      query["user.fields"] = USER_FIELDS;
    }
    if (options.sinceId) query.since_id = options.sinceId;
    else if (options.startTime) query.start_time = options.startTime;
    if (options.paginationToken) query.pagination_token = options.paginationToken;

    return this.fetchTweetPage(`/2/users/${encodeURIComponent(userId)}/tweets`, query, "timeline");
  }

  async fetchUserMentions(
    userId: string,
    options: {
      sinceId?: string | null;
      startTime?: string;
      paginationToken?: string | null;
      maxResults?: number;
      includeAuthors?: boolean;
    } = {},
  ): Promise<XPageResponse> {
    const query: Record<string, string> = {
      max_results: String(Math.max(5, Math.min(100, options.maxResults ?? 100))),
      "tweet.fields": TWEET_FIELDS,
    };
    if (options.includeAuthors === true) {
      query.expansions = "author_id";
      query["user.fields"] = USER_FIELDS;
    }
    if (options.sinceId) query.since_id = options.sinceId;
    else if (options.startTime) query.start_time = options.startTime;
    if (options.paginationToken) query.pagination_token = options.paginationToken;

    return this.fetchTweetPage(`/2/users/${encodeURIComponent(userId)}/mentions`, query, "mentions", {
      isMention: true,
    });
  }

  async searchRecentReplies(
    conversationIds: readonly string[],
    options: {
      sinceId?: string | null;
      startTime?: string;
      nextToken?: string | null;
      maxResults?: number;
      includeAuthors?: boolean;
    } = {},
  ): Promise<XPageResponse> {
    if (conversationIds.length === 0) {
      return { posts: [], users: [], nextToken: null, newestId: null, oldestId: null, resultCount: 0 };
    }
    const clauses = conversationIds.map((id) => `conversation_id:${id}`);
    const searchExpr = clauses.length === 1
      ? `${clauses[0]} is:reply -is:retweet`
      : `(${clauses.join(" OR ")}) is:reply -is:retweet`;

    const query: Record<string, string> = {
      query: searchExpr,
      max_results: String(Math.max(10, Math.min(100, options.maxResults ?? 100))),
      "tweet.fields": TWEET_FIELDS,
    };
    if (options.includeAuthors === true) {
      query.expansions = "author_id";
      query["user.fields"] = USER_FIELDS;
    }
    // X API v2 Recent Search forbids passing since_id and start_time together!
    if (options.sinceId) {
      query.since_id = options.sinceId;
    } else if (options.startTime) {
      query.start_time = clampRecentSearchStartTime(options.startTime);
    }
    if (options.nextToken) {
      query.next_token = options.nextToken;
    }

    return this.fetchTweetPage("/2/tweets/search/recent", query, "replies_search", {
      rootPostId: conversationIds.length === 1 ? conversationIds[0] : undefined,
    });
  }

  async fetchQuoteTweets(
    tweetId: string,
    options: {
      paginationToken?: string | null;
      maxResults?: number;
      includeAuthors?: boolean;
    } = {},
  ): Promise<XPageResponse> {
    // Official X API rule: quote_tweets rejects since_id, until_id, start_time, and end_time.
    const query: Record<string, string> = {
      max_results: String(Math.max(10, Math.min(100, options.maxResults ?? 100))),
      "tweet.fields": TWEET_FIELDS,
    };
    if (options.includeAuthors === true) {
      query.expansions = "author_id";
      query["user.fields"] = USER_FIELDS;
    }
    if (options.paginationToken) query.pagination_token = options.paginationToken;

    return this.fetchTweetPage(`/2/tweets/${encodeURIComponent(tweetId)}/quote_tweets`, query, "quotes", {
      rootPostId: tweetId,
    });
  }

  async lookupTweetsByIds(
    ids: readonly string[],
    discoveredVia = "parent_lookup",
    options: { includeAuthors?: boolean } = {},
  ): Promise<{ readonly posts: readonly UpsertPostInput[]; readonly users: readonly UserProfile[] }> {
    const unique = [...new Set(ids.filter((id) => /^\d+$/.test(id)))].slice(0, 100);
    if (unique.length === 0) return { posts: [], users: [] };

    const query: Record<string, string> = {
      ids: unique.join(","),
      "tweet.fields": TWEET_FIELDS,
    };
    if (options.includeAuthors === true) {
      query.expansions = "author_id";
      query["user.fields"] = USER_FIELDS;
    }

    const body = await this.getJson<{
      data?: RawXTweet[];
      includes?: { users?: RawXUser[] };
    }>("/2/tweets", query);

    const posts = (body.data ?? [])
      .map((item) => mapRawTweet(item, discoveredVia))
      .filter((item): item is UpsertPostInput => item !== null);
    const users = (body.includes?.users ?? [])
      .map(mapRawUser)
      .filter((item): item is UserProfile => item !== null);

    for (const p of posts) this.stats.postResourcesRead.add(p.id);
    for (const u of users) this.stats.userResourcesRead.add(u.id);

    return { posts, users };
  }

  /**
   * Free official public oEmbed endpoint ($0.00). Does not require Bearer token and
   * does not count toward X API v2 paid requests or user read billing.
   */
  async fetchOEmbedAuthor(
    tweetId: string,
  ): Promise<{ readonly name: string | null; readonly username: string | null } | null> {
    if (!/^\d+$/.test(tweetId)) return null;
    this.stats.oembedRequests++;
    const oembedUrl = `https://publish.twitter.com/oembed?url=${encodeURIComponent(`https://x.com/i/status/${tweetId}`)}`;
    try {
      const res = await this.fetchImpl(oembedUrl, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(Math.min(this.timeoutMs, 10_000)),
      });
      if (!res.ok) return null;
      const payload = (await res.json()) as { author_name?: unknown; author_url?: unknown };
      const name = typeof payload.author_name === "string" && payload.author_name.trim()
        ? payload.author_name.trim()
        : null;
      let username: string | null = null;
      if (typeof payload.author_url === "string") {
        const match = /^https?:\/\/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?$/i.exec(
          payload.author_url.trim(),
        );
        if (match) username = match[1];
      }
      if (!name && !username) return null;
      return { name, username };
    } catch {
      return null;
    }
  }

  private async fetchTweetPage(
    endpointPath: string,
    query: Record<string, string>,
    discoveredVia: string,
    extras?: { isMention?: boolean; rootPostId?: string },
  ): Promise<XPageResponse> {
    const body = await this.getJson<{
      data?: RawXTweet[];
      includes?: { users?: RawXUser[] };
      meta?: {
        result_count?: number;
        next_token?: string;
        newest_id?: string;
        oldest_id?: string;
      };
    }>(endpointPath, query);

    const posts = (body.data ?? [])
      .map((item) => mapRawTweet(item, discoveredVia, extras))
      .filter((item): item is UpsertPostInput => item !== null);
    const users = (body.includes?.users ?? [])
      .map(mapRawUser)
      .filter((item): item is UserProfile => item !== null);

    for (const p of posts) this.stats.postResourcesRead.add(p.id);
    for (const u of users) this.stats.userResourcesRead.add(u.id);

    return {
      posts,
      users,
      nextToken: body.meta?.next_token ?? null,
      newestId: body.meta?.newest_id ?? posts[0]?.id ?? null,
      oldestId: body.meta?.oldest_id ?? posts.at(-1)?.id ?? null,
      resultCount: body.meta?.result_count ?? posts.length,
    };
  }

  private async tryRefreshOAuthToken(): Promise<boolean> {
    if (!this.refreshToken || !this.clientId) return false;
    const params = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: this.refreshToken,
      client_id: this.clientId,
    });
    const headers: Record<string, string> = {
      "content-type": "application/x-www-form-urlencoded",
    };
    if (this.clientSecret) {
      const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`, "utf8").toString("base64");
      headers.authorization = `Basic ${basic}`;
    }

    const res = await this.fetchImpl(`${X_API_ORIGIN}/2/oauth2/token`, {
      method: "POST",
      headers,
      body: params.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) return false;
    const payload = (await res.json()) as { access_token?: string; refresh_token?: string };
    if (!payload.access_token) return false;

    this.bearerToken = payload.access_token;
    if (payload.refresh_token) this.refreshToken = payload.refresh_token;
    this.persistRefreshedTokens();
    return true;
  }

  private persistRefreshedTokens(): void {
    const targetFile = this.envFilePath ?? path.resolve(process.cwd(), ".env.local");
    if (!existsSync(targetFile)) return;
    let content = readFileSync(targetFile, "utf8");
    const upsertLine = (key: string, value: string) => {
      const regex = new RegExp(`^${key}=.*$`, "m");
      if (regex.test(content)) content = content.replace(regex, `${key}=${value}`);
      else content = `${content.trimEnd()}\n${key}=${value}\n`;
    };
    upsertLine("X_BEARER_TOKEN", this.bearerToken);
    if (this.refreshToken) upsertLine("X_REFRESH_TOKEN", this.refreshToken);
    writeFileSync(targetFile, content, "utf8");
  }

  private async getJson<T>(endpointPath: string, query: Record<string, string>): Promise<T> {
    const url = new URL(endpointPath, X_API_ORIGIN);
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }

    let attempt = 0;
    let triedTokenRefresh = false;

    while (true) {
      attempt++;
      this.stats.httpRequests++;

      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method: "GET",
          headers: {
            authorization: `Bearer ${this.bearerToken}`,
            accept: "application/json",
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        if (attempt <= this.maxRetries) {
          await sleep(400 * attempt);
          continue;
        }
        throw new XApiError(0, "network_error", err instanceof Error ? err.message : "Network request failed");
      }

      if (res.status === 200) {
        return (await res.json()) as T;
      }

      const rawText = await res.text().catch(() => "");
      let parsedBody: { title?: string; detail?: string; type?: string } | null = null;
      try {
        parsedBody = JSON.parse(rawText) as { title?: string; detail?: string; type?: string };
      } catch {
        parsedBody = null;
      }
      const summary = [parsedBody?.title, parsedBody?.detail].filter(Boolean).join(": ") || `HTTP ${res.status}`;

      if (res.status === 401 && !triedTokenRefresh) {
        triedTokenRefresh = true;
        const refreshed = await this.tryRefreshOAuthToken().catch(() => false);
        if (refreshed) continue;
        throw new XApiError(
          401,
          "unauthorized",
          `X API 401 Unauthorized (${summary}). Check X_BEARER_TOKEN (note: OAuth 2.0 user access tokens expire after 2h unless X_CLIENT_ID + X_REFRESH_TOKEN or an App-Only Bearer Token is configured).`,
        );
      }

      if (res.status === 402 || parsedBody?.title === "UsageCapExceeded" || parsedBody?.type?.includes("usage-capped")) {
        throw new XApiError(res.status, "credits_exhausted", `X API credits/usage cap exhausted (${summary})`);
      }

      if (res.status === 429) {
        const resetEpochSec = Number(res.headers.get("x-rate-limit-reset") ?? "");
        const retryAtMs = Number.isFinite(resetEpochSec) && resetEpochSec > 0 ? resetEpochSec * 1000 : null;
        const waitMs = retryAtMs ? Math.max(0, retryAtMs - Date.now()) : 5_000;
        if (attempt <= this.maxRetries && waitMs <= 20_000) {
          await sleep(waitMs + 250);
          continue;
        }
        throw new XApiError(429, "rate_limited", `X API 429 Rate Limited on ${endpointPath} (${summary})`, retryAtMs);
      }

      if (res.status >= 500 && attempt <= this.maxRetries) {
        await sleep(500 * 2 ** (attempt - 1));
        continue;
      }

      if (res.status === 401) throw new XApiError(401, "unauthorized", summary);
      if (res.status === 403) throw new XApiError(403, "forbidden", `X API 403 Forbidden on ${endpointPath}: ${summary}`);
      if (res.status === 400) throw new XApiError(400, "bad_request", `X API 400 Bad Request on ${endpointPath}: ${summary}`);
      throw new XApiError(res.status, "upstream_error", `X API ${res.status} on ${endpointPath}: ${summary}`);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
