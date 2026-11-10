"use client";

import { useLanguage } from "./language";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ListFilter } from "lucide-react";
import type { FeedData, ModeReadSuccessDto } from "@/lib/contracts/read-models";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { ApiReadError, isFeed } from "./api";
import { CoveragePanel, incompleteCoverage } from "./coverage";
import { Filters, filtersValid, Pagination, readQuery, scopeLink } from "./filters";
import { PostCard } from "./post-card";
import { PageHeader, TargetGate, useDashboard } from "./shell";
import { EmptyState, ErrorState, LoadingState, Notice, TextLink } from "./states";
import { useApi } from "./use-api";

export function FeedPage() {
  const { t } = useLanguage();
  return <><PageHeader eyebrow={t("Workspace / Feed")} title={t("Follow the signal.")} description={t("Authored posts, confirmed feedback, and unresolved observations — kept distinct, never silently blended.")} /><TargetGate><FeedRead /></TargetGate></>;
}

function FeedRead() {
  const { t } = useLanguage();
  const { mode, target, generation } = useDashboard();
  const params = useSearchParams();
  const valid = filtersValid(new URLSearchParams(params));
  const query = readQuery(new URLSearchParams(params), mode, target!.id);
  const { state, refresh } = useApi(valid ? `/api/posts?${query}` : null, mode, (value): value is FeedData => isFeed(value) && value.targetId === target!.id, generation);
  return <div className="space-y-5">
    <Filters />
    {!valid ? <ErrorState error={new ApiReadError("invalid_input", 400)} /> : state.status === "loading" ? <LoadingState label={t("Loading observations")} /> : state.status === "error" ? <ErrorState error={state.error} retry={refresh} live={mode === "live"} /> : <FeedView response={state.response} />}
  </div>;
}

export function FeedView({ response }: { response: ModeReadSuccessDto<FeedData> }) {
  const { t } = useLanguage();
  const { data, coverage, nextCursor } = response;
  const params = useSearchParams();
  const scope = new URLSearchParams(params);
  scope.set("targetId", data.targetId);
  const incomplete = incompleteCoverage(coverage);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><ListFilter className="size-4" />{t("Server-classified · one row per post · bounded snapshot")}</p>
      <Link href={scopeLink("/feed", scope, { filter: "unknown_identity" })}><Badge tone="amber">{t("Unknown author identity")}{" "}<span className="font-mono">{data.unknownIdentityCount}</span></Badge></Link>
    </div>
    {incomplete && <Notice title={t("Coverage is partial or unverified.")}>{t("Pending and depth-capped observations are not automatically confirmed replies. Unknown identities are excluded from confirmed feedback and shown separately.")}</Notice>}
    <Card>
      <CardHeader><div><h2 className="section-title">{params.get("filter") === "unknown_identity" ? t("Unknown author identity") : params.get("filter") === "feedback" ? t("Confirmed other-user feedback") : t("Collected observations")}</h2><p className="section-caption">{t("Source time order · missing source dates remain explicitly unknown")}</p></div><Badge>{response.usedSampleData ? t("Sample Data") : t("Live")}</Badge></CardHeader>
      {data.posts.length ? <div className="divide-y divide-border">{data.posts.map((post) => <PostCard key={post.id} post={post} targetId={data.targetId} />)}</div> : <EmptyState title={incomplete ? t("No observations available yet") : t("No matching observations")}>{incomplete ? t("Streams have not completed or coverage has gaps. This is not a measured zero and does not establish that there are no replies.") : t("This successful bounded snapshot contains no posts matching your filters. Try a wider date range or reset the filters.")}</EmptyState>}
      <Pagination nextCursor={nextCursor} count={data.posts.length} />
    </Card>
    <CoveragePanel coverage={coverage} />
    <Link href={scopeLink("/", scope)} className="inline-block"><TextLink>{t("Back to the overview")}</TextLink></Link>
  </>;
}
