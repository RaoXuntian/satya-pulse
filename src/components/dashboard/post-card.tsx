"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpRight,
  BadgeCheck,
  Bookmark,
  Eye,
  Heart,
  MessageCircle,
  Quote,
  Repeat2,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/ui/utils";
import { OPINION_TAG_DEFINITIONS } from "@/lib/analyze/analyzer";
import type { PostItem } from "@/lib/sqlite/schema";
import { useLanguage } from "./language";
import { formatCompactNumber, formatUtcTimestamp } from "./messages";

const OPINION_POLARITY = new Map<string, "positive" | "negative">(
  OPINION_TAG_DEFINITIONS.map((def) => [def.key, def.polarity]),
);

export function PostCard({
  post,
  focal = false,
  indentDepth = 0,
}: {
  post: PostItem;
  focal?: boolean;
  indentDepth?: number;
}) {
  const { t, tTheme, tProduct, tOpinionTag, tSentiment, language } = useLanguage();

  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const isXhs = post.source === "xhs";
  const isMarket = !isXhs && post.searchKeyword === "$MSFT";
  const handle = !isXhs
    ? (post.authorUsername ?? (post.isTargetAuthored ? "satyanadella" : null))
    : null;
  const displayName =
    post.authorName ??
    (post.isTargetAuthored
      ? "Satya Nadella"
      : handle
        ? `@${handle}`
        : isXhs
          ? (language === "zh" ? "小红书用户" : "RedNote User")
          : `User ${post.authorId ?? "unknown"}`);
  const initials =
    displayName
      .replace(/^@/, "")
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => Array.from(part)[0]?.toUpperCase() ?? "")
      .join("") || (isXhs ? "小" : "X");

  const externalUrl = isXhs
    ? (post.sourceUrl ?? `https://www.xiaohongshu.com/explore/${encodeURIComponent(post.id.replace(/^xhs:/, ""))}`)
    : handle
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
      className={cn("post-card min-w-0 [overflow-wrap:anywhere]", focal && "post-root")}
      style={
        marginLeft
          ? {
              marginLeft: `${marginLeft}px`,
              borderLeft: isXhs
                ? "2px solid rgba(251, 113, 133, 0.35)"
                : "2px solid rgba(34, 211, 238, 0.28)",
            }
          : undefined
      }
    >
      <div className="flex items-start gap-3.5">
        {post.authorAvatarUrl && post.authorAvatarUrl !== failedAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={post.authorAvatarUrl}
            alt={displayName}
            className={cn(
              "size-9.5 shrink-0 rounded-xl border object-cover",
              post.isTargetAuthored
                ? "border-cyan-400/50 ring-1 ring-cyan-400/35 shadow-[0_0_16px_-4px_rgba(34,211,238,0.5)]"
                : isXhs
                  ? "border-rose-400/40 ring-1 ring-rose-400/25"
                  : "border-white/[0.12]",
            )}
            loading="lazy"
            onError={() => setFailedAvatar(post.authorAvatarUrl ?? null)}
          />
        ) : (
          <span
            className={cn(
              "post-avatar",
              post.isTargetAuthored && "identity-target",
              isXhs && !post.isTargetAuthored && "border-rose-400/35 bg-rose-500/15 text-rose-200",
            )}
          >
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

            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {!focal && (
                <Link
                  href={`/post/?id=${encodeURIComponent(post.id)}`}
                  className="inline-flex items-center gap-1 rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-cyan-300 transition hover:border-cyan-400/45 hover:bg-cyan-400/15"
                >
                  {isXhs || (post.isTargetAuthored && !post.isRepost)
                    ? t("View Thread")
                    : language === "zh" ? "查看详情" : "View details"}
                </Link>
              )}
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  "inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] transition",
                  isXhs
                    ? "border-rose-400/25 bg-rose-500/[0.08] text-rose-200 hover:border-rose-400/50 hover:bg-rose-500/20"
                    : "border-white/[0.08] bg-white/[0.03] text-slate-400 hover:border-white/20 hover:bg-white/[0.08] hover:text-slate-100",
                )}
              >
                {isXhs ? t("Open on RedNote") : t("Open on X")}
                <ArrowUpRight className="size-3" />
              </a>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {isXhs && <Badge tone="rose">{t("RedNote")}</Badge>}
            {isXhs && !post.isReply && <Badge tone="indigo">{t("Note")}</Badge>}
            {isXhs && post.isReply && <Badge>{t("Comment")}</Badge>}
            {!isXhs && post.isTargetAuthored && <Badge tone="teal">{t("Authored")}</Badge>}
            {!isXhs && post.isRepost && <Badge tone="indigo">{t("Repost")}</Badge>}
            {!isXhs && post.isReply && <Badge>{t("Reply")}</Badge>}
            {!isXhs && post.isQuote && <Badge>{t("Quote")}</Badge>}
            {!isXhs && post.isMention && !post.isReply && !post.isTargetAuthored && (
              <Badge>{t("Mention")}</Badge>
            )}
            {post.replyDepth !== null && post.replyDepth > 0 && (
              <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                L{post.replyDepth}
              </span>
            )}

            {(isXhs || !post.isTargetAuthored) && (
              <Badge tone={sentimentTone}>
                {tSentiment(post.sentiment)}
                {post.sentimentScore !== null && post.sentimentScore !== 0
                  ? ` ${post.sentimentScore > 0 ? "+" : ""}${post.sentimentScore.toFixed(2)}`
                  : ""}
              </Badge>
            )}

            {post.products.map((product) => (
              <Link
                key={product}
                href={`/feed/?product=${encodeURIComponent(product)}&source=${post.source}`}
                className="rounded-md border border-indigo-400/25 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-indigo-200 transition hover:border-indigo-400/50 hover:bg-indigo-500/20"
              >
                {tProduct(product)}
              </Link>
            ))}

            {post.opinionTags.map((tag) => {
              const polarity = OPINION_POLARITY.get(tag) ?? "negative";
              return (
                <Link
                  key={tag}
                  href={`/feed/?opinion=${encodeURIComponent(tag)}&source=${post.source}`}
                  className={cn(
                    "rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium transition",
                    polarity === "positive"
                      ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400/50"
                      : "border-rose-400/25 bg-rose-500/10 text-rose-200 hover:border-rose-400/50",
                  )}
                >
                  {polarity === "positive" ? "+" : "−"} {tOpinionTag(tag)}
                </Link>
              );
            })}

            {post.themes.map((theme) => (
              <Link
                key={theme}
                href={`/feed/?theme=${encodeURIComponent(theme)}`}
                className="rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10.5px] text-slate-400 transition hover:border-cyan-400/35 hover:bg-cyan-400/10 hover:text-cyan-200"
              >
                #{tTheme(theme)}
              </Link>
            ))}

            {isMarket && (
              <Link
                href="/feed/?source=x&role=msft"
                title={language === "zh" ? "查看全部 MSFT 讨论" : "View all MSFT posts"}
                className="rounded-md border border-cyan-400/20 bg-cyan-400/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-200 hover:border-cyan-300/60"
              >
                $MSFT
              </Link>
            )}
            {!isMarket && post.searchKeyword && (
              <span className="rounded-md border border-rose-400/15 bg-rose-500/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-rose-200/80">
                ⌕ {post.searchKeyword}
              </span>
            )}
          </div>

          {post.title && (
            <h3 className="mt-3 text-[15px] font-semibold leading-snug text-white">
              {post.title}
            </h3>
          )}

          {post.text ? (
            <p className={cn("post-body", post.title && "mt-1.5 text-slate-300")}>{post.text}</p>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-white/[0.12] bg-white/[0.02] px-3.5 py-2.5 font-mono text-xs text-slate-400">
              [{post.availability}]
            </p>
          )}

          {post.opinionSummary && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-cyan-400/20 bg-cyan-400/[0.06] px-3 py-2 text-xs text-cyan-100">
              <Sparkles className="mt-0.5 size-3.5 shrink-0 text-cyan-300" />
              <div>
                <span className="mr-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-cyan-300">
                  {t("AI Summary")}:
                </span>
                <span>{post.opinionSummary}</span>
              </div>
            </div>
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

            {(isXhs || post.metrics.bookmarkCount !== null) && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1 transition hover:bg-amber-500/10 hover:text-amber-300"
                title={t("Saves")}
              >
                <Bookmark className="size-3.5" />
                <span className="font-mono text-[11px] tabular-nums">
                  {formatCompactNumber(post.metrics.bookmarkCount, language)}
                </span>
              </span>
            )}

            {(!isXhs || (post.metrics.repostCount ?? 0) > 0) && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1 transition hover:bg-emerald-500/10 hover:text-emerald-300"
                title={isXhs ? t("Shares") : t("Reposts")}
              >
                <Repeat2 className="size-3.5" />
                <span className="font-mono text-[11px] tabular-nums">
                  {formatCompactNumber(post.metrics.repostCount, language)}
                </span>
              </span>
            )}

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

            {!isXhs && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.03] px-2.5 py-1 transition hover:bg-indigo-500/10 hover:text-indigo-300"
                title={t("Quotes")}
              >
                <Quote className="size-3.5" />
                <span className="font-mono text-[11px] tabular-nums">
                  {formatCompactNumber(post.metrics.quoteCount, language)}
                </span>
              </span>
            )}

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
              {post.id.length > 22 ? `${post.id.slice(0, 18)}…` : `ID ${post.id}`}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}
