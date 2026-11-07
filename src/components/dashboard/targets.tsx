"use client";

import Link from "next/link";
import { ArrowUpRight, Check, LockKeyhole, Target } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { ModeReadSuccessDto } from "@/lib/contracts/read-models";
import type { TargetsPayload } from "./api";
import { CoveragePanel } from "./coverage";
import { PageHeader, useDashboard } from "./shell";
import { EmptyState, ErrorState, LoadingState, Notice } from "./states";

export function TargetsPage() {
  const { targets, runtimeError, mode, refresh } = useDashboard();
  return <><PageHeader eyebrow="Workspace / Targets" title="One target. A clearer picture." description="Satya-first by design. Target configuration is read-only here; additional accounts are future placeholders, not active collectors." actions={false} />
    {runtimeError ? <ErrorState error={runtimeError} live /> : targets.status === "loading" ? <LoadingState label="Loading target configuration" /> : targets.status === "error" ? <ErrorState error={targets.error} retry={refresh} live={mode === "live"} /> : <TargetsView response={targets.response} />}
  </>;
}

export function TargetsView({ response }: { response: ModeReadSuccessDto<TargetsPayload> }) {
  const satya = response.data.targets.find((target) => target.handle.replace(/^@/, "").toLowerCase() === "satyanadella");
  const others = response.data.targets.filter((target) => target !== satya);
  return <div className="space-y-5">
    <Notice title={response.usedSampleData ? "Synthetic target configuration" : "Live configuration"}>
      {response.usedSampleData ? "The familiar target label is configuration only. All displayed posts and identifiers in Demo must be synthetic. No external account has been queried." : "Live access requires explicit authorization and verified dependencies. No implicit activation is supported."}
    </Notice>
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <Card className="overflow-hidden border-teal-200">
        <div className="target-cover"><span className="font-mono text-[10px] tracking-[.22em] text-teal-800">PRIMARY OBSERVATION TARGET</span><Target className="size-7 text-teal-700/50" /></div>
        <CardContent className="pt-6">
          {satya ? <><div className="flex items-center gap-4"><span className="flex size-14 items-center justify-center rounded-xl border border-teal-200 bg-teal-50 text-lg font-medium text-teal-800">SN</span><div><h2 className="text-xl font-semibold">{satya.displayName}</h2><p className="mt-1 text-sm text-muted-foreground">@{satya.handle.replace(/^@/, "")}</p></div><Badge className="ml-auto" tone={satya.enabled ? "teal" : "slate"}>{satya.enabled ? <Check className="size-3" /> : <LockKeyhole className="size-3" />}{satya.enabled ? "Enabled" : "Disabled"}</Badge></div>
            <dl className="mt-6 grid grid-cols-2 gap-5 border-t border-border pt-5 text-xs"><div><dt className="text-muted-foreground">Platform</dt><dd className="mt-1.5 font-medium">X · official API boundary</dd></div><div><dt className="text-muted-foreground">Mode</dt><dd className="mt-1.5 font-medium">{response.usedSampleData ? "Sample Data / Demo" : "Live"}</dd></div><div className="col-span-2"><dt className="text-muted-foreground">Configured target ID</dt><dd className="mt-1.5 break-all font-mono">{satya.id}</dd></div><div className="col-span-2"><dt className="text-muted-foreground">External identity</dt><dd className="mt-1.5 break-all font-mono">{satya.externalId ?? "Unresolved — not assumed"}</dd></div></dl>
            <div className="mt-6">{satya.enabled ? <Button asChild><Link href={`/?targetId=${encodeURIComponent(satya.id)}`}>Open overview<ArrowUpRight /></Link></Button> : <Button disabled>Target is not enabled</Button>}</div>
          </> : <EmptyState title="No enabled Satya configuration">The target API returned no Satya configuration. No account is created or activated automatically.</EmptyState>}
        </CardContent>
      </Card>
      <Card><CardHeader><div><h2 className="section-title">What this workspace observes</h2><p className="section-caption">Explicit scope, intentional limits</p></div></CardHeader><CardContent><ul className="space-y-4 text-sm">{["Target-authored public posts", "Direct mentions of the target", "Focal replies and quote relationships", "Heuristic text emotion and themes"].map((item) => <li key={item} className="flex gap-3"><Check className="mt-0.5 size-4 shrink-0 text-teal-700" />{item}</li>)}</ul><p className="mt-6 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">No scraping, full-archive queries, automated activation, or platform-wide sentiment claims. Search capability and historical completeness remain unverified.</p></CardContent></Card>
    </div>
    <Card><CardHeader><div><h2 className="section-title">Room to grow, not active today.</h2><p className="section-caption">Future targets stay disabled. There are no configuration writes on this page.</p></div><Badge>Future scope</Badge></CardHeader><CardContent><div className="grid gap-4 sm:grid-cols-2">
      {(others.length ? others : [{ id: "placeholder-02", displayName: "Future target 02", handle: "future_target_02" }, { id: "placeholder-03", displayName: "Future target 03", handle: "future_target_03" }]).map((target) => <div key={target.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4"><span className="flex size-10 items-center justify-center rounded-lg border border-slate-200 text-slate-400"><LockKeyhole className="size-4" /></span><div className="flex-1"><h3 className="text-sm font-medium text-slate-600">{target.displayName}</h3><p className="text-xs text-muted-foreground">@{target.handle.replace(/^@/, "")}</p></div><Button disabled variant="outline" size="sm" aria-label={`${target.displayName} disabled placeholder`}>Disabled</Button></div>)}
    </div></CardContent></Card>
    <CoveragePanel coverage={response.coverage} />
  </div>;
}
