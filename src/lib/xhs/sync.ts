import {
  analyzePostsWithLlm,
  type LlmAnalyzerConfig,
  type LlmOpinionInput,
  type LlmOpinionResult,
} from "../analyze/llm.ts";
import type { LocalSqliteStore, UpsertPostInput } from "../sqlite/node-db.ts";
import type { UserProfile } from "../sqlite/schema.ts";
import {
  type XhsMcpClient,
  type XhsNormalizedComment,
  type XhsNormalizedNote,
  type XhsSearchFilters,
} from "./client.ts";

export const DEFAULT_XHS_KEYWORDS: readonly string[] = [
  "Microsoft",
  "Copilot",
  "Teams",
  "Outlook",
];

export interface XhsSyncOptions {
  readonly keywords?: readonly string[];
  readonly days?: number;
  readonly nowMs?: number;
  readonly maxNotesPerKeyword?: number;
  readonly maxDetailNotes?: number;
  readonly minCommentDelta?: number;
  readonly delayMs?: number;
  readonly jitterMs?: number;
  readonly loadAllComments?: boolean;
  readonly llmConfig?: LlmAnalyzerConfig | null;
  readonly log?: (message: string) => void;
}

export interface XhsSyncOutcome {
  readonly status: "succeeded" | "partial" | "failed";
  readonly httpRequests: number;
  readonly notesSaved: number;
  readonly commentsSaved: number;
  readonly skippedOutOfWindow: number;
  readonly usersSaved: number;
  readonly llmAnalyzed: number;
  readonly warnings: readonly string[];
}

function sleepWithJitter(baseMs: number, jitterMs: number): Promise<void> {
  if (baseMs <= 0) return Promise.resolve();
  const extra = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
  return new Promise((resolve) => setTimeout(resolve, baseMs + extra));
}

function noteToRecords(
  note: XhsNormalizedNote,
  keyword: string | null,
  discoveredVia: string,
  usersMap: Map<string, UserProfile>,
  postsMap: Map<string, UpsertPostInput>,
): number {
  const notePostId = `xhs:${note.id}`;
  let authorId: string | null = null;
  if (note.user) {
    authorId = `xhs_u:${note.user.id}`;
    usersMap.set(authorId, {
      id: authorId,
      source: "xhs",
      username: note.user.id,
      name: note.user.nickname ?? note.user.id,
      avatarUrl: note.user.avatarUrl,
      verifiedType: null,
      followersCount: null,
      followingCount: null,
      tweetCount: null,
    });
  }

  postsMap.set(notePostId, {
    id: notePostId,
    source: "xhs",
    authorId,
    title: note.title,
    text: note.desc || note.title || "",
    lang: "zh",
    createdAt: note.createdAt,
    conversationId: notePostId,
    sourceUrl: note.sourceUrl,
    searchKeyword: keyword,
    discoveredVia,
    rootPostId: notePostId,
    metrics: {
      likeCount: note.metrics.likeCount,
      bookmarkCount: note.metrics.bookmarkCount,
      replyCount: note.metrics.replyCount,
      repostCount: note.metrics.repostCount,
    },
  });

  let commentCount = 0;
  const ingestComment = (comment: XhsNormalizedComment, replyToPostId: string) => {
    const commentPostId = `xhs_c:${comment.id}`;
    let cAuthorId: string | null = null;
    if (comment.user) {
      cAuthorId = `xhs_u:${comment.user.id}`;
      usersMap.set(cAuthorId, {
        id: cAuthorId,
        source: "xhs",
        username: comment.user.id,
        name: comment.user.nickname ?? comment.user.id,
        avatarUrl: comment.user.avatarUrl,
        verifiedType: null,
        followersCount: null,
        followingCount: null,
        tweetCount: null,
      });
    }

    postsMap.set(commentPostId, {
      id: commentPostId,
      source: "xhs",
      authorId: cAuthorId,
      text: comment.content,
      lang: "zh",
      createdAt: comment.createdAt ?? note.createdAt,
      conversationId: notePostId,
      sourceUrl: note.sourceUrl,
      searchKeyword: keyword,
      discoveredVia,
      rootPostId: notePostId,
      references: [{ type: "replied_to", id: replyToPostId }],
      metrics: {
        likeCount: comment.likeCount,
        replyCount: comment.subComments.length,
      },
    });
    commentCount++;

    for (const sub of comment.subComments) {
      ingestComment(sub, commentPostId);
    }
  };

  for (const comment of note.comments) {
    ingestComment(comment, notePostId);
  }
  return commentCount;
}

async function applyLlmAnalysis(
  postsMap: Map<string, UpsertPostInput>,
  llmConfig: LlmAnalyzerConfig | null | undefined,
  log: (msg: string) => void,
): Promise<number> {
  if (!llmConfig) return 0;

  const inputs: LlmOpinionInput[] = [];
  for (const post of postsMap.values()) {
    const text = (post.text ?? "").trim();
    if (!text) continue;
    inputs.push({
      id: post.id,
      title: post.title,
      text,
      isComment: Boolean(post.references?.some((r) => r.type === "replied_to")),
    });
  }
  if (inputs.length === 0) return 0;

  log(`Running LLM opinion analysis (${llmConfig.model}) on ${inputs.length} Xiaohongshu item(s)…`);
  const results: Map<string, LlmOpinionResult> = await analyzePostsWithLlm(inputs, {
    ...llmConfig,
    log,
  });

  let applied = 0;
  for (const [id, result] of results.entries()) {
    const existing = postsMap.get(id);
    if (!existing) continue;
    postsMap.set(id, {
      ...existing,
      analysisOverride: {
        sentiment: result.sentiment,
        score: result.score,
        products: result.products,
        opinionTags: result.opinionTags,
        opinionSummary: result.opinionSummary,
        analyzerVersion: result.analyzerVersion,
      },
    });
    applied++;
  }
  return applied;
}

export async function syncXhsToSqlite(
  store: LocalSqliteStore,
  client: XhsMcpClient,
  options: XhsSyncOptions = {},
): Promise<XhsSyncOutcome> {
  const keywords = options.keywords && options.keywords.length > 0
    ? options.keywords
    : DEFAULT_XHS_KEYWORDS;
  const days = options.days ?? 30;
  const nowMs = options.nowMs ?? Date.now();
  const cutoffMs = days > 0 ? nowMs - days * 86_400_000 : null;
  const publishTime: XhsSearchFilters["publish_time"] | undefined =
    days > 0 && days <= 1
      ? "一天内"
      : days > 1 && days <= 7
        ? "一周内"
        : days > 7 && days <= 180
          ? "半年内"
          : undefined;
  const maxNotesPerKeyword = Math.max(1, options.maxNotesPerKeyword ?? 8);
  const maxDetailNotes = Math.max(0, options.maxDetailNotes ?? 20);
  const minCommentDelta = Math.max(0, options.minCommentDelta ?? 2);
  const delayMs = options.delayMs ?? 1500;
  const jitterMs = options.jitterMs ?? 600;
  const loadAllComments = options.loadAllComments ?? true;
  const log = options.log ?? console.log;

  // Pre-flight probe BEFORE opening a sync_runs row so unreachable/expired MCP never dirties xhs.sqlite.
  const login = await client.checkLoginStatus();
  if (!login.isLoggedIn) {
    throw new Error(
      `xiaohongshu-mcp at ${client.baseUrl} is not logged in. Please complete QR login in xiaohongshu-mcp first, then rerun \`npm run sync:xhs\`.`,
    );
  }

  log(`Connected to xiaohongshu-mcp (${login.nickname ?? login.userId ?? "logged in"})`);

  const runId = store.beginSyncRun("xhs-sync");
  const warnings: string[] = [];

  try {
    const usersMap = new Map<string, UserProfile>();
    const postsMap = new Map<string, UpsertPostInput>();
    let notesFetched = 0;
    let commentsFetched = 0;
    let skippedOutOfWindow = 0;
    let detailsFetched = 0;
    const seenNoteIds = new Set<string>();

    const searchPassFilters: (XhsSearchFilters | undefined)[] =
      days > 0 && days <= 60
        ? [
            { sort_by: "综合", ...(publishTime ? { publish_time: publishTime } : {}) },
            { sort_by: "最新", ...(publishTime ? { publish_time: publishTime } : {}) },
          ]
        : [publishTime ? { publish_time: publishTime } : undefined];

    for (const rawKeyword of keywords) {
      const keyword = rawKeyword.trim();
      if (!keyword) continue;

      try {
        const candidates: XhsNormalizedNote[] = [];
        const localSeen = new Set<string>();
        const perPassCap = Math.ceil(maxNotesPerKeyword / searchPassFilters.length);

        for (let passIdx = 0; passIdx < searchPassFilters.length; passIdx++) {
          const filters = searchPassFilters[passIdx];
          log(
            `Searching Xiaohongshu for "${keyword}"` +
              (filters?.sort_by ? ` (${filters.sort_by}${filters.publish_time ? ` · ${filters.publish_time}` : ""})` : "") +
              "…",
          );
          let passNotes: XhsNormalizedNote[];
          try {
            passNotes = await client.searchFeeds(keyword, filters);
          } catch (filterErr) {
            if (filters) {
              warnings.push(
                `Filtered search failed for "${keyword}" (${filterErr instanceof Error ? filterErr.message : String(filterErr)}); retrying unfiltered.`,
              );
              passNotes = await client.searchFeeds(keyword);
            } else {
              throw filterErr;
            }
          }

          let takenThisPass = 0;
          for (const note of passNotes) {
            if (localSeen.has(note.id) || seenNoteIds.has(note.id)) continue;
            if (cutoffMs !== null && note.createdAt) {
              const createdMs = Date.parse(note.createdAt);
              if (Number.isFinite(createdMs) && createdMs < cutoffMs - 86_400_000) {
                skippedOutOfWindow++;
                localSeen.add(note.id);
                continue;
              }
            }
            localSeen.add(note.id);
            candidates.push(note);
            takenThisPass++;
            if (takenThisPass >= perPassCap && passIdx < searchPassFilters.length - 1) break;
            if (candidates.length >= maxNotesPerKeyword) break;
          }

          if (passIdx < searchPassFilters.length - 1) {
            await sleepWithJitter(delayMs, jitterMs);
          }
          if (candidates.length >= maxNotesPerKeyword) break;
        }

        let keywordSaved = 0;

        for (const summaryNote of candidates.slice(0, maxNotesPerKeyword)) {
          if (seenNoteIds.has(summaryNote.id)) continue;
          seenNoteIds.add(summaryNote.id);

          if (cutoffMs !== null && summaryNote.createdAt) {
            const createdMs = Date.parse(summaryNote.createdAt);
            if (Number.isFinite(createdMs) && createdMs < cutoffMs - 86_400_000) {
              skippedOutOfWindow++;
              continue;
            }
          }

          const existingReplyCount = store.getExistingPostReplyCount(`xhs:${summaryNote.id}`);
          const commentDelta = summaryNote.metrics.replyCount - existingReplyCount;
          const shouldFetchDetail =
            detailsFetched < maxDetailNotes &&
            Boolean(summaryNote.xsecToken) &&
            (existingReplyCount === 0 || commentDelta >= minCommentDelta);

          let finalNote = summaryNote;
          if (shouldFetchDetail && summaryNote.xsecToken) {
            try {
              await sleepWithJitter(delayMs, jitterMs);
              const detail = await client.getFeedDetail(
                summaryNote.id,
                summaryNote.xsecToken,
                loadAllComments,
              );
              if (detail) {
                finalNote = {
                  ...detail,
                  title: detail.title ?? summaryNote.title,
                  desc: detail.desc || summaryNote.desc,
                  createdAt: detail.createdAt ?? summaryNote.createdAt,
                  sourceUrl: detail.sourceUrl ?? summaryNote.sourceUrl,
                  user: detail.user ?? summaryNote.user,
                  metrics: {
                    likeCount: Math.max(detail.metrics.likeCount, summaryNote.metrics.likeCount),
                    bookmarkCount: Math.max(detail.metrics.bookmarkCount, summaryNote.metrics.bookmarkCount),
                    replyCount: Math.max(detail.metrics.replyCount, summaryNote.metrics.replyCount),
                    repostCount: Math.max(detail.metrics.repostCount, summaryNote.metrics.repostCount),
                  },
                };
              }
              detailsFetched++;
            } catch (err) {
              warnings.push(
                `Detail failed for note ${summaryNote.id}: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
          }

          if (cutoffMs !== null && finalNote.createdAt) {
            const finalCreatedMs = Date.parse(finalNote.createdAt);
            if (Number.isFinite(finalCreatedMs) && finalCreatedMs < cutoffMs) {
              skippedOutOfWindow++;
              continue;
            }
          }

          notesFetched++;
          commentsFetched += noteToRecords(
            finalNote,
            keyword,
            "xhs:mcp",
            usersMap,
            postsMap,
          );
          keywordSaved++;
        }

        store.saveCursor({
          streamKey: `xhs:search:${keyword}`,
          sinceId: candidates[0]?.id ?? null,
          lastKnownCount: keywordSaved,
          status: "complete",
        });

        await sleepWithJitter(delayMs, jitterMs);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        warnings.push(`Search failed for "${keyword}": ${detail}`);
        store.saveCursor({
          streamKey: `xhs:search:${keyword}`,
          status: "error",
          errorDetail: detail,
        });
      }
    }

    const llmAnalyzed = await applyLlmAnalysis(postsMap, options.llmConfig, log);

    const users = Array.from(usersMap.values());
    const posts = Array.from(postsMap.values());
    let usersSaved = 0;
    let postsSaved = 0;

    store.transaction(() => {
      usersSaved = store.upsertUsers(users);
      postsSaved = store.upsertPosts(posts);
    });

    const status: "succeeded" | "partial" = warnings.length > 0 ? "partial" : "succeeded";
    store.finishSyncRun(runId, {
      status,
      httpRequests: client.requestCount,
      postsFetched: notesFetched + commentsFetched,
      postsSaved,
      usersSaved,
      estimatedUsd: 0,
      summary: `Synced ${notesFetched} Xiaohongshu note(s) and ${commentsFetched} comment(s)${skippedOutOfWindow > 0 ? ` (skipped ${skippedOutOfWindow} older than ${days}d)` : ""}${llmAnalyzed > 0 ? ` (${llmAnalyzed} LLM-analyzed)` : ""}.`,
    });

    return {
      status,
      httpRequests: client.requestCount,
      notesSaved: notesFetched,
      commentsSaved: commentsFetched,
      skippedOutOfWindow,
      usersSaved,
      llmAnalyzed,
      warnings,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    store.finishSyncRun(runId, {
      status: "failed",
      httpRequests: client.requestCount,
      postsFetched: 0,
      postsSaved: 0,
      usersSaved: 0,
      estimatedUsd: 0,
      summary: msg,
    });
    throw error;
  }
}
