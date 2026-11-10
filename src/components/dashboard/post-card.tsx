"use client";

import { useLanguage } from "./language";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, CircleHelp, FileQuestion, LockKeyhole, MessageSquare, PenLine } from "lucide-react";
import type { TargetPostDto } from "@/lib/contracts/read-models";
import { Badge } from "@/components/ui/badge";
import { timestamp } from "./coverage";
import { scopeLink } from "./filters";
import { useDashboard } from "./shell";

export function PostCard({ post, targetId, root = false }: { post: TargetPostDto; targetId: string; root?: boolean }) {
  const { t, label: localizeLabel } = useLanguage();
  const { mode } = useDashboard();
  const params = useSearchParams();
  const scope = new URLSearchParams(params);
  scope.set("targetId", targetId);
  const analysis = post.availability === "available" && post.text !== null ? post.effectiveAnalysis : null;
  const invalidAnalysis = analysis?.validity === "ok" && analysis.sentiment === "uncertain";
  const author = post.authorIdentity === "target" ? t("Target account") : post.authorIdentity === "other" ? t("Other author") : t("Unknown author identity");
  return (
    <article aria-label={t("Observation {id}", { id: post.externalId })} className={root ? "post-card post-root" : "post-card"}>
      <div className="flex items-start gap-3">
        <span className={`post-avatar identity-${post.authorIdentity}`} aria-hidden="true">{post.authorIdentity === "target" ? <PenLine className="size-4" /> : post.authorIdentity === "unknown" ? <CircleHelp className="size-5" /> : <MessageSquare className="size-4" />}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="text-sm font-semibold">{mode === "live" && post.source?.authorName ? post.source.authorName : author}</h3>
            {mode === "live" && post.source?.authorHandle && <span className="text-xs text-muted-foreground">@{post.source.authorHandle}</span>}
            <span className="font-mono text-[11px] text-muted-foreground">{post.postedAt ? t(timestamp(post.postedAt)) : t("Source date unknown")}</span>
            {!root && <Link href={scopeLink(`/posts/${encodeURIComponent(post.externalId)}`, scope)} className="ml-auto inline-flex items-center gap-1 rounded px-1 text-xs text-teal-800" aria-label={t("Open observation {id}", { id: post.externalId })}>{t("Details")}<ArrowUpRight className="size-3.5" /></Link>}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {post.relations.map((relation) => <Badge key={relation}>{localizeLabel(relation)}</Badge>)}
            {post.authorIdentity === "unknown" && <Badge tone="amber">{t("Identity unresolved · not confirmed feedback")}</Badge>}
            {post.attribution === "pending_ancestor" && <Badge tone="amber">{t("Pending ancestry")}</Badge>}
            {post.attribution === "beyond_depth" && <Badge tone="amber">{t("Depth cap reached")}</Badge>}
          </div>
          {post.availability !== "available" || post.text === null ? (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-muted-foreground"><LockKeyhole className="mt-0.5 size-4 shrink-0" /><div><p className="font-medium">{t("Content unavailable")}</p><p className="mt-1 text-xs">{post.availability === "deleted" ? t("Marked deleted. The body is withheld.") : post.availability === "unknown" ? t("Availability is unknown; no body is displayed.") : t("No available body is displayed. Structural references are retained.")}</p></div></div>
          ) : post.text.trim() === "" ? (
            <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><FileQuestion className="size-4" />{t("Empty text · no emotion inferred")}</p>
          ) : <p className="post-body">{post.text}</p>}
          {post.availability === "available" && <div className="mt-4 flex flex-wrap items-center gap-2">
            {invalidAnalysis ? (
              <div role="alert" className="w-full rounded-md border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-900">
                <p className="font-medium">{t("Analysis integrity issue · invalid_analysis")}</p>
                <p>{t("Validity ok with uncertain sentiment; this observation is unscored.")}</p>
              </div>
            ) : analysis ? <Badge tone={analysis.validity !== "ok" ? "amber" : analysis.sentiment === "positive" ? "teal" : analysis.sentiment === "negative" ? "rose" : "slate"}>{t("Heuristic")} · {analysis.validity === "ok" ? localizeLabel(analysis.sentiment) : t("unscored: {validity}", { validity: localizeLabel(analysis.validity) })}</Badge> : <span className="text-xs text-muted-foreground">{t("Analysis not available")}</span>}
            {analysis && !invalidAnalysis && (analysis.validity === "ok" || analysis.validity === "low_confidence") && analysis.themes.map((theme) => <span key={theme} className="text-xs text-muted-foreground">#{t(theme).replaceAll(" ", "_")}</span>)}
          </div>}
          <p className="mt-3 break-all font-mono text-[10px] text-muted-foreground">POST {post.externalId}{analysis ? ` · ${analysis.analyzerVersion}` : ""}</p>
          {mode === "live" && /^[0-9]+$/.test(post.externalId) && <a className="mt-2 inline-flex items-center gap-1 text-xs text-teal-800"
            href={`https://x.com/i/status/${post.externalId}`} target="_blank" rel="noopener noreferrer">{t("View original on X")}<ArrowUpRight className="size-3" /></a>}
        </div>
      </div>
    </article>
  );
}
