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
import { cn } from "@/components/ui/utils";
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
  const initials =
    displayName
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
      ? "emerald"
      : post.sentiment === "negative"
        ? "rose"
        : post.sentiment === "uncertain"
          ? "amber"
          : "slate";

  const marginLeft = indentDepth > 0 ? Math.min(indentDepth, 4) * 20 : 0;

  return (
    <article
      className={cn("post-card", focal && "post-root")}
      style={
        marginLeft
          ? { marginLeft: `${marginLeft}px`, borderLeft: "2px solid rgba(34, 211, 238, 0.28)" }
          : undefined
      }
    >
      <div className="flex items-start gap-3.5">
        {post.authorAvatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={post.authorAvatarUrl}
            alt={displayName}
            className={cn(
              "size-9.5 shrink-0 rounded-xl border object-cover",
              post.isTargetAuthored
                ? "border-cyan-400/50 ring-1 ring-cyan-400/35 shadow-[0_0_16px_-4px_rgba(34,211,238,0.5)]"
                : "border-white/[0.12]",
            )}
            loading="lazy"
          />
        ) : (
          <span className={cn("post-avatar", post.isTargetAuthored && "identity-target")}>
            <span className="font-mono text-xs font-semibold">{initials}</span>
          </span>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-semibold text-white">{displayName}</span>
            {post.authorVerifiedType && post.authorVerifiedType !== "none" && (
              <BadgeCheck className="size-4 shrink-0 text-cyan-400" aria-label="Verified" />
            )}
            {handle && (
              <span className="truncate font-mono text-xs text-slate-400">@{handle}</span>
            )}
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              · {formatUtcTimestamp(post.createdAt)}
            </span>

            <div className="ml-auto flex items-center gap-1.5">
              {!focal && (
                <Link
                  href={`/post/?id=${encodeURIComponent(post.id)}`}
                  className="inline-flex items-center gap-1 rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-cyan-300 transition hover:border-cyan-400/45 hover:bg-cyan-400/15"
                >
                  {t("View Thread")}
                </Link>
              )}
              <a
                href={xUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[11px] text-slate-400 transition hover:border-white/20 hover:bg-white/[0.08] hover:text-slate-100"
              >
                {t("Open on X")}
                <ArrowUpRight className="size-3" />
              </a>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {post.isTargetAuthored && <Badge tone="teal">{t("Authored")}</Badge>}
            {post.isRepost && <Badge tone="indigo">{t("Repost")}</Badge>}
            {post.isReply && <Badge>{t("Reply")}</Badge>}
            {post.isQuote && <Badge>{t("Quote")}</Badge>}
            {post.isMention && !post.isReply && !post.isTargetAuthored && (
              <Badge>{t("Mention")}</Badge>
            )}
            {post.replyDepth !== null && post.replyDepth > 0 && (
              <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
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
                className="rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10.5px] text-slate-400 transition hover:border-cyan-400/35 hover:bg-cyan-400/10 hover:text-cyan-200"
              >
                #{tTheme(theme)}
              </Link>
            ))}
          </div>

          {post.text ? (
            <p className="post-body">{post.text}</p>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-white/[0.12] bg-white/[0.02] px-3.5 py-2.5 font-mono text-xs text-slate-400">
              [{post.availability}]
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-slate-400">
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1 transition hover:bg-rose-500/10 hover:text-rose-300"
              title={t("Likes")}
            >
              <Heart className="size-3.5" />
              <span className="font-mono text-[11px] tabular-nums">
                {formatCompactNumber(post.metrics.likeCount, language)}
              </span>
            </span>
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1 transition hover:bg-emerald-500/10 hover:text-emerald-300"
              title={t("Reposts")}
            >
              <Repeat2 className="size-3.5" />
              <span className="font-mono text-[11px] tabular-nums">
                {formatCompactNumber(post.metrics.repostCount, language)}
              </span>
            </span>
            <Link
              href={`/post/?id=${encodeURIComponent(post.id)}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1 transition hover:bg-cyan-400/10 hover:text-cyan-300"
              title={t("Replies")}
            >
              <MessageCircle className="size-3.5" />
              <span className="font-mono text-[11px] tabular-nums">
                {formatCompactNumber(post.metrics.replyCount, language)}
              </span>
            </Link>
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1 transition hover:bg-indigo-500/10 hover:text-indigo-300"
              title={t("Quotes")}
            >
              <Quote className="size-3.5" />
              <span className="font-mono text-[11px] tabular-nums">
                {formatCompactNumber(post.metrics.quoteCount, language)}
              </span>
            </span>
            {post.metrics.impressionCount !== null && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1"
                title={t("Views")}
              >
                <Eye className="size-3.5" />
                <span className="font-mono text-[11px] tabular-nums">
                  {formatCompactNumber(post.metrics.impressionCount, language)}
                </span>
              </span>
            )}
            <span className="ml-auto font-mono text-[10px] text-slate-600 tabular-nums">
              ID {post.id}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}
