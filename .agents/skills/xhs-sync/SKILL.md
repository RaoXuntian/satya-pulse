---
name: xhs-sync
description: >-
  Use this skill when the user wants to update / refresh / sync Xiaohongshu
  (小红书 / RedNote) public-opinion data about Microsoft products (Microsoft,
  Copilot, Teams, Outlook, etc.) into public/data/xhs.sqlite via the local
  Playwright bridge (scripts/xhs-mcp-server.ts on 127.0.0.1:18060), including
  QR-code login recovery, the 30-day keyword sync, data-quality checks, and the
  product-line sentiment report.
---

# Xiaohongshu (小红书) Microsoft Opinion Sync

Satya has no Xiaohongshu account, so this source is **keyword search**: notes +
comments mentioning Microsoft products, stored in a **separate** database
`public/data/xhs.sqlite` (the X data lives only in `public/data/satya.sqlite`;
the browser merges both in-memory via sql.js `ATTACH`).

Architecture (Option A, live local bridge):

```
scripts/sync-xhs.ts ──HTTP──▶ scripts/xhs-mcp-server.ts (127.0.0.1:18060)
        │                         └─ Playwright + persistent Chrome profile (.tools/)
        ▼
public/data/xhs.sqlite  (analyzer: src/lib/analyze/analyzer.ts, heuristic-lexicon-3)
```

## Guardrails (Strict)

1. **Never solve, click through, or bypass CAPTCHAs / slider / "verify you are human"
   pages.** If the bridge returns HTTP 429 or the URL contains `captcha` / `sec/verify`
   / `website-login/error`, stop and ask the user to complete it themselves in the
   `--headed` Chrome window.
2. **Login is the user's job.** Only show the QR code / headed window and wait; never
   automate credentials.
3. **Never print or commit** `.tools/` (cookies, `xhs-storage-state.json`,
   `xhs-browser-profile/`) or `.env.local`.
4. **Never touch `public/data/satya.sqlite`** and never run `npm run db:seed` against it
   (it holds paid X API data). Verify its counts are unchanged at the end.
5. Do **not** use the upstream `xiaohongshu-mcp-windows-amd64.exe` (its `leakless.exe`
   is flagged by Windows Defender) and never modify Defender settings — use the
   built-in `npm run xhs:mcp` bridge.
6. Keep request volume polite: defaults are `delay 1500ms + 600ms jitter`,
   `8 notes/keyword`, two search passes (`综合` + `最新`, `半年内` filter).

## Sandbox notes (Windows agent)

- The bridge and anything that talks to `127.0.0.1:18060` (`sync-xhs.ts`,
  `Invoke-RestMethod`) must run **outside the sandbox** (`BypassSandbox: true`):
  loopback sockets to an unsandboxed process are blocked in the sandbox.
- Pure SQLite reads/writes (`node:sqlite`), `npm run typecheck`, `npm test` run fine
  in the sandbox.
- `npm run build` may hit `EPERM: mkdir .next/server/app/*.segments`; retry once,
  then run outside the sandbox.
- In PowerShell, avoid inline `node -e "..."` with nested quotes / `*` / backticks —
  write a small `.mjs` into the conversation `scratch/` dir and run it instead.

## Procedure

### 1. Baseline

Record current totals (sandboxed):

```sh
node -e "import('./src/lib/sqlite/node-db.ts').then(async ({ LocalSqliteStore }) => { const { getDatabaseSummary } = await import('./src/lib/sqlite/queries.ts'); for (const f of ['public/data/xhs.sqlite','public/data/satya.sqlite']) { const s = new LocalSqliteStore(f); console.log(f, JSON.stringify(getDatabaseSummary(s).counts)); s.close(); } })"
```

### 2. Start the bridge

Start as a daemon (outside sandbox). Use `--headed` whenever login may be needed —
headless QR scans have been observed to bounce back to guest mode.

```sh
npm run xhs:mcp -- --headed
```

Expected log: `Playwright Xiaohongshu REST bridge listening on http://127.0.0.1:18060`
and `Restored N cookie(s) from .tools/xhs-storage-state.json`.

### 3. Check login

```sh
npm run sync:xhs -- --check
```

- `Logged In: YES` → go to Step 4.
- `Logged In: NO` → login flow:
  1. Either let the user scan in the visible `--headed` Chrome window, or save a QR PNG:
     `npm run sync:xhs -- --qrcode <artifact-dir>/xhs-login-qr.png` and show it to the
     user (QR expires in ~5 minutes; re-run to refresh).
  2. The bridge runs a 2-second login watcher and logs
     `[xhs-mcp] QR login confirmed (<nickname>)!` + `Persisted storageState` once the
     user taps **确认登录** on the phone. A page showing `扫码成功 / 请在手机上确认`
     means the phone confirmation is still pending.
  3. Verify with `GET http://127.0.0.1:18060/api/v1/debug` (`loginState.is_logged_in`,
     `domHints.bodyText`) and re-run `--check`.
- Known pitfalls already handled in the bridge:
  - `xiaohongshu.com/explore` may redirect to overseas `rednote.com` (separate cookie
    jar); login/search pages are pinned to
    `https://www.xiaohongshu.com/search_result/?keyword=...&source=web_explore_feed&type=51`.
  - Guests also get a `web_session` cookie — login detection is strict (no
    `.login-container`, no `登录探索更多内容` placeholder, no visible `登录` button).

### 4. Run the sync

Default keywords are `Microsoft,Copilot,Teams,Outlook` (`DEFAULT_XHS_KEYWORDS` in
`src/lib/xhs/sync.ts`). Run outside the sandbox; typical duration 5–7 minutes, so run
it in the background and wait for the completion notification.

```sh
npm run sync:xhs -- --days 30 --keywords "Microsoft,Copilot,Teams,Outlook" --max-details 32
```

Useful flags: `--notes-per-keyword N` (default 8), `--max-details N` (default 20; use
`>= keywords × notes` so the last keyword isn't starved), `--delay-ms`, `--jitter-ms`,
`--llm` / `--no-llm` (optional OpenAI-compatible summaries when `LLM_API_KEY` or
`OPENAI_API_KEY` is set in `.env.local`).

Behaviour to know:
- Comments are delta-gated: a note's detail/comments are re-fetched only when it has
  no stored comments yet or `comment_count` grew by `>= 2`. Re-running is cheap and
  fills gaps from a previous partial run.
- `Status: partial` + `Detail failed for note ...` warnings usually mean a transient
  page load issue; a re-run normally fixes it.
- Healthy bridge log lines look like
  `XHR /api/sns/web/v2/search/notes status=200 code=0 items=22` followed by
  `captured 22 initial items`. Repeated `extracted N DOM note cards` means the XHR was
  missed (DOM fallback = titles only, no counts) — investigate before trusting results.

### 5. Data-quality checks (sandboxed)

Write a scratch `.mjs` using `node:sqlite` against `public/data/xhs.sqlite` and verify:

- Per-keyword notes/comments:
  `SELECT search_keyword, SUM(id LIKE 'xhs:%') AS notes, SUM(id LIKE 'xhs_c:%') AS comments FROM posts WHERE source='xhs' GROUP BY search_keyword`
  — every keyword should have notes, and most should have comments.
- No placeholder rows: `SELECT COUNT(*) FROM posts WHERE id LIKE '%#%'` must be `0`
  (hot_query / rec_query cards are filtered in `normalizeXhsNote`; delete any leftovers).
- Date range of notes is within the requested window.
- If `analyzer.ts` lexicon changed since the last sync, re-run `analyzePostText(text,
  availability, { title, searchKeyword })` over all `source='xhs'` rows and update
  `sentiment`, `sentiment_score`, `analysis_validity`, `themes_json`,
  `product_tags_json`, `opinion_tags_json`, `analyzer_version` (keep `opinion_summary`).
- `public/data/satya.sqlite` counts are identical to the Step 1 baseline.

### 6. Shut down, test, build

```sh
# outside sandbox
Invoke-RestMethod -Method POST -Uri 'http://127.0.0.1:18060/api/v1/shutdown'
# sandboxed
npm run typecheck
npm test
npm run build
```

Confirm `out/data/xhs.sqlite` has the same size as `public/data/xhs.sqlite`.

### 7. Report (in the user's language, usually Chinese)

Use `getOverviewStats(store, { source: 'xhs' })` from `src/lib/sqlite/queries.ts`:

- Totals: notes / comments / users, date range, per-keyword counts; delta vs baseline.
- Overall sentiment distribution and **主帖 vs 评论区均分温差**
  (`xhsStats.noteAvgScore` vs `xhsStats.commentAvgScore`).
- **产品线舆情** table from `productBreakdown` (total, note/comment split,
  +/=/−, average score).
- **好评驱动 vs 核心槽点** from `opinionTagCounts`.
- 3–6 representative high-engagement notes / comments (title, likes / bookmarks /
  comments) — call out event spikes (e.g. outage waves) by date.
- Note lexicon limitations (sarcasm, notes that only mention a product in passing) and
  suggest `--llm` if higher precision is needed.

### 8. Optional publish

Do **not** commit or push automatically. Ask whether to commit
`public/data/xhs.sqlite`, and make sure `.tools/` and `.env.local` are never staged.

## Key files

- `scripts/xhs-mcp-server.ts` — Playwright REST bridge (`/api/v1/login/status`,
  `/login/qrcode`, `/login/open`, `/feeds/search`, `/feeds/detail`, `/debug`,
  `/screenshot`, `/shutdown`).
- `scripts/sync-xhs.ts` — CLI (`--check`, `--qrcode`, sync flags).
- `src/lib/xhs/client.ts` — HTTP client + note/comment normalization, count/time parsing.
- `src/lib/xhs/sync.ts` — search passes, 30-day window, delta gating, upsert.
- `src/lib/analyze/analyzer.ts` — Chinese/XHS lexicon, product + opinion tags.
- `tests/xhs-sync.test.ts`, `tests/analyzer.test.ts` — regression tests.
