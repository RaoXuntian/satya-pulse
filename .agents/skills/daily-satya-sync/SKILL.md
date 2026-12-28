---
name: daily-satya-sync
description: >-
  Use this skill when the user wants to run the daily cost-optimized sync of
  @satyanadella tweets, reposts, mentions, replies, and quotes into the local
  SQLite database (public/data/satya.sqlite), refresh engagement metrics on
  recent 7-15 day posts to catch re-viral threads, and keep X API v2 spend minimal.
---

# Daily Satya Pulse Sync (Cost-First)

This workflow updates `public/data/satya.sqlite` with new `@satyanadella` posts
(including reposts), refreshes engagement metrics for the last 7–15 days to catch
older posts that suddenly gain traction, and enriches missing author handles using
the free official `publish.twitter.com/oembed` endpoint.

## Cost Guardrails (Strict)

1. **Always use the `daily` preset** (`npm run sync:daily`). It enforces:
   - `expansions=author_id` **OFF** (avoids the `$0.01/user` surcharge that previously accounted for ~64% of spend).
   - Free official `publish.twitter.com/oembed` enrichment for up to 30 missing authors (`$0.00`).
   - Hard caps: `--max-requests 12`, `--max-usd 0.50`, small page sizes (`20` timeline/mentions/replies, `15` quotes).
   - Delta gating: only pulls replies (`7d` window) when `reply_count` grows by `>= 5`, and quotes (`15d` window) when `quote_count` grows by `>= 3`.
   - Cached `@satyanadella` profile reused for 7 days (saves `$0.01/run`).
   - Missing-parent batch lookup **OFF** in daily mode.
2. **Never pass `--include-authors`** unless the user explicitly approves paying `$0.01` per unique user profile.
3. **Never bypass X login walls, CAPTCHAs, or anti-bot checks.** Use only the official X API v2 client and public oEmbed endpoint.
4. **Never commit or print `.env.local` or any token value.**

## Procedure

### 1. Pre-flight check

Verify `X_BEARER_TOKEN` is configured (without printing its value) and capture the
current SQLite baseline:

```sh
node -e "import { existsSync, readFileSync } from 'node:fs'; const ok = existsSync('.env.local') && /^X_BEARER_TOKEN=.+/m.test(readFileSync('.env.local','utf8')); console.log('X_BEARER_TOKEN configured:', ok);"
node -e "import { LocalSqliteStore } from './src/lib/sqlite/node-db.ts'; import { getDatabaseSummary } from './src/lib/sqlite/queries.ts'; const s = new LocalSqliteStore('public/data/satya.sqlite'); const d = getDatabaseSummary(s); console.log(JSON.stringify({ lastUpdatedAt: d.lastUpdatedAt, counts: d.counts, latestPostAt: d.latestPostAt }, null, 2)); s.close();"
```

- If `X_BEARER_TOKEN configured: false`, stop and ask the user to set it in `.env.local`.

### 2. Run the daily economical sync

Run:

```sh
npm run sync:daily
```

- Network access to `api.x.com` and `publish.twitter.com` is required. If sandboxed execution fails with `ENOTFOUND` / `fetch failed`, rerun this single command outside the sandbox.
- If the run fails with `401 Unauthorized`:
  - Stop immediately (do not retry in a loop).
  - Remind the user that OAuth 2.0 user access tokens expire after 2 hours unless `X_CLIENT_ID` (and `X_CLIENT_SECRET` if confidential) is set alongside `X_REFRESH_TOKEN`, or an App-Only Bearer Token is configured in `.env.local`.
- If the run stops early with `budgetStopped` / budget warning, report what was saved and do **not** automatically raise `--max-usd` or `--max-requests` without user confirmation.

### 3. Verify and report the diff

Inspect the new SQLite totals and compare with Step 1:

```sh
node -e "import { LocalSqliteStore } from './src/lib/sqlite/node-db.ts'; import { getDatabaseSummary } from './src/lib/sqlite/queries.ts'; const s = new LocalSqliteStore('public/data/satya.sqlite'); const d = getDatabaseSummary(s); console.log(JSON.stringify({ lastUpdatedAt: d.lastUpdatedAt, counts: d.counts, latestPostAt: d.latestPostAt, lastRun: d.recentRuns[0] }, null, 2)); s.close();"
```

Report concisely to the user:
- **New / updated posts** (Satya authored posts, reposts, mentions, replies, quotes).
- **Trending / re-viral roots** in the 7–15 day window (`likeDelta`, `repostDelta`, `replyDelta`, `quoteDelta` from the sync summary).
- **Free oEmbed authors resolved** (`$0.00`).
- **Paid X API requests & estimated USD spend** (confirm it stayed within `$0.50`).
- Any warnings (partial pages, rate limits, or budget stop).

### 4. Optional publish step

Do **not** commit or push automatically. After reporting the summary, ask whether
the user wants to commit and push `public/data/satya.sqlite` (and remind them to
verify `.env.local` is never staged).
