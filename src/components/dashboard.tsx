"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { getFeedbackPostIds } from "@/lib/contracts";
import { demoEdges, demoLinks, demoPosts, demoTarget } from "@/lib/demo-data";

type View = "Overview" | "Feed" | "Targets";

const dates = ["Nov 05", "Nov 04", "Nov 03", "Nov 02", "Nov 01", "Oct 31", "Oct 30"];

export function Dashboard() {
  const [view, setView] = useState<View>("Overview");
  const [query, setQuery] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const feedbackIds = useMemo(
    () => new Set(getFeedbackPostIds(demoPosts, demoLinks, demoEdges, demoTarget)),
    [],
  );
  const feedback = demoPosts.filter((post) => feedbackIds.has(post.id));
  const visiblePosts = demoPosts.filter((post) => {
    const matchesText = `${post.text} ${post.authorHandle}`.toLowerCase().includes(query.toLowerCase());
    const matchesView = view !== "Feed" || post.id !== "post-root-1";
    return matchesText && matchesView;
  });

  async function reloadDemo() {
    const response = await fetch("/api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "demo" }),
    });
    const result = await response.json();
    setSyncMessage(result.message ?? result.error ?? "Demo refresh complete.");
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/">
          <span className="brand-mark">S</span>
          <span>satya<span className="brand-muted">pulse</span></span>
        </Link>
        <div className="workspace-label">WORKSPACE</div>
        <div className="target-switcher"><span className="avatar">SN</span><span>@satyanadella</span><span className="chevron">⌄</span></div>
        <nav className="nav-list" aria-label="Dashboard">
          {(["Overview", "Feed", "Targets"] as View[]).map((item, index) => (
            <button
              className={`nav-item ${view === item ? "active" : ""}`}
              key={item}
              onClick={() => setView(item)}
              type="button"
            >
              <span className="nav-icon">{["◫", "≡", "◎"][index]}</span>{item}
              {item === "Feed" && <span className="nav-count">{feedback.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-status"><span className="status-dot" /> Demo environment</div>
          <div className="sidebar-user"><span className="user-avatar">RX</span><span><b>Workspace</b><small>Local preview</small></span><span className="more">···</span></div>
        </div>
      </aside>

      <section className="main-panel">
        <header className="topbar">
          <div className="breadcrumbs">Monitor <span>/</span> <b>{view}</b></div>
          <div className="top-actions">
            <span className="demo-pill"><i /> SAMPLE DATA</span>
            <button className="sync-button" onClick={reloadDemo} type="button">↻ <span>Sync now</span></button>
            <button className="icon-button" aria-label="Notifications" type="button">♧</button>
          </div>
        </header>

        <div className="content">
          <div className="coverage-banner">
            <span className="coverage-icon">i</span>
            <span><b>Demo mode</b> — sample posts only. Live X collection is not enabled or verified.</span>
            <button onClick={reloadDemo} type="button">Reload fixtures <span>↗</span></button>
          </div>
          {syncMessage && <p className="sync-message" role="status">{syncMessage}</p>}

          {view === "Overview" && (
            <>
              <div className="page-heading">
                <div><p className="eyebrow">FRIDAY, NOVEMBER 6, 2026</p><h1>Good morning, <span>Rao</span></h1><p className="subheading">Here&apos;s what&apos;s happening around Satya Nadella.</p></div>
                <button className="date-picker" type="button">◷ <span>Last 7 days</span>⌄</button>
              </div>

              <section className="stats-grid" aria-label="Overview metrics">
                <Metric label="TOTAL POSTS" value="128" delta="+12.8%" detail="vs. previous period" icon="↗" tone="blue" />
                <Metric label="POSITIVE SENTIMENT" value="64.2%" delta="+4.3%" detail="vs. previous period" icon="↗" tone="green" />
                <Metric label="NEUTRAL SENTIMENT" value="23.8%" delta="−1.2%" detail="vs. previous period" icon="↘" tone="purple" />
                <Metric label="NEGATIVE SENTIMENT" value="12.0%" delta="−3.1%" detail="vs. previous period" icon="↘" tone="orange" />
              </section>

              <section className="panel trend-panel">
                <div className="panel-heading"><div><h2>Conversation volume</h2><p>Posts collected over time</p></div><div className="legend"><span><i className="legend-blue" />Feedback</span><span><i className="legend-gray" />Authored</span><button type="button">···</button></div></div>
                <div className="chart-area">
                  <div className="y-labels"><span>40</span><span>30</span><span>20</span><span>10</span><span>0</span></div>
                  <div className="chart">
                    <div className="grid-lines"><i /><i /><i /><i /><i /></div>
                    <svg viewBox="0 0 760 186" preserveAspectRatio="none" role="img" aria-label="Illustrative post volume chart">
                      <defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#0d83a4" stopOpacity=".17" /><stop offset="100%" stopColor="#0d83a4" stopOpacity="0" /></linearGradient></defs>
                      <path d="M0 125 C40 116 48 134 88 112 S145 124 180 89 S225 107 266 71 S320 96 356 85 S410 102 446 62 S502 91 536 73 S583 87 624 49 S674 67 714 37 S743 49 760 24 L760 186 L0 186 Z" fill="url(#fill)" />
                      <path d="M0 125 C40 116 48 134 88 112 S145 124 180 89 S225 107 266 71 S320 96 356 85 S410 102 446 62 S502 91 536 73 S583 87 624 49 S674 67 714 37 S743 49 760 24" fill="none" stroke="#0d83a4" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                      <path d="M0 156 C60 158 70 145 116 151 S178 137 228 146 S284 153 339 132 S393 144 442 137 S508 148 560 128 S618 142 666 117 S722 125 760 111" fill="none" stroke="#b7c2d0" strokeWidth="2" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" />
                    </svg>
                    <div className="x-labels">{dates.map((date) => <span key={date}>{date}</span>)}</div>
                  </div>
                </div>
                <p className="chart-note">Sample = monitored @satyanadella conversation under current collection caps — not all of X or all Microsoft discourse.</p>
              </section>

              <div className="lower-grid">
                <section className="panel sentiment-panel">
                  <div className="panel-heading"><div><h2>Feedback sentiment</h2><p>Text emotion · heuristic analysis</p></div><button className="more-button" type="button">···</button></div>
                  <div className="sentiment-layout"><div className="donut"><div><strong>100%</strong><small>scored</small></div></div><div className="sentiment-legend"><Sentiment label="Positive" value="64.2%" color="green" /><Sentiment label="Neutral" value="23.8%" color="gray" /><Sentiment label="Negative" value="12.0%" color="orange" /></div></div>
                  <div className="panel-footnote"><span>◉</span> {feedback.length} unique feedback posts in demo fixtures</div>
                </section>
                <section className="panel themes-panel">
                  <div className="panel-heading"><div><h2>Top themes</h2><p>Across feedback posts</p></div><button className="text-link" onClick={() => setView("Feed")} type="button">View feed <span>→</span></button></div>
                  <Theme label="AI & Copilot" value="42%" width="78%" color="teal" />
                  <Theme label="Azure & Cloud" value="28%" width="55%" color="blue" />
                  <Theme label="Leadership" value="18%" width="38%" color="purple" />
                  <Theme label="Other" value="12%" width="26%" color="gray" />
                  <div className="theme-caption">Heuristic tags · may overlap</div>
                </section>
              </div>
              <p className="data-footnote">* Demo metrics are illustrative. Sentiment describes post text, not stance toward Microsoft. Replies/quotes collected and platform-reported metrics are distinct.</p>
            </>
          )}

          {view === "Feed" && (
            <div className="feed-view">
              <div className="page-heading"><div><p className="eyebrow">MONITORED CONVERSATION</p><h1>Feedback feed</h1><p className="subheading">Unique posts from mentions and target-scoped reply/quote edges.</p></div><span className="result-count">{feedback.length} posts</span></div>
              <div className="feed-controls"><label className="search-box">⌕ <input aria-label="Search posts" placeholder="Search posts or authors..." value={query} onChange={(event) => setQuery(event.target.value)} /></label><button type="button">All relations⌄</button><button type="button">Any sentiment⌄</button><button type="button">Last 7 days⌄</button></div>
              <div className="feed-list">{visiblePosts.map((post) => {
                const link = demoLinks.find((item) => item.postId === post.id);
                const edge = demoEdges.find((item) => item.fromPostId === post.id);
                const relation = link?.relations.includes("mention") ? "Mention" : edge?.edgeType === "quoted" ? "Quote" : "Reply";
                return <article className="post-card" key={post.id}><div className="post-top"><span className="post-avatar">{post.authorHandle.slice(0, 2).toUpperCase()}</span><div className="post-byline"><b>@{post.authorHandle}</b><span>{new Date(post.postedAt).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></div><span className={`relation-pill ${relation.toLowerCase()}`}>{relation}</span></div><p className="post-copy">{post.text}</p><div className="post-bottom"><span>♡ &nbsp;24</span><span>↻ &nbsp;8</span><span>↩ &nbsp;{edge ? 3 : 0}</span><Link href={`/posts/${post.id}`}>View details →</Link></div></article>;
              })}</div>
            </div>
          )}

          {view === "Targets" && (
            <div className="targets-view"><div className="page-heading"><div><p className="eyebrow">COLLECTION SCOPE</p><h1>Watch targets</h1><p className="subheading">Accounts and conversation roots monitored by this workspace.</p></div></div><section className="panel target-card"><div className="target-card-heading"><span className="avatar large">SN</span><div><h2>@satyanadella</h2><p>Satya Nadella · X</p></div><span className="enabled-pill"><i />Enabled</span></div><div className="target-facts"><div><small>MODE</small><b>Demo fixtures</b></div><div><small>LAST SYNC</small><b>Nov 6, 2026 · 9:42 AM</b></div><div><small>COVERAGE</small><b>Sample only · not live</b></div></div><div className="target-note">Live collection remains disabled until X access, storage, authentication, and compliance gates are verified.</div></section><button className="disabled-target" disabled type="button">＋ &nbsp; Add a watch target <span>Coming later</span></button></div>
          )}
        </div>
        <footer className="footer"><span>© 2026 Satya Pulse</span><span><i /> All systems operational <span className="footer-separator">·</span> Demo environment</span></footer>
      </section>
    </main>
  );
}

function Metric({ label, value, delta, detail, icon, tone }: { label: string; value: string; delta: string; detail: string; icon: string; tone: string }) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><b className={`metric-icon ${tone}`}>{icon}</b></div><strong>{value}</strong><div className="metric-bottom"><b className={delta.startsWith("−") ? "down" : "up"}>{delta}</b><span>{detail}</span></div></article>;
}

function Sentiment({ label, value, color }: { label: string; value: string; color: string }) {
  return <div className="sentiment-item"><i className={color} /><span>{label}</span><b>{value}</b></div>;
}

function Theme({ label, value, width, color }: { label: string; value: string; width: string; color: string }) {
  return <div className="theme-row"><div><span>{label}</span><b>{value}</b></div><div className="theme-track"><i className={color} style={{ width }} /></div></div>;
}
