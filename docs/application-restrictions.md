# Application restriction inventory (ST-21)

## Revision and verification scope

**Count-ceiling base B:** `8b3af06bef4d50002006314ba0b1fb29315d6c36`, independently
verified against remote `main` before branching. That commit is merged PR #35. It removed
monetary admission caps, retained their bookkeeping, and still enforced cumulative
`http.maxRequests` (example 150; a persisted count of 30 stopped cold start with
`stopped_http_authorization`). **Final F:** the final commit containing this inventory on
this PR; the PR validation report records its exact `git rev-parse HEAD`, commands, exit
codes and results. F is not a moving reference to `main`. Symbol evidence below is evaluated
in both B and F; `B=F` means the restriction is unchanged, not that the files have
identical line numbers. Symbols avoid line drift caused by this change.

The monetary section is the unchanged PR #35 record. Its own base is
`5e1eb42d9912e30c7afc9c21b793bc3e419210f1` and its final is this revision's base B. Those
monetary rows do not change between B and F. The HTTP request-count section is the B-to-F
admission change.

**Every production value is UNVERIFIED (U), including flags, limits, credentials,
grants, persisted counters, provider entitlements, database size and VM settings.**
There was no production access, deployment, job admission/resume or live X call.
Repository defaults, example settings, offline fixtures and packaging results are
not production observations. An X-shaped protocol rule below describes what this
code models, not verified current X pricing, account access or endpoint limits.

`required` means there is **no runtime default**. `D` means the synthetic
`createDemoSyncConfig` default, and `E` means the deliberately incomplete
`docs/live-settings.example.json`, neither a Live default nor production evidence.
`fixed` means no supported runtime configuration field. Positive integers are safe
JavaScript integers unless a smaller range is stated. A provider's own HTTP response
remains authoritative even when local validation allows an input.

### Source keys (exact paths at both B and F)

| Key | File |
|---|---|
| C | `src/lib/live/config.ts` |
| V | `src/lib/contracts/config.ts` |
| D | `src/lib/sync/demo-config.ts` |
| CS | `src/lib/live/cold-start.ts` |
| Money | `src/lib/live/cold-start-budget.ts` |
| App | `src/lib/live/application.ts` |
| Credits | `src/lib/live/credits.ts` |
| Runner | `src/lib/live/runner.ts` |
| Collector | `src/lib/live/collector.ts` |
| Window | `src/lib/live/window.ts` |
| Budget | `src/lib/sync/budget.ts` |
| Lease | `src/lib/sync/lease.ts` |
| Lock | `src/lib/live/collection-lock.ts` |
| DB | `src/lib/live/database.ts` |
| Tx | `src/lib/db/repositories.ts` |
| Access | `src/lib/access/index.ts` |
| Adapter | `src/lib/platforms/x/adapter.ts` |
| Client | `src/lib/platforms/x/client.ts` |
| Transport | `src/lib/platforms/x/live.ts` |
| Reliability | `src/lib/platforms/x/reliability.ts` |
| Payload | `src/lib/platforms/x/fixtures/map-payload.ts` |
| Auth | `src/lib/http/admin-auth.ts` |
| HTTP | `src/lib/http/handlers.ts` |
| Input | `src/lib/http/validation.ts` |
| AdminHTTP | `src/lib/http/admin-cold-start.ts` |
| AdminUI | `src/components/dashboard/admin-panel.tsx` |
| Queries | `src/lib/queries/index.ts` |

For example, `CS::runColdStartBatch` is the exact symbol in
`src/lib/live/cold-start.ts` at each revision. Reproduce evidence with
`git show 8b3af06bef4d50002006314ba0b1fb29315d6c36:src/lib/live/cold-start.ts`
and `git show <reported-final-SHA>:src/lib/live/cold-start.ts`.
Ordinary inventory rows below are B=F. Monetary admission was already absent at B.
Only the explicitly identified HTTP request-count rows differ between B and F.

## Monetary change and retained accounting

In this section only, B means `5e1eb42d9912e30c7afc9c21b793bc3e419210f1` and F means
`8b3af06bef4d50002006314ba0b1fb29315d6c36`. This PR does not change that behavior.

| Item | B default / field / range | F behavior and trigger | Exact B and F evidence | Owner | Prod |
|---|---|---|---|---|---|
| Aggregate monetary admission cap | `$9.44`; `coldStart.budgetUsd`, cent precision, `$0.01..$1000` | **Removed**, not increased or toggled. No amount of cumulative spent or reserved estimates prevents reservation/admission. | B: `C::ColdStartSettings`, `C::coldStartSettings`, `Money::reserveColdStartSpend` conditional UPDATE, `CS::runColdStartBatch` cap argument. F: same symbols, field/validation/predicate/argument removed. | App policy removed | U |
| Legacy configuration and cap-paused jobs | `budgetUsd` validated; failed preflight wrote `stopped_budget_cap` | Retired key accepted and discarded without validating its value. Persisted snapshots are not rewritten. `readJob` normalizes its returned config only. Old paused jobs stay paused; explicit authorized resume retains ID, window, pages and cursor. All other admission checks still run. | B/F: `C::coldStartSettings`, `CS::readJob`, `CS::resumeColdStart`, `CS::runColdStartBatch` | App compatibility | U |
| Monetary controls and display | Cap/remaining amount and maximum-cost preview in option/run DTO and confirmation | Removed from DTOs and UI. Returned-resource estimates and unsettled reservations remain, expressly **not actual X billing/account balance**. Historical stop reason has a manual-resume label, not an active cap control. | B/F: `AdminHTTP::ColdStartView`, `App::createLiveApplication`, `AdminUI::AdminPanel`, `AdminUI::statusText` | App UI | U |
| Per-attempt reservation record | Fixed `$1.50` page, `$0.01` target, `$1.00` author lookup; not configurable | B=F record amounts. Before the outbound attempt, append request and increment reserved amount/HTTP counter transactionally. In F this is bookkeeping only; no ledger reset or migration. Missing singleton fails explicitly. | `Money::PAGE_RESERVATION_MICROUSD`, `Money::reserveColdStartSpend`, `CS::runColdStartBatch` authorize callback | App estimate, not X price/credit | U |
| Returned-resource estimate | Fixed `$0.005/post`, `$0.010/author` | B=F: price only returned resource IDs, including records discarded by local time/repost filtering. Deduplicate `(UTC usage day, resource kind, external ID)` across streams/jobs; next UTC day counts again. Request's day is captured before send, not response completion. Settling twice is idempotent. | `Money::POST_MICROUSD`, `Money::AUTHOR_MICROUSD`, `Money::settleColdStartSpend`; `Payload::mapCandidatePage`; `db/migrations/007_cold_start.sql` tables `cold_start_requests`, `cold_start_resources` | App estimate | U |
| Settlement integrity bounds | Fixed <=100 distinct post IDs and <=100 distinct author IDs; canonical decimal IDs; estimate <= that request's reservation | B=F: invalid returned payload rolls back. This is a per-response integrity check, **not aggregate monetary headroom** or a new-request cap. Content/cursor/settlement commit in the same lease-fenced transaction. | `Money::settleColdStartSpend`, `CS::runColdStartBatch` page callback | App payload/transaction policy | U |
| Open/uncertain history | No auto-expiry, clearing, reconciliation or monetary admission threshold in F | B=F: lost/uncommitted response retains its request reservation; no implicit refund. Known 400/401/402/403/404/429 failures settle the active request with no resource IDs; ambiguous failures retain reservation. Daily ledger and aggregate totals remain visible, including unsettled amounts. | `CS::runColdStartBatch` `settleFailure`, `CS::readJob`, `Money::settleColdStartSpend`, `AdminUI::AdminPanel` | App accounting | U |

The legacy SQL names `cold_start_budget`, `spent_microusd`, `charged_microusd`
and DTO name `chargedUsd` are retained for compatibility. They denote local
estimates, never measured provider billing. Migrations 001-009 are unchanged.

## HTTP request-count change and retained accounting

| Item | B default / field / range | F behavior and trigger | Exact B and F evidence | Owner | Prod |
|---|---|---|---|---|---|
| Aggregate HTTP request-count admission ceiling | Example `http.maxRequests` 150; required 1..10,000 on settings and matching evidence. Deployed stop observed at persisted attempts = 30. Ledger update required `attempts < cap`. | **Removed**, not increased or replaced with another number. No cumulative attempt count prevents reservation or admission for cold start or incremental sync. | B: `C::http`, `Access::allowsHttp`, `Access::reserveAuthorizedHttpAttempt`, `Runner::runLiveSyncOwned`, `CS::runColdStartBatch`. F: `C::httpAuthorization` discards the field; `Access::reserveAuthorizedHttpAttempt` records without a maximum; both SQL updates increment unconditionally. | App policy removed | U |
| Legacy `maxRequests` configuration | Positive safe integer <= 10,000 required. A larger, non-integer, string or missing value rejected the whole settings document. | Retired key accepted on settings and evidence and discarded without validating its value, including omission. Returned settings do not carry it. Persisted job snapshots are not rewritten. | B/F: `C::httpAuthorization`, `C::readLiveSettings`; example `docs/live-settings.example.json` | App compatibility | U |
| Legacy exhausted counter and paused jobs | `http_authorization_ledger.attempts` at the cap made `reserve` return null. Cold start paused `stopped_http_authorization`. Incremental sync failed `live_unavailable` and sent nothing further. | Existing rows stay. Attempts already at 30 or any larger safe count do not by themselves reject. The next authorized send increments the same row. Jobs already paused stay paused; explicit `resumeColdStart` can continue. Startup, status reads and batch runs do not auto-resume. Invalid task, endpoint, field, operator, scope, send switch or evidence still rejects and does not increment. | B/F: `Access::reserveAuthorizedHttpAttempt`; `CS::resumeColdStart`, `CS::runColdStartBatch`; `Runner::runLiveSyncOwned`; `AdminUI::statusText` | App compatibility | U |
| Attempt counter | Same ledger row, incremented only while under the cap. No daily reset and no refund. | B=F storage and no reset, deletion, refund or daily reset. F increments on every recorded authorized attempt, including after the old ceiling. A missing ledger or an unrecorded increment still fails closed. Cold-start `http_attempts` and estimate reservations still advance with the send. | `db/migrations/005_live_deployment.sql::http_authorization_ledger`; `Access::AuthorizationLedger`; `Money::reserveColdStartSpend` | App audit | U |

Per-batch cold HTTP allowance, incremental `config.maxHttpAttempts`, deadlines, leases,
read-unit quotas, the 60-second sync interval and X 429 handling are unchanged and are
not substitutes for the removed cumulative ceiling.

## Numeric collection, pagination, windows and scheduling

Live `config.*` values are required and validated by `C::configInput`,
`C::readLiveSettings` and `V::createValidatedConfigSnapshot`; D values are evidenced
by `D::createDemoSyncConfig`. This shared evidence applies to every `config.*` row.

| Item / default | Configurable field and effective range | Trigger and behavior (B=F) | Exact evidence | Owner | Prod |
|---|---|---|---|---|---|
| Cold-start page count: 20 | `coldStart.maxPagesPerStream`, 1..100 | Job snapshot freezes per-stream cap; at limit stream becomes `truncated_by_limit`, not exhausted. Covers author lookup too. Resume does not replenish page count. | `C::coldStartSettings`; `CS::startColdStart`, `CS::runColdStartBatch` | App | U |
| Cold-start page size: 100 | Fixed; adapter accepts 1..100 | Each page requests 100, regardless of incremental requested size; not a guarantee of 100 returned records. | `CS::runColdStartBatch`; `Adapter::pageRequest` | App choice within modeled X shape | U |
| Incremental page attempts: D=5, E=2 | Required `config.maxPagesPerStream`, 1..5 in Live | Per-stream per-job **attempts**, including retry attempts; truncation saves open checkpoint. Different from cold-start successful page count. | `Collector::LiveCollector.collect`; `src/lib/collection/streams.ts::DemoStreamCollector` | App | U |
| Incremental requested page size: D=100, E=10 | Required `config.requestedPageSize`, 1..100 | Validate before send, no automatic clamping/chunking; provider may reject a locally valid size. | `V::createValidatedConfigSnapshot`; `Adapter::pageRequest` | App/model of X request | U |
| Feed/thread page size: 20 | HTTP `pageSize` defaults 20, 1..20; required `config.feedPageSize`, `config.threadPageSize` also 1..20 | Actual public query uses request size, UI always requests 20. No total page-count cap in feed pagination. Browser rejects oversized page DTO. Config fields do not override HTTP limit. | `Input::pagination`; `Queries::paginate`; `src/components/dashboard/filters.tsx::readQuery`; `src/components/dashboard/api.ts::isFeed`, `isDetail` | App | U |
| New incremental roots: D=20, E=2 | Required `config.maxNewRoots`, 1..20 | Select at most this many newly enrolled eligible roots per run, after authored/mentions discovery. | `Runner::runLiveSyncOwned` discovered slice | App | U |
| Revisited roots: D=30, E=2 | Required `config.maxRevisitRoots`, 1..30 | Select due roots fairly; exclude roots already visited in discovery. | `Runner::runLiveSyncOwned`; `src/lib/collection/revisit.ts::PostgresRevisitStore.select`, `orderDueRoots` | App | U |
| Cold-start stream roots: no separate numeric root cap | Fixed authored-root eligibility | Seed reply and quote streams for **all authored roots within fixed window**, not mention-only roots. Timeline -> replies -> mentions -> mention search -> quotes -> author lookup. Still subject to snapshot/page/HTTP/time limits. | `CS::seedRootStreams`, `CS::readJob`, `CS::startColdStart` priorities | App | U |
| Reply focal depth: D/E=3 | Required `config.maxReplyDepth`; Live exactly 3 | Deeper replies are `beyond_depth`, not confirmed focal feedback. Missing ancestry/cycles remain pending. | `C::readLiveSettings`; `src/lib/collection/classify-focal.ts::classifyFocal` | App | U |
| Parent traversal: D/E=30 hops | Required `config.parentSafetyHops`, positive integer, no separate Live maximum | Stop traversal at safety limit; retain pending ancestry. Cold-start reconciles cached/page ancestors in bounded hops without extra lookups. | `src/lib/collection/classify-focal.ts::classifyFocal`; `CS::reconcilePageAncestors` | App | U |
| Quote-reply expansion: disabled | Required `config.expandQuoteReplies`, only `false` | No recursive quote-reply expansion. Quote endpoint requires current authored/mention root relation; cold start narrows roots to authored. | `V::createValidatedConfigSnapshot`; `Adapter::pageRequest`; `src/lib/collection/classify-focal.ts::classifyRootQuote` | App | U |
| Ancestor lookup per root: D=20, E=10 | Required `config.maxLookupIdsPerRoot`, 1..20 in Live | Attempts distinct queued IDs up to cap; unresolved work stays open (`ancestor_lookup_capped`). Repository continuation batches accept 1..20 unique IDs. | `Collector::LiveCollector.ancestors`; `src/lib/collection/ancestors.ts::requestedIds`; `CS::reconcilePageAncestors` | App | U |
| Generic post/author lookup: 100 IDs maximum | Fixed 1..100 input IDs; deduplication after validation | Invalid/oversized/empty inputs fail before transport. Cold author queue selects <=100 IDs per page. Missing/failed IDs remain queued. | `Adapter::createNormalizedXAdapter` lookup methods; `Client::xCandidateCapabilities`; `CS::runColdStartBatch` | App/model of X batch shape | U |
| Cold-start selection: UI defaults 3 days | Explicit `days` only 3, 5 or 7; confirmed=true for new HTTP start | Freeze start/end at admission. Seven-day start is now-7d+5m. No automatic new window on resume. No total server-chain batch limit, but each batch remains bounded. | `CS::coldStartWindow`; `AdminHTTP::createColdStartHandlers`; `AdminUI::AdminPanel`; `App::createLiveApplication` | App window choices | U |
| Recent-search horizon: 7 days; 5-minute margin | Fixed `RECENT_SEARCH_WINDOW_MS`, `RECENT_SEARCH_MARGIN_MS` | Fixed cold window outside actual 7d cutoff becomes `outside_7d_window`, no silently advanced cursor. Incremental query planner can clamp/reopen stale windows and discard tokens tied to old bounds. | `Reliability::clampRecentSearchQuery`; `Window::planLiveCollectionWindow`; `Adapter::createNormalizedXAdapter`; `CS::runColdStartBatch` | X-shaped horizon modeled by code; margin/recovery App | U |
| Incremental history: default 24h, maximum 168h | `collectionLookbackHours` optional 1..168; **HTTP/application runSync forcibly uses 24h** | Low-level runner respects settings but regular product sync never widens to legacy seven-day setting. `initialReplyFrom` required valid UTC not in future; later of that floor and lookback start. | `C::collectionLookbackHours`; `C::readLiveSettings`; `App::createLiveApplication`; `HTTP::incrementalLiveApplication`; `Window::collectionRefreshFrom` | App | U |
| Search overlap: D/E=1,800,000ms | Required `config.searchOverlapMs`, positive integer in Live; no separate ceiling | Time cursor opens with overlap; persisted start and exclusive lower boundary prevent invalid reuse. Quotes omit unsupported server window parameters, filter locally and cold-start stops on older results. | `src/lib/collection/streams.ts::openStreamWindow`; `Window::planLiveCollectionWindow`; `Reliability::omitQuoteWindowParams`; `Adapter::createNormalizedXAdapter` | App recovery + modeled X parameter constraints | U |
| Root lifetime: 14 days | Required `config.revisitTtlMs` exactly 1,209,600,000ms in Live | Expired revisit roots not selected; reenrollment follows eligible evidence, not arbitrary timestamp reset. No scheduled background scanner. | `C::readLiveSettings`; `src/lib/collection/revisit.ts::REVISIT_TTL_MS`, `expirePostgresRoots`, `enrollPostgresRoots` | App | U |
| Revisit interval: 12h, max 48h | Required `config.baseVisitIntervalMs`=43,200,000 and `config.maxVisitIntervalMs`=172,800,000 in Live | Engagement resets 12h; successive empty visits back off 12/24/48h; incomplete work preserves due state and gap warning. | `src/lib/collection/revisit.ts::completed`; `C::readLiveSettings` | App | U |
| Content retention: no default | Required `retentionDays`, 1..365 | Read hides aged bodies/hashes/analyses by **collected_at**, not posted_at. Authorized incremental sync clears aged bodies and deletes corresponding analyses; IDs/links/checkpoints remain. Cold-start does not reset retention or purge ledger. | `DB::readLiveSnapshot`; `Runner::runLiveSyncOwned` initial transaction | App policy requiring operator agreement | U |
| Snapshot cardinality: 10,000 posts | Fixed `LIMIT 10001` sentinel | More than 10,000 target-related stored posts throws `database_unavailable` instead of falsely complete truncated reads/collection. Retained old post identities count too. | `DB::readLiveSnapshot` | App | U |
| Read history projections | Fixed latest 20 Live sync jobs; latest cold job for target when no ID supplied; latest 20 analysis errors | Limits displayed history, not deletion. Cold-start daily ledger has no row/day cap. | `DB::readLiveSnapshot`; `CS::readJob`; `src/lib/analyze/analysis-state.ts::RECENT_ANALYSIS_ERRORS`, `describeBacklog` | App | U |

## Batches, deadlines, retry and nonmonetary quotas

| Item / default | Configurable field and range | Trigger and behavior (B=F) | Exact evidence | Owner | Prod |
|---|---|---|---|---|---|
| Cold HTTP attempts per batch: 60 | `coldStart.maxRequestsPerBatch`, 1..60 | Before each send, reject after allowance. Target and author lookups also count. Remaining work continues in a new bounded batch, not an unbounded request. | `C::coldStartSettings`; `CS::runColdStartBatch` | App | U |
| Cold batch runtime: 25,000ms | `coldStart.maxBatchRuntimeMs`, 3,000..25,000; effective min with `config.maxRuntimeMs` | Stop admitting HTTP by both wall and monotonic time; reserve finalization and commit interval. Loop requires additional 50ms before commit cutoff. | `C::coldStartSettings`; `CS::runColdStartBatch` | App | U |
| Incremental HTTP attempts: D=80, E=12 | Required `config.maxHttpAttempts`, 1..80 | One permit per outbound attempt; failures/retries consume it. Cold start overrides this field with batch allowance, not ordinary incremental limit. | `Budget::SyncBudget.reserveRequest`; `CS::runColdStartBatch` | App | U |
| Job runtime: D/E=25,000ms | Required `config.maxRuntimeMs`, positive integer <=25,000 in Live | Work deadline=start+runtime-finalization reserve, finish deadline=start+runtime. No lease heartbeat extends runtime. | `Budget::SyncBudget`; `Lease::deadlines` | App | U |
| Finalization reserve: D/E=2,000ms | Required `config.finalizeReserveMs`, positive integer <runtime | Content work ends before reserved finish interval; final status/lease release remain bounded. | `V::createValidatedConfigSnapshot`; `Lease::withLease`, `Lease::finishWithMetadata` (methods of `LeaseStore`) | App | U |
| Lease grace: D/E=5,000ms | Required `config.leaseGraceMs`, positive integer; host constraint below | Owner expiry=start+runtime+grace; grace does not authorize late content writes. | `Lease::deadlines`, `Lease::LeaseStore` | App | U |
| Host request deadline: E=30,000ms, no default | Required `hostRequestLimitMs`, positive integer >=runtime+grace | Admission must fit host bound; no measured host value inferred from config. | `C::readLiveSettings`; `Runner::runLiveSyncOwned`; `Budget::SyncBudget.reserveRequest` | App declared host policy | U |
| Endpoint caps: D=1,000/2,000/1,000ms, E=2,000 each | Required `config.t11.requestCapMs.resolveTarget/fetchPage/lookupPosts`, positive integers each <runtime-finalization | Incremental permit uses endpoint-specific cap; Live adapter receives max of all three but cannot extend caller deadline. Cold batch uses that maximum plus shared request deadline. Total includes headers/body/decoding, with monotonic cutoff and cancellation. | `V::createValidatedConfigSnapshot`; `Budget::SyncBudget.reserveRequest`, `runRequest`; `Client::createBoundedClient`; `CS::runColdStartBatch` | App | U |
| Bounded client timer input | Required `endpointRequestCapMs`, integer 1..2,147,483,647 | Invalid client/context/signal/deadline fails before send; no fresh timeout after headers, no redirects or late response acceptance. | `Client::createBoundedClient` | App | U |
| Commit guard: D=100ms, E=2,000ms | Required `config.t11.commitGuardMs`, positive integer <usable runtime | Do not admit work that cannot reserve commit time. Cold request deadline is commit deadline minus guard. | `V::createValidatedConfigSnapshot`; `Budget::SyncBudget.assertCanCommit`; `CS::runColdStartBatch` | App | U |
| Database transaction cap: E=1,500ms, no default | Required `transactionTimeoutMs`, positive integer <=commit guard, database timer max 2,147,483,647 | Same value for lock, statement, idle-in-transaction and whole transaction; lease deadline may shorten it. Timeout poisons/destroys connection and rejects commit. | `C::readLiveSettings`; `DB::liveLimits`; `Tx::inTransaction`, `limitTransactionTime`; `Lease::PostgresLeaseStore` | App + PostgreSQL mechanisms | U |
| Analysis share: 20% | Required `config.initialAnalysisShare`, exactly 0.2 | Initial backlog slice before any HTTP; tail uses remaining time. No collecting before successful phase transition. | `Budget::SyncBudget`; `src/lib/analyze/catch-up.ts::runInitialAnalysis`, `runSlice` | App | U |
| Analyses: D=200, E=50 | Required `config.maxAnalyses`, 1..200 | Caps successful computations even if persistence subsequently fails; one analysis active at a time. Failures bounded by runtime, not successful-count cap. | `Budget::SyncBudget.reserveAnalysis`; `src/lib/analyze/catch-up.ts::runSlice` | App | U |
| Analysis CPU allowance: D=20ms, E=500ms | Required `config.t11.perAnalysisBudgetMs`, positive integer <usable runtime | Analysis starts only when CPU allowance+commit guard fits; cooperative monotonic checks during scanning. | `Budget::SyncBudget.analysisFits`; `src/lib/analyze/analyzer.ts::analyze` | App | U |
| Discovery/revisit split | Fixed half remaining time and HTTP (rounded down for discovery) if due roots exist | Discovery cannot borrow revisit allocation. Only legitimately finished discovery transfers unused HTTP; incomplete discovery does not. No due roots gives all to discovery. | `Budget::SyncBudget.finishInitialAnalysis`, `finishDiscovery`, `abandonDiscovery` | App | U |
| Incremental retry bound | Fixed 2 extra attempts; 200/400ms exponential waits (helper ceiling 2,000ms) | Only 429, 5xx, timeout/transport errors; reset header preferred over Retry-After; no wait crossing deadline. Every retry needs a new permit/page allowance. Target resolution separately permits one 5xx retry (two attempts total). Cold start has **no automatic transient retry** in a batch: pauses for provider failures. | `Reliability::RETRY_LIMIT`, `retryDelayMs`; `Collector::LiveCollector`; `Runner::runLiveSyncOwned`; `CS::runColdStartBatch` | App retry policy; X wait headers | U |
| HTTP authorization attempt counter: no cumulative ceiling | Legacy `http.maxRequests` ignored on settings and evidence. No required count and no default ceiling. | **F, not B=F.** Before each cold-start or incremental send, increment the durable version/scope/task-key row and keep that history. The count does not admit or reject. No daily reset, refund, deletion or migration. `CS::runColdStartBatch` still saves `stopped_http_authorization` when the username preflight passes and a later request, including a timeline endpoint or field, fails the activity gate. The same stored reason also remains on jobs paused by the removed count ceiling. `AdminUI::statusText` names both causes and tells the operator to verify authorization before explicit resume. Nothing auto-resumes it. The reason is not a count ceiling. Independent of estimates and read units. B behavior is the removed ceiling in the HTTP request-count section. | `C::httpAuthorization`; `Access::reserveAuthorizedHttpAttempt`; `Runner::runLiveSyncOwned`; `CS::runColdStartBatch` authorize callback; `AdminUI::statusText` | App audit | U |
| Incremental read-unit quotas: E=1,600 total / 200 daily | Required `credits.id`, `credits.totalUnits` 1..2,000, `credits.dailyUnits` 1..total | Reserve requested page size, lookup ID count, or 1 for target before send; no refund. Persisted limit only tightens via LEAST; UTC daily usage resets, cumulative usage does not. Exhaustion=`read_budget_exhausted`. **Cold start does not debit this ledger.** | `C::readLiveSettings`; `Credits::readUnits`, `reserveReadCredits`; `Runner::runLiveSyncOwned`; `db/migrations/006_login_and_read_budget.sql::read_credit_balances` | App units, not provider balance | U |
| Incremental admission interval: 60 seconds | Fixed database-wide `sync_rate_limit.not_before` | Authorized attempts within interval return `rate_limited`; durable across process restarts. Separate from login throttle and X 429. Not used for cold-start admission. | `Runner::runLiveSyncOwned`; `db/migrations/005_live_deployment.sql::sync_rate_limit` | App | U |

## Feature, authorization and protocol gates

| Item / default | Configurable field and range | Trigger and behavior (B=F) | Exact evidence | Owner | Prod |
|---|---|---|---|---|---|
| Runtime mode: demo if absent | `SATYA_PULSE_MODE`: demo/live only; remote launcher requires explicit value | Mode mismatch fails closed; Live never falls back to sample data. Core fixture-only factory rejects Live independently of real Live adapter. | `src/lib/runtime/environment.ts::readRuntimeMode`; `src/lib/runtime/index.ts::composeRuntime`; `Client::createCandidateClient`; `HTTP::createHttpHandlers` | App | U |
| X send switch: disabled unless exact true | `SATYA_PULSE_X_SEND_ENABLED` literal `"true"`; token also required | Token alone never authorizes HTTP. Gate before start/resume and every request. Neither GET nor process startup silently starts/resumes production collection. | `C::liveContext`; `Access::evaluateActivityGate`; `AdminHTTP::createColdStartHandlers`; `App::createLiveApplication` | App | U |
| X token shape | `X_BEARER_TOKEN`: required nonempty, no whitespace, <=8,192 characters | Transport preflight rejects invalid token; fixed bearer header server-side only. | `Transport::createLiveXAdapter` | App input policy for X auth | U |
| Activity evidence: deny without records | `evidence`, `scope`, `operator`: required exact matching trusted server records | Require approved, unrevoked, valid dates, nonempty approver/reference/review condition; contradictory matching records deny. Scope includes design/environment/target/DB/account/run/data/version. Sync requires implementation, DB, HTTP, endpoint, window, host, content-policy permissions; read requires read/DB/content; acceptance/publication add their named records. HTTP task, kind, operator, endpoint, field and request type must match. **F:** a request count is not part of this match. | `Access::required`, `sameScope`, `allowsHttp`, `evaluateActivityGate`; `C::scope`, `evidence` | App authorization | U |
| Public Live read: no implicit approval | Required boolean `publicReadApproved` and nonempty `publicReadReference`; E=false | Deny database-backed product reads without read evidence and configured deployment identity. Does not grant collection permission. | `C::assertLiveRead`; `App::createLiveApplication`; `DB::liveRead` | App | U |
| Endpoint allowlist: no caller-selected origin | Required `http.endpoints`, nonempty list plus matching evidence; transport fixed GET path regex | Only `/2/users/by/username/:username`, `/2/users`, `/2/users/:id/tweets`, `/2/users/:id/mentions`, `/2/tweets/:id/quote_tweets`, `/2/tweets/search/recent`, `/2/tweets`. Origin fixed `https://api.x.com`; redirects error; no Full Archive/X writes/URL override. Generic config strings do not expand transport allowlist. | `Client::permittedRequest`; `Transport::createLiveXAdapter`; `CS::operation`; `Runner::operation`; `Access::allowsHttp` | App allowlist; X-shaped endpoints | U |
| Field/request authorization | Required nonempty `http.fields`, `http.requestTypes`; no default grant | Every operation must be a permitted GET and all fields a subset of both settings and evidence. Posts request id,text,author_id,lang,created_at,conversation_id,referenced_tweets,public_metrics,withheld; expansion author_id; users id,username,name (resolution id,username). | `Adapter::postFields`, `createNormalizedXAdapter`; `Access::allowsHttp`; `CS::runColdStartBatch`; `Runner::runLiveSyncOwned` | App least-privilege policy | U |
| Single target and frozen identity | Required `scope.targetId` UUID; hardcoded Satya handle; no target-management write route | Target DB identity/handle conflicts fail. Once resolved external user ID cannot silently change. Browser accepts only enabled Satya target. Root relation/conversation evidence required before expansion. | `DB::initializeLiveTarget`; `Adapter::createNormalizedXAdapter`; `CS::runColdStartBatch`; `src/components/dashboard/shell.tsx::DashboardShell` | App | U |
| Config source and revision | Settings JSON env or absolute file, mutually exclusive, <=65,536 bytes; `DATABASE_URL` required | Parse/shape failures deny. `release.json` <=65,536 bytes and sourceRevision matches configured/deployed version. Runtime changes to DB/token/settings/send require clean restart, not mixing scopes. | `C::readLiveSettings`; `App::getLiveService` | App | U |
| Provider response size | Fixed 2MiB | Reject oversized response body; entire read stays inside request deadline. No success-shaped fallback. | `Transport::MAX_RESPONSE_BYTES`, `createLiveXAdapter` | App | U |
| Payload/identity validation | Fixed canonical nonnegative decimal IDs; handle 1..15 alphanumeric/underscore; valid UTC and typed fields/metrics | Malformed/duplicate/conflicting post IDs, reference types, author profiles, lookup IDs not requested or envelopes reject atomically. Pure reposts excluded from stored/displayed posts, but returned IDs retained for cost estimates. | `src/lib/platforms/x/internal.ts::canonicalId`, `normalizedHandle`, `instantMillis`; `Payload::decodeItem`, `referencesOf`, `mapCandidatePage`, `mapCandidateLookup`; `Adapter::createNormalizedXAdapter` | App protocol validation | U |
| External credit/payment and rate errors | No local configurable substitute | 402 and recognized credit/payment/usage-cap 429 -> `x_credits_exhausted`, cold job pauses `stopped_x_credits_exhausted`. Ordinary 429 -> `rate_limited`; 401/403 -> permission failure; 5xx -> transient. Preserve original HTTP status and sanitized details. Product failed incremental credit/unit response uses HTTP 429 (other upstream failures 502); cold mutations admit with 202 and expose durable reason via status. | `Payload::classifyStatus`; `CS::runColdStartBatch`; `HTTP::jobResponse`; `AdminHTTP::createColdStartHandlers` | X response, App mapping | U |
| Error redaction | Fixed title <=61 safe chars, no >=5-digit sequence; problem slug <=64; parameter names <=40 | Keep status/type/title/parameter **names**, not provider values, raw bodies or tokens. Generic failures expose safe codes/correlation metadata. | `Reliability::SAFE_TITLE`, `SAFE_PARAM`, `PROBLEM_URL`, `sanitizeProblemEntry`; `HTTP::createHttpHandlers`; `AdminHTTP::createColdStartHandlers` | App | U |

## Concurrency, persistence and recovery

| Item / default | Configurable field and range | Trigger and behavior (B=F) | Exact evidence | Owner | Prod |
|---|---|---|---|---|---|
| Global collection exclusion | Fixed one active collection lock and one sync lease; cold unique running job | Concurrent cold start/resume/batches or incremental work return busy/active_lease. Running cold job blocks incremental work even between batches. Paused job releases lock. | `Lock::collectionLock`, `acquireIncrementalLock`; `CS::startColdStart`, `resumeColdStart`, `activeBatch`; `db/migrations/007_cold_start.sql::cold_start_one_running` | App + DB constraint | U |
| Lease fencing | Fixed owner ID + increasing epoch + DB-clock expiry + running status | Check before and after writes; transaction owns locked singleton. Successor rejects stale writes. Expired owner recorded interrupted; heartbeat bounded to original expiry. No deleting old jobs to recover. | `Lease::assertOwner`, `assertClock`, `LeaseStore`, `PostgresLeaseStore` | App | U |
| Checkpoint/relationship/analysis concurrency | Fixed expected window ID/recovery generation, content hash/version and row/advisory locks | Stale pages/analysis cannot overwrite newer state. Endpoint repair serialized transactionally. Failed transaction cannot later commit. Demo store serializes cloned transactions. | `Tx::TransactionRepositories`, `commitPage`; `src/lib/collection/content-lifecycle.ts::applyPostgresLifecycleObservations`; `src/lib/analyze/catch-up-store.ts::AnalysisStore`; `src/lib/store/demo.ts::DemoStore` | App + DB mechanisms | U |
| Invalid page-token recovery | Fixed one automatic reset per window/stream | Cold reset requires saved token and tokenResets<1, retains page count; second failure pauses. Incremental automatic rescan count 0/1; then recovery_required, next explicit sync can recover via planner. Demo manual recovery only once per job. | `CS::runColdStartBatch`; `src/lib/collection/streams.ts::invalidTokenCheckpoint`, `openStreamWindow`, `DemoStreamCollector`; `Window::planLiveCollectionWindow` | App | U |
| Completion and resume | Fixed terminal stream/status sets | Job completed only when all streams exhausted; truncation/window gaps -> incomplete, not resumable. Only running/paused jobs with no active batch lease are resumable. Saved stopped streams reset to pending only on explicit authorized resume, including legacy monetary and HTTP-count reasons. Paused jobs are not resumed by process start or status reads. | `CS::terminal`, `readJob`, `resumeColdStart`, `runColdStartBatch`; `db/migrations/008_cold_start_completion_contract.sql` | App | U |
| Zero-progress guard | Fixed progress signature per batch | Running batch with unchanged attempts/stream state pauses `stopped_no_progress`, releases collection lock, prevents server chain spinning. Browser disconnect does not cancel admitted chain; restart does not auto-resume it. | `CS::progress`, `runColdStartBatch` finally; `App::createLiveApplication`; `AdminHTTP::createColdStartHandlers` | App | U |
| Partial-provider page handling | Fixed; no completeness override | Cold commits usable data/estimates, saves sanitized warning, holds pre-request cursor, pauses `provider_partial_errors`; clean retry clears warning. Incremental collector records warning but keeps ordinary page-checkpoint semantics. | `CS::runColdStartBatch`; `Collector::LiveCollector.collect`; `Payload::pageProblems`; `db/migrations/009_cold_start_provider_gaps.sql` | App handling of X response | U |
| Partial/missing author handling | Fixed usable handle 1..15 chars, per-ID/global error must be absent for resolution | Returned resources still estimated. Unresolved IDs remain queued, cached profile cannot erase persisted lookup error; page limit can make job incomplete. | `CS::usableAuthorHandle`, `seedRootStreams`, `runColdStartBatch`; `Adapter::createNormalizedXAdapter` lookupAuthors | App | U |
| Pool and migration bounds | Fixed Live pool 5, connect 5s, idle 30s; migration pool 1/connect 10s | Pool saturation can hit transaction timeout. Migration advisory lock `(192837,1)`, per-migration statement 60s / lock 10s, checksum mismatch rejects history rewrite; no automatic migration retries. | `DB::createLivePool`; `scripts/migrate.mjs` pool/advisory lock/SET LOCAL statements | App | U |
| Data integrity restrictions | Fixed SQL/TS enums, unique IDs/links/resource-day keys, nonnegative counters and valid cursors | Invalid state fails rather than silently changing identity/coverage. Recovery generation 0..2,147,483,647, auto-rescans 0/1; PostgreSQL integer/bigint storage bounds are not spend caps. Ledger records have no application retention deletion. | `src/lib/store/validation.ts::validateCheckpoint`; `src/lib/store/demo.ts::makeTransaction`; `db/migrations/001_initial.sql` table CHECK/UNIQUE/FK constraints; `db/migrations/007_cold_start.sql` | App schema + DB representation | U |

## Authentication, HTTP input and browser restrictions

| Item / default | Configurable field and range | Trigger and behavior (B=F) | Exact evidence | Owner | Prod |
|---|---|---|---|---|---|
| Administrator authentication | Disabled without valid `SATYA_PULSE_ADMIN_PASSWORD_HASH` and `SATYA_PULSE_AUTH_SECRET` >=32 chars | Password-only admin, fixed scrypt N=32768/r=8/p=1, 16-byte salt, 32-byte digest, 64MiB scrypt maxmem. Helper accepts single-line 12..1024 UTF-8 bytes; login nonempty <=1024. No bearer-token bypass or user OAuth login. | `Auth::hashPattern`, `adminConfigured`, `verifyAdminPassword`; `scripts/hash-admin-password.mjs` | App | U |
| Admin session lifetime | Fixed 43,200 seconds (12h); signed cookie <=512 chars | HMAC binds password hash and signing secret, exact lifetime, no future issuance, expiry checked. Cookie HttpOnly/Lax/path=/, Secure in production/remote. Exactly one cookie required; logout clears it. No sliding refresh. | `Auth::sessionSeconds`, `createAdminSession`, `validAdminSession`, `hasAdminSession`, `cookie` | App | U |
| Login rate limit | Fixed 5 attempts/15min/bucket; <=10,000 in-memory buckets | Reserve before body/password verification; success clears bucket; excess HTTP429 with Retry-After. Not shared across processes, resets on restart. New keys rejected if bucket map full. | `Auth::createLoginThrottle`, `createAdminAuthHandlers` | App | U |
| Trusted proxy identity | `SATYA_PULSE_TRUST_PROXY_IP` exact `"true"`; otherwise shared unknown bucket | Only valid X-Real-IP accepted when opted in; VM template enables behind overwriting proxy. Never infer proxy trust from arbitrary forwarded headers. | `Auth::createAdminAuthHandlers`; `deploy/vm/install.py::proxy_config`, `environment_text` | App | U |
| CSRF and admin surfaces | Fixed signed session; exact origin on POST | Admin page, cold status and mutations protected; same-origin POST needed for login/logout/sync/start/resume, cross-site denied. Cold start requires explicit confirmed=true and 3/5/7 numeric days; resume exactly one UUID runId. GET never starts work. | `Auth::sameOriginMutation`, `requireAdmin`; `AdminHTTP::createColdStartHandlers`; `src/app/admin/page.tsx`; `HTTP::createHttpHandlers` | App | U |
| Remote/public read authorization | `SATYA_PULSE_DEPLOYMENT` local/remote (absent behaves local); `SATYA_PULSE_PUBLIC_ORIGIN` or `RENDER_EXTERNAL_URL` required remote | HTTPS non-loopback origin, no credentials/query/hash/path; reject conflicting Origin/cross-site; only GET/HEAD anonymous. Read evidence still applies. | `src/lib/http/deployment.ts::isRemote`, `publicOrigin`, `authorizeRemoteRequest` | App | U |
| Local isolation | Exact launcher-only `SATYA_PULSE_LOCAL_ISOLATION=loopback-no-proxy-v1` | Loopback binding, matching host/origin, no foreign forwarded host/IP; product handlers require HTTP and reject auth/proxy-auth/API-key headers locally. No fabricated Live data. | `Access::readLocalIsolation`, `authorizeLocalDemoRequest`; `HTTP::createHttpHandlers`; `scripts/local-server.mjs` | App | U |
| Admin/login JSON body | Fixed <=4096 bytes, 5000ms, application/json, no content-encoding | Streamed body, fatal UTF-8, aborted request/invalid shape fails; no unbounded buffering. | `Auth::smallJsonBody`; `AdminHTTP::createColdStartHandlers` | App | U |
| Incremental sync JSON body | Fixed <=1024 bytes, 5000ms, JSON optionally charset=utf-8 | Content-Length and streamed bytes checked; exactly string mode/targetId, no duplicate/unknown fields or encoding. | `Input::MAX_BODY_BYTES`, `BODY_TIMEOUT_MS`, `syncBody` | App | U |
| Query allowlists and identity | Fixed <=4096 query-string chars; no duplicate/unknown keys; valid UUID; external post ID 1..20 decimal digits | Wrong mode/target or invalid input rejects (400/404/503 as appropriate); no caller-selected provider/fixture. | `Input::parameters`, `uuid`, `externalId`; `HTTP::createHttpHandlers` | App | U |
| Public filters | Filter defaults all; fixed filter/relation/sentiment/theme enums; search <=200 chars without controls; ordered valid UTC range | Invalid filters reject. Query-layer theme allows <=80 chars but HTTP enum is stricter. UI theme guard <=100 and cursor <=4096 are not server limits; server cursor stricter below. | `Input::FILTER_KEYS`, `filters`, `utcDate`; `Queries::validateFilters`; `src/components/dashboard/filters.tsx::filtersValid` | App | U |
| Pagination cursor | Default null; <=2048 base64url chars | Exact three fields: SHA256 identity, externalId, timestamp/null. Bound to mode/target/filter/root snapshot identity; cannot reuse across query scopes. | `Input::pagination`; `Queries::paginate`, `cursorIdentity` | App | U |
| Browser mutation gating and polling | Fixed admin-only controls; cold status poll every 2000ms; no timer-driven mutation | Duplicate click blocked while pending; cold/incremental controls disabled during incompatible work. Resume only if server says resumable. Reload/poll reads saved status only. Incremental recovery input <=128 chars; rendered error code <=64. | `AdminUI::AdminPanel`; `src/components/dashboard/shell.tsx::DashboardShell`; `src/components/dashboard/sync-control.tsx::SyncControl`; `src/components/dashboard/use-sync.ts::useSync` | App | U |
| Read/model exposure | Fixed target-scoped membership, available-body requirement, analysis hash/version match | Confirmed feedback requires other identity plus mention/in-focal reply/quote; unknown is separate, target-authored excluded. Withheld bodies never rendered, stale/invalid analysis excluded from scored denominators; not a collection quota. | `Queries::classify`, `feedbackCategory`; `src/lib/contracts/identity.ts::isConfirmedFeedbackMember`; `DB::readLiveSnapshot` | App | U |
| Analyzer restrictions | Fixed 100,000 text characters, heuristic English/Chinese support, named theme lexicon; configured analyzerVersion required nonempty | Oversize invalid_analysis; empty/unsupported/ambiguous/quoted content can be unscored, not fabricated neutral confidence. Deadline checked during scan. | `src/lib/analyze/analyzer.ts::MAX_ANALYSIS_CHARACTERS`, `analyze`; `src/lib/analyze/analysis-state.ts::needsAnalysis` | App | U |
| Response/cache/framing policy | Fixed no-store/nosniff API; frame deny; strict-origin-when-cross-origin referrer policy | Responses not reusable as cached mutation success; no embedding by other frames. | `HTTP::json`; `AdminHTTP::json`; `Auth::response`; `next.config.mjs::headers` | App | U |
| Demo-only state/config | Scenario defaults standard; `SATYA_PULSE_DEMO_SCENARIO` restricted to `DEMO_SCENARIOS` | Process-memory initialized once; changing scenario requires restart. Demo transaction and adapter caps 2000ms, serialized collection and no real provider transport. | `src/lib/http/application.ts::readDemoScenario`, `createApplicationProvider`; `src/lib/runtime/application.ts::createDemoApplication`; `src/lib/runtime/fixtures.ts::DEMO_SCENARIOS` | App, synthetic only | U |
| Server-only module boundary | Fixed `server-only` imports; no client/runtime switch | Runtime, Live, HTTP and adapter modules cannot be imported in a client component context. Offline Node tests explicitly use react-server condition; separate child process verifies rejection without it. | `src/lib/runtime/index.ts` import; `src/lib/runtime/runtime.test.mjs` test `A27 runtime import is rejected outside the react-server condition`; `package.json` scripts | App/framework | U |

## Repository-defined runtime/VM/package restrictions

These are **generated templates/build policy**, not inspected host settings. They
remain unchanged. No installer or deployment was run against a real host.

| Item | Default | Configurable field and range | Trigger and behavior (B=F) | Exact file/symbol evidence | Owner | Prod |
|---|---|---|---|---|---|---|
| Listener | Local 127.0.0.1:3000; remote default 0.0.0.0:3000; VM sets 127.0.0.1:3000 | `PORT` 1..65535; remote `SATYA_PULSE_BIND_ADDRESS` only 127.0.0.1/0.0.0.0; local args only port and loopback hostname | Invalid binding/mode/isolation rejects startup, not silently rebinds. | `scripts/local-server.mjs`; `scripts/remote-server.mjs`; `deploy/vm/install.py::environment_text` | App | U |
| VM platform and ports | Ubuntu 24.04 x86_64; public IPv4, HTTPS port default 8443 | Installer `--port` 1024..65535 except 3000/5432; existing unrelated listeners not replaced | Preflight refuses unsupported platform/private IP/conflicting service ownership. HTTP80 redirects; existing HTTPS443 untouched. | `deploy/vm/install.py::public_ip`, `origin_for`, `preflight`, `main` | App packaging | U |
| Proxy timeouts/TLS | Fixed dial 5s, response headers 35s; HTTPS ACME short-lived profile, admin off | Generated config; no application runtime knob | Proxy can terminate header wait before server chain ends; browser timeout is not proof collection stopped. URI/cookie/auth logging filtered. | `deploy/vm/install.py::proxy_config` | App template / external TLS service | U |
| Web process limits | Fixed start 90s/stop 45s, restart failure delay 5s, MemoryHigh512MiB/Max768MiB, Node heap384MiB, Nice5 | Generated systemd/env settings, not Live JSON | Host may throttle/kill/restart worker; persisted cold job needs explicit resume. | `deploy/vm/install.py::web_unit`, `environment_text` | App template using OS | U |
| Proxy process limits | Fixed MemoryMax192MiB, restart delay 5s | Generated unit | Process restart/kill under OS policy; no application spend effect. | `deploy/vm/install.py::proxy_unit` | App template using OS | U |
| Service isolation/log caps | Fixed no-new-privileges, private tmp, protected home/system, explicit writable state dirs, umask0077; log burst100/30s | Generated units; proxy capability only bind-service | Restricts filesystem/privileges/log volume; proxy dynamic user and private state. Does not prove production service adopted template. | `deploy/vm/install.py::web_unit`, `proxy_unit` | App template using OS | U |
| PostgreSQL template | PG16 localhost, max connections20, app role limit10; shared buffers64MiB/work_mem2MiB/maintenance32MiB | Installer settings only for owned fresh cluster | Refuses takeover of unrelated deployment; memory/connection limits independent of Live pool5. | `deploy/vm/install.py::install` | App template using PostgreSQL | U |
| VM artifact identity/runtime | Fixed Linux x64 Node22, pinned builder digest and Caddy2.11.9 checksum | Required `SOURCE_REVISION` exact 40 lowercase hex; optional output directory | Require production build, refuse existing output archive, verify downloaded proxy and allowed archive members; package only allowlisted build/runtime/migrations/example (no env credentials). Installer verifies SHA256/release identity. | `scripts/package-vm.mjs`; `deploy/vm/Package.Dockerfile`; `deploy/vm/install.py::verify_archive`, `install` | App supply-chain policy | U |
| Packaging workflow | Manual only, main only, 12min timeout, same-ref concurrency cancels prior, artifact retained1day | Fixed YAML | CI packaging is not deployment; task validation uses local isolated builder, not workflow dispatch. | `.github/workflows/package-vm.yml` on/jobs/concurrency/upload settings | App CI policy | U |

No active application gate is inferred from the inert `x_oauth_states`,
`x_login_sessions` or `x_refresh_limits` legacy tables. Their schema remains
preserved; current auth is in `Auth`, and current incremental rate control is in
`Runner`. There is no application-configured public GET rate quota, total
cold-start root count, overall cold server-chain runtime, ledger expiry or
provider-balance lookup in these paths; their absence is not a promise that an
external host/provider has no limit.

## Regression/evidence interpretation

`src/lib/live/cold-start.test.mjs` and `tests/live-deployment.test.mjs` use only mocked
X responses and isolated PostgreSQL. Regressions cover legacy `$9.44` config; `$10.50`
settled estimates plus `$10.50` open reservations admitting additional pages;
byte-for-byte logical row preservation of historical requests/resources; interrupted
uncertain records; same-day deduplication and next-UTC-day recount; explicit legacy
pause resume; 402/429; request authorization, pages, windows, deadlines, global
exclusion, fencing, partial providers, no progress and transaction rollback. HTTP
count regressions cover more than 30 recorded attempts, legacy `maxRequests` values
and an already exhausted ledger row not rejecting by themselves, preserved ledger
rows, explicit resume of `stopped_http_authorization`, and rejection of invalid
authorization on both cold-start and incremental paths. Admin browser tests use
synthetic auth and mocked cold-start APIs, including no automatic resume.

The final report must distinguish successful tests from failed setup attempts.
Neither a passing offline suite nor a packaging smoke test verifies any production
value above. This revision removes **only the cumulative HTTP request-count admission
policy**. Monetary admission stays removed. The other protections in this inventory remain.
