import { LocalSqliteStore, maxSnowflake } from "../sqlite/node-db.ts";
import { TARGET_USERNAME } from "../sqlite/schema.ts";
import { XApiClient, XApiError } from "./client.ts";

export type SyncPreset = "daily" | "standard";

export interface SyncOptions {
  /** Cost profile preset (default: "daily" economy mode). */
  readonly preset?: SyncPreset;
  /** Lookback window in days when no prior timeline cursor exists (default: 30). */
  readonly days?: number;
  /** Days of recent Satya posts whose engagement metrics are refreshed in 1 batch lookup (default: 15). */
  readonly refreshWindowDays?: number;
  /** Days eligible for recent reply search (X API recent search hard limit: 7). */
  readonly replyWindowDays?: number;
  /** Max pages of Satya's own timeline to pull in one run. */
  readonly maxTimelinePages?: number;
  /** Max pages of @satyanadella mentions to pull in one run. */
  readonly maxMentionPages?: number;
  /** Max pages of replies per active conversation. */
  readonly maxReplyPages?: number;
  /** Max recent Satya root posts to inspect for replies/quotes. */
  readonly maxActiveRoots?: number;
  /** Hard ceiling on paid X API HTTP requests in a single run. */
  readonly maxRequests?: number;
  /** Hard ceiling on estimated USD spend before starting optional requests. */
  readonly maxUsd?: number;
  /** Page size for timeline requests (5..100). */
  readonly timelinePageSize?: number;
  /** Page size for mention requests (5..100). */
  readonly mentionPageSize?: number;
  /** Page size for reply search requests (10..100). */
  readonly replyPageSize?: number;
  /** Page size for quote tweet requests (10..100). */
  readonly quotePageSize?: number;
  /** Minimum new replies required before re-querying a root's replies. */
  readonly minReplyDelta?: number;
  /** Minimum new quotes required before re-querying a root's quotes. */
  readonly minQuoteDelta?: number;
  /** Include Satya's own reposts in timeline sync (default: true). */
  readonly includeReposts?: boolean;
  /** Request paid expansions=author_id ($0.01/user). Default: false (use free oEmbed instead). */
  readonly includeAuthors?: boolean;
  /** Max missing authors to enrich via free official publish.twitter.com/oembed ($0.00). */
  readonly maxOembedAuthors?: number;
  /** Max missing parent tweet IDs to resolve via /2/tweets?ids=... */
  readonly maxParentLookups?: number;
  /** Force refreshing @satyanadella profile even if cached within 7 days. */
  readonly refreshProfile?: boolean;
  /** Optional progress logger. */
  readonly log?: (message: string) => void;
}

export interface TrendingRootDelta {
  readonly id: string;
  readonly likeDelta: number;
  readonly repostDelta: number;
  readonly replyDelta: number;
  readonly quoteDelta: number;
}

export interface SyncOutcome {
  readonly status: "succeeded" | "partial" | "failed";
  readonly preset: SyncPreset;
  readonly httpRequests: number;
  readonly oembedRequests: number;
  readonly oembedResolved: number;
  readonly postsFetched: number;
  readonly postsSaved: number;
  readonly usersSaved: number;
  readonly estimatedUsd: number;
  readonly budgetStopped: boolean;
  readonly trendingRoots: readonly TrendingRootDelta[];
  readonly warnings: readonly string[];
}

const PRESET_DEFAULTS: Readonly<Record<SyncPreset, {
  maxTimelinePages: number;
  maxMentionPages: number;
  maxReplyPages: number;
  maxActiveRoots: number;
  maxRequests: number;
  maxUsd: number;
  timelinePageSize: number;
  mentionPageSize: number;
  replyPageSize: number;
  quotePageSize: number;
  minReplyDelta: number;
  minQuoteDelta: number;
  maxOembedAuthors: number;
  maxParentLookups: number;
}>> = {
  daily: {
    maxTimelinePages: 1,
    maxMentionPages: 1,
    maxReplyPages: 1,
    maxActiveRoots: 6,
    maxRequests: 12,
    maxUsd: 0.5,
    timelinePageSize: 20,
    mentionPageSize: 20,
    replyPageSize: 20,
    quotePageSize: 15,
    minReplyDelta: 5,
    minQuoteDelta: 3,
    maxOembedAuthors: 30,
    maxParentLookups: 0,
  },
  standard: {
    maxTimelinePages: 2,
    maxMentionPages: 2,
    maxReplyPages: 2,
    maxActiveRoots: 8,
    maxRequests: 25,
    maxUsd: 5.0,
    timelinePageSize: 100,
    mentionPageSize: 100,
    replyPageSize: 100,
    quotePageSize: 50,
    minReplyDelta: 1,
    minQuoteDelta: 1,
    maxOembedAuthors: 50,
    maxParentLookups: 100,
  },
};

export async function syncSatyaToSqlite(
  store: LocalSqliteStore,
  client: XApiClient,
  options: SyncOptions = {},
): Promise<SyncOutcome> {
  const preset: SyncPreset = options.preset === "standard" ? "standard" : "daily";
  const defaults = PRESET_DEFAULTS[preset];

  const days = Math.max(1, Math.min(365, options.days ?? 30));
  const refreshWindowDays = Math.max(1, Math.min(90, options.refreshWindowDays ?? 15));
  const replyWindowDays = Math.max(1, Math.min(7, options.replyWindowDays ?? 7));
  const maxTimelinePages = Math.max(1, options.maxTimelinePages ?? defaults.maxTimelinePages);
  const maxMentionPages = Math.max(0, options.maxMentionPages ?? defaults.maxMentionPages);
  const maxReplyPages = Math.max(0, options.maxReplyPages ?? defaults.maxReplyPages);
  const maxActiveRoots = Math.max(0, options.maxActiveRoots ?? defaults.maxActiveRoots);
  const maxRequests = Math.max(1, options.maxRequests ?? defaults.maxRequests);
  const maxUsd = Math.max(0.01, options.maxUsd ?? defaults.maxUsd);
  const timelinePageSize = Math.max(5, Math.min(100, options.timelinePageSize ?? defaults.timelinePageSize));
  const mentionPageSize = Math.max(5, Math.min(100, options.mentionPageSize ?? defaults.mentionPageSize));
  const replyPageSize = Math.max(10, Math.min(100, options.replyPageSize ?? defaults.replyPageSize));
  const quotePageSize = Math.max(10, Math.min(100, options.quotePageSize ?? defaults.quotePageSize));
  const minReplyDelta = Math.max(1, options.minReplyDelta ?? defaults.minReplyDelta);
  const minQuoteDelta = Math.max(1, options.minQuoteDelta ?? defaults.minQuoteDelta);
  const includeReposts = options.includeReposts ?? true;
  const includeAuthors = options.includeAuthors ?? false;
  const maxOembedAuthors = Math.max(0, options.maxOembedAuthors ?? defaults.maxOembedAuthors);
  const maxParentLookups = Math.max(0, Math.min(100, options.maxParentLookups ?? defaults.maxParentLookups));
  const refreshProfile = options.refreshProfile ?? false;
  const log = options.log ?? ((msg: string) => console.log(msg));

  const timelineCursorBefore = store.getCursor("timeline");
  const mode = timelineCursorBefore?.sinceId ? `${preset}-incremental` : `${preset}-backfill`;
  const runId = store.beginSyncRun(mode);

  let postsFetched = 0;
  let postsSaved = 0;
  let usersSaved = 0;
  let oembedResolved = 0;
  let budgetStopped = false;
  const warnings: string[] = [];
  const trendingRoots: TrendingRootDelta[] = [];

  const canSpendMore = () => {
    if (client.stats.httpRequests >= maxRequests) {
      budgetStopped = true;
      return false;
    }
    if (client.estimatedUsd >= maxUsd) {
      budgetStopped = true;
      return false;
    }
    return true;
  };

  try {
    // 1. Resolve target user ID (reuse cached ID if profile updated within 7 days to save $0.01/run)
    const cachedTargetId = store.getMeta("target_user_id");
    const cachedUpdatedAt = cachedTargetId ? store.getProfileUpdatedAt(cachedTargetId) : null;
    const profileAgeMs = cachedUpdatedAt ? Date.now() - Date.parse(cachedUpdatedAt) : Infinity;
    const needsProfileResolve =
      refreshProfile ||
      !cachedTargetId ||
      !Number.isFinite(profileAgeMs) ||
      profileAgeMs > 7 * 86_400_000;

    let targetUserId = cachedTargetId ?? "";
    if (needsProfileResolve && canSpendMore()) {
      log(`[1/6] Resolving @${TARGET_USERNAME} profile...`);
      const targetProfile = await client.resolveUserByUsername(TARGET_USERNAME);
      targetUserId = targetProfile.id;
      store.transaction(() => {
        store.setMeta("target_user_id", targetProfile.id);
        store.setMeta("target_username", targetProfile.username ?? TARGET_USERNAME);
        usersSaved += store.upsertUsers([targetProfile]);
      });
      log(`      Target @${targetProfile.username} (id=${targetProfile.id}, followers=${targetProfile.followersCount ?? "?"})`);
    } else {
      log(`[1/6] Reusing cached @${TARGET_USERNAME} profile (id=${targetUserId}, $0.00).`);
    }

    // 2. Sync Satya's authored timeline (including reposts by default; no paid author expansion)
    if (canSpendMore()) {
      const cursor = store.getCursor("timeline");
      const startTime = cursor?.sinceId
        ? undefined
        : new Date(Date.now() - days * 86_400_000).toISOString();
      log(`[2/6] Syncing @${TARGET_USERNAME} timeline (${cursor?.sinceId ? `since_id=${cursor.sinceId}` : `last ${days}d`}, pageSize=${timelinePageSize}, reposts=${includeReposts})...`);

      let pageToken: string | null = null;
      let newestId: string | null = cursor?.sinceId ?? null;
      let pages = 0;

      while (pages < maxTimelinePages && canSpendMore()) {
        const page = await client.fetchUserTweets(targetUserId, {
          sinceId: cursor?.sinceId ?? null,
          startTime,
          paginationToken: pageToken,
          maxResults: timelinePageSize,
          includeAuthors,
          includeReposts,
        });
        pages++;
        postsFetched += page.posts.length;
        newestId = maxSnowflake(newestId, page.newestId);

        store.transaction(() => {
          usersSaved += store.upsertUsers(page.users);
          postsSaved += store.upsertPosts(page.posts);
          store.saveCursor({
            streamKey: "timeline",
            sinceId: newestId,
            nextToken: page.nextToken,
            status: page.nextToken && pages >= maxTimelinePages ? "partial" : "complete",
          });
        });

        log(`      Timeline page ${pages}: ${page.posts.length} posts`);
        if (!page.nextToken || page.posts.length === 0) break;
        pageToken = page.nextToken;
      }
    }

    // 3. Batch-refresh engagement metrics across the last 7-15 days in 1 lookup call
    //    so older posts that suddenly go viral are detected cheaply.
    const rootsBeforeRefresh = store.getRecentAuthoredRoots(refreshWindowDays);
    const prevMetricsByRoot = new Map<string, {
      likes: number;
      reposts: number;
      replies: number;
      quotes: number;
      cursorReplies: number;
      cursorQuotes: number;
    }>();

    for (const root of rootsBeforeRefresh) {
      const replyCur = store.getCursor(`replies:${root.id}`);
      const quoteCur = store.getCursor(`quotes:${root.id}`);
      prevMetricsByRoot.set(root.id, {
        likes: root.likeCount,
        reposts: root.repostCount,
        replies: root.replyCount,
        quotes: root.quoteCount,
        cursorReplies: replyCur?.lastKnownCount ?? -1,
        cursorQuotes: quoteCur?.lastKnownCount ?? -1,
      });
    }

    if (rootsBeforeRefresh.length > 0 && canSpendMore()) {
      log(`[3/6] Refreshing metrics for ${rootsBeforeRefresh.length} Satya root posts (${refreshWindowDays}d window, 1 batch lookup)...`);
      try {
        const refreshed = await client.lookupTweetsByIds(
          rootsBeforeRefresh.map((r) => r.id),
          "timeline",
          { includeAuthors },
        );
        store.transaction(() => {
          usersSaved += store.upsertUsers(refreshed.users);
          store.upsertPosts(refreshed.posts);
        });

        const rootsAfter = store.getRecentAuthoredRoots(refreshWindowDays);
        for (const root of rootsAfter) {
          const prev = prevMetricsByRoot.get(root.id);
          if (!prev) continue;
          const likeDelta = Math.max(0, root.likeCount - prev.likes);
          const repostDelta = Math.max(0, root.repostCount - prev.reposts);
          const replyDelta = Math.max(0, root.replyCount - prev.replies);
          const quoteDelta = Math.max(0, root.quoteCount - prev.quotes);
          if (likeDelta > 0 || repostDelta > 0 || replyDelta > 0 || quoteDelta > 0) {
            trendingRoots.push({ id: root.id, likeDelta, repostDelta, replyDelta, quoteDelta });
          }
        }
        if (trendingRoots.length > 0) {
          trendingRoots.sort(
            (a, b) =>
              b.replyDelta + b.quoteDelta * 2 + Math.floor(b.likeDelta / 10) -
              (a.replyDelta + a.quoteDelta * 2 + Math.floor(a.likeDelta / 10)),
          );
          log(`      Detected ${trendingRoots.length} root post(s) with new engagement.`);
        }
      } catch (err) {
        warnings.push(`Metrics refresh skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 4. Lite @satyanadella mentions (incremental since_id, no paid author expansion)
    if (maxMentionPages > 0 && canSpendMore()) {
      const cursor = store.getCursor("mentions");
      const mentionLookbackDays = Math.min(days, 7);
      const startTime = cursor?.sinceId
        ? undefined
        : new Date(Date.now() - mentionLookbackDays * 86_400_000).toISOString();
      log(`[4/6] Syncing @${TARGET_USERNAME} mentions (${cursor?.sinceId ? `since_id=${cursor.sinceId}` : `last ${mentionLookbackDays}d`}, pageSize=${mentionPageSize})...`);

      try {
        let pageToken: string | null = null;
        let newestId: string | null = cursor?.sinceId ?? null;
        let pages = 0;

        while (pages < maxMentionPages && canSpendMore()) {
          const page = await client.fetchUserMentions(targetUserId, {
            sinceId: cursor?.sinceId ?? null,
            startTime,
            paginationToken: pageToken,
            maxResults: mentionPageSize,
            includeAuthors,
          });
          pages++;
          postsFetched += page.posts.length;
          newestId = maxSnowflake(newestId, page.newestId);

          store.transaction(() => {
            usersSaved += store.upsertUsers(page.users);
            postsSaved += store.upsertPosts(page.posts);
            store.saveCursor({
              streamKey: "mentions",
              sinceId: newestId,
              nextToken: page.nextToken,
              status: page.nextToken && pages >= maxMentionPages ? "partial" : "complete",
            });
          });

          log(`      Mentions page ${pages}: ${page.posts.length} mentions`);
          if (!page.nextToken || page.posts.length === 0) break;
          pageToken = page.nextToken;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Mentions stream warning: ${msg}`);
        store.saveCursor({ streamKey: "mentions", status: "error", errorDetail: msg });
        if (err instanceof XApiError && (err.code === "credits_exhausted" || err.code === "unauthorized")) {
          throw err;
        }
      }
    }

    // 5. Delta-gated replies (within 7d) & quotes (within 15d), prioritized by largest engagement jump
    const replyCutoffMs = Date.now() - replyWindowDays * 86_400_000;
    const allRoots = store.getRecentAuthoredRoots(refreshWindowDays);
    const prioritizedRoots = [...allRoots]
      .sort((a, b) => {
        const prevA = prevMetricsByRoot.get(a.id);
        const prevB = prevMetricsByRoot.get(b.id);
        const deltaA =
          (prevA ? Math.max(0, a.replyCount - Math.max(0, prevA.cursorReplies)) : a.replyCount) +
          (prevA ? Math.max(0, a.quoteCount - Math.max(0, prevA.cursorQuotes)) : a.quoteCount) * 2;
        const deltaB =
          (prevB ? Math.max(0, b.replyCount - Math.max(0, prevB.cursorReplies)) : b.replyCount) +
          (prevB ? Math.max(0, b.quoteCount - Math.max(0, prevB.cursorQuotes)) : b.quoteCount) * 2;
        return deltaB - deltaA || (BigInt(b.id) > BigInt(a.id) ? 1 : -1);
      })
      .slice(0, maxActiveRoots);

    if (prioritizedRoots.length > 0 && (maxReplyPages > 0 || quotePageSize > 0) && canSpendMore()) {
      log(`[5/6] Checking delta-gated replies (${replyWindowDays}d, >=${minReplyDelta}) & quotes (${refreshWindowDays}d, >=${minQuoteDelta}) across up to ${prioritizedRoots.length} roots...`);

      for (const root of prioritizedRoots) {
        const prev = prevMetricsByRoot.get(root.id);
        const replyCursor = store.getCursor(`replies:${root.id}`);
        const quoteCursor = store.getCursor(`quotes:${root.id}`);
        const inReplyWindow = Date.parse(root.createdAt) >= replyCutoffMs;

        const replyDeltaSinceCursor =
          replyCursor === null ? root.replyCount : root.replyCount - (prev?.cursorReplies ?? root.replyCount);
        const shouldFetchReplies =
          inReplyWindow &&
          maxReplyPages > 0 &&
          root.replyCount > 0 &&
          (replyCursor === null || replyDeltaSinceCursor >= minReplyDelta);

        if (shouldFetchReplies && canSpendMore()) {
          try {
            let nextToken: string | null = null;
            let newestReplyId = replyCursor?.sinceId ?? null;
            let pages = 0;

            while (pages < maxReplyPages && canSpendMore()) {
              const page = await client.searchRecentReplies([root.conversationId], {
                sinceId: replyCursor?.sinceId ?? null,
                startTime: replyCursor?.sinceId ? undefined : root.createdAt,
                nextToken,
                maxResults: replyPageSize,
                includeAuthors,
              });
              pages++;
              postsFetched += page.posts.length;
              newestReplyId = maxSnowflake(newestReplyId, page.newestId);

              store.transaction(() => {
                usersSaved += store.upsertUsers(page.users);
                postsSaved += store.upsertPosts(page.posts);
                store.saveCursor({
                  streamKey: `replies:${root.id}`,
                  sinceId: newestReplyId,
                  nextToken: page.nextToken,
                  lastKnownCount: root.replyCount,
                  status: page.nextToken && pages >= maxReplyPages ? "partial" : "complete",
                });
              });

              log(`      Replies for ${root.id} (page ${pages}, +${replyDeltaSinceCursor}): ${page.posts.length} replies`);
              if (!page.nextToken || page.posts.length === 0) break;
              nextToken = page.nextToken;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            warnings.push(`Replies(${root.id}): ${msg}`);
            store.saveCursor({ streamKey: `replies:${root.id}`, status: "error", errorDetail: msg });
            if (err instanceof XApiError && err.code === "credits_exhausted") throw err;
          }
        }

        const quoteDeltaSinceCursor =
          quoteCursor === null ? root.quoteCount : root.quoteCount - (prev?.cursorQuotes ?? root.quoteCount);
        const shouldFetchQuotes =
          root.quoteCount > 0 &&
          (quoteCursor === null || quoteDeltaSinceCursor >= minQuoteDelta);

        if (shouldFetchQuotes && canSpendMore()) {
          try {
            const page = await client.fetchQuoteTweets(root.id, {
              maxResults: quotePageSize,
              includeAuthors,
            });
            const highWater = quoteCursor?.sinceId ?? null;
            const freshQuotes = highWater
              ? page.posts.filter((p) => BigInt(p.id) > BigInt(highWater))
              : page.posts;
            postsFetched += freshQuotes.length;
            const newestQuoteId = maxSnowflake(highWater, page.newestId);

            store.transaction(() => {
              usersSaved += store.upsertUsers(page.users);
              postsSaved += store.upsertPosts(freshQuotes);
              store.saveCursor({
                streamKey: `quotes:${root.id}`,
                sinceId: newestQuoteId,
                lastKnownCount: root.quoteCount,
                status: "complete",
              });
            });
            log(`      Quotes for ${root.id} (+${quoteDeltaSinceCursor}): ${freshQuotes.length} new quotes`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            warnings.push(`Quotes(${root.id}): ${msg}`);
            store.saveCursor({ streamKey: `quotes:${root.id}`, status: "error", errorDetail: msg });
            if (err instanceof XApiError && err.code === "credits_exhausted") throw err;
          }
        }
      }
    }

    // Optional batch parent resolution (off in daily preset to avoid extra paid reads)
    if (maxParentLookups > 0 && canSpendMore()) {
      const missingParents = store.findMissingParentIds(maxParentLookups);
      if (missingParents.length > 0) {
        log(`      Resolving ${missingParents.length} missing parent tweets...`);
        try {
          const resolved = await client.lookupTweetsByIds(missingParents, "parent_lookup", {
            includeAuthors,
          });
          postsFetched += resolved.posts.length;
          store.transaction(() => {
            usersSaved += store.upsertUsers(resolved.users);
            postsSaved += store.upsertPosts(resolved.posts);
          });
        } catch (err) {
          warnings.push(`Parent lookup warning: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // 6. Free official oEmbed author enrichment ($0.00, does not count against X API budget!)
    if (maxOembedAuthors > 0) {
      const missingAuthors = store.findPostsWithMissingAuthorInfo(maxOembedAuthors);
      if (missingAuthors.length > 0) {
        log(`[6/6] Enriching ${missingAuthors.length} missing author(s) via free oEmbed ($0.00)...`);
        const enrichedUsers: {
          id: string;
          username: string | null;
          name: string | null;
          avatarUrl: null;
          verifiedType: null;
          followersCount: null;
          followingCount: null;
          tweetCount: null;
        }[] = [];

        const chunkSize = 3;
        for (let i = 0; i < missingAuthors.length; i += chunkSize) {
          const chunk = missingAuthors.slice(i, i + chunkSize);
          const results = await Promise.all(
            chunk.map(async (entry) => ({
              authorId: entry.authorId,
              profile: await client.fetchOEmbedAuthor(entry.postId),
            })),
          );
          for (const item of results) {
            if (item.profile) {
              enrichedUsers.push({
                id: item.authorId,
                username: item.profile.username,
                name: item.profile.name,
                avatarUrl: null,
                verifiedType: null,
                followersCount: null,
                followingCount: null,
                tweetCount: null,
              });
            }
          }
          if (i + chunkSize < missingAuthors.length) {
            await delay(120);
          }
        }

        if (enrichedUsers.length > 0) {
          store.transaction(() => {
            oembedResolved = store.upsertUsers(enrichedUsers);
          });
          usersSaved += oembedResolved;
        }
        log(`      oEmbed resolved ${oembedResolved}/${missingAuthors.length} author(s) at $0.00.`);
      } else {
        log("[6/6] All cached authors already have display names/handles.");
      }
    } else {
      log("[6/6] oEmbed enrichment skipped (--max-oembed 0).");
    }

    if (budgetStopped) {
      warnings.push(`Stopped optional paid streams at budget cap (maxRequests=${maxRequests}, maxUsd=$${maxUsd.toFixed(2)}).`);
    }

    const status = warnings.length > 0 ? "partial" : "succeeded";
    const summary = warnings.length > 0
      ? `Preset=${preset}; saved ${postsSaved} posts, ${oembedResolved} free oEmbed authors. Warnings: ${warnings.join(" | ")}`
      : `Preset=${preset}; synced ${postsSaved} posts and ${usersSaved} users (${oembedResolved} via free oEmbed) across ${client.stats.httpRequests} X API requests.`;

    store.finishSyncRun(runId, {
      status,
      httpRequests: client.stats.httpRequests,
      postsFetched,
      postsSaved,
      usersSaved,
      estimatedUsd: client.estimatedUsd,
      summary,
    });
    store.compact();

    return {
      status,
      preset,
      httpRequests: client.stats.httpRequests,
      oembedRequests: client.stats.oembedRequests,
      oembedResolved,
      postsFetched,
      postsSaved,
      usersSaved,
      estimatedUsd: client.estimatedUsd,
      budgetStopped,
      trendingRoots,
      warnings,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    store.finishSyncRun(runId, {
      status: postsSaved > 0 ? "partial" : "failed",
      httpRequests: client.stats.httpRequests,
      postsFetched,
      postsSaved,
      usersSaved,
      estimatedUsd: client.estimatedUsd,
      summary: message,
    });
    throw error;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
