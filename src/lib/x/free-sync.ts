import type { LocalSqliteStore, UpsertPostInput } from "../sqlite/node-db.ts";
import { isMsftPost } from "../market/series.ts";
import { TARGET_USERNAME } from "../sqlite/schema.ts";
import { discoverSatyaPosts, mentionsSatya, storedReferences, type FreeSource } from "./free-discovery.ts";
import { fetchPublicPost, postTimeMs, PublicEndpointUnavailable, type PublicPost } from "./free-posts.ts";
import { isPostId } from "./post-links.ts";

export interface FreeSyncOptions {
  ids?: readonly string[];
  context?: boolean;
  msft?: boolean;
  /** The operator checked that X lists @satyanadella among the reply recipients. */
  replyMentions?: boolean;
  reference?: { type: "replied_to" | "quoted"; id: string };
  days?: number;
  limit?: number;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}

interface Entry extends PublicPost {
  source: FreeSource | "msft";
}

function isSatya(post: PublicPost) {
  return post.username.toLowerCase() === TARGET_USERNAME;
}

function saveEntries(store: LocalSqliteStore, entries: Entry[], reference: FreeSyncOptions["reference"]) {
  const now = new Date().toISOString();
  const addUser = store.db.prepare(
    "INSERT INTO users (id, username, name, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
  );
  const targetId = store.getTargetUserId();
  const posts: UpsertPostInput[] = [];
  let usersSaved = 0;
  for (const entry of entries) {
    // oEmbed supplies a handle, not a numeric user ID. Never infer identity from a cached handle.
    const authorId = isSatya(entry) ? targetId : `oembed:${entry.username.toLowerCase()}`;
    const authoredRoot = !reference && authorId === targetId;
    usersSaved += Number(addUser.run(authorId, entry.username, entry.name, now).changes);
    posts.push({
      id: entry.id,
      authorId,
      text: entry.text,
      lang: entry.lang,
      searchKeyword: entry.source === "msft" ? "$MSFT" : null,
      isMention: entry.source === "reply-mention",
      isReply: entry.source === "reply-mention",
      createdAt: new Date(postTimeMs(entry.id)).toISOString(),
      rootPostId: reference?.type === "replied_to" ? reference.id : authoredRoot ? entry.id : null,
      discoveredVia: `oembed:${entry.source}`,
      references: reference ? [reference] : [],
    });
  }
  // Only attach a parent when an explicit post ID was supplied. Leave other threads intact.
  return { postsSaved: store.upsertPosts(posts, now, { reconcile: false }), usersSaved };
}

export async function syncFree(store: LocalSqliteStore, options: FreeSyncOptions = {}) {
  const { ids, context, replyMentions, days = 30, limit = 20, dryRun = false, reference, fetchImpl = fetch } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("--limit must be 1–100");
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("--days must be 1–365");
  if (ids && (!ids.length || !ids.every(isPostId))) throw new Error("No valid X post IDs supplied");
  if (context && (ids || reference)) throw new Error("Use --context separately from manual links.");
  if (options.msft && (!ids || context || reference || replyMentions)) {
    throw new Error("Use --msft only with a separate batch of market links or IDs.");
  }
  if (replyMentions && (!ids || context || reference)) {
    throw new Error("Use --reply-mentions only with a separate batch of confirmed reply links or IDs.");
  }
  if (reference) {
    if (!ids || !isPostId(reference.id) || ids.some((id) => BigInt(id) <= BigInt(reference.id))) {
      throw new Error("Supply only links to replies or quotes newer than the referenced post.");
    }
    if (!store.queryOne("SELECT 1 FROM posts WHERE id = ? AND is_target_authored = 1", [reference.id])) {
      throw new Error("Import the referenced @satyanadella post first.");
    }
  }

  const startedAt = new Date().toISOString();
  const mode = options.msft ? "free-msft" : context ? "free-context" : ids ? "free-manual" : "free-discovery";
  const localIds = context ? storedReferences(store) : ids;
  const localSource: FreeSource = context ? "context" : replyMentions ? "reply-mention" : "manual";
  const { ids: candidates, searches, warnings } = localIds
    ? {
        ids: new Map<string, FreeSource>(localIds.map((id) => [id, localSource])),
        searches: 0,
        warnings: [] as string[],
      }
    : await discoverSatyaPosts(days, fetchImpl);
  const lookup = store.db.prepare("SELECT 1 FROM posts WHERE id = ?");
  const pending = [...candidates].filter(([id]) => !lookup.get(id));
  if (!ids) pending.sort(([a], [b]) => postTimeMs(b) - postTimeMs(a));
  const existing = candidates.size - pending.length;
  const entries: Entry[] = [];
  let requests = 0;
  let unrelated = 0;
  for (const [id, source] of pending.slice(0, limit)) {
    requests++;
    try {
      const post = await fetchPublicPost(id, fetchImpl);
      // URL paths can contain arbitrary handles. Only trust the author returned by X.
      const discussion = (source === "manual" || source === "github-related") && mentionsSatya(post.text);
      const relevant = options.msft
        ? isMsftPost(post.text)
        : source === "reply-mention"
          ? !isSatya(post)
          : isSatya(post) || source === "context" || reference || discussion;
      if (!relevant) {
        unrelated++;
        continue;
      }
      entries.push({ ...post, source: options.msft ? "msft" : source });
    } catch (error) {
      const message = error instanceof Error ? error.message : "lookup failed";
      warnings.push(`oEmbed ${id}: ${message}`);
      if (error instanceof PublicEndpointUnavailable) break;
    }
  }

  const deferred = pending.length - requests;
  const failed = (searches > 0 && warnings.length === searches && !candidates.size) ||
    (requests > 0 && entries.length + unrelated === 0);
  const status = failed ? "failed" : warnings.length || deferred ? "partial" : "succeeded";
  const summary = `${searches} public searches, ${requests} oEmbed calls, ${existing} known, ${unrelated} unrelated, ${deferred} deferred, ${warnings.length} warnings.`;
  let saved = 0;
  if (!dryRun) {
    // Check again under the write lock in case the API sync ran during network I/O.
    store.transaction(() => {
      const run = store.beginSyncRun(mode, startedAt);
      const result = saveEntries(store, entries.filter(({ id }) => !lookup.get(id)), reference);
      saved = result.postsSaved;
      store.finishSyncRun(run, {
        ...result, status, summary, postsFetched: entries.length + unrelated,
        httpRequests: 0, estimatedUsd: 0,
      });
    });
  }
  return { status, summary, searches, requests, existing, unrelated, deferred, entries, saved, warnings };
}
