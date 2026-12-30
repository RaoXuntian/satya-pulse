# Satya Pulse

Satya Pulse is a static dashboard for Satya Nadella's X conversations, Microsoft product feedback on RedNote and daily $MSFT market sentiment. It runs without a backend or an API key. The browser reads two SQLite files through sql.js and a separate price snapshot.

## Architecture

- `public/data/satya.sqlite` holds X posts, authors, interactions, analysis, run history and paid API cursors. The free import paths leave the paid cursors intact.
- `public/data/xhs.sqlite` holds RedNote notes and comments. The two databases stay separate on disk and are combined in memory in the browser.
- `public/data/msft.json` stores USD closes and, when available, a time-stamped intraday quote from [Stock Analysis](https://stockanalysis.com/stocks/msft/history/).
- `src/lib/analyze` contains the English and Chinese sentiment rules, shared product and opinion tags, and interaction weighting. `src/lib/sqlite/queries.ts` powers the overview, feed, details and data pages. `src/lib/market` aligns X samples with New York calendar dates.
- `npm run build` exports the site to `out/`. Rebuild after refreshing the data so the static copy is current.

## Quick start

Use Node.js 24 for built-in TypeScript and SQLite support. The committed snapshots are ready for browsing.

```bash
npm ci
npm run build
python3 -m http.server 3000 --bind 127.0.0.1 --directory out
```

Open [the local dashboard](http://127.0.0.1:3000/). For development, run `npm run dev`. Never run the seed command on a database with collected posts.

## Free X collection

The [daily sync skill](.agents/skills/daily-satya-sync/SKILL.md) describes the browser workflow and [Radar cross-check](https://x.com/i/radar/2118541816958222491). Use the original `@satyanadella` query and verify each card against its individual status link. A Radar count is an aggregate for its own time window. It cannot establish which posts were collected. Stop when X requires authentication, security verification or a cooldown. Keep browser sessions and credentials out of all exports.

### Verify public links

Without inputs, `sync:free` looks for public links on GitHub and Hacker News. With explicit links it checks the author and public text through X oEmbed. This route needs no X API key. Use one public permalink per line for file input and remove `--dry-run` after inspecting the results.

```bash
npm run sync:free -- --dry-run --days 7 --limit 30
npm run sync:free -- --dry-run --file .test-build/mentions.txt
npm run sync:free -- --dry-run --msft --file .test-build/market.txt
npm run sync:free -- --dry-run --context
npm run sync:market
```

Use `--reply-mentions` for replies visibly addressed to Satya when the parent is unknown. Only use `--reply-to ID` or `--quote-of ID` when every link in that batch directly references the same stored Satya post. `--context` checks missing posts referenced by Satya. Link-only imports do not provide engagement counts or exhaustive search coverage.

### Import visible engagement counts

Store one array per observation time under an ignored local directory. Name each file `visible-<13-digit Unix milliseconds>.json`. A temporary form can also write these files from the browser. Start it with the dates for the requested window, open the printed loopback URL and paste only public card metadata. The form makes no X requests and leaves SQLite untouched. Stop it with Ctrl+C after saving the batches.

```bash
npm run sync:observations -- --capture --dir .test-build/x-sample --from 2026-10-27T16:00:00Z --until 2026-12-30T01:54:43Z
```

The following example uses synthetic counts to illustrate the format.

```json
[
  {
    "id": "2137211713187713495",
    "user": "satyanadella",
    "via": "profile",
    "met": [12, 7, 93, null, 4],
    "quote": null
  }
]
```

- Use strings for IDs. The five `met` positions are replies, reposts, likes, impressions and bookmarks. Use `null` when a count is missing.
- Supported `via` values are `profile`, `history`, `live`, `radar`, `msft`, `conv-<root ID>` and `quotes-<root ID>`. For a quote list, `quote` must match the verified nested original. A conversation search proves the root, while the direct parent can remain unknown. Save the root in a separate `profile` batch.
- Optional booleans include `reply` for a visible reply, `recipient` for a visible Satya addressee and `seen` for an explicit mention. A collapsed participant list alone is insufficient. On a quotes page, the original author's handle is also visible, so `seen` alone cannot establish a mention. Check the outer text or verify the addressee separately. Never infer relationships from posting times.
- `--from` is inclusive and `--until` exclusive. Adjust the example bounds to the collection. `--market-from` lets a New York market window start later than the overall X window.

```bash
npm run sync:observations -- --dir .test-build/x-sample --from 2026-10-27T16:00:00Z --market-from 2026-10-28T04:00:00Z --until 2026-12-30T01:54:43Z --fetch 30 --dry-run
```

The default is an offline preview. Add `--db PATH` to target a private copy of the X database. If every ID is new and the cache is empty, the preview reports `No verified public matches`. Use `--fetch N` to verify at most N pending public links and cache results locally in `public.jsonl`. Only use a cache created by a trusted public verification run. An access refusal stops the batch. `--skip ID` excludes a known inaccessible record and its author from subsequent checks. Unverified items stay out of the database.

The importer merges repeated observations by status ID and checks the capture time of each counter separately. Missing values never reset a count. The web repost counter can include quotes, so the importer preserves API counts that already separate reposts from quotes. Only a visible @ handle or confirmed recipient counts as an explicit mention. A name alone can qualify a related post for the feed.

Review the counts in the preview. To install the checked copy, repeat the command without `--fetch 30 --dry-run` and add `--apply`. The importer retains a backup under the working directory, checks IDs, foreign keys, database integrity and cursors, and refuses to replace a changed database. Run on one local filesystem with no concurrent writers. Keep raw checkpoints and the cache outside `public/` and version control.

## Reading the dashboard

Satya's own posts show an engagement-weighted summary of **all scored external replies and comments**. The two rankings display at most 50 replies and 50 reposts or quotes. A reply that quotes the same root is counted once as a reply. Reposts, quotes without replies and Satya's own remarks carry no weight in the reply summary. Other X posts show their own sentiment. RedNote retains its note and comment view.

Interaction heat equals likes plus replies plus twice the sum of bookmarks, reposts and quotes. Views are excluded. Each valid comment receives weight `1 + ln(1 + heat)`. Weighted net sentiment is the positive share minus the negative share in percentage points. Neutral comments remain in the denominator. Unknown and low-confidence rows stay unscored. A net score of at least +5 leans positive, and a score at or below −5 leans negative. The summary compares this result with equal weighting.

The market panel compares unadjusted closing prices or percentage changes since the previous trading session with the weighted net sentiment of public $MSFT posts. The current sample used `$MSFT (Microsoft OR 微软) min_faves:20 -filter:retweets`. It favors high-engagement posts. Missing samples are distinct from neutral days. The chart keeps weekend discussion and leaves prices blank on non-trading days. Select a day to open the supporting posts. The rest of the feed displays timestamps in UTC. Automated rules can miss sarcasm or misread mixed-language discussions. The chart measures co-movement only.

### Refresh coverage through 2026-12-30 01:54:43 UTC

The [December 30 verification report](reports/2026-12-30-backfill.md) covers 64 Beijing calendar dates from October 28. The X snapshot contains 10,344 unique posts, including 38 by Satya. The resumed import added 5,240 rows and linked 250 existing records to their conversations. All 18 standalone Satya posts have scored external replies. The regular X feed shows 10,272 posts and omits 54 community reposts and 18 context-only records.

The 63-day New York market series includes 892 posts, 890 scored, and 43 daily closes. All 63 calendar days have samples. October 31 has five neutral posts and no closing price. The search used a 20-like filter. Observed counts fell below 20 for 25 posts, which retain their actual counts. Public search coverage remains partial. No paid X API calls were made during either free backfill.

## Optional paid X API v2 sync

Use the paid connector only with an explicit budget. Set `X_BEARER_TOKEN` in the ignored `.env.local` file. OAuth user tokens can use `X_REFRESH_TOKEN` and `X_CLIENT_ID` with `X_CLIENT_SECRET` for a confidential client. Keep all credentials private.

- **No paid author expansions by default**: `expansions=author_id` (`$0.01/user`, previously ~64% of spend) is disabled by default. Missing display names and `@handles` are filled via the **free official `publish.twitter.com/oembed` endpoint (`$0.00`)** and cached in SQLite `users`.
- **Daily economy preset (`npm run sync:daily`, default)**:
  - Hard caps: `--max-requests 12`, `--max-usd 0.50`, compact page sizes (`20` timeline/mentions/replies, `15` quotes).
  - Reuses the cached `@satyanadella` profile for 7 days (saves `$0.01/run`) and includes Satya's own reposts.
  - **15-day re-viral detection**: 1 single batch `GET /2/tweets?ids=...` refreshes metrics on Satya posts from the last 15 days. Replies (7d window) are only fetched when `reply_count` jumps by `>= 5`; quotes (15d window) are only fetched when `quote_count` jumps by `>= 3`, sorted by biggest delta first.
- **Persistent `since_id` cursors**: `timeline`, `mentions`, `replies:<root_id>`, and `quotes:<root_id>` save high-water Snowflake IDs in `sync_cursors` so historical tweets are never re-fetched across days.
- **Official endpoint compliance**:
  - `GET /2/tweets/search/recent`: enforces the 7-day window with a 5-minute clock-skew margin and never mixes `since_id` with `start_time`.
  - `GET /2/tweets/:id/quote_tweets`: omits unsupported `since_id`/`start_time` parameters and stops locally at the stored high-water ID.

### Paid commands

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
npm test            # Unit, import, conversation and WASM parity tests
npm run build       # Static export build into ./out
npm run test:ui     # Playwright desktop and mobile checks
```

Set `PLAYWRIGHT_CHANNEL=chrome` to use an installed Chrome. To test an existing local export, set `PLAYWRIGHT_BASE_URL` to its local URL. The UI regression suite uses the checked-in snapshot, including the December 27 Satya thread.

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
