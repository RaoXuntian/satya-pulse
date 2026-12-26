# Satya Pulse

A lightweight, zero-backend X (Twitter) conversation observatory for **`@satyanadella`**, powered by a **local SQLite database** (`public/data/satya.sqlite`) and a **pure static Next.js web dashboard** (`output: "export"`) that queries SQLite directly in the browser via WebAssembly (`sql.js`).

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 1. CLI Sync & Analyzer (scripts/sync.ts · Node built-in node:sqlite) │
│    - Pulls @satyanadella timeline, mentions, 7d replies & quotes     │
│    - Batch-resolves missing parent tweets so reply trees connect     │
│    - Runs bilingual EN/ZH tech sentiment & 9-topic theme analysis    │
└──────────────────────────────────┬───────────────────────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 2. Single-File Local SQLite Database (public/data/satya.sqlite)      │
│    - 5 indexed tables: posts, users, sync_cursors, sync_runs, meta   │
│    - Persists since_id & metric cursors to avoid redundant API spend │
└──────────────────────────────────┬───────────────────────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 3. Pure Static Web Dashboard (Next.js Static Export · No Login)      │
│    - Browser loads satya.sqlite via local sql.js WASM (zero CDN)     │
│    - /          Overview: KPIs, daily sentiment chart, themes, tops  │
│    - /feed/     Instant local SQL filter, search, sort & pagination  │
│    - /post/     Full focal post, ancestor chain, replies & quotes    │
│    - /database/ Sync cursors, run history & read-only SQL playground │
└──────────────────────────────────────────────────────────────────────┘
```

## Requirements

- **Node.js `>= 22.6`** (uses Node's built-in `node:sqlite` and native TypeScript execution)

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Configure X API v2 Token (or use offline sample seed)

Create `.env.local` in the project root (gitignored):

```env
X_BEARER_TOKEN=your_x_api_v2_bearer_or_oauth2_access_token
```

> If using an OAuth 2.0 User Access Token (which expires after 2 hours) instead of a permanent App-Only Bearer Token, you can optionally also set `X_REFRESH_TOKEN`, `X_CLIENT_ID`, and `X_CLIENT_SECRET` in `.env.local` for automatic token refresh on `401`.

Sync real `@satyanadella` tweets into `public/data/satya.sqlite`:

```bash
npm run sync
```

*(Don't have an X API token yet? Run `npm run db:seed` to populate `public/data/satya.sqlite` with realistic offline sample data at zero cost.)*

### 3. Preview or Export Static Website

```bash
# Local development server (http://localhost:3000)
npm run dev

# Build pure static HTML/CSS/JS/WASM bundle into ./out
npm run build
```

Because `out/` is a 100% static export (no Node server, no database daemon, no login endpoints), you can host `out/` on any static file host (Nginx, GitHub Pages, Cloudflare Pages, Vercel Static, or `npx serve out`). Updating data only requires running `npm run sync` to update `data/satya.sqlite`.

## CLI Sync Options & X API Credit Optimization

`scripts/sync.ts` implements official X API v2 rules and minimizes Pay-Per-Use credit consumption:

- **Persistent `since_id` cursors**: `timeline`, `mentions`, `replies:<root_id>`, and `quotes:<root_id>` save high-water Snowflake IDs in `sync_cursors` so historical tweets are never re-fetched across days.
- **Engagement-delta gating**: On incremental runs, one batch `GET /2/tweets?ids=...` checks recent 7-day Satya root posts first; `search/recent` and `quote_tweets` are skipped completely for roots whose `reply_count` / `quote_count` have not increased.
- **Official endpoint compliance**:
  - `GET /2/tweets/search/recent`: enforces the 7-day window with a 5-minute clock-skew margin and never mixes `since_id` with `start_time`.
  - `GET /2/tweets/:id/quote_tweets`: omits unsupported `since_id`/`start_time` parameters and stops locally at the stored high-water ID.
  - Batch parent resolution: missing `reply_to_id` parents are resolved in a single `GET /2/tweets?ids=...` batch (up to 100 IDs) and linked via multi-hop reply tree reconciliation.

Custom CLI flags:

```bash
node scripts/sync.ts \
  --days 60 \
  --timeline-pages 2 \
  --mention-pages 1 \
  --reply-pages 1 \
  --active-roots 5 \
  --max-requests 15
```

## Verification

```bash
npm run typecheck   # Next.js route types + TypeScript strict check
npm test            # Fast native Node unit & WASM parity tests (<1s)
npm run build       # Static export build into ./out
```
