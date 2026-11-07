"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CornerDownRight, GitBranch, Link2Off } from "lucide-react";
import type { DetailData, ModeReadSuccessDto } from "@/lib/contracts/read-models";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { isDetail } from "./api";
import { CoveragePanel, incompleteCoverage } from "./coverage";
import { Pagination, readQuery } from "./filters";
import { PostCard } from "./post-card";
import { PageHeader, TargetGate, useDashboard } from "./shell";
import { EmptyState, ErrorState, LoadingState, Notice } from "./states";
import { useApi } from "./use-api";

export function DetailPage({ id }: { id: string }) {
  return <><Link href="/feed" className="mb-5 inline-flex items-center gap-2 rounded text-xs font-medium text-teal-800"><ArrowLeft className="size-3.5" />Back to feed</Link><PageHeader eyebrow="Workspace / Feed / Post detail" title="A closer look." description="A bounded view of this focal conversation. Collected relationships and platform-reported metrics tell different stories." /><TargetGate><DetailRead id={id} /></TargetGate></>;
}

function DetailRead({ id }: { id: string }) {
  const { mode, target, generation } = useDashboard();
  const params = useSearchParams();
  const query = readQuery(new URLSearchParams(params), mode, target!.id, true);
  const { state, refresh } = useApi(`/api/posts/${encodeURIComponent(id)}?${query}`, mode, (value): value is DetailData => isDetail(value) && value.targetId === target!.id && value.post.externalId === id, generation);
  return state.status === "loading" ? <LoadingState label="Loading focal conversation" /> : state.status === "error" ? <ErrorState error={state.error} retry={refresh} live={mode === "live"} /> : <DetailView response={state.response} />;
}

export function DetailView({ response }: { response: ModeReadSuccessDto<DetailData> }) {
  const { data, coverage, nextCursor } = response;
  const onPage = new Set([data.post.externalId, ...data.thread.map((post) => post.externalId)]);
  const missingEdges = data.scopedEdges.filter((edge) => !onPage.has(edge.toExternalId));
  const countLabel = (kind: "replies" | "quotes", count: number) => {
    const stream = coverage.streams.find((item) => item.stream === `${kind}:${data.post.externalId}` && item.rootExternalId === data.post.externalId);
    if (count > 0) return `${count} observed`;
    if (!stream || stream.status !== "complete" || stream.truncated || stream.reasons.length ||
      coverage.pendingAncestorCount || coverage.beyondDepthCount || coverage.unvisitedRootCount || coverage.openAncestorLookupCount ||
      (coverage.errors?.length ?? 0)) return "Not established";
    return "0 collected";
  };
  return <div className="space-y-5">
    <Card><PostCard post={data.post} targetId={data.targetId} root /></Card>
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader><div><h2 className="section-title">Collected in-focal relationships</h2><p className="section-caption">Structural coverage, not confirmed other-user feedback</p></div><GitBranch className="size-4 text-teal-700" /></CardHeader>
        <CardContent><dl className="grid grid-cols-2 gap-4"><div><dt className="text-xs text-muted-foreground">Collected replies</dt><dd className="mt-2 font-mono text-xl">{countLabel("replies", data.collectedReplyCount)}</dd></div><div><dt className="text-xs text-muted-foreground">Collected quotes</dt><dd className="mt-2 font-mono text-xl">{countLabel("quotes", data.collectedQuoteCount)}</dd></div></dl><p className="mt-4 text-xs leading-5 text-muted-foreground">May include target and unknown authors. These counts do not measure other-user feedback.</p></CardContent>
      </Card>
      <Card>
        <CardHeader><div><h2 className="section-title">Platform-reported metrics</h2><p className="section-caption">Reported by source · separate from collected relationships</p></div><Badge>Source metrics</Badge></CardHeader>
        <CardContent><dl className="grid grid-cols-4 gap-3">{([["Replies", "replyCount"], ["Quotes", "quoteCount"], ["Likes", "likeCount"], ["Reposts", "repostCount"]] as const).map(([label, key]) => <div key={key}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-2 font-mono text-lg">{data.post.metrics[key] === null ? <span className="font-sans text-xs text-muted-foreground">Not reported</span> : data.post.metrics[key]}</dd></div>)}</dl><p className="mt-4 text-xs leading-5 text-muted-foreground">Differences do not prove unrelated content. Reported totals can exceed what was collected.</p></CardContent>
      </Card>
    </div>
    <Notice title={`Unknown author identity · ${data.unknownIdentityCount}`}>
      Separate from confirmed feedback. {coverage.pendingAncestorCount} pending ancestry · {coverage.beyondDepthCount} beyond depth cap · {coverage.unvisitedRootCount} unvisited roots. These diagnostic dimensions can overlap.
    </Notice>
    <Card>
      <CardHeader><div><h2 className="section-title">Bounded thread</h2><p className="section-caption">In-focal, pending, and beyond-depth items for this root only · up to 20 per page</p></div><Badge>{response.usedSampleData ? "Sample Data" : "Live"}</Badge></CardHeader>
      {missingEdges.length > 0 && <div className="space-y-2 px-6 pb-5">
        {missingEdges.map((edge) => <div key={`${edge.fromExternalId}:${edge.toExternalId}:${edge.type}`} tabIndex={0} role="note" className="missing-parent">
          <Link2Off className="mt-0.5 size-4 shrink-0" /><div><p className="font-medium">{edge.attribution === "pending_ancestor" ? "Missing parent · unresolved" : "Parent not included in this bounded page"}</p><p className="mt-1 break-all font-mono text-xs">{edge.fromExternalId} → {edge.toExternalId}</p><p className="mt-1 text-xs">No parent body is fabricated. {edge.attribution === "beyond_depth" ? "Depth cap prevents further expansion." : "Pagination or unresolved ancestry can leave a structural gap."}</p></div>
        </div>)}
      </div>}
      {data.thread.length ? <ol aria-label="Focal thread observations" className="divide-y divide-border">{data.thread.map((post) => {
        const edge = data.scopedEdges.find((item) => item.fromExternalId === post.externalId);
        return <li key={post.id} className="relative">
          {edge && <div className="flex items-center gap-2 px-6 pt-4 text-[11px] text-muted-foreground"><CornerDownRight className="size-3.5" /><span>Depth {edge.depth ?? "unresolved"} · {edge.type.replaceAll("_", " ")} · {edge.attribution.replaceAll("_", " ")}</span></div>}
          <PostCard post={post} targetId={data.targetId} />
        </li>;
      })}</ol> : <EmptyState title={incompleteCoverage(coverage) ? "Thread collection is not established" : "No collected thread items"}>{incompleteCoverage(coverage) ? "Not run, permission failures, unresolved parents, and missing conversations are not zero replies." : "No thread items are present in this bounded collected scope. This is not a platform-wide absence claim."}</EmptyState>}
      <Pagination count={data.thread.length} nextCursor={nextCursor} />
    </Card>
    <CoveragePanel coverage={coverage} />
  </div>;
}
