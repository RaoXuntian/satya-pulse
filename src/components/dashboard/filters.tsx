"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Search, SlidersHorizontal, X } from "lucide-react";
import type { FeedFilter, FeedFilters } from "@/lib/contracts/read-models";
import type { Mode } from "@/lib/contracts/domain";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";
import { useDashboard } from "./shell";

const memberships = ["all", "authored", "feedback", "unknown_identity", "mention", "reply", "quote", "positive", "neutral", "negative", "uncertain", "ok", "low_confidence", "unsupported_lang", "empty", "withheld", "unknown_availability", "missing"] satisfies FeedFilter[];
const relations = ["authored", "mention", "replied_to", "quoted"] satisfies NonNullable<FeedFilters["relation"]>[];
const sentiments = ["positive", "neutral", "negative", "uncertain"] satisfies NonNullable<FeedFilters["sentiment"]>[];
const themeOptions = [
  ["ai/copilot", "AI / Copilot"],
  ["windows", "Windows"],
  ["azure/cloud", "Azure / Cloud"],
  ["security", "Security"],
  ["layoffs/org", "Layoffs / Org"],
  ["gaming/xbox", "Gaming / Xbox"],
  ["openai", "OpenAI"],
  ["regulation", "Regulation"],
  ["other", "Other"],
] satisfies ReadonlyArray<readonly [NonNullable<FeedFilters["theme"]>, string]>;
const filterKeys = ["filter", "relation", "sentiment", "theme", "from", "through", "search"] as const;

export function readQuery(params: URLSearchParams, mode: Mode, targetId: string, detail = false) {
  const query = new URLSearchParams({ mode, targetId, pageSize: "20" });
  for (const key of detail ? ["cursor"] : [...filterKeys, "cursor"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  return query;
}

export function filtersValid(params: URLSearchParams) {
  if (params.get("filter") && !memberships.includes(params.get("filter") as FeedFilter)) return false;
  if (params.get("relation") && !relations.includes(params.get("relation") as NonNullable<FeedFilters["relation"]>)) return false;
  if (params.get("sentiment") && !sentiments.includes(params.get("sentiment") as NonNullable<FeedFilters["sentiment"]>)) return false;
  if (params.get("theme") && !themeOptions.some(([value]) => value === params.get("theme"))) return false;
  for (const key of ["from", "through"]) {
    const value = params.get(key);
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) return false;
  }
  if (params.get("from") && params.get("through") && params.get("from")! > params.get("through")!) return false;
  return (params.get("search")?.length ?? 0) <= 200 && (params.get("theme")?.length ?? 0) <= 100 && (params.get("cursor")?.length ?? 0) <= 4096;
}

export function Filters({ compact = false }: { compact?: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { target } = useDashboard();
  const hasFilters = filterKeys.some((key) => params.has(key));
  function apply(formData: FormData) {
    const query = new URLSearchParams();
    if (target) query.set("targetId", target.id);
    for (const key of filterKeys) {
      const value = compact && !formData.has(key)
        ? params.get(key) ?? ""
        : String(formData.get(key) ?? "").trim();
      if (value && !(key === "filter" && value === "all")) query.set(key, value);
    }
    router.push(`${pathname}?${query}`);
  }
  return (
    <form key={params.toString()} action={apply} className="filter-bar" aria-label="Filter observations">
      {!compact && <>
        <label className="filter-field"><span>Show</span><select name="filter" defaultValue={params.get("filter") ?? "all"} className="input">
          <option value="all">All observations</option><option value="feedback">Confirmed feedback</option><option value="authored">Target-authored</option><option value="unknown_identity">Unknown author identity</option>
          {memberships.filter((value) => !["all", "feedback", "authored", "unknown_identity"].includes(value)).map((value) => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
        </select></label>
        <label className="filter-field"><span>Relation</span><select name="relation" defaultValue={params.get("relation") ?? ""} className="input"><option value="">All relations</option><option value="authored">Authored</option><option value="mention">Mention</option><option value="replied_to">Reply</option><option value="quoted">Quote</option></select></label>
        <label className="filter-field"><span>Text emotion</span><select name="sentiment" defaultValue={params.get("sentiment") ?? ""} className="input"><option value="">All sentiments</option>{sentiments.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="filter-field"><span>Theme</span><select name="theme" className="input" defaultValue={params.get("theme") ?? ""}><option value="">Any theme</option>{themeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </>}
      <label className="filter-field"><span>From · UTC</span><input type="date" name="from" className="input" defaultValue={params.get("from") ?? ""} /></label>
      <label className="filter-field"><span>Through · UTC</span><input type="date" name="through" className="input" defaultValue={params.get("through") ?? ""} /></label>
      <label className="filter-field min-w-40 flex-1"><span>Search observations</span><span className="relative block"><Search className="pointer-events-none absolute top-3 left-3 size-4 text-slate-400" /><input name="search" className="input w-full pl-9" placeholder="Search collected text…" maxLength={200} defaultValue={params.get("search") ?? ""} /></span></label>
      <Button type="submit" variant="outline"><SlidersHorizontal />Apply</Button>
      {hasFilters && <Button asChild variant="ghost" size="icon"><Link aria-label="Reset filters" href={pathname + (target ? `?targetId=${encodeURIComponent(target.id)}` : "")}><X /></Link></Button>}
    </form>
  );
}

export function scopeLink(path: string, params: URLSearchParams, additions: Record<string, string> = {}) {
  const query = new URLSearchParams();
  const keys = additions.filter === "unknown_identity"
    ? ["targetId", "from", "through", "search", "filter"]
    : ["targetId", ...filterKeys];
  for (const key of keys) {
    const value = additions[key] ?? params.get(key);
    if (value) query.set(key, value);
  }
  return `${path}?${query}`;
}

export function Pagination({ nextCursor, count }: { nextCursor: string | null | undefined; count: number }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const next = new URLSearchParams(params);
  const first = new URLSearchParams(params);
  first.delete("cursor");
  if (nextCursor) next.set("cursor", nextCursor);
  return (
    <nav aria-label="Results pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
      <p className="text-xs text-muted-foreground"><span className="font-mono text-foreground">{count}</span> on this page · up to 20 per page{params.has("cursor") ? " · continued snapshot" : ""}</p>
      <div className="flex gap-2">
        {params.has("cursor") ? <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={`${pathname}?${first}`}><ArrowLeft />First page</Link> : <span aria-disabled="true" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "opacity-40")}><ArrowLeft />First page</span>}
        {nextCursor ? <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={`${pathname}?${next}`}><span>Next page</span><ArrowRight /></Link> : <span aria-disabled="true" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "opacity-40")}>Next page<ArrowRight /></span>}
      </div>
    </nav>
  );
}
