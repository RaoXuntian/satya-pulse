# satya-pulse

Satya-first public-conversation monitor: a planned Next.js dashboard for X authored posts, mentions, scoped replies/quotes, and heuristic text sentiment and themes.

## Current documentation

The owner accepted the R5 plan on 2026-11-06. The repository currently contains design documentation, not a completed application.

| Document | Purpose |
|---|---|
| [Plan.md](Plan.md) | Final English scope, accepted defaults, 20 dependency-aware subtasks, agent routing, and delivery criteria |
| [Design.md](Design.md) | Detailed English schema, interfaces, state machines, transaction fencing, scheduling, statistics, authorization, and acceptance specification |

`Plan.md` replaces the old uppercase `PLAN.md`. These two English documents are the current implementation entry points.

X-specific work is assigned primarily to Cursor. Other work defaults to Copilot using **GPT-6 Astra (`gpt-6-astra`), High reasoning**, with documented escalation to `xhigh` for complex tasks.

Task assignments describe future work; this documentation change does not launch agents, implement the application, create PRs, or authorize X access. Real-data probing, storage, acceptance, and publication still require their separate evidence and permissions.

## Historical design evidence

The original [R5 design](docs/design-r5.md), [R5 disposition](docs/design-r5-disposition.md), and [historical decision register](docs/open-decisions.md) retain their original text beneath explicit historical-status notices, as do the earlier R3/R4 designs and dispositions. Earlier review reports remain as evidence. Their pre-approval wording and superseded contracts are historical; use the current English documents for the accepted baseline and remaining gates.

## v1 boundaries

- Web dashboard: Overview, Feed, Post Detail, Targets.
- One enabled X target: `@satyanadella`; official API only.
- Explicit, isolated Demo and Live modes; no sample fallback on Live failure.
- Separate authored content from deduplicated other-user feedback.
- Heuristic text emotion and themes, not platform-wide Microsoft opinion.
- No scraping, full-archive, background synchronization, or automatic publication.
