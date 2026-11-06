---
name: MS Opinion Monitor
overview: 'Revised after Copilot plan review: Next.js dashboard for @satyanadella authored posts, @-mentions, and correctly scoped replies/quotes via official X API; multi-relation data model; per-stream checkpoints + revisit; Demo/Live isolation; heuristic sentiment with explicit stats口径; pre-launch capability gates.'
todos:
  - id: scaffold
    content: 'Scaffold Next.js + Tailwind + shadcn, design tokens, README, cursor-app.json, env matrix'
    status: pending
  - id: schema-seed
    content: 'Schema with posts + post_target_links + post_edges + sync_checkpoints/jobs; Demo seed fixtures for multi-relation and reply-of-mention cases'
    status: pending
  - id: dashboard-ui
    content: 'Overview/Feed/Detail/Targets with partial-coverage UX, Demo/Live banners, bounded pagination'
    status: pending
  - id: x-adapter-sync
    content: 'X adapter with focal-branch replies, per-stream checkpoints, revisit set, budgeted SyncJob + mutex'
    status: pending
  - id: sentiment
    content: 'Heuristic analyzePost with validity/language/version; Overview口径 separating authored vs feedback'
    status: pending
  - id: gates-accept
    content: 'Pre-launch X/platform capability matrix + acceptance scenarios; Demo publish vs Live criteria'
    status: pending
isProject: false
---

> **状态（2026-11-06）：设计未批准，禁止实现。**
>
> 工程契约以 [`docs/design-r5.md`](docs/design-r5.md) 为准。r3/r4 保留为审查基线。与本文件或旧设计冲突时，以 r5 为准。
> 对 R4 审查的处理见 [`docs/design-r5-disposition.md`](docs/design-r5-disposition.md)。待确认项见 [`docs/open-decisions.md`](docs/open-decisions.md)。
> 下文保留 R2 审查时所依据的计划原文。本状态不是实现授权。Demo 原型也不例外。P0 未通过。

# Microsoft Opinion Monitor (Satya-first) — Revised Plan

## Goal (v1) — unchanged product direction

A **web dashboard** that monitors public conversation around `@satyanadella` on X:

- His own posts (**authored**)
- Posts that **@mention** him
- **Replies** and **quote posts** on both of the above (including when a mention/authored post is itself a reply in a larger thread — see collection contract)
- Sentiment (positive / neutral / negative / uncertain) + lightweight theme tags
- Browse, filter, and drill into real user feedback

**Not in v1:** WeChat mini-program, Xiaohongshu ingestion (adapter interface only), live push alerts, multi-tenant auth beyond Cursor private/team publish, multi-year historical backfill.

## Product defaults

- Stack: **Next.js (App Router) + TypeScript + Tailwind + shadcn/ui**
- Persistence: **Postgres** via `cursor-app.json` `{ "database": "postgres" }` when the host injects `DATABASE_URL`; otherwise **in-process Demo store** seeded from fixtures (never silently mixed with Live rows)
- X access: **official API only** (`X_BEARER_TOKEN` server-side); **no scraping**
- Modes: explicit **Demo** vs **Live** (see below); UI always labels which mode is active
- Suggested app slug: `ms-pulse`

### Defaults marked 待确认 (reasonable proposals, not user decisions)

| Topic | Proposed v1 default | Status |
|-------|---------------------|--------|
| Reply coverage | Collect **descendants of the focal post** within its conversation (not the whole conversation); recursive up to **depth 3** | 待确认 |
| Quote expansion | Collect **quotes of each engagement root**; do **not** recursively expand replies-to-those-quotes in v1 | 待确认 |
| Discovery window | Timeline/mentions: incremental; search-backed replies: whatever window the verified search product allows (often ~7d for recent search) | 待确认 + 外部验证 |
| Per-sync budget | ≤ **20** newly discovered roots + ≤ **30** revisit roots; ≤ **5** pages per stream; hard wall-clock / request budget (see SyncJob) | 待确认 |
| Revisit TTL | Keep roots in revisit set for **14 days** or until consecutive empty engagement passes | 待确认 |
| Sync trigger | Manual **Sync now** only in v1 | 待确认 |
| Sentiment meaning | **Text emotion** of the post body (not stance toward Microsoft/Satya/product) | 待确认 |
| Overview primary denominator | **Other-user feedback** only: links where relation ∈ {mention, reply, quote} and author ≠ watch handle; authored shown separately | 待确认 |
| Partial Live | Live may ship as **partial coverage** when endpoints/quota are incomplete, with UI labels — not blocked unless user later requires full coverage | 待确认 |
| Sync execution | **Budgeted synchronous** `POST /api/sync` with DB mutex (no durable worker until host capability verified) | 待确认 + 外部验证 |

## Architecture

```mermaid
flowchart LR
  subgraph ingest [Ingest]
    SyncApi["POST /api/sync"]
    Job[SyncJob]
    XAdapter[XPlatformAdapter]
    SyncApi --> Job
    Job --> XAdapter
    XAdapter --> XAPI[X_API_v2]
  end
  subgraph core [Core]
    Store[(Postgres_or_DemoStore)]
    Analyze[analyzePost]
    Checkpoints[sync_checkpoints]
    Revisit[revisit_roots]
    Job --> Store
    Job --> Checkpoints
    Job --> Revisit
    Store --> Analyze
    Analyze --> Store
  end
  subgraph ui [Dashboard]
    Overview[Overview]
    Feed[Feed]
    Detail[PostDetail]
    Targets[Targets]
  end
  Store --> Overview
  Store --> Feed
  Store --> Detail
  Store --> Targets
```

### Extensibility seams

| Seam | v1 | Later |
|------|----|-------|
| `WatchTarget` | one enabled: `satyanadella` / `x` | `@microsoft`, `@outlook`, `@copilot` |
| `PlatformAdapter` | `XPlatformAdapter` | `XiaohongshuAdapter` |
| Relations | `post_target_links` + `post_edges` (multi-label) | same across platforms |
| Collector registry | sync loops enabled targets + per-stream checkpoints | add targets without rewrite |

## Data model (Postgres)

### Core entities

- **`watch_targets`**: `id`, `platform` (`x`), `handle`, `external_user_id` (nullable until resolved), `enabled`, `created_at`
- **`posts`**: globally unique content row — `id`, `platform`, `external_id`, `author_external_id`, `author_handle`, `author_name`, `text`, `lang` (nullable), `url`, `posted_at`, `conversation_id` (nullable), `metrics` JSON (`like_count`, `repost_count`, `reply_count`, `quote_count` as reported by platform), `availability` (`available` \| `unavailable` \| `deleted` \| `unknown`), `collected_at`, `updated_at`. **No** single `kind` / **no** single `watch_target_id`. Prefer **minimal necessary fields**; avoid storing full raw API payloads long-term (transient `raw` only during ingest, then discard or redact — see compliance).
- **`post_target_links`**: many-to-many — `post_id`, `watch_target_id`, `relations` as flags or array: `authored`, `mention` (a post may have both), `discovered_via` (`timeline` \| `mentions` \| `search` \| `quote_endpoint` \| `seed`), unique `(post_id, watch_target_id)`.
- **`post_edges`**: typed relationships between posts — `from_post_id`, `to_post_id` (or external ids with deferred resolve), `edge_type` (`replied_to` \| `quoted`), `watch_target_id` (scope of why we care), unique `(from, to, edge_type)`. Supports **parent not yet collected** via nullable `to_post_id` + `to_external_id`.
- **`analyses`**: `post_id`, `sentiment` (`positive` \| `neutral` \| `negative` \| `uncertain`), `score` (-1..1 nullable), `themes` text[], `lang`, `validity` (`ok` \| `low_confidence` \| `unsupported_lang` \| `empty`), `analyzer_version`, `updated_at`. Unique `(post_id, analyzer_version)` or overwrite latest + keep `analyzer_version` for recompute.
- **`sync_jobs`**: `id`, `mode` (`demo` \| `live`), `status` (`queued` \| `running` \| `succeeded` \| `partial` \| `failed`), `trigger` (`manual`), `started_at`, `finished_at`, `budget` JSON, `counts` JSON, `errors` JSON, `coverage` JSON (per-stream success/truncation).
- **`sync_checkpoints`**: per **(watch_target_id, stream)** — streams at least: `authored_timeline`, `mentions`, and per-root `quotes:{root_external_id}`, `replies:{root_external_id}`. Fields: `cursor_type` (`since_id` \| `pagination_token` \| `start_time`), `cursor_value`, `high_water_external_id` / `high_water_time`, `page_token_in_progress` (nullable), `status` (`idle` \| `in_progress` \| `complete_through`), `updated_at`. **Advance high water only after a fully committed successful page/segment.**
- **`revisit_roots`**: `watch_target_id`, `root_external_id`, `root_post_id` nullable, `priority`, `next_visit_at`, `last_visited_at`, `empty_streak`, `expires_at`, `last_engagement_seen_at`.

Unique content key: `(platform, external_id)` on `posts`.

### Relation rules

- Authored / mention are **attributes relative to a watch target**, not mutually exclusive post types.
- Reply / quote are **edges** plus optional convenience filters in the UI derived from edges + links.
- A post may link to multiple future watch targets without duplicating the `posts` row.

## X collection contract

### Discovery streams (independent checkpoints)

1. Resolve user id for handle (`users/by/username/:handle`) — cache on `watch_targets.external_user_id`.
2. **Authored timeline** — `users/:id/tweets` (or equivalent). Upsert posts; add `post_target_links` with `authored`; if tweet mentions the handle, also set `mention`. Add/refresh `revisit_roots` for each discovered root.
3. **Mentions** — `users/:id/mentions`. Upsert posts; link with `mention`. Same revisit enrollment.

Request expansions needed (adapter must ask for): tweet fields for text, ids, conversation_id, referenced_tweets, public_metrics, lang, author_id; user fields for username/name; referenced tweet ids for `replied_to` / `quoted`.

### Engagement on roots (discovery ≠ revisit)

For each selected root (from **new discovery** and from **revisit set**, under budget):

1. Persist the root’s true `conversation_id` and `referenced_tweets`.
2. **Quotes**: `tweets/:id/quote_tweets` for that root id; upsert; create `quoted` edges; link to target as engagement under that root.
3. **Replies (focal-branch)**:
   - Search (or equivalent) by **true** `conversation_id` of the root’s conversation.
   - Build a reply tree using `referenced_tweets` / `in_reply_to` relations.
   - **Keep only descendants of the focal root** (the discovered authored/mention post), not siblings elsewhere in the same conversation.
   - Depth / count caps per 待确认 defaults.
4. Do not treat `conversation_id:{root.id}` as correct when the root is itself a reply — always use stored `conversation_id`, then filter to the focal subtree.

### Incremental & recovery

- Separate checkpoints per stream; **do not** share one `last_synced_at` as the only cursor.
- Page-level **idempotent upserts**; on failure mid-pagination keep `page_token_in_progress` and resume; **do not** advance high water past uncommitted work.
- Search latency: optional **bounded overlap window** + dedupe by `(platform, external_id)`.
- Cap truncation → job status `partial`, record which streams truncated in `coverage`.

### Revisit policy

- Enroll every newly discovered authored/mention root into `revisit_roots`.
- Each SyncJob also spends budget on due revisit roots (fair rotation by `next_visit_at` / priority).
- Manual Sync runs both discovery and revisit.
- UI shows **coverage window**, revisit TTL, and truncation — not only “last sync time”.

### Rate limits & errors

- Distinguish **429** (backoff, partial), transient 5xx (retry within budget), **401/403** (fail stream, mark permission gap, do not pretend complete).
- Never invent successful historical coverage when only recent search is available.

## SyncJob lifecycle & API protection

- **Endpoint:** `POST /api/sync` only (no state-changing GET).
- **Authz:** rely on Cursor private/team app auth for published app; **verify** host actually protects Route Handlers (**外部验证**). Reject sync in Demo mode that would write Live, and reject Live sync without credentials.
- **Mutex:** at most one running job per deployment (DB advisory lock / `sync_jobs` unique running row). Second click returns `409` with current job id.
- **Budget:** max runtime, max HTTP calls, max roots — stop cleanly as `partial`.
- **Analysis:** run inline after upsert for changed text within same budget; if budget exhausted, leave posts with `analyses` missing and job `partial` (v1 has no durable queue unless host worker capability is verified later).
- Persist job row for UI: status, counts, errors, coverage.

## Demo vs Live boundary

| | Demo | Live |
|--|------|------|
| Trigger | Default when `X_BEARER_TOKEN` unset **or** explicit Demo toggle | Requires server-side `X_BEARER_TOKEN` + successful capability probe |
| Data store | Seed/fixture store or isolated Demo tables | Postgres Live tables only |
| On API/DB failure | Show error; **never** swap Live view to sample data | Keep last good Live data; surface error / partial |
| Sync | Optional “reload fixtures”; does not call X | Calls X under budget |
| UI | Persistent **Sample data** banner | **Live** badge + coverage/partial banners |

`DATABASE_URL` absent → Demo store only; do not claim Live persistence. Migrations/seed steps documented in README; host Postgres injection is an **上线前验证门槛**.

Secrets: `X_BEARER_TOKEN` server-only; never `NEXT_PUBLIC_*`, never commit, never log token values.

## Sentiment + themes (v1 contract)

- Heuristic lexicon + emoji + negation (EN + light CN tokens); **labeled in UI as heuristic**, not “official Microsoft sentiment”.
- Themes keyword map: `ai/copilot`, `windows`, `azure/cloud`, `security`, `layoffs/org`, `gaming/xbox`, `openai`, `regulation`, `other`.
- Emit `validity`; **exclude** `uncertain` / `unsupported_lang` / `empty` from default Overview sentiment mix (show separate “unscored” count).
- Store `analyzer_version`; changing version triggers recompute job/path.
- Optional later LLM behind same `analyzePost()` — out of v1 unless user adds a secret later.

### Stats口径 (Overview)

- Primary sentiment mix / theme heat: **feedback set** (待确认 default above).
- Separate series or panel for **authored** posts (CEO voice ≠ public feedback).
- Dedup by post id; multi-relation posts count **once** in a given set.
- Time buckets use `posted_at`; charts caption: “Sample = monitored @satyanadella conversation under current collection caps — not all of X / not all Microsoft discourse.”
- Platform `metrics.reply_count` may exceed collected replies — UI shows **collected vs reported**.

## Compliance checklist (pre-launch, not “done because official API”)

- Confirm applicable X developer/display terms for caching, attribution, deletion/withholding.
- Store minimal fields; retention policy for text + analyses (propose: retain while target enabled + 待确认 TTL).
- On `availability=deleted/unavailable`: hide body in UI, keep id/tombstone, drop or flag analyses per policy.
- No scraping; respect rate limits; document intended analytical use.

## Frontend

Visual direction unchanged: cool slate/teal ops monitor; **IBM Plex Sans** + **IBM Plex Mono**; soft grid/gradient; charts as Overview anchor.

Screens:

1. **Overview** — volume, sentiment mix (feedback vs authored split), themes, sync job status, coverage/partial/ truncation, unscored count, Demo/Live banner
2. **Feed** — filters by relation flags, sentiment, theme, date, search; bounded pagination; states: empty / loading / error / partial
3. **Post detail** — focal post + bounded thread (descendants + quotes); labels for missing parent, incomplete thread, deleted/unavailable; collected vs reported metrics
4. **Targets** — `@satyanadella` enabled; disabled placeholders for future handles

## App modules

- `src/lib/platforms/types.ts` — adapter + stream/checkpoint types
- `src/lib/platforms/x/client.ts` — X API client
- `src/lib/platforms/x/adapter.ts` — discovery, focal-branch replies, quotes, capability probe
- `src/lib/sync/job.ts` — mutex, budget, checkpoints, revisit
- `src/lib/analyze/sentiment.ts`
- `src/lib/db/` — schema, migrations, queries, Demo seed
- `src/app/api/sync/route.ts` — POST only
- `src/app/api/posts/route.ts`
- `src/app/(dashboard)/...`
- `cursor-app.json` — Postgres declare
- `README.md` — modes, env matrix, gates, local run

## Pre-launch verification gates (do not invent current availability)

These are **blockers or explicit partial-Live acknowledgements**, verified at implementation time against the real X app and Cursor host — not assumed true by this plan:

1. **X capability matrix:** which of timeline, mentions, quote tweets, recent search, full-archive search the bound app token can call; auth mode; search window; documented rate limits / cost.
2. **Budget estimate:** expected HTTP calls per SyncJob under v1 caps; acceptable 429 rate.
3. **Host:** `DATABASE_URL` injection for published app; migration runner; Route Handler auth for private/team; request time limits vs SyncJob budget.
4. **Compliance:** display/storage/deletion obligations under the account’s X terms for this use case.

Until (1) is verified, implementation ships Demo + Live code paths, but **Live acceptance** is `partial` or deferred per 待确认 policy.

## Acceptance scenarios (must pass before claiming collection correctness)

Separate **Demo UI acceptance** from **Live API acceptance**.

1. Mention that is itself a reply: engagement collected only on focal subtree, not whole conversation siblings.
2. Single post with multiple relations (e.g. mention + quote): one `posts` row, multiple link flags / edges; Feed filters work without dup storms.
3. Mid-pagination failure then resume: no skipped high water; idempotent re-sync.
4. Old root receives new reply/quote after leaving “new discovery” set: caught via revisit.
5. Repeat SyncJob: idempotent counts; mutex prevents concurrent runs.
6. 401/403 or missing search: job `partial`/`failed` with stream-level reason; UI does not claim full coverage.
7. Demo/Live isolation: Live failure does not display sample rows; Demo never writes Live.
8. Overview口径: authored excluded from primary feedback sentiment mix; unscored excluded from mix; caption present.

## Implementation sequence

1. Scaffold + design tokens + env/mode matrix + README gates section
2. Schema (links/edges/checkpoints/jobs/revisit) + Demo fixtures for acceptance scenarios 1–2
3. Dashboard on Demo store with partial-coverage UX
4. X client + capability probe + adapter (focal-branch replies, quotes) + SyncJob
5. Sentiment validity/version + Overview口径
6. Run Demo acceptance; if secrets + gates pass, Live partial acceptance; commit/push; publish Demo-capable app (Live when user binds secret and accepts partial/full per gates)

## Out of scope (explicit)

- Scraping / unofficial clients
- Xiaohongshu ingestion beyond interface stub
- WeChat mini-program
- Multi-year backfill
- Durable async workers (until host capability verified)
- Claiming platform-wide Microsoft public opinion from this sample

## Review disposition (Copilot → plan)

| # | Severity | Finding | Plan handling |
|---|----------|---------|---------------|
| 1 | High | `conversation_id` misuse for replies | Focal-branch contract: use true `conversation_id` + `referenced_tweets`, keep descendants of focal root only; depth/quote expansion defaults 待确认 |
| 2 | High | Single `kind` / `watch_target_id` | Replaced with `post_target_links` + `post_edges`; authored/mention as link attributes |
| 3 | High | Missing incremental/pagination commit rules | `sync_checkpoints` per stream; advance high water only after committed pages; resume tokens |
| 4 | High | recent-N roots miss late engagement | Split discovery vs `revisit_roots` with TTL/budget/rotation |
| 5 | High | API quota/permissions unproven | Pre-launch capability matrix + budget gates; partial status; **no fabricated availability** |
| 6 | High | Sync lifecycle / reentry | `SyncJob` + mutex + hard budget; POST-only; authz verification gate; inline analysis with partial defer |
| 7 | Medium | Demo/mock vs Live blur | Explicit Demo/Live table; no silent fallback to sample on Live failure |
| 8 | Medium | ToS beyond “no scraping” | Compliance checklist + minimal fields + tombstones |
| 9 | Medium | Sentiment quality contract | `validity`, `uncertain`, analyzer_version, heuristic labeling, recompute |
| 10 | Medium | “微软舆情”口径 | Text emotion default; feedback vs authored split; sample caption; dedupe |
| 11 | Medium | Partial data UX | Coverage/truncation UI; collected vs reported; missing parent / incomplete thread |
| 12 | Medium | Weak acceptance | Eight concrete scenarios; Demo vs Live acceptance split |

## Still needs user decision / external verification

**User decision (产品):** reply depth & quote recursion; sync caps/TTL; whether sentiment is text emotion vs Microsoft-stance; Overview denominator; whether incomplete X permissions **block** Live or allow labeled partial; manual-only sync vs later cron.

**External verification (上线前):** X app endpoint entitlements, search window, rate/cost; Cursor Postgres injection, route auth, request timeouts; X display/retention/deletion terms for this use case.
