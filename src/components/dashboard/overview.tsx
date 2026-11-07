"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowDownRight, ArrowUpRight, CircleHelp, MessageSquare, PenLine, Sparkles } from "lucide-react";
import type { ModeReadSuccessDto, OverviewData, UnscoredCategory } from "@/lib/contracts/read-models";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ApiReadError, isOverview } from "./api";
import { CoveragePanel, incompleteCoverage } from "./coverage";
import { Filters, filtersValid, readQuery, scopeLink } from "./filters";
import { PageHeader, TargetGate, useDashboard } from "./shell";
import { EmptyState, ErrorState, LoadingState, Notice, TextLink } from "./states";
import { useApi } from "./use-api";

const categoryLabels: Record<UnscoredCategory, string> = {
  withheld: "Withheld / unavailable", unknown_availability: "Unknown availability",
  missing: "Analysis missing", empty: "Empty text", unsupported_lang: "Unsupported language",
  low_confidence: "Low confidence", invalid_analysis: "Invalid analysis",
};

export function OverviewPage() {
  return <><PageHeader eyebrow="Workspace / Overview" title="The conversation, in context." description="A focused view of what’s been observed around Satya Nadella. Signal with its limits kept in view." /><TargetGate><OverviewRead /></TargetGate></>;
}

function OverviewRead() {
  const { mode, target, generation } = useDashboard();
  const params = useSearchParams();
  const valid = filtersValid(new URLSearchParams(params));
  const query = readQuery(new URLSearchParams(params), mode, target!.id);
  query.delete("cursor");
  query.delete("pageSize");
  const { state, refresh } = useApi(valid ? `/api/overview?${query}` : null, mode, (value): value is OverviewData => isOverview(value) && value.targetId === target!.id, generation);
  return <div className="space-y-5">
    <Filters compact />
    {!valid ? <ErrorState error={new ApiReadError("invalid_input", 400)} /> : state.status === "loading" ? <LoadingState /> : state.status === "error" ? <ErrorState error={state.error} retry={refresh} live={mode === "live"} /> : <OverviewView response={state.response} />}
  </div>;
}

export function OverviewView({ response }: { response: ModeReadSuccessDto<OverviewData> }) {
  const { data, coverage } = response;
  const params = useSearchParams();
  const scope = new URLSearchParams(params);
  scope.set("targetId", data.targetId);
  const incomplete = incompleteCoverage(coverage);
  const observed = (value: number) => value === 0 && incomplete ? "—" : value.toLocaleString("en-US");
  const scored = data.sentimentCounts.positive + data.sentimentCounts.neutral + data.sentimentCounts.negative;
  return <>
    <div className="grid gap-4 md:grid-cols-3">
      <Metric title="Confirmed feedback" value={observed(data.feedbackCount)} label="Distinct other-user observations" icon={<MessageSquare className="size-4" />} href={scopeLink("/feed", scope, { filter: "feedback" })} accent />
      <Metric title="Target-authored" value={observed(data.authoredCount)} label="Separate from feedback volume" icon={<PenLine className="size-4" />} href={scopeLink("/feed", scope, { filter: "authored" })} />
      <Metric title="Unknown author identity" value={observed(data.unknownIdentityCount)} label="Excluded from feedback & sentiment" icon={<CircleHelp className="size-4" />} href={scopeLink("/feed", scope, { filter: "unknown_identity" })} />
    </div>
    {incomplete && <Notice title="This is a partial observation, not a complete conversation.">Unvisited roots, unresolved ancestry, depth limits, or unrun streams may leave gaps. A dash means not established, never a measured zero.</Notice>}
    <Card>
      <CardHeader><div><h2 className="section-title">Conversation volume</h2><p className="section-caption">Confirmed other-user feedback · distinct posts by source date</p></div><Badge tone="teal"><span className="size-1.5 rounded-full bg-teal-600" />Feedback</Badge></CardHeader>
      <CardContent>
        {data.dailyFeedback.length ? <VolumeChart buckets={data.dailyFeedback} /> : (
          <EmptyState title={data.feedbackCount > 0 ? "No dated feedback" : incomplete ? "Daily volume is not established" : "No feedback in this interval"}>
            {data.feedbackCount > 0
              ? "Confirmed feedback exists, but no dated daily buckets are available. Posts without source timestamps are not assigned to a day; see the undated count below."
              : incomplete ? "Collection has gaps or has not run. An empty chart is not evidence of no replies."
                : "The bounded snapshot contains no dated confirmed feedback matching this scope."}
          </EmptyState>
        )}
        <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground"><span>UTC source timestamps · not collection time</span><span><span className="font-mono text-foreground">{data.feedbackWithoutTimestampCount}</span> feedback posts without a source timestamp, excluded from daily buckets</span></div>
      </CardContent>
    </Card>
    <div className="grid gap-5 lg:grid-cols-[1.05fr_1fr]">
      <Card>
        <CardHeader><div><h2 className="section-title">Text emotion</h2><p className="section-caption">Heuristic estimates · not verified human labels</p></div><Sparkles className="size-4 text-slate-400" /></CardHeader>
        <CardContent>
          {scored === 0 ? <p className="rounded-lg bg-slate-50 p-5 text-sm text-muted-foreground">No scorable samples</p> : <>
            <div className="mb-5 flex h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
              {(["positive", "neutral", "negative"] as const).map((sentiment) => <div key={sentiment} className={`sentiment-${sentiment}`} style={{ width: `${data.sentimentCounts[sentiment] / scored * 100}%` }} />)}
            </div>
            <dl className="grid grid-cols-3 gap-3">
              {(["positive", "neutral", "negative"] as const).map((sentiment) => <div key={sentiment}><dt className="flex items-center gap-1.5 text-xs capitalize text-muted-foreground"><span className={`size-2 rounded-full sentiment-${sentiment}`} />{sentiment}</dt><dd className="mt-2 font-mono text-2xl">{(data.sentimentCounts[sentiment] / scored * 100).toFixed(1)}<span className="text-sm text-muted-foreground">%</span></dd><dd className="mt-1 text-xs text-muted-foreground">{data.sentimentCounts[sentiment]} posts</dd></div>)}
            </dl>
          </>}
          <p className="mt-5 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">Denominator: {scored} scorable feedback posts only. Unknown authors and unscored categories are excluded. “Uncertain” is not an extra additive bucket.</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><div><h2 className="section-title">Themes in the conversation</h2><p className="section-caption">Nonexclusive · a post can carry more than one theme</p></div><Badge>Heuristic</Badge></CardHeader>
        <CardContent>
          {Object.keys(data.themeCounts).length === 0 ? <p className="rounded-lg bg-slate-50 p-5 text-sm text-muted-foreground">No eligible theme observations</p> :
            <ul className="space-y-4">{Object.entries(data.themeCounts).map(([theme, count]) => <li key={theme}><Link href={scopeLink("/feed", scope, { filter: "feedback", theme })} className="group block"><div className="mb-2 flex items-center justify-between text-sm"><span className="group-hover:text-teal-800">{theme.replaceAll("_", " ")}</span><span className="font-mono text-xs">{count}<ArrowUpRight className="ml-2 inline size-3 text-slate-400" /></span></div><div className="h-1.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-600/70" style={{ width: `${count / Math.max(1, ...Object.values(data.themeCounts)) * 100}%` }} /></div></Link></li>)}</ul>}
          <p className="mt-5 text-xs leading-5 text-muted-foreground">Available confirmed feedback with effective ok / low-confidence analysis. Theme totals may exceed feedback volume.</p>
        </CardContent>
      </Card>
    </div>
    <Card>
      <CardHeader><div><h2 className="section-title">What isn’t scored</h2><p className="section-caption">Mutually exclusive reasons within confirmed feedback; unknown identity is separate.</p></div><ArrowDownRight className="size-4 text-slate-400" /></CardHeader>
      <CardContent><dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">{Object.entries(categoryLabels).map(([key, label]) => <div key={key} className="rounded-lg bg-slate-50 p-3"><dt className="min-h-8 text-xs leading-4 text-muted-foreground">{label}</dt><dd className="mt-2 font-mono text-xl">{data.unscoredCounts[key as UnscoredCategory]}</dd></div>)}</dl>
        {data.unscoredCounts.invalid_analysis > 0 && <p role="alert" className="mt-4 text-sm text-rose-800">Analysis integrity issue: invalid combinations were retained, not silently discarded.</p>}
      </CardContent>
    </Card>
    <CoveragePanel coverage={coverage} />
    <div className="flex flex-wrap justify-between gap-3 px-1 text-xs text-muted-foreground"><span>{response.usedSampleData ? "Synthetic observations only. " : ""}Neither coverage nor model quality has been independently verified.</span><Link href={scopeLink("/feed", scope)}><TextLink>Explore the feed</TextLink></Link></div>
  </>;
}

function Metric({ title, value, label, icon, href, accent = false }: { title: string; value: string; label: string; icon: React.ReactNode; href: string; accent?: boolean }) {
  return <Card className={accent ? "border-teal-200 bg-gradient-to-br from-white to-teal-50/60" : ""}><CardContent className="pt-5"><div className="flex items-center justify-between text-xs font-medium text-muted-foreground"><h2>{title}</h2><span className={accent ? "text-teal-700" : "text-slate-400"}>{icon}</span></div><p className="mt-4 font-mono text-[38px] leading-none tracking-tight">{value}</p><div className="mt-4 flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">{label}</p><Link href={href} aria-label={`View ${title.toLowerCase()}`} className="rounded p-1 text-teal-800 hover:bg-teal-50"><ArrowUpRight className="size-4" /></Link></div></CardContent></Card>;
}

function VolumeChart({ buckets }: { buckets: OverviewData["dailyFeedback"] }) {
  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const dated = buckets.map((bucket) => ({ bucket, time: Date.parse(`${bucket.utcDay}T00:00:00Z`) }))
    .sort((a, b) => a.time - b.time);
  const firstTime = dated[0].time;
  const lastTime = dated[dated.length - 1].time;
  const x = (time: number) => lastTime === firstTime ? 488 : 48 + (time - firstTime) / (lastTime - firstTime) * 880;
  const y = (count: number) => 224 - count / max * 180;
  const points = dated.map(({ bucket, time }) => `${x(time)},${y(bucket.count)}`).join(" ");
  return <figure className="chart-grid">
    <svg viewBox="0 0 960 268" role="img" aria-labelledby="volume-chart-title volume-chart-desc" className="min-h-48 w-full">
      <title id="volume-chart-title">Daily confirmed feedback volume</title><desc id="volume-chart-desc">UTC daily counts supplied by the shared read model. An accessible data table follows.</desc>
      <defs><linearGradient id="volume-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#0d9488" stopOpacity=".17" /><stop offset="100%" stopColor="#0d9488" stopOpacity=".01" /></linearGradient></defs>
      {[0, 1, 2, 3].map((step) => <g key={step}><line x1="48" x2="928" y1={44 + step * 60} y2={44 + step * 60} stroke="#e2e8f0" strokeDasharray="3 5" /><text x="34" y={48 + step * 60} textAnchor="end" fill="#64748b" fontSize="10" fontFamily="IBM Plex Mono">{Math.round(max * (1 - step / 3))}</text></g>)}
      <polygon points={`${x(firstTime)},224 ${points} ${x(lastTime)},224`} fill="url(#volume-fill)" />
      <polyline points={points} fill="none" stroke="#0f766e" strokeWidth="2.5" strokeLinejoin="round" />
      {dated.map(({ bucket, time }, index) => <g key={bucket.utcDay}><circle cx={x(time)} cy={y(bucket.count)} r="3.5" stroke="#fff" strokeWidth="2" fill="#0f766e"><title>{bucket.utcDay}: {bucket.count} feedback posts</title></circle>{(index === 0 || index === dated.length - 1 || index % Math.max(1, Math.ceil(dated.length / 7)) === 0) && <text x={x(time)} y="252" fill="#64748b" textAnchor="middle" fontSize="10" fontFamily="IBM Plex Mono">{bucket.utcDay.slice(5)}</text>}</g>)}
    </svg>
    <figcaption className="mb-2 text-xs leading-5 text-muted-foreground">Only supplied UTC buckets are plotted. Missing dates have no inferred counts; connecting lines do not imply observations on those dates.</figcaption>
    <details className="mb-3 text-xs text-muted-foreground"><summary className="w-fit cursor-pointer rounded py-1">View chart data as a table</summary><div className="max-h-60 overflow-auto"><table className="mt-2 w-full text-left"><caption className="sr-only">Daily confirmed feedback, UTC</caption><thead><tr><th className="py-2">UTC date</th><th>Feedback posts</th></tr></thead><tbody>{dated.map(({ bucket }) => <tr key={bucket.utcDay} className="border-t border-slate-100"><th className="py-1 font-mono font-normal">{bucket.utcDay}</th><td className="font-mono">{bucket.count}</td></tr>)}</tbody></table></div></details>
  </figure>;
}
