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

`scripts/sync.ts` implements a **cost-first hybrid mode** that cuts X API v2 Pay-Per-Use spend by ~85–97%:

- **No paid author expansions by default**: `expansions=author_id` (`$0.01/user`, previously ~64% of spend) is disabled by default. Missing display names and `@handles` are filled via the **free official `publish.twitter.com/oembed` endpoint (`$0.00`)** and cached in SQLite `users`.
- **Daily economy preset (`npm run sync:daily`, default)**:
  - Hard caps: `--max-requests 12`, `--max-usd 0.50`, compact page sizes (`20` timeline/mentions/replies, `15` quotes).
  - Reuses the cached `@satyanadella` profile for 7 days (saves `$0.01/run`) and includes Satya's own reposts.
  - **15-day re-viral detection**: 1 single batch `GET /2/tweets?ids=...` refreshes metrics on Satya posts from the last 15 days. Replies (7d window) are only fetched when `reply_count` jumps by `>= 5`; quotes (15d window) are only fetched when `quote_count` jumps by `>= 3`, sorted by biggest delta first.
- **Persistent `since_id` cursors**: `timeline`, `mentions`, `replies:<root_id>`, and `quotes:<root_id>` save high-water Snowflake IDs in `sync_cursors` so historical tweets are never re-fetched across days.
- **Official endpoint compliance**:
  - `GET /2/tweets/search/recent`: enforces the 7-day window with a 5-minute clock-skew margin and never mixes `since_id` with `start_time`.
  - `GET /2/tweets/:id/quote_tweets`: omits unsupported `since_id`/`start_time` parameters and stops locally at the stored high-water ID.

### Daily Workspace Skill

This repository includes an Antigravity workspace skill at [`.agents/skills/daily-satya-sync/SKILL.md`](.agents/skills/daily-satya-sync/SKILL.md). Ask your agent to run `daily-satya-sync` once a day to execute the pre-flight check, run `npm run sync:daily`, and report new posts/reposts, trending 7–15 day roots, free oEmbed enrichment, and spend.

Common commands:

```bash
npm run sync:daily   # Economical daily incremental update (default, max $0.50)
npm run sync:full    # Deeper standard pass (max 20 requests / $3.00)
```

Custom CLI flags (see `node scripts/sync.ts --help` for full list):

```bash
node scripts/sync.ts \
  --preset daily \
  --refresh-days 15 \
  --max-requests 12 \
  --max-usd 0.50 \
  --max-oembed 30
```

## Verification

```bash
npm run typecheck   # Next.js route types + TypeScript strict check
npm test            # Fast native Node unit & WASM parity tests (<1s)
npm run build       # Static export build into ./out
```

## Xiaohongshu (小红书) Source Setup (`public/data/xhs.sqlite`)

Because Satya Nadella does not have a Xiaohongshu account, the Xiaohongshu source searches notes and comments around Microsoft ecosystem keywords (`Microsoft`, `Copilot`, `Teams`, `Outlook`) and analyzes product-level public sentiment.

Data is stored in a **separate local SQLite database (`public/data/xhs.sqlite`)** alongside `public/data/satya.sqlite` (X), and the browser merges both in memory via WebAssembly (`sql.js`).

### Live Sync via [`xpzouying/xiaohongshu-mcp`](https://github.com/xpzouying/xiaohongshu-mcp)

1. Start the local Xiaohongshu bridge (`npm run xhs:mcp` — built-in Node + Playwright server with zero `leakless.exe` dependency, recommended on Windows — or run upstream `xpzouying/xiaohongshu-mcp` in Docker/Linux on port `18060`) and complete QR login using your own account.
2. Optionally set `XHS_MCP_URL` (and optional `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` for deep summaries) in `.env.local`.
3. Verify connectivity and run the sync:

```bash
# Start built-in Windows-friendly Playwright REST bridge (keep running in another terminal)
npm run xhs:mcp

# Probe xiaohongshu-mcp connectivity & login status
npm run sync:xhs -- --check

# Save login QR code PNG (if not logged in yet)
node scripts/sync-xhs.ts --qrcode ./xhs-login-qr.png

# Sync last 30 days of Microsoft, Copilot, Teams, Outlook notes & comments into public/data/xhs.sqlite
npm run sync:xhs

# Customize window, keywords, limits, or polite delay jitter:
node scripts/sync-xhs.ts --days 30 --keywords "Microsoft,Copilot,Teams,Outlook" --notes-per-keyword 8 --max-details 20 --delay-ms 1500 --jitter-ms 600
```
