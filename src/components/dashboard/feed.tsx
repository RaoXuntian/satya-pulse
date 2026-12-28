"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { THEME_DEFINITIONS, type Sentiment, type ThemeKey } from "@/lib/analyze/analyzer";
import {
  getFeedPage,
  type PostRoleFilter,
  type PostSortOrder,
} from "@/lib/sqlite/queries";
import { DatePicker, QuickDateRanges } from "./date-picker";
import { useLanguage } from "./language";
import { PostCard } from "./post-card";
import { useSqlite } from "./sqlite-context";

const VALID_ROLES: readonly PostRoleFilter[] = [
  "all",
  "authored",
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

export function FeedPage() {
  const { t, tTheme, language } = useLanguage();
  const { state } = useSqlite();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialRole = (VALID_ROLES.includes(searchParams.get("role") as PostRoleFilter)
    ? searchParams.get("role")
    : "all") as PostRoleFilter;
  const initialSentiment = (VALID_SENTIMENTS.includes(searchParams.get("sentiment") as Sentiment)
    ? searchParams.get("sentiment")
    : "") as Sentiment | "";
  const initialTheme = (searchParams.get("theme") ?? "") as ThemeKey | "";
  const initialSort = (searchParams.get("sort") === "engagement"
    ? "engagement"
    : "newest") as PostSortOrder;

  const [role, setRole] = useState<PostRoleFilter>(initialRole);
  const [sentiment, setSentiment] = useState<Sentiment | "">(initialSentiment);
  const [theme, setTheme] = useState<ThemeKey | "">(initialTheme);
  const [sort, setSort] = useState<PostSortOrder>(initialSort);
  const [from, setFrom] = useState(searchParams.get("from") ?? "");
  const [through, setThrough] = useState(searchParams.get("through") ?? "");
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [page, setPage] = useState(Math.max(1, Number(searchParams.get("page") ?? "1") || 1));

  // Sync state if user clicks a deep-link badge (e.g. #theme on a PostCard)
  useEffect(() => {
    const urlRole = searchParams.get("role") as PostRoleFilter | null;
    const urlSentiment = searchParams.get("sentiment") as Sentiment | null;
    const urlTheme = searchParams.get("theme") as ThemeKey | null;
    const urlSort = searchParams.get("sort") as PostSortOrder | null;
    if (urlRole && VALID_ROLES.includes(urlRole)) setRole(urlRole);
    if (urlSentiment && VALID_SENTIMENTS.includes(urlSentiment)) setSentiment(urlSentiment);
    if (urlTheme !== null) setTheme(urlTheme);
    if (urlSort === "engagement" || urlSort === "newest") setSort(urlSort);
  }, [searchParams]);

  const result = useMemo(() => {
    if (state.status !== "ready") return null;
    return getFeedPage(
      state.db,
      { role, sentiment, theme, sort, from, through, search },
      page,
      20,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, role, sentiment, theme, sort, from, through, search, page]);

  if (state.status !== "ready" || !result) return null;

  const hasFilters =
    role !== "all" ||
    Boolean(sentiment) ||
    Boolean(theme) ||
    sort !== "newest" ||
    Boolean(from) ||
    Boolean(through) ||
    Boolean(search.trim());

  function resetAll() {
    setRole("all");
    setSentiment("");
    setTheme("");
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
            CONVERSATION · FEED
          </p>
          <h1>{language === "zh" ? "推文检索与筛选流" : "Tweet Feed & Explorer"}</h1>
          <p className="mt-2.5 max-w-2xl text-sm leading-6 text-slate-400">
            {language === "zh"
              ? "按角色、情感倾向、主题、日期与关键词筛选和检索推文。"
              : "Filter and search tweets by role, sentiment, topic, date range, and keywords."}
          </p>
        </div>
      </div>

      <div className="filter-bar">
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

        <label className="filter-field min-w-[280px] max-w-full flex-1 basis-[280px]">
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
                ? `共匹配 ${result.totalCount} 条推文`
                : `${result.totalCount} matching posts`}
            </h2>
            <p className="section-caption">
              {language === "zh"
                ? `第 ${result.page} / ${result.totalPages} 页 · 每页最多 ${result.pageSize} 条`
                : `Page ${result.page} of ${result.totalPages} · up to ${result.pageSize} per page`}
            </p>
          </div>
          <Badge tone="teal" className="font-mono tabular-nums">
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
