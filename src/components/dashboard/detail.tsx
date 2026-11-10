"use client";

import { useLanguage } from "./language";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CornerDownRight, GitBranch, Link2Off } from "lucide-react";
import type { DetailData, ModeReadSuccessDto } from "@/lib/contracts/read-models";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { isDetail } from "./api";
import { CoveragePanel } from "./coverage";
import { Pagination, readQuery, scopeLink } from "./filters";
import { PostCard } from "./post-card";
import { PageHeader, TargetGate, useDashboard } from "./shell";
import { EmptyState, ErrorState, LoadingState, Notice } from "./states";
import { useApi } from "./use-api";

export function DetailPage({ id }: { id: string }) {
  const { t } = useLanguage();
  const params = useSearchParams();
  return <><Link href={scopeLink("/feed", new URLSearchParams(params))} className="mb-5 inline-flex items-center gap-2 rounded text-xs font-medium text-teal-800"><ArrowLeft className="size-3.5" />{t("Back to feed")}</Link><PageHeader eyebrow={t("Workspace / Feed / Post detail")} title={t("A closer look.")} description={t("A bounded view of this focal conversation. Collected relationships and platform-reported metrics tell different stories.")} /><TargetGate><DetailRead id={id} /></TargetGate></>;
}

function DetailRead({ id }: { id: string }) {
  const { t } = useLanguage();
  const { mode, target, generation } = useDashboard();
  const params = useSearchParams();
  const query = readQuery(new URLSearchParams(params), mode, target!.id, true);
  const { state, refresh } = useApi(`/api/posts/${encodeURIComponent(id)}?${query}`, mode, (value): value is DetailData => isDetail(value) && value.targetId === target!.id && value.post.externalId === id, generation);
  return state.status === "loading" ? <LoadingState label={t("Loading focal conversation")} /> : state.status === "error" ? <ErrorState error={state.error} retry={refresh} live={mode === "live"} /> : <DetailView response={state.response} />;
}

export function DetailView({ response }: { response: ModeReadSuccessDto<DetailData> }) {
  const { t, label: localizeLabel } = useLanguage();
  const { data, coverage, nextCursor } = response;
  const rootEdges = data.scopedEdges.filter((edge) => edge.rootExternalId === data.post.externalId);
  const onPage = new Set([data.post.externalId, ...data.thread.map((post) => post.externalId)]);
  const missingEdges = rootEdges.filter((edge) => !onPage.has(edge.toExternalId));
  const relationshipEstablished = (kind: "replies" | "quotes") => {
    const streamKey = `${kind}:${data.post.externalId}`;
    const stream = coverage.streams.find((item) => item.stream === streamKey && item.rootExternalId === data.post.externalId);
    if (!stream || stream.status !== "complete" || stream.truncated || stream.reasons.length) return false;
    const type = kind === "replies" ? "replied_to" : "quoted";
    const count = kind === "replies" ? data.collectedReplyCount : data.collectedQuoteCount;
    // The supplied stream count also covers non-focal scopes outside this page.
    if (stream.collectedCount > count || rootEdges.some((edge) => edge.type === type && edge.attribution !== "in_focal")) return false;
    return !coverage.errors?.some((error) => {
      if (error.stream !== undefined && typeof error.stream !== "string") return true;
      if (error.rootExternalId !== undefined && typeof error.rootExternalId !== "string") return true;
      if (error.stream && error.stream !== streamKey) return false;
      if (error.rootExternalId && error.rootExternalId !== data.post.externalId) return false;
      if (["analysis_backlog", "analysis_not_run", "invalid_analysis"].includes(error.code)) return false;
      if (!error.stream && kind === "quotes" && ["ancestor_lookup_capped", "missing_conversation_id"].includes(error.code)) return false;
      return true;
    });
  };
  const repliesEstablished = relationshipEstablished("replies");
  const quotesEstablished = relationshipEstablished("quotes");
  const threadEstablished = repliesEstablished && quotesEstablished;
  const countLabel = (count: number, established: boolean) => count > 0 ? t("{count} observed", { count }) : established ? t("0 collected") : t("Not established");
  return <div className="space-y-5">
    <Card><PostCard post={data.post} targetId={data.targetId} root /></Card>
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader><div><h2 className="section-title">{t("Collected in-focal relationships")}</h2><p className="section-caption">{t("Structural coverage, not confirmed other-user feedback")}</p></div><GitBranch className="size-4 text-teal-700" /></CardHeader>
        <CardContent><dl className="grid grid-cols-2 gap-4"><div><dt className="text-xs text-muted-foreground">{t("Collected replies")}</dt><dd className="mt-2 font-mono text-xl">{countLabel(data.collectedReplyCount, repliesEstablished)}</dd></div><div><dt className="text-xs text-muted-foreground">{t("Collected quotes")}</dt><dd className="mt-2 font-mono text-xl">{countLabel(data.collectedQuoteCount, quotesEstablished)}</dd></div></dl><p className="mt-4 text-xs leading-5 text-muted-foreground">{t("May include target and unknown authors. These counts do not measure other-user feedback.")}</p></CardContent>
      </Card>
      <Card>
        <CardHeader><div><h2 className="section-title">{t("Platform-reported metrics")}</h2><p className="section-caption">{t("Reported by source · separate from collected relationships")}</p></div><Badge>{t("Source metrics")}</Badge></CardHeader>
        <CardContent><dl className="grid grid-cols-4 gap-3">{([[t("Replies"), "replyCount"], [t("Quotes"), "quoteCount"], [t("Likes"), "likeCount"], [t("Reposts"), "repostCount"]] as const).map(([label, key]) => <div key={key}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-2 font-mono text-lg">{data.post.metrics[key] === null ? <span className="font-sans text-xs text-muted-foreground">{t("Not reported")}</span> : data.post.metrics[key]}</dd></div>)}</dl><p className="mt-4 text-xs leading-5 text-muted-foreground">{t("Differences do not prove unrelated content. Reported totals can exceed what was collected.")}</p></CardContent>
      </Card>
    </div>
    <Notice title={`${t("Unknown author identity")} · ${data.unknownIdentityCount}`}>
      {t("Separate from confirmed feedback. {pending} pending ancestry · {depth} beyond depth cap · {unvisited} unvisited roots. These diagnostic dimensions can overlap.", { pending: coverage.pendingAncestorCount, depth: coverage.beyondDepthCount, unvisited: coverage.unvisitedRootCount })}
    </Notice>
    <Card>
      <CardHeader><div><h2 className="section-title">{t("Bounded thread")}</h2><p className="section-caption">{t("In-focal, pending, and beyond-depth items for this root only · up to 20 per page")}</p></div><Badge>{response.usedSampleData ? t("Sample Data") : t("Live")}</Badge></CardHeader>
      {missingEdges.length > 0 && <div className="space-y-2 px-6 pb-5">
        {missingEdges.map((edge) => <div key={`${edge.fromExternalId}:${edge.toExternalId}:${edge.type}`} tabIndex={0} role="note" className="missing-parent">
          <Link2Off className="mt-0.5 size-4 shrink-0" /><div><p className="font-medium">{edge.attribution === "pending_ancestor" ? t("Missing parent · unresolved") : t("Parent not included in this bounded page")}</p><p className="mt-1 break-all font-mono text-xs">{edge.fromExternalId} → {edge.toExternalId}</p><p className="mt-1 text-xs">{t("No parent body is fabricated.")}{" "}{edge.attribution === "beyond_depth" ? t("Depth cap prevents further expansion.") : t("Pagination or unresolved ancestry can leave a structural gap.")}</p></div>
        </div>)}
      </div>}
      {data.thread.length ? <ol aria-label={t("Focal thread observations")} className="divide-y divide-border">{data.thread.map((post) => {
        const edges = rootEdges.filter((item) => item.fromExternalId === post.externalId);
        return <li key={post.id} className="relative">
          {edges.length > 0 && <ul aria-label={t("Relationships for observation {id}", { id: post.externalId })} className="space-y-2 px-6 pt-4 text-[11px] text-muted-foreground">
            {edges.map((edge) => <li key={`${edge.fromExternalId}:${edge.toExternalId}:${edge.type}`} className="flex items-center gap-2"><CornerDownRight className="size-3.5 shrink-0" /><span>{t("Depth {depth} · {type} · {attribution}", { depth: edge.depth ?? t("unresolved"), type: localizeLabel(edge.type), attribution: localizeLabel(edge.attribution) })}</span></li>)}
          </ul>}
          <PostCard post={post} targetId={data.targetId} />
        </li>;
      })}</ol> : <EmptyState title={threadEstablished ? t("No collected thread items") : t("Thread collection is not established")}>{threadEstablished ? t("No thread items are present in this bounded collected scope. This is not a platform-wide absence claim.") : t("Not run, permission failures, unresolved parents, and missing conversations are not zero replies.")}</EmptyState>}
      <Pagination count={data.thread.length} nextCursor={nextCursor} />
    </Card>
    <CoveragePanel coverage={coverage} />
  </div>;
}
