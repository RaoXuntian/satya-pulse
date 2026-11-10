# ST-16 dashboard handoff

## Scope and inputs

- Owner: Copilot, no delegated subagents.
- Worktree: `files/st16`; branch: `copilot/st-16-dashboard`.
- Input base: `d3e05417a47bba0e71abed28265092ade8b99fda` (`copilot/demo-foundation`).
- Accepted ST-02 runtime input: `322cf25`; accepted ST-03 input:
  `7494103c53fc96ffef3626285a6ebbe65dfa24df`.
- Authority: Plan ST-16 and Design sections 14, 15, 18. Existing shared contracts,
  runtime, store, analyzer, collection, sync, and API implementations are untouched.
- Delivery is a bounded UI implementation, **not completed ST-17 integration**.
  No X requests, credentials, real post bodies, deployment, settings changes, or
  Live enablement were used. Only synthetic browser DTO responses were served.

## Paths and behavior

- `src/app/{page,layout,globals,error,not-found}` and page wrappers under
  `feed/`, `posts/[id]/`, `targets/`.
- `src/components/dashboard/`: API consumers/guards, mode shell, query controls,
  Overview, Feed, detail, Targets, coverage, post presentation, manual sync.
- `src/components/ui/`, `components.json`, `postcss.config.mjs`: Tailwind and local
  shadcn/ui-style Button/Card/Badge primitives; Radix Slot button composition.
- IBM Plex Sans/Mono come from locked Fontsource packages; font files are emitted
  as local build assets. No build-time remote font download or browser font CDN.
- `tests/ui/fixtures.ts`, `tests/ui/dashboard.spec.ts`, `playwright.config.ts`:
  deterministic production-browser harness. Fixtures never enter app imports.
- `package.json`, lockfile, `tsconfig.json`, README: dependencies, test command,
  test typechecking and operational documentation.

Overview presents supplied authored, confirmed-feedback and unknown-identity
counts separately. Its chart uses supplied UTC feedback buckets only; the shared
DTO has no authored daily series, so no fake authored trend is synthesized.
Sentiment percentages are display math over supplied scorable counts. Theme
bars scale supplied values. All membership, categorization, deduplication,
filtering and totals remain exclusively server/read-model responsibilities.

Feed exposes URL-backed filter, relation, sentiment, theme, UTC date and search
controls. Applying filters resets the opaque cursor. Feed/thread requests cap
`pageSize=20`, reject oversized successful arrays, and expose next/first navigation.
Unknown identity remains separate from unknown availability and unscored feedback.
Refresh and navigation reload the server snapshot; no client reclassification occurs.

Detail links use **`post.externalId`**, never the internal UUID `post.id`.
Missing parents show scoped-edge `toExternalId` without fabricated bodies.
The flat, server-bounded thread has focusable missing-parent notes, depth badges,
unknown identities, withheld-body states, and separate collected/source metrics.
Not-run/failed/pending/missing-conversation coverage never becomes “0 collected”.
Only a completed bounded relationship stream can establish zero collected items;
this is still not a platform-wide absence claim.

Mode identification is sticky on every page. An unavailable Live runtime prevents
all product API reads/writes. Response mode mismatch, malformed success, transport
failure and absent routes render explicit failures, not successful empty charts.
Targets is read-only and allows navigation only for enabled Satya configuration;
all other cards remain disabled placeholders. No account is activated by UI.

## API consumer agreement

All successful replies use the existing `ModeReadSuccessDto<T>` envelope:
`mode`, correctly paired `usedSampleData`, `data`, `coverage`, and `nextCursor`
where applicable. Failure responses are non-2xx shared `FailureDto`; HTML 404
from an unimplemented product route becomes `route_unavailable` in the UI.
Fetches use same-origin credentials, `cache: no-store`, no upstream URLs/tokens,
and a server-selected runtime mode. Query strings cannot enable Live.

| Consumer | Expected HTTP contract |
|---|---|
| Workspace/Targets | `GET /api/targets?mode=demo|live`; `data={targets:[{id,externalId,handle,displayName,enabled}]}` |
| Overview | `GET /api/overview?mode&targetId&from&through&search`; consumes shared `OverviewData` (query builder also accepts shared filter fields) |
| Feed | `GET /api/posts?mode&targetId&filter&relation&sentiment&theme&from&through&search&pageSize=20&cursor`; shared `FeedData` |
| Detail | `GET /api/posts/[externalId]?mode&targetId&pageSize=20&cursor`; shared `DetailData` |
| Manual sync | `POST /api/sync`, JSON body **only** `{mode,targetId}`; `data={jobId,status}`, full shared coverage |
| Job check | `GET /api/sync/[jobId]?mode&targetId`; same job data/coverage; no restart and no automatic POST |

`relation` values are the shared contract values (`authored`, `mention`,
`replied_to`, `quoted`), not UI labels. Date controls send `YYYY-MM-DD` in UTC;
ST-15 must apply the agreed inclusive-through semantics and validate the interval.
The configured target ID comes from `/api/targets`; tests use the agreed synthetic
Satya UUID `11111111-1111-4111-8111-111111111111`. Post fixture internal IDs are
synthetic UUIDs; external post IDs are canonical decimal strings.

409 `active_lease` and 502 failure job IDs are retained for manual persisted-status
reads. `running`, `partial`, `failed`, `interrupted`, and `succeeded` stay distinct.
The UI never calls a partial job full success or claims full coverage after success.
Reads do not start collection. No automatic job polling or background sync exists.

**Shared type follow-up:** this input revision lacks shared TargetsData/TargetDto
and sync response data. Parent coordination approved temporary structural
projections in `components/dashboard/api.ts`: `TargetsPayload` uses the existing
`DemoTarget` plus `displayName/enabled`; `SyncPayload` uses `LeaseToken.jobId` and
shared `JobStatus`. Replace these imports/projections with the ST-13/ST-15 shared
types when available. They are transport-shape glue, not alternative read models.

## Verification

Executed on the ST-16 worktree with local `.test-build` scratch/browser paths:

- Dependency manifest changed first, then `npm install`: succeeded.
- First `npm run typecheck`: found one unsafe generic envelope cast; replaced it
  with an explicitly constructed validated envelope. Subsequent typecheck passed.
- `npm run build`: passed; five dynamic UI routes (including not-found) plus
  the existing `/api/status`. No planned product API was silently introduced.
- Initial Chromium harness could not launch because the browser was absent.
  After the confirmed missing-tool failure, installed Chromium locally.
- First launched harness: **12 passed / 6 failed**. Failures were strict locator
  ambiguity with Next's route announcer and a label-vs-combobox locator; fixed
  selectors to target the actual accessible controls / main content.
- Next `npm run test:ui`: **18 passed / 0 failed** (Chromium, two workers).
- Final expanded run after UI refinements: **21 passed / 0 failed** (18.3 s).
  Immediately preceding final `npm run typecheck` and `npm run build` both passed.
- `npm run test:runtime`: **6 passed / 0 failed** (existing A27 boundary checks).
- Local production visual server checked responsive via `/api/status`; inspected
  full-page Overview and detail previews from mocked synthetic responses, and
  captured all four views locally. No screenshots were published.
- `git diff --check`: passed.

Command counts: one dependency install; three typecheck invocations (one initial
failure, two passes); two successful production builds; four full UI invocations
(first browser-missing, then 12/6, 18/0, 21/0 pass/fail) plus one targeted
browser-missing diagnostic; one browser installation; one runtime invocation
(6/0). No backend-wide, Postgres, Live, or ST-17 integration suite was claimed.

Browser scenarios cover loading, explicit errors, genuine empty vs not-run,
unknown identity and refresh enrichment, withheld content, all four pages,
URL filters/cursors, manual sync and conflict recovery, mode-mismatch rejection,
page cap enforcement, keyboard access, mobile overflow, locally served fonts,
and real unimplemented-route/Live-fail-closed behavior.

## Pending integration and ownership

ST-15 must supply real target/read/sync routes and align the shared target/job
types. ST-17 must execute these UI interactions against the real shared query and
sync implementations, validate consistent snapshots and A01–A63, validate actual
authorization/CSRF behavior, and provide database/concurrency evidence. Mocked
responses cannot prove any of those results. Capability, quality, historical
completeness and deletion detection remain visibly unverified.

Keep the original ST-16 branch for ST-15/ST-17 integration follow-up. Parent owns
the ST-16 draft PR and review request; this task creates no PR, merges no main
branch, deploys nothing and changes no repository/environment settings.

## PR 18 review follow-up — 2026-11-07

Read the complete Copilot review `5812760631` (including its summary and all
three inline comments) against input `fb21b15a989bc308557bf124739d8963c3f1dddf`.
All fixes stay on the original ST-16 branch and existing draft PR.

| Comment | Fix | Browser regression |
|---|---|---|
| `4502091391` | Replace coercing enum checks with actual-string membership checks throughout coverage, posts/references/analysis, detail edges, and sync jobs. | Eleven cases reject array-valued enums as `invalid_response`, with no uncaught page errors or rendered observations/job success. |
| `4502091409` | Validate required nullable `windowId`, `lowerBound`, and `completedThrough`; boundaries require a real `snowflake`/`time` string kind and nullable string value. | Missing fields, objects, arrays, invalid kinds and invalid nested values are rejected. Valid nulls and valid boundary records remain accepted and renderable. |
| `4502091420` | Drop the `all` sentinel only for the membership `filter` key. | Feed preserves literal theme/search `all`; Overview preserves search `all`; URL, outgoing API query, reload, filter reset and cursor reset semantics are checked. |

This follow-up changed only `components/dashboard/api.ts`, `filters.tsx`,
`tests/ui/dashboard.spec.ts`, and this handoff. No new dependencies, shared
contract changes, core-module changes, API implementation changes, branch merge,
real-data requests, deployments or new PRs.

Verification commands for this round:

- One targeted pre-fix browser run: **3 failed / 0 passed**, reproducing one
  regression for each review finding against the previous production build.
- One `npm run typecheck`: **passed**.
- One `npm run build`: **passed**.
- One `npm run test:ui`: **38 passed / 0 failed** (39.0 s, Chromium, two workers),
  comprising the original 21 scenarios and 17 review-regression scenarios.
  Boundary scenarios additionally exercise 22 malformed-field subcases.
- `git diff --check`: **passed**. No installation or backend-suite rerun needed.

Shared `TargetsData` / `TargetDto` are reported available on ST-13 at `82565ca`;
this UI-only follow-up deliberately does not merge that branch. Replace the
temporary target projections during final shared integration, as coordinated.
The prior ST-15/ST-17 integration limitations remain unchanged. After pushing,
request another Copilot review on the existing draft PR; do not create a new PR.

## PR 18 second review follow-up — 2026-11-07

Read the complete review `5812817510` against input
`58596c61fdbf2234c989e7a1cf3b8bb1671a19f6`. Its “No open issues” heading referred
to the three prior resolved comments, not acceptance: six previously missed
findings were present in the body and are all addressed in this follow-up.

| Finding | Implementation and regression evidence |
|---|---|
| Placeholder contrast | Use `--muted-foreground` and explicit opacity 1. Browser-computed search, theme and job-ID placeholder colors are `rgb(92, 110, 128)` on `rgb(255, 255, 255)`: **5.253760467179877:1**, above the 4.5:1 AA text threshold. This is not a full accessibility audit. |
| Clipped mobile sync panel | Below the mobile breakpoint, use a viewport-inset fixed panel with bounded dynamic-viewport height and internal scrolling. Expanded panel/recovery controls are tested at 320×640, 360×640, 390×844, 760×800 and 390×320, including working status reads and no document horizontal overflow. |
| Inherited error-message keys | Both read errors and sync errors call an own-property-checked message lookup. `__proto__` and `constructor` now render ordinary fallback text, retaining Retry/job recovery without uncaught errors. |
| Undated feedback mislabeled empty | Positive confirmed feedback with no daily buckets displays **No dated feedback**, including in partial coverage. Counts without source timestamps stay explicit; no day or zero volume is fabricated. |
| Sparse dates plotted at equal spacing | Chart/table project supplied buckets in chronological UTC order; x positions use elapsed UTC time. Three synthetic dates (Oct 31, Nov 1, Nov 6) produce a **1:5** distance ratio even in an America/New_York browser spanning DST, with exactly three plotted/table buckets. Missing dates have no inferred counts. Single-date geometry stays finite; malformed source-day strings fail the response guard before plotting. |
| Sync state lost on navigation | `use-sync.ts`, mounted once by `DashboardShell`, owns the in-flight lock, pending/result/error, recovery job ID and panel state. Page-local controls only consume that context. Navigation during a pending POST retains disabled state and receives the eventual result; failures received while on Targets retain their job ID for later Feed/Overview status recovery. Status recovery remains GET-only and no duplicate POST is sent. |

Sync continuity is intentionally in-memory for client-side navigation. It is not
durable storage across a full reload or a new browser session, and it does not
queue/background work or bypass mode/target authorization.

Changed paths: `src/app/globals.css`, dashboard `api.ts`, `overview.tsx`,
`states.tsx`, `shell.tsx`, `sync-control.tsx`, new `use-sync.ts`, appended browser
regressions, README and this handoff. No shared/core/API modules, dependencies,
real-data access, repository settings, deployments or other branches changed.

Actual commands for this round:

- One targeted pre-fix browser run: **6 failed / 0 passed**, one reproduction
  for each finding against the previous production build.
- One `npm run typecheck`: **passed**.
- One `npm run build`: **passed**.
- One `npm run test:ui`: **48 passed / 0 failed** (58.4 s, two Chromium workers).
  All prior 38 tests remain unchanged; 10 new scenarios cover the six findings
  and coupled UTC validation/single-date edge cases.
- `git diff --check`: **passed**. No installation or backend-wide rerun.

Push this follow-up to the original branch/PR and request one further review,
without waiting indefinitely. Shared target/job imports and real ST-15/ST-17
integration remain deferred as previously coordinated; these mocked browser
passes do not claim integrated or Live acceptance.

## PR 18 third review follow-up — 2026-11-07

Read the complete review `5812966847` against input
`b24f7009490664198a403167bb4e9873cb189803`. Despite the summary's “No open issues”
wording, the body contains six new folded findings. This change addresses those
six only; all prior nine fixes and 48 browser scenarios are retained.

| New finding | Fix and browser evidence |
|---|---|
| Eyebrow contrast | All four page-location labels use muted foreground. Computed `rgb(92, 110, 128)` against workspace `rgb(247, 249, 251)` measures **4.978090905367885:1**. |
| Compact form drops omitted controls | Preserve URL values for controls absent from the compact form. Submitted date/search fields can still be explicitly cleared, full Feed controls still clear their submitted values, and every apply/reset discards the cursor. Literal theme `all` remains intact. |
| Aggregate links lose active scope | Confirmed/authored/theme drill-downs and Feed/Overview footer navigation preserve membership/relation/sentiment/theme/date/search, overriding only the selected constraint and dropping the cursor. Unknown-identity count links are deliberately restricted to target/time/search plus `filter=unknown_identity`, matching the count's shared scope. Browser assertions inspect both destination URLs and outgoing API queries. |
| Percentage-unit contrast | All three percent signs use muted foreground on white: **5.253760467179877:1**. Numeric values and supplied-count denominators are unchanged. |
| Invalid uncertain analysis is concealed | PostCard presents `validity=ok` with `sentiment=uncertain` as an explicit `invalid_analysis` integrity alert and unscored observation, not an ordinary heuristic result. Normal theme tags are withheld for this invalid result. Feed and Detail regressions also confirm valid low-confidence abstention is not falsely marked invalid. This is presentation validation, not a second statistics/classification engine. |
| Post metadata contrast | Post IDs and analyzer versions use muted foreground on white: **5.253760467179877:1**, checked across Feed and Detail, including unavailable-content rows. |

Contrast tests resolve computed CSS colors (including CSS Color 4 tokens) to
rendered sRGB, composite actual ancestor backgrounds, and calculate the WCAG
relative-luminance ratio. These measured text checks are not a full AA audit.

Changed only `src/app/globals.css`, dashboard `filters.tsx`, `overview.tsx`,
`post-card.tsx`, appended browser regressions and this handoff. No dependencies,
shared DTOs, core/API modules, other branches, settings or deployments changed.
No merge/rebase to the parent-reported integration revision `60bf064` was needed;
shared type/real-route integration remains a separate follow-up.

Commands executed this round:

- One targeted pre-fix browser run: **6 failed / 0 passed**, reproducing all six.
- One `npm run typecheck`: **passed**.
- One `npm run build`: **passed**.
- One `npm run test:ui`: **57 passed / 0 failed** (58.5 s, Chromium, two workers):
  all prior 48 scenarios plus nine new regression/preservation scenarios.
- `git diff --check`: **passed**. No installation or backend-wide rerun.

Push to the existing branch and update the existing PR with this evidence.
Do not open another PR or start an indefinite re-review loop. The synthetic/mock,
Live-fail-closed and pending real integration limitations remain unchanged.

## Final integration theme review follow-up — 2026-11-07

Input UI head: `bc0f7ff1ef77a2bc3cb3054833def452f12ea541`. Parent aggregate input:
`959d6c0cada5211df56fac195c6a3c96f8a7298b`. Read the complete aggregate review
`5814231515` and assigned theme comment `4503195960`; other owner findings remain
with the parent. This work stays on the original ST-16 branch and existing draft
PR 18; no aggregate merge/rebase or backend/contract edits were required.

The labelled **Theme** control is now a native keyboard-accessible selector.
These are its exact submitted values and visible labels:

| Value | Label |
|---|---|
| Empty string, omitted from URL/API query | Any theme |
| `ai/copilot` | AI / Copilot |
| `windows` | Windows |
| `azure/cloud` | Azure / Cloud |
| `security` | Security |
| `layoffs/org` | Layoffs / Org |
| `gaming/xbox` | Gaming / Xbox |
| `openai` | OpenAI |
| `regulation` | Regulation |
| `other` | Other |

No exported client-safe canonical source exists on this branch: the analyzer's
theme rules are private, and the aggregate HTTP validator's private list lives
in a server-only module. The UI therefore uses a presentation option list typed
against shared `FeedFilters["theme"]`, also reused by its URL guard; it does not
add a DTO or classification/statistics engine. Noncanonical URL values such as
`cloud`, `AI` and `all` fail explicitly without issuing a posts read. The HTTP
validator is unchanged. Both search controls and the URL guard now enforce the
real ST-15 limit of **200 characters**, already present on the parent aggregate.

All active scope is retained when changing theme; **Any theme** clears only the
theme, and Apply still removes the cursor. Compact omitted-control preservation,
full-form explicit clearing and the intentionally narrower unknown-identity
drill-down remain covered. Mock theme keys and historical form scenarios now
use canonical values instead of unsupported aliases; literal search `all` and
the membership `all` sentinel remain covered. The prior theme=`all` preservation
example above is superseded by this real-HTTP-compatible contract.

Changed files: `src/components/dashboard/filters.tsx`,
`tests/ui/dashboard.spec.ts`, `tests/ui/fixtures.ts`, and this handoff.
No new actual-route test is added here: the parent owns the separate
`tests/ui/theme-route.spec.ts` after integration. This branch still lacks product
read/sync routes; mocked successes and explicit unwired-route/Live failures do
not claim ST-17 actual-route or deployment acceptance.

Actual commands/results for this round:

- Initial targeted harness discovery attempt: **no tests found**; corrected the
  test registration before using any output as application regression evidence.
- One targeted pre-fix browser run: **2 failed / 0 passed**, demonstrating the
  absent combobox and the old search `maxlength=500`.
- One `npm run typecheck`: **passed**.
- One `npm run build`: **passed**.
- One `npm run test:ui`: **61 passed / 0 failed** (1.4 min, two Chromium workers):
  all 57 prior scenarios retained/adapted plus four new scenarios covering all
  nine values/reload/scope, blank clearing/mobile keyboard, invalid URL recovery,
  and both search controls' 200/201-character boundary.
- Browser-computed selector contrast: **14.966840144691318:1**. The remaining
  search/job-ID placeholders still measure **5.253760467179877:1**; Theme is no
  longer a placeholder-bearing textbox. Existing contrast/mobile tests pass.
- `git diff --check`: **passed**. No installs or backend-wide test reruns.

Every browser command acquired the shared session lock via
`flock ../ui-ports.lock env TMPDIR="$PWD/.test-build/tmp" PLAYWRIGHT_BROWSERS_PATH="$PWD/.test-build/browsers" ...`
from this original worktree. No shared-port processes were killed or reused.
Push this bounded patch and request one Copilot review on PR 18; inspect its
complete body/folded findings/threads and record the result in the PR follow-up,
without an indefinite re-review loop. Parent owns PR 29 and final real-route
verification.

## Detail review follow-up — 2026-11-07

Input head: `77b97dde5ab101158ccfdb082b2d8a158280f46e`. Read the complete returned
review `5814333949`, including its folded body and all four inline comments:
`4503246660`, `4503246674`, `4503246685`, `4503246702`. The parent reports that the
preceding theme change is integrated, with its separate real-API theme scenario
passing **1/1** and search-boundary scenarios **2/2**. Those are parent-reported
results, not tests run from this original UI-only branch.

| Finding | Fix and regression |
|---|---|
| Feed → Details → Back loses scope | Both navigation directions reuse `scopeLink`, retaining target/membership/relation/sentiment/theme/date/search and dropping Feed and Detail cursors. Nested thread Details links retain the same origin scope. Detail API requests remain filter-free. Browser round trips exercise ordinary and unknown-identity membership, Detail pagination, reload and return-query assertions. |
| One relationship's debt obscures another | Zero labels depend on the exact relationship stream and root, its status/reasons/truncation, matching structural scopes and applicable errors. Target-wide debt, another root/stream, or analysis-only diagnostics cannot overwrite a completed empty relationship. Unscoped collection failures remain conservative; ancestor-lookup errors without a stream concern replies, not direct quotes. Malformed diagnostic scope cannot establish a zero. Eleven subcases cover these combinations. |
| `find` hides a second scope | Render an accessible relationship list containing every matching scope for the focal root and post, including each depth and attribution, with one PostCard. Reversed server edge order retains both a pending reply and in-focal quote; foreign-root scopes are excluded. Supplied counts of 7 and 9 stay unchanged with one displayed thread post. |
| Authored/mention coverage implies empty thread | Established empty wording requires both this root's reply and quote streams to be complete and structurally established. Seven subcases cover missing one/both streams, mismatched roots, not-run, truncation and window-gap reasons. The existing genuine-empty positive assertion remains. |

The shared query supplies in-focal relationship counts and the sync coverage
supplies retained per-stream scope totals. A larger supplied stream total keeps
unseen non-focal scopes conservative even when bounded `scopedEdges` omit them.
This is a completeness guard, not client aggregation: no shared count,
classification, C/U rule or DTO is recomputed or replaced. Aggregate diagnostic
numbers remain displayed unchanged in the coverage/notice UI.

Only dashboard `detail.tsx`, `post-card.tsx`, `tests/ui/dashboard.spec.ts` and this
handoff changed. The previous canonical Theme selector and 200-character search
cap are untouched. No parent/aggregate files, production API, shared contracts,
store, collection, analyzer, sync, dependencies or repository settings changed.
The established-empty fixture now supplies zero retained stream counts instead
of contradicting its empty response; all its existing assertions remain.

Actual commands/results:

- One targeted pre-fix run, `npx playwright test --grep 'review5'`:
  **4 failed / 0 passed**, one reproduction for each finding.
- One `npm run typecheck`: **passed**.
- One `npm run build`: **passed**.
- One `npm run test:ui`: **65 passed / 0 failed** (1.3 min, two Chromium workers),
  retaining all prior 61 tests and adding four regressions.
- Both browser runs used `flock ../ui-ports.lock` with the original worktree's
  local TMPDIR/browser cache. No port-kills or existing-server reuse.
- `git diff --check`: **passed**. No installation or backend-wide test rerun.

No existing test registry names changed. Exact new names:

- `review5 detail navigation preserves originating Feed scope without either pagination cursor`
- `review5 relationship zero evidence is scoped to its stream and root including paginated ancestry`
- `review5 a dual-scope thread post exposes every focal relationship with one PostCard`
- `review5 established empty thread requires both complete relationship streams for this root`

Push to the original branch/PR, reply to these four findings and request one
bounded fix review. Do not iterate review requests merely to obtain a clean body.
Parent owns aggregate PR 29 and final integrated acceptance.
