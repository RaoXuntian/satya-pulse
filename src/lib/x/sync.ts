import { LocalSqliteStore, maxSnowflake } from "../sqlite/node-db.ts";
import { TARGET_USERNAME } from "../sqlite/schema.ts";
import { XApiClient, XApiError } from "./client.ts";

export interface SyncOptions {
  /** Lookback window in days when no prior cursor exists (default: 7 for replies/mentions, 90 for Satya's own posts). */
  readonly days?: number;
  /** Max pages of Satya's own timeline to pull in one run (default: 2 -> up to 200 authored posts). */
  readonly maxTimelinePages?: number;
  /** Max pages of @satyanadella mentions to pull in one run (default: 2 -> up to 200 mentions). */
  readonly maxMentionPages?: number;
  /** Max pages of replies per active conversation batch (default: 2). */
  readonly maxReplyPages?: number;
  /** Max recent Satya root posts to inspect for quotes/replies (default: 8). */
  readonly maxActiveRoots?: number;
  /** Hard ceiling on total HTTP requests in a single run so credit usage stays predictable (default: 25). */
  readonly maxRequests?: number;
  /** Optional progress logger. */
  readonly log?: (message: string) => void;
}

export interface SyncOutcome {
  readonly status: "succeeded" | "partial" | "failed";
  readonly httpRequests: number;
  readonly postsFetched: number;
  readonly postsSaved: number;
  readonly usersSaved: number;
  readonly estimatedUsd: number;
  readonly warnings: readonly string[];
}

export async function syncSatyaToSqlite(
  store: LocalSqliteStore,
  client: XApiClient,
  options: SyncOptions = {},
): Promise<SyncOutcome> {
  const days = Math.max(1, Math.min(365, options.days ?? 30));
  const maxTimelinePages = Math.max(1, options.maxTimelinePages ?? 2);
  const maxMentionPages = Math.max(0, options.maxMentionPages ?? 2);
  const maxReplyPages = Math.max(0, options.maxReplyPages ?? 2);
  const maxActiveRoots = Math.max(0, options.maxActiveRoots ?? 8);
  const maxRequests = Math.max(2, options.maxRequests ?? 25);
  const log = options.log ?? ((msg: string) => console.log(msg));

  const timelineCursorBefore = store.getCursor("timeline");
  const mode = timelineCursorBefore?.sinceId ? "incremental" : "backfill";
  const runId = store.beginSyncRun(mode);

  let postsFetched = 0;
  let postsSaved = 0;
  let usersSaved = 0;
  const warnings: string[] = [];
  const budgetRemaining = () => maxRequests - client.stats.httpRequests;

  try {
    // 1. Resolve or refresh @satyanadella profile
    log(`[1/5] Resolving @${TARGET_USERNAME} profile...`);
    const targetProfile = await client.resolveUserByUsername(TARGET_USERNAME);
    store.transaction(() => {
      store.setMeta("target_user_id", targetProfile.id);
      store.setMeta("target_username", targetProfile.username ?? TARGET_USERNAME);
      usersSaved += store.upsertUsers([targetProfile]);
    });
    log(`      Target @${targetProfile.username} (id=${targetProfile.id}, followers=${targetProfile.followersCount ?? "?"})`);

    // 2. Sync Satya's authored timeline (supports up to 3,200 historical posts; not limited to 7 days!)
    if (budgetRemaining() > 0) {
      const cursor = store.getCursor("timeline");
      const startTime = cursor?.sinceId
        ? undefined
        : new Date(Date.now() - days * 86_400_000).toISOString();
      log(`[2/5] Syncing @${TARGET_USERNAME} authored timeline (${cursor?.sinceId ? `since_id=${cursor.sinceId}` : `last ${days}d`})...`);

      let pageToken: string | null = null;
      let newestId: string | null = cursor?.sinceId ?? null;
      let pages = 0;

      while (pages < maxTimelinePages && budgetRemaining() > 0) {
        const page = await client.fetchUserTweets(targetProfile.id, {
          sinceId: cursor?.sinceId ?? null,
          startTime,
          paginationToken: pageToken,
          maxResults: 100,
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

    // 3. Refresh public_metrics on recent 7-day Satya posts if this is an incremental run
    //    so we know WHICH roots actually gained new replies or quotes (saves 70-90% API calls!).
    const recentRootsBefore = store.getRecentAuthoredRoots(7);
    const previousCounts = new Map<string, { replies: number; quotes: number }>();
    for (const root of recentRootsBefore) {
      const replyCur = store.getCursor(`replies:${root.id}`);
      const quoteCur = store.getCursor(`quotes:${root.id}`);
      previousCounts.set(root.id, {
        replies: replyCur?.lastKnownCount ?? -1,
        quotes: quoteCur?.lastKnownCount ?? -1,
      });
    }

    if (mode === "incremental" && recentRootsBefore.length > 0 && budgetRemaining() > 0) {
      try {
        const refreshed = await client.lookupTweetsByIds(
          recentRootsBefore.map((r) => r.id),
          "timeline",
        );
        store.transaction(() => {
          usersSaved += store.upsertUsers(refreshed.users);
          store.upsertPosts(refreshed.posts);
        });
      } catch (err) {
        warnings.push(`Metrics refresh skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 4. Sync @satyanadella direct mentions
    if (maxMentionPages > 0 && budgetRemaining() > 0) {
      const cursor = store.getCursor("mentions");
      const mentionLookbackDays = Math.min(days, 7);
      const startTime = cursor?.sinceId
        ? undefined
        : new Date(Date.now() - mentionLookbackDays * 86_400_000).toISOString();
      log(`[3/5] Syncing @${TARGET_USERNAME} mentions (${cursor?.sinceId ? `since_id=${cursor.sinceId}` : `last ${mentionLookbackDays}d`})...`);

      try {
        let pageToken: string | null = null;
        let newestId: string | null = cursor?.sinceId ?? null;
        let pages = 0;

        while (pages < maxMentionPages && budgetRemaining() > 0) {
          const page = await client.fetchUserMentions(targetProfile.id, {
            sinceId: cursor?.sinceId ?? null,
            startTime,
            paginationToken: pageToken,
            maxResults: 100,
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

    // 5. Sync recent 7-day conversation replies & quote tweets for active Satya root posts
    const activeRoots = store.getRecentAuthoredRoots(7).slice(0, maxActiveRoots);
    if (activeRoots.length > 0 && maxReplyPages > 0 && budgetRemaining() > 0) {
      log(`[4/5] Checking replies & quotes across ${activeRoots.length} recent Satya posts (7d window)...`);

      for (const root of activeRoots) {
        if (budgetRemaining() <= 0) break;
        const prev = previousCounts.get(root.id) ?? { replies: -1, quotes: -1 };
        const replyCursor = store.getCursor(`replies:${root.id}`);

        // Only query replies if reply_count > 0 AND increased since our last check (or never synced).
        if (root.replyCount > 0 && (replyCursor === null || root.replyCount > prev.replies)) {
          try {
            let nextToken: string | null = null;
            let newestReplyId = replyCursor?.sinceId ?? null;
            let pages = 0;

            while (pages < maxReplyPages && budgetRemaining() > 0) {
              const page = await client.searchRecentReplies([root.conversationId], {
                sinceId: replyCursor?.sinceId ?? null,
                startTime: replyCursor?.sinceId ? undefined : root.createdAt,
                nextToken,
                maxResults: 100,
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

              log(`      Replies for ${root.id} (page ${pages}): ${page.posts.length} replies`);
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

        // Only query quote_tweets if quote_count > 0 AND increased since last check, stopping at high-water ID!
        if (budgetRemaining() <= 0) break;
        const quoteCursor = store.getCursor(`quotes:${root.id}`);
        if (root.quoteCount > 0 && (quoteCursor === null || root.quoteCount > prev.quotes)) {
          try {
            const page = await client.fetchQuoteTweets(root.id, { maxResults: 50 });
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
            log(`      Quotes for ${root.id}: ${freshQuotes.length} new quotes`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            warnings.push(`Quotes(${root.id}): ${msg}`);
            store.saveCursor({ streamKey: `quotes:${root.id}`, status: "error", errorDetail: msg });
            if (err instanceof XApiError && err.code === "credits_exhausted") throw err;
          }
        }
      }
    }

    // 6. Batch-resolve any missing parent tweets in 1 single lookup request so thread trees connect cleanly
    const missingParents = store.findMissingParentIds(100);
    if (missingParents.length > 0 && budgetRemaining() > 0) {
      log(`[5/5] Resolving ${missingParents.length} missing parent tweets in 1 batch lookup...`);
      try {
        const resolved = await client.lookupTweetsByIds(missingParents, "parent_lookup");
        postsFetched += resolved.posts.length;
        store.transaction(() => {
          usersSaved += store.upsertUsers(resolved.users);
          postsSaved += store.upsertPosts(resolved.posts);
        });
      } catch (err) {
        warnings.push(`Parent lookup warning: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      log("[5/5] No unresolved parent tweets remaining (or request cap reached).");
    }

    const status = warnings.length > 0 ? "partial" : "succeeded";
    const summary = warnings.length > 0
      ? `Completed with ${warnings.length} warning(s): ${warnings.join(" | ")}`
      : `Synced ${postsSaved} posts and ${usersSaved} users across ${client.stats.httpRequests} X API requests.`;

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
      httpRequests: client.stats.httpRequests,
      postsFetched,
      postsSaved,
      usersSaved,
      estimatedUsd: client.estimatedUsd,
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
