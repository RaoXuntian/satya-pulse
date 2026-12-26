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
        className="inline-flex items-center gap-2 rounded text-xs font-medium text-teal-800 hover:underline"
      >
        <ArrowLeft className="size-3.5" />
        {t("Back to Feed")}
      </Link>

      <div className="page-heading">
        <div>
          <p className="eyebrow">CONVERSATION · THREAD</p>
          <h1>{t("Conversation Thread")}</h1>
        </div>
      </div>

      {!postId || !detail ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          {language === "zh"
            ? `未找到推文 ID: ${postId || "（未指定）"}`
            : `Tweet ID ${postId || "(empty)"} was not found.`}
        </Card>
      ) : (
        <>
          {/* Parent Ancestor Chain */}
          {detail.parentChain.length > 0 && (
            <Card>
              <CardHeader>
                <div>
                  <h2 className="section-title">{t("Ancestor Context")}</h2>
                  <p className="section-caption">
                    {language === "zh"
                      ? `向上回溯 ${detail.parentChain.length} 层父帖`
                      : `${detail.parentChain.length} parent post(s) leading to this post`}
                  </p>
                </div>
                <GitBranch className="size-4 text-teal-700" />
              </CardHeader>
              <div className="divide-y divide-border">
                {detail.parentChain.map((parent) => (
                  <PostCard key={parent.id} post={parent} />
                ))}
              </div>
            </Card>
          )}

          {/* Focal Post */}
          <Card className="border-teal-300">
            <PostCard post={detail.post} focal />
          </Card>

          {/* Collected Replies */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <GitBranch className="size-4 text-teal-700" />
                <h2 className="section-title">{t("Collected Replies")}</h2>
              </div>
              <Badge tone="teal">{detail.replies.length}</Badge>
            </CardHeader>
            {detail.replies.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                {t("No replies collected in local SQLite for this post yet.")}
              </p>
            ) : (
              <div className="divide-y divide-border">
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
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Quote className="size-4 text-teal-700" />
                <h2 className="section-title">{t("Collected Quotes")}</h2>
              </div>
              <Badge>{detail.quotes.length}</Badge>
            </CardHeader>
            {detail.quotes.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                {t("No quote posts collected in local SQLite for this post yet.")}
              </p>
            ) : (
              <div className="divide-y divide-border">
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
