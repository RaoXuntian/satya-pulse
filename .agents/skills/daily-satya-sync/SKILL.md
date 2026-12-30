---
name: daily-satya-sync
description: >-
  Refresh Satya Nadella posts, mentions, replies, quotes and $MSFT samples in
  Satya Pulse. Use for free X search and Radar backfills, public oEmbed checks,
  MSFT daily prices, or an explicitly authorized paid X API v2 daily sync.
---

# Satya Pulse X sync

Use the free workflow unless the user explicitly authorizes paid X API use.
A configured key alone grants no spending permission. Do not run a paid fallback
when X search, Radar, a price source or oEmbed is unavailable.

## Free search and backfill

1. Record the requested inclusive start, time zone and cutoff. Work on a backup
   of `public/data/satya.sqlite`. Keep `public/data/xhs.sqlite`, paid cursors,
   profiles and earlier records intact. Never seed a live database. Use an
   ignored scratch directory for checkpoints. Never save credentials or cookies.
2. Use the user's signed-in X interface with their permission. The user handles
   authentication and security checks. Stop web collection on a challenge or
   rate limit, retain progress and continue offline work. Do not bypass checks.
3. In Latest, search `from:satyanadella` and `(@satyanadella OR to:satyanadella)`
   with `since:YYYY-MM-DD until:YYYY-MM-DD -filter:retweets`. The end bound is
   exclusive. Overlap boundary days and filter exact timestamps locally. Keep
   independent sources in separate tabs when useful. Check overlap while
   scrolling, note gaps, and deduplicate by numeric status ID kept as a string.
4. Check overlap by matching IDs at both edges of a scroll or date change.
   On a loading error, save the last visible cards and the earliest confirmed
   timestamp. Use the displayed retry action for a transient failure. If a long
   search stalls, resume the outstanding interval with one day of overlap when
   service is available. Record any segment with no shared IDs as a possible gap.

### Original posts and replies

- Open the exact Satya status. Confirm the focal ID and inspect only its
  conversation region. Choose the Likes option in **Sort replies** if present.
  Exclude recommendations, promoted posts and Satya's own follow-ups from
  external replies. Compare with `conversation_id:<root ID>` in Latest. Save
  confirmed members as `conv-<root ID>`. Keep the immediate parent unknown
  unless a parent link is visible. Use `profile` for the focal post itself.
- Follow **View quotes**. Check the outer permalink and nested original ID on
  each card. Use `quotes-<root ID>` with the same ID in `quote`. Never create
  individual reposts from a counter or an account list. A name in the text or
  a hidden list of addressees cannot establish an explicit @ mention.
- Ignore the original author's handle in nested quote cards. Check the outer
  text and recipient links separately. When a folded-replies control appears,
  capture any ordinary replies above it before ending the page. Check site
  alerts separately from text that appears inside a post or a display name.
- Save separate observations when the same ID appears in multiple sources.
  Preserve missing counts as `null`. Where the web UI combines reposts and
  quotes, leave the combined value blank on records with separate API counts.
  Keep the full verified sample for analysis and apply the two 50-item caps
  only when rendering the rankings.

### Radar cross-check

Open [the saved Radar query](https://x.com/i/radar/2118541816958222491) if
available. Confirm that the displayed query is `@satyanadella` even when its
short title reads `@satya`. Leave the saved query and settings unchanged. Check
the actual date range, metric and daily chart. The observed seven-day view is
useful for spotting spikes and gaps in recent search coverage. Compare both
Top and Latest cards against collected IDs. Click a card's text if it has no
direct permalink, then verify the author, timestamp and status URL on X.
Store only confirmed public posts. Radar totals can include duplicates across
sources or items unavailable individually. Never import those totals as posts
or assume a seven-day view covers a longer backfill. Skip Radar if access
requires an upgrade. Do not start a subscription.

### MSFT and verification

- For a high-engagement sample, search `$MSFT (Microsoft OR 微软) min_faves:20 -filter:retweets`
  in Latest with the same date bounds. Record the search filter separately
  from observed like counts, which can be lower than the threshold. Filter out
  unrelated ticker lists and use New York dates for market comparisons. Apply
  the shared product and opinion tags. Keep missing prices and empty samples
  distinct from zero. Refresh quotes with `npm run sync:market` and distinguish
  intraday readings from completed sessions.
- Review days with no samples. Recheck the original search criteria across the
  adjacent dates and filter the results by New York midnight on each side.
  Keep a genuine gap empty. For weekend posts, retain the scored sentiment
  even though there is no closing price.
- For `npm run sync:free --`, use `--msft --file PATH` for market posts or
  `--reply-mentions --file PATH` for visible Satya reply recipients. Keep
  these batches separate. Use `--context` for missing parents and quotes.
- For visible counts, use the [observation format](../../../README.md#import-visible-engagement-counts)
  in an ignored directory. Start with `npm run sync:observations -- --help`.
  To transfer a batch from a browser without filesystem access, run
  `npm run sync:observations -- --capture --dir DIR --from ISO --until ISO`.
  Use the printed loopback form to submit only public metadata. Check the saved
  count and filename, then stop the form with Ctrl+C when collection ends.
  Supply `--dir DIR --from ISO --until ISO --dry-run`. Add `--market-from ISO`
  for the first New York midnight when needed. Use `--db PATH` consistently
  to work on a private X database copy. The default preview is offline.
  Expect `No verified public matches` when all IDs are new and uncached.
  A bounded `--fetch N` verifies new IDs through public oEmbed and caches results
  locally. Respect refusals and rate limits. Never send browser credentials.
  Review the candidate database before repeating the same bounds with `--apply`
  and no `--dry-run` or `--fetch`. Verify the backup location and final counts.
- Review `npm run sync:free -- --help` and use `--dry-run` first. Check canonical
  status IDs and authors with public oEmbed. Report skipped or unavailable
  items. Preserve known text and metrics when the source omits fields. Never
  treat public oEmbed as a full search index. Keep API and LLM costs at zero.
- Verify SQLite integrity, foreign keys, date bounds, existing IDs and cursors.
  Count unique inserts and updates per source. Check that the Satya thread
  summary covers all scored external replies, with at most 50 replies and
  50 reposts or quotes displayed by engagement. Check single-post sentiment
  for mentions. Run tests, typecheck and build before delivery. Report exact
  coverage and gaps, verified counts and price freshness. Do not publish
  without authorization.

## Paid daily sync

Run the following section only for an explicitly authorized paid refresh.

### Paid cost guardrails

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

### Paid procedure

#### 1. Pre-flight check

Verify `X_BEARER_TOKEN` is configured (without printing its value) and capture the
current SQLite baseline:

```sh
node -e "import { existsSync, readFileSync } from 'node:fs'; const ok = existsSync('.env.local') && /^X_BEARER_TOKEN=.+/m.test(readFileSync('.env.local','utf8')); console.log('X_BEARER_TOKEN configured:', ok);"
node -e "import { LocalSqliteStore } from './src/lib/sqlite/node-db.ts'; import { getDatabaseSummary } from './src/lib/sqlite/queries.ts'; const s = new LocalSqliteStore('public/data/satya.sqlite'); const d = getDatabaseSummary(s); console.log(JSON.stringify({ lastUpdatedAt: d.lastUpdatedAt, counts: d.counts, latestPostAt: d.latestPostAt }, null, 2)); s.close();"
```

- If `X_BEARER_TOKEN configured: false`, stop and ask the user to set it in `.env.local`.

#### 2. Run the daily economical sync

Run:

```sh
npm run sync:daily
```

- Network access to `api.x.com` and `publish.twitter.com` is required. If sandboxed execution fails with `ENOTFOUND` / `fetch failed`, rerun this single command outside the sandbox.
- If the run fails with `401 Unauthorized`:
  - Stop immediately (do not retry in a loop).
  - Remind the user that OAuth 2.0 user access tokens expire after 2 hours unless `X_CLIENT_ID` (and `X_CLIENT_SECRET` if confidential) is set alongside `X_REFRESH_TOKEN`, or an App-Only Bearer Token is configured in `.env.local`.
- If the run stops early with `budgetStopped` / budget warning, report what was saved and do **not** automatically raise `--max-usd` or `--max-requests` without user confirmation.

#### 3. Verify and report the diff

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

#### 4. Optional publish step

Do **not** commit or push automatically. After reporting the summary, ask whether
the user wants to commit and push `public/data/satya.sqlite` (and remind them to
verify `.env.local` is never staged).
