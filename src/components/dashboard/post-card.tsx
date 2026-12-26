"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  BadgeCheck,
  Eye,
  Heart,
  MessageCircle,
  Quote,
  Repeat2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { PostItem } from "@/lib/sqlite/schema";
import { useLanguage } from "./language";
import { formatCompactNumber, formatUtcTimestamp } from "./messages";

export function PostCard({
  post,
  focal = false,
  indentDepth = 0,
}: {
  post: PostItem;
  focal?: boolean;
  indentDepth?: number;
}) {
  const { t, tTheme, tSentiment, language } = useLanguage();

  const handle = post.authorUsername ?? (post.isTargetAuthored ? "satyanadella" : null);
  const displayName =
    post.authorName ??
    (post.isTargetAuthored
      ? "Satya Nadella"
      : handle
        ? `@${handle}`
        : `User ${post.authorId ?? "unknown"}`);
  const initials = displayName
    .replace(/^@/, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "X";

  const xUrl = handle
    ? `https://x.com/${handle}/status/${post.id}`
    : `https://x.com/i/status/${post.id}`;

  const sentimentTone =
    post.sentiment === "positive"
      ? "teal"
      : post.sentiment === "negative"
        ? "rose"
        : post.sentiment === "uncertain"
          ? "amber"
          : "slate";

  const paddingLeft = indentDepth > 0 ? Math.min(indentDepth, 4) * 20 : 0;

  return (
    <article
      className={focal ? "post-card post-root bg-teal-50/25" : "post-card"}
      style={paddingLeft ? { marginLeft: `${paddingLeft}px`, borderLeft: "2px solid #cbd5e1" } : undefined}
    >
      <div className="flex items-start gap-3.5">
        {post.authorAvatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={post.authorAvatarUrl}
            alt={displayName}
            className="size-9 shrink-0 rounded-lg border border-slate-200 object-cover"
            loading="lazy"
          />
        ) : (
          <span className={`post-avatar ${post.isTargetAuthored ? "identity-target" : ""}`}>
            <span className="font-mono text-xs font-semibold">{initials}</span>
          </span>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-semibold text-foreground">{displayName}</span>
            {post.authorVerifiedType && post.authorVerifiedType !== "none" && (
              <BadgeCheck className="size-4 shrink-0 text-teal-700" aria-label="Verified" />
            )}
            {handle && (
              <span className="truncate font-mono text-xs text-muted-foreground">@{handle}</span>
            )}
            <span className="font-mono text-[11px] text-muted-foreground">
              · {formatUtcTimestamp(post.createdAt)}
            </span>

            <div className="ml-auto flex items-center gap-2">
              {!focal && (
                <Link
                  href={`/post/?id=${encodeURIComponent(post.id)}`}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-teal-800 hover:bg-teal-50"
                >
                  {t("View Thread")}
                </Link>
              )}
              <a
                href={xUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-slate-100 hover:text-foreground"
              >
                {t("Open on X")}
                <ArrowUpRight className="size-3" />
              </a>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {post.isTargetAuthored && <Badge tone="teal">{t("Authored")}</Badge>}
            {post.isRepost && <Badge>{t("Repost")}</Badge>}
            {post.isReply && <Badge>{t("Reply")}</Badge>}
            {post.isQuote && <Badge>{t("Quote")}</Badge>}
            {post.isMention && !post.isReply && !post.isTargetAuthored && (
              <Badge>{t("Mention")}</Badge>
            )}
            {post.replyDepth !== null && post.replyDepth > 0 && (
              <span className="font-mono text-[10px] text-muted-foreground">
                L{post.replyDepth}
              </span>
            )}

            <Badge tone={sentimentTone}>
              {tSentiment(post.sentiment)}
              {post.sentimentScore !== null && post.sentimentScore !== 0
                ? ` ${post.sentimentScore > 0 ? "+" : ""}${post.sentimentScore.toFixed(2)}`
                : ""}
            </Badge>

            {post.themes.map((theme) => (
              <Link
                key={theme}
                href={`/feed/?theme=${encodeURIComponent(theme)}`}
                className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 hover:bg-teal-50 hover:text-teal-800"
              >
                #{tTheme(theme)}
              </Link>
            ))}
          </div>

          {post.text ? (
            <p className="post-body">{post.text}</p>
          ) : (
            <p className="mt-3 rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-muted-foreground">
              [{post.availability}]
            </p>
          )}

          <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5" title={t("Likes")}>
              <Heart className="size-3.5" />
              <span className="font-mono">{formatCompactNumber(post.metrics.likeCount, language)}</span>
            </span>
            <span className="inline-flex items-center gap-1.5" title={t("Reposts")}>
              <Repeat2 className="size-3.5" />
              <span className="font-mono">{formatCompactNumber(post.metrics.repostCount, language)}</span>
            </span>
            <Link
              href={`/post/?id=${encodeURIComponent(post.id)}`}
              className="inline-flex items-center gap-1.5 hover:text-teal-800"
              title={t("Replies")}
            >
              <MessageCircle className="size-3.5" />
              <span className="font-mono">{formatCompactNumber(post.metrics.replyCount, language)}</span>
            </Link>
            <span className="inline-flex items-center gap-1.5" title={t("Quotes")}>
              <Quote className="size-3.5" />
              <span className="font-mono">{formatCompactNumber(post.metrics.quoteCount, language)}</span>
            </span>
            {post.metrics.impressionCount !== null && (
              <span className="inline-flex items-center gap-1.5" title={t("Views")}>
                <Eye className="size-3.5" />
                <span className="font-mono">
                  {formatCompactNumber(post.metrics.impressionCount, language)}
                </span>
              </span>
            )}
            <span className="ml-auto font-mono text-[10px] text-slate-400">ID {post.id}</span>
          </div>
        </div>
      </div>
    </article>
  );
}
