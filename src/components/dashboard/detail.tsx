"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { ArrowLeft, GitBranch, Quote } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { getPostDetail } from "@/lib/sqlite/queries";
import { useLanguage } from "./language";
import { PostCard } from "./post-card";
import { useSqlite } from "./sqlite-context";
import { ThreadSentimentSummary } from "./thread-sentiment-summary";

export function PostDetailPage() {
  const { t, language } = useLanguage();
  const { state } = useSqlite();
  const searchParams = useSearchParams();
  const postId = searchParams.get("id") ?? "";

  const detail = useMemo(() => {
    if (state.status !== "ready" || !postId) return null;
    return getPostDetail(state.db, postId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, postId]);

  if (state.status !== "ready") return null;

  return (
    <div className="space-y-5">
      <Link
        href="/feed/"
        className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-cyan-300 backdrop-blur-md transition hover:border-cyan-400/40 hover:bg-cyan-400/10 hover:text-cyan-200"
      >
        <ArrowLeft className="size-3.5" />
        {t("Back to Feed")}
      </Link>

      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="signal-dot" aria-hidden="true" />
            CONVERSATION · THREAD
          </p>
          <h1>{t("Conversation Thread")}</h1>
        </div>
      </div>

      {!postId || !detail ? (
        <Card className="p-10 text-center text-sm text-slate-400">
          {language === "zh"
            ? `未找到推文 ID: ${postId || "（未指定）"}`
            : `Tweet ID ${postId || "(empty)"} was not found.`}
        </Card>
      ) : (
        <>
          {/* Parent Ancestor Chain */}
          {detail.parentChain.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader className="items-center">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-indigo-400/25 bg-indigo-400/10 text-indigo-300">
                    <GitBranch className="size-4" />
                  </span>
                  <div>
                    <h2 className="section-title">{t("Ancestor Context")}</h2>
                    <p className="section-caption">
                      {language === "zh"
                        ? `向上回溯 ${detail.parentChain.length} 层父帖`
                        : `${detail.parentChain.length} parent post(s) leading to this post`}
                    </p>
                  </div>
                </div>
                <Badge tone="indigo" className="font-mono tabular-nums">
                  {detail.parentChain.length}
                </Badge>
              </CardHeader>
              <div className="divide-y divide-white/[0.06]">
                {detail.parentChain.map((parent) => (
                  <PostCard key={parent.id} post={parent} />
                ))}
              </div>
            </Card>
          )}

          {/* Focal Post */}
          <Card className="overflow-hidden border-cyan-400/35 shadow-[0_0_40px_-14px_rgba(34,211,238,0.32)]">
            <PostCard post={detail.post} focal />
          </Card>

          {/* Xiaohongshu Note + Comments Sentiment Summary */}
          {detail.post.source === "xhs" && (() => {
            const anchorNote = detail.post.isReply
              ? (detail.rootPost ?? detail.parentChain[0] ?? detail.post)
              : detail.post;
            const threadComments = detail.post.isReply
              ? [detail.post, ...detail.replies].filter(
                  (item, idx, arr) =>
                    item.id !== anchorNote.id &&
                    arr.findIndex((other) => other.id === item.id) === idx,
                )
              : detail.replies;
            return (
              <ThreadSentimentSummary
                note={anchorNote}
                comments={threadComments}
              />
            );
          })()}

          {/* Collected Replies */}
          <Card className="overflow-hidden">
            <CardHeader className="items-center">
              <div className="flex items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-300">
                  <GitBranch className="size-4" />
                </span>
                <h2 className="section-title">{t("Collected Replies")}</h2>
              </div>
              <Badge tone="teal" className="font-mono tabular-nums">
                {detail.replies.length}
              </Badge>
            </CardHeader>
            {detail.replies.length === 0 ? (
              <p className="p-6 text-sm text-slate-400">
                {t("No replies collected for this post yet.")}
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {detail.replies.map((reply) => (
                  <PostCard
                    key={reply.id}
                    post={reply}
                    indentDepth={Math.max(0, (reply.replyDepth ?? 1) - 1)}
                  />
                ))}
              </div>
            )}
          </Card>

          {/* Collected Quote Posts */}
          <Card className="overflow-hidden">
            <CardHeader className="items-center">
              <div className="flex items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/25 bg-amber-400/10 text-amber-300">
                  <Quote className="size-4" />
                </span>
                <h2 className="section-title">{t("Collected Quotes")}</h2>
              </div>
              <Badge tone="amber" className="font-mono tabular-nums">
                {detail.quotes.length}
              </Badge>
            </CardHeader>
            {detail.quotes.length === 0 ? (
              <p className="p-6 text-sm text-slate-400">
                {t("No quote posts collected for this post yet.")}
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {detail.quotes.map((quote) => (
                  <PostCard key={quote.id} post={quote} />
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
