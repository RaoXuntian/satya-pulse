import Link from "next/link";
import { notFound } from "next/navigation";
import { demoEdges, demoPosts } from "@/lib/demo-data";

export const instant = false;

export default async function PostDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const post = demoPosts.find((item) => item.id === id);
  if (!post) notFound();

  const edges = demoEdges.filter((edge) => edge.fromPostId === post.id || edge.toPostId === post.id);
  return (
    <main className="detail-shell">
      <Link className="back-link" href="/">← Back to dashboard</Link>
      <div className="detail-header"><p className="eyebrow">POST DETAIL · DEMO</p><h1>Conversation detail</h1><span className="demo-pill"><i /> SAMPLE DATA</span></div>
      <article className="panel detail-post"><div className="post-top"><span className="post-avatar">{post.authorHandle.slice(0, 2).toUpperCase()}</span><div className="post-byline"><b>@{post.authorHandle}</b><span>{new Date(post.postedAt).toLocaleString()}</span></div></div><p className="detail-copy">{post.text}</p><div className="detail-metrics"><span>♡ Collected 24</span><span>↻ Collected 8</span><span>↩ Collected 3</span><span>Platform metrics are not available in Demo</span></div></article>
      <section className="panel thread-panel"><div className="panel-heading"><div><h2>Thread & relations</h2><p>Bounded Demo fixture relationships</p></div><span className="coverage-tag">PARTIAL SAMPLE</span></div>{edges.length ? edges.map((edge) => <div className="thread-edge" key={`${edge.fromPostId}-${edge.toExternalId}-${edge.edgeType}`}><span className="thread-dot" /><span>{edge.edgeType === "quoted" ? "Quotes" : "Replies to"} <code>{edge.toExternalId}</code></span><small>Target-scoped edge · parent may not be collected</small></div>) : <div className="thread-empty">No related edges in these fixtures. This does not imply there are no X interactions.</div>}</section>
      <p className="detail-disclaimer">Demo fixtures are illustrative. This page does not display or infer Live X coverage.</p>
    </main>
  );
}
