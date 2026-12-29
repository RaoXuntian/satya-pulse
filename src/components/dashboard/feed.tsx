"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import {
  OPINION_TAG_DEFINITIONS,
  PRODUCT_DEFINITIONS,
  THEME_DEFINITIONS,
  type OpinionTagKey,
  type ProductKey,
  type Sentiment,
  type ThemeKey,
} from "@/lib/analyze/analyzer";
import {
  getFeedPage,
  type PostRoleFilter,
  type PostSortOrder,
  type SourceFilter,
} from "@/lib/sqlite/queries";
import { DatePicker, QuickDateRanges } from "./date-picker";
import { useLanguage } from "./language";
import { PostCard } from "./post-card";
import { useSource } from "./source-context";
import { useSqlite } from "./sqlite-context";

const VALID_ROLES: readonly PostRoleFilter[] = [
  "all",
  "authored",
  "xhs_note",
  "xhs_comment",
  "feedback",
  "mention",
  "reply",
  "quote",
];
const VALID_SENTIMENTS: readonly Sentiment[] = [
  "positive",
  "neutral",
  "negative",
  "uncertain",
];
const VALID_SOURCES: readonly SourceFilter[] = ["all", "x", "xhs"];

export function FeedPage() {
  const { t, tTheme, tProduct, tOpinionTag, language } = useLanguage();
  const { state } = useSqlite();
  const { source, setSource } = useSource();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialRole = (VALID_ROLES.includes(searchParams.get("role") as PostRoleFilter)
    ? searchParams.get("role")
    : "all") as PostRoleFilter;
  const initialSentiment = (VALID_SENTIMENTS.includes(searchParams.get("sentiment") as Sentiment)
    ? searchParams.get("sentiment")
    : "") as Sentiment | "";
  const initialTheme = (searchParams.get("theme") ?? "") as ThemeKey | "";
  const initialProduct = (searchParams.get("product") ?? "") as ProductKey | "";
  const initialOpinionTag = (searchParams.get("opinion") ?? "") as OpinionTagKey | "";
  const initialSort = (searchParams.get("sort") === "engagement"
    ? "engagement"
    : "newest") as PostSortOrder;

  const [role, setRole] = useState<PostRoleFilter>(initialRole);
  const [sentiment, setSentiment] = useState<Sentiment | "">(initialSentiment);
  const [theme, setTheme] = useState<ThemeKey | "">(initialTheme);
  const [product, setProduct] = useState<ProductKey | "">(initialProduct);
  const [opinionTag, setOpinionTag] = useState<OpinionTagKey | "">(initialOpinionTag);
  const [sort, setSort] = useState<PostSortOrder>(initialSort);
  const [from, setFrom] = useState(searchParams.get("from") ?? "");
  const [through, setThrough] = useState(searchParams.get("through") ?? "");
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [page, setPage] = useState(Math.max(1, Number(searchParams.get("page") ?? "1") || 1));

  // Sync state if user clicks a deep-link badge (e.g. #theme, product, or opinion tag)
  useEffect(() => {
    const urlSource = searchParams.get("source") as SourceFilter | null;
    const urlRole = searchParams.get("role") as PostRoleFilter | null;
    const urlSentiment = searchParams.get("sentiment") as Sentiment | null;
    const urlTheme = searchParams.get("theme") as ThemeKey | null;
    const urlProduct = searchParams.get("product") as ProductKey | null;
    const urlOpinion = searchParams.get("opinion") as OpinionTagKey | null;
    const urlSort = searchParams.get("sort") as PostSortOrder | null;
    if (urlSource && VALID_SOURCES.includes(urlSource)) setSource(urlSource);
    if (urlRole && VALID_ROLES.includes(urlRole)) setRole(urlRole);
    if (urlSentiment && VALID_SENTIMENTS.includes(urlSentiment)) setSentiment(urlSentiment);
    if (urlTheme !== null) setTheme(urlTheme);
    if (urlProduct !== null) setProduct(urlProduct);
    if (urlOpinion !== null) setOpinionTag(urlOpinion);
    if (urlSort === "engagement" || urlSort === "newest") setSort(urlSort);
  }, [searchParams, setSource]);

  const result = useMemo(() => {
    if (state.status !== "ready") return null;
    return getFeedPage(
      state.db,
      { source, role, sentiment, theme, product, opinionTag, sort, from, through, search },
      page,
      20,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, source, role, sentiment, theme, product, opinionTag, sort, from, through, search, page]);

  if (state.status !== "ready" || !result) return null;

  const hasFilters =
    role !== "all" ||
    Boolean(sentiment) ||
    Boolean(theme) ||
    Boolean(product) ||
    Boolean(opinionTag) ||
    sort !== "newest" ||
    Boolean(from) ||
    Boolean(through) ||
    Boolean(search.trim());

  function resetAll() {
    setRole("all");
    setSentiment("");
    setTheme("");
    setProduct("");
    setOpinionTag("");
    setSort("newest");
    setFrom("");
    setThrough("");
    setSearch("");
    setPage(1);
    router.replace("/feed/");
  }

  return (
    <div className="space-y-5">
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="signal-dot" aria-hidden="true" />
            {source === "xhs" ? "REDNOTE · MICROSOFT FEED" : "CONVERSATION · FEED"}
          </p>
          <h1>
            {source === "xhs"
              ? (language === "zh" ? "小红书微软话题与评论流" : "RedNote Microsoft Feed")
              : (language === "zh" ? "推文检索与筛选流" : "Tweet Feed & Explorer")}
          </h1>
          <p className="mt-2.5 max-w-2xl text-sm leading-6 text-slate-400">
            {language === "zh"
              ? "按平台、产品线、角色、情感倾向、观点标签、日期与关键词筛选内容。"
              : "Filter and search posts by platform, Microsoft product, role, sentiment, opinion tag, date range, and keywords."}
          </p>
        </div>
      </div>

      <div className="filter-bar">
        <label className="filter-field">
          <span>{t("Product")}</span>
          <select
            className="input w-full"
            value={product}
            onChange={(e) => {
              setProduct(e.target.value as ProductKey | "");
              setPage(1);
            }}
          >
            <option value="">{t("All Products")}</option>
            {PRODUCT_DEFINITIONS.map((def) => (
              <option key={def.key} value={def.key}>
                {tProduct(def.key)}
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>{t("Role")}</span>
          <select
            className="input w-full"
            value={role}
            onChange={(e) => {
              setRole(e.target.value as PostRoleFilter);
              setPage(1);
            }}
          >
            <option value="all">{t("All Posts")}</option>
            <option value="authored">{t("Satya's Posts")}</option>
            <option value="xhs_note">{t("RedNote Notes")}</option>
            <option value="xhs_comment">{t("RedNote Comments")}</option>
            <option value="feedback">{t("All Feedback")}</option>
            <option value="mention">{t("Mentions")}</option>
            <option value="reply">{t("Replies")}</option>
            <option value="quote">{t("Quotes")}</option>
          </select>
        </label>

        <label className="filter-field">
          <span>{t("Sentiment")}</span>
          <select
            className="input w-full"
            value={sentiment}
            onChange={(e) => {
              setSentiment(e.target.value as Sentiment | "");
              setPage(1);
            }}
          >
            <option value="">{t("All Sentiments")}</option>
            <option value="positive">{t("Positive")}</option>
            <option value="neutral">{t("Neutral")}</option>
            <option value="negative">{t("Negative")}</option>
            <option value="uncertain">{t("Uncertain")}</option>
          </select>
        </label>

        <label className="filter-field">
          <span>{t("Opinion Tag")}</span>
          <select
            className="input w-full"
            value={opinionTag}
            onChange={(e) => {
              setOpinionTag(e.target.value as OpinionTagKey | "");
              setPage(1);
            }}
          >
            <option value="">{t("All Tags")}</option>
            {OPINION_TAG_DEFINITIONS.map((def) => (
              <option key={def.key} value={def.key}>
                {tOpinionTag(def.key)}
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>{t("Theme")}</span>
          <select
            className="input w-full"
            value={theme}
            onChange={(e) => {
              setTheme(e.target.value as ThemeKey | "");
              setPage(1);
            }}
          >
            <option value="">{t("All Themes")}</option>
            {THEME_DEFINITIONS.map((def) => (
              <option key={def.key} value={def.key}>
                {tTheme(def.key)}
              </option>
            ))}
            <option value="general">{tTheme("general")}</option>
          </select>
        </label>

        <label className="filter-field">
          <span>{t("Sort By")}</span>
          <select
            className="input w-full"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as PostSortOrder);
              setPage(1);
            }}
          >
            <option value="newest">{t("Newest First")}</option>
            <option value="engagement">{t("Top Engagement")}</option>
          </select>
        </label>

        <QuickDateRanges
          from={from}
          through={through}
          onSelectRange={(nextFrom, nextThrough) => {
            setFrom(nextFrom);
            setThrough(nextThrough);
            setPage(1);
          }}
        />

        <DatePicker
          label={t("From (UTC)")}
          value={from}
          max={through || undefined}
          onChange={(val) => {
            setFrom(val);
            setPage(1);
          }}
        />

        <DatePicker
          label={t("Through (UTC)")}
          value={through}
          min={from || undefined}
          onChange={(val) => {
            setThrough(val);
            setPage(1);
          }}
        />

        <label className="filter-field min-w-[260px] max-w-full flex-1 basis-[260px]">
          <span>{t("Search")}</span>
          <span className="relative block">
            <Search className="pointer-events-none absolute top-3 left-3.5 size-4 text-slate-500" />
            <input
              type="search"
              className="input w-full pl-10"
              placeholder={t("Search tweet text, @handle, or author…")}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </span>
        </label>

        {hasFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={resetAll}>
            <X className="size-3.5" />
            {t("Reset")}
          </Button>
        )}
      </div>

      <Card className="overflow-hidden">
        <CardHeader className="items-center">
          <div>
            <h2 className="section-title">
              {language === "zh"
                ? `共匹配 ${result.totalCount} 条内容`
                : `${result.totalCount} matching posts`}
            </h2>
            <p className="section-caption">
              {language === "zh"
                ? `第 ${result.page} / ${result.totalPages} 页 · 每页最多 ${result.pageSize} 条`
                : `Page ${result.page} of ${result.totalPages} · up to ${result.pageSize} per page`}
            </p>
          </div>
          <Badge tone={source === "xhs" ? "rose" : "teal"} className="font-mono tabular-nums">
            {result.totalCount}
          </Badge>
        </CardHeader>

        {result.posts.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-400">
            {t("No posts match the current filters.")}
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {result.posts.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
          </div>
        )}

        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] bg-white/[0.015] px-6 py-4"
        >
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            {result.page} / {result.totalPages}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={result.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ArrowLeft className="size-3.5" />
              {t("Previous")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={result.page >= result.totalPages}
              onClick={() => setPage((p) => Math.min(result.totalPages, p + 1))}
            >
              {t("Next")}
              <ArrowRight className="size-3.5" />
            </Button>
          </div>
        </nav>
      </Card>
    </div>
  );
}
