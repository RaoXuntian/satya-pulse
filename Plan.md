# Satya Pulse: Final Delivery Plan

## 1. Status and document authority

This is the canonical English delivery plan for the approved R5 design. The owner accepted the R5 plan and its stated defaults on 2026-11-06. That acceptance does not turn unverified API capabilities, unspecified retention periods, unspecified quality thresholds, or unexecuted tests into completed work.

- [Design.md](Design.md) is the self-contained technical specification: schema, interfaces, state machines, transactions, scheduling, statistics, gates, and acceptance cases.
- This file defines scope, delivery sequencing, agent ownership, and completion criteria.
- [The original R5](docs/design-r5.md), its [disposition](docs/design-r5-disposition.md), and earlier documents remain historical evidence. Their pre-approval wording is historical, not a new veto on the owner's subsequent approval.
- This file replaces the old uppercase `PLAN.md`, which contained the superseded R2 plan. Do not maintain a second active plan.
- The later explicit repository-session assignment authorizes synthetic implementation, tests, one task PR per ST and non-main integration. It supersedes the earlier documentation-only scope and Cursor ownership, not the technical design or external gates. On 2026-11-10, the owner additionally authorized the dashboard's English/Chinese toggle, merging the integrated Demo into `main`, and deleting the remaining branches. Real X requests, deployment and publication remain separately gated.
- The subsequent 2026-11-10 remote/real-data request authorizes implementation of anonymous
  read-only browsing, protected collection, deployment configuration and a persistent
  Live path. It does not invent account entitlements, content-policy decisions, billing
  consent or successful deployment evidence. The owner subsequently selected an existing
  Ubuntu 24.04 VM with local PostgreSQL instead of managed hosting. See
  [VM deployment](docs/vm-deployment.md) and [Live activation](docs/live-activation.md).
- The follow-up requests X-login-gated public refresh, database-backed historical browsing,
  recent-24-hour new collection windows, and a shared finite read budget. These are implemented
  as server-enforced controls, not browser-only buttons. Keeping/displaying deleted originals
  after anonymization remains pending applicable-policy evidence; no such archival mode is enabled.

Implementation and executed Demo evidence are recorded in [the delivery runbook](docs/demo-runbook.md), with per-ST revisions and remaining gates. New technical names and module boundaries must not weaken R5 behavior. Any necessary behavioral deviation must be documented and approved before implementation.

## 2. Product outcome

Build a web dashboard for the public conversation around `@satyanadella` on X:

1. Collect the target's authored posts, other users' mentions, and the scoped replies and quotes of those roots.
2. Browse and filter posts, inspect bounded conversation branches, and distinguish collected content from missing or inaccessible content.
3. Show heuristic text sentiment and lightweight themes with explicit denominators and sampling limitations.
4. Recover safely from pagination failure, process termination, rate limits, and exhausted budgets without silently losing relationships or analysis work.

The application is a monitor of the collected Satya-related sample, not a measurement of all Microsoft opinion or all of X.

### Included

| Area | Delivery |
|---|---|
| Application | Next.js App Router, TypeScript, Tailwind, shadcn/ui |
| Screens | Overview, Feed, Post Detail, Targets |
| Storage | Postgres for Live; isolated synthetic in-memory storage for Demo |
| Collection | Official X API only; one enabled target; manual bounded synchronization |
| Analysis | Versioned lexicon/emoji/negation baseline and fixed theme taxonomy |
| Reliability | Atomic leases, recoverable page commits, ancestor continuation, revisit rotation, analysis catch-up |
| Transparency | Per-stream coverage, pending/depth-capped counts, unscored categories, explicit Demo/Live labels |

### Excluded

No scraping, unofficial X clients, WeChat mini-program, Xiaohongshu ingestion, alerts, multi-year backfill, full-archive calls, multi-tenant product, continuous background worker, cron synchronization, or periodic deletion scanner. Adapter boundaries may support later expansion; no additional account is enabled in v1.

## 3. Accepted defaults and remaining gates

| Decision | Accepted R5 baseline |
|---|---|
| P0: design | R5 accepted; subsequent explicit assignment authorizes isolated synthetic implementation, not Live or publication |
| P1: reply depth | Three hops from the focal root; deeper descendants are `beyond_depth`, not unrelated |
| P2: quote expansion | Quotes of authored/mention roots only; no recursive expansion of quote replies or quotes of reply-only posts |
| P3: sentiment | Emotion of the post text, not stance toward Microsoft, Satya, or a product |
| P4: main volume | Distinct confirmed other-user feedback; target/other/unknown identity is explicit, and unknown identity is separately displayed and excluded until resolved |
| P5: low confidence | Excluded from sentiment percentages and neutral; included in eligible theme counts |
| P6: resource caps | At most 20 new-root visits, 30 revisit attempts, and 5 pages per stream per sync |
| P7: membership | Fourteen days from enrollment, not sliding; empty visits do not retire a root; rediscovery after expiry starts a new membership |
| P8: empty-visit delay | 12 hours, then 24 hours, then 48 hours for subsequent empty visits |
| P9: trigger | Manual `POST /api/sync` only; no guarantee that infrequent sync catches content outside the search window |
| P10: partial Live | No implicit downgrade of Live acceptance; a `partial` run is not an accepted partial product |
| P11: content lifecycle | No real-body storage until concrete retention/deletion rules and applicable terms are established |

Accepting P11 accepts its gate, not an invented retention period. The following still require explicit values or evidence before their corresponding activity:

- T11: per-analysis time limit, endpoint-specific request caps, and database commit guard.
- P11/E5: body, derived-analysis, and tombstone retention; deletion discovery and deadlines; permitted analytical use.
- Q2: preregistered quality thresholds and a valid labeled evaluation set.
- E1/E2: actual X endpoint entitlements, authentication, parameters, quotas, prices, and search window.
- E4: database injection, migrations, route authentication, request lifetime, and transaction limits on the chosen host.
- Live acceptance: required streams, allowed error bounds, run evidence, and affirmative acceptance.

See [Design.md, section 17](Design.md#17-authorization-and-external-evidence) for the separate gates for reading, probing, storing, accepting, and publishing.

## 4. Agent routing and execution rules

### Ownership policy

| Work type | Primary agent | Model and reasoning |
|---|---|---|
| X tweet semantics, payloads, endpoints, pagination, focal replies/quotes, ancestor lookup, revisit collection, and X content/compliance evidence | Copilot | **GPT-6 Astra**, model ID **`gpt-6-astra`**, reasoning **`high`** by default; `xhigh` for complex state-machine or integration work |
| Framework, shared contracts, persistence infrastructure, leases/budgets, analysis, queries, API boundary, UI, host verification, and integration | Copilot | **GPT-6 Astra**, model ID **`gpt-6-astra`**, reasoning **`high`** by default |
| Complex Copilot tasks | Copilot | Keep GPT-6 Astra; raise reasoning to **`xhigh`** when the task needs concurrency/crash reasoning, cross-layer debugging, or resolution of incompatible invariants |

`high` is the default, not an instruction to escalate every task. ST-05, ST-11, ST-17, and ST-20 are likely escalation candidates. Record an escalation and its concrete reason in the task handoff. If the assigned agent, model, or reasoning level is unavailable, report the limitation; do not silently substitute another model or claim the requested setting was used.

All remaining work, including X modules and evidence, belongs to Copilot under the owner's later assignment. Storage, statistics, UI and X modules consume the same frozen shared contracts rather than reimplement identity, feedback or payload semantics. The task owner implements, tests and fixes review findings on the original task branch/PR.

### Coordination rules

1. Dispatch each subtask as a bounded assignment, with its own context and primary owner, only when its prerequisites are accepted. Do not launch all agents at once.
2. ST-01 freezes shared TypeScript contracts and test vectors. Later agents consume them instead of inventing parallel types, adapters, or feedback formulas.
3. The ownership paths below are proposed implementation locations, not files that already exist. One task owns each writable area. Request a contract change from its owner instead of editing that area concurrently.
4. Agents may work in parallel only on disjoint paths and accepted dependencies. Use one task PR titled `ST-xx: ...`, initially Draft, with implementation, tests and review fixes together; no separate tester/reviewer PR. Request Copilot review and read its complete body, folded findings and threads. Main merge and deployment require separate explicit authorization. Keep PR bases frozen and perform non-main forward integration on a separate branch.
5. After a prerequisite's contract changes, affected dependents must be revalidated. A task may not waive a gate because another agent is blocked.
6. Synthetic fixture work may proceed under an explicit implementation assignment. No agent sends an X request, requests a token, stores real text, or runs a real-data evaluation without the corresponding separate authorization.
7. Tests accompanying a module are owned by that module's task. ST-17 adds cross-module fault scenarios; it does not replace unit or transaction tests.

### Required handoff

Each task reports its ID; exact input contract revision; changed paths; delivered interfaces; checks and actual outcomes; fixtures used; remaining limits; gate status; and any approved deviation. Do not write credentials or real post bodies into handoffs, logs, or repository fixtures.

## 5. Subtask dependency and ownership map

Dependencies below are implementation dependencies, not merely suggested ordering. External authorization is an additional prerequisite where stated. "Copilot" in this table always means GPT-6 Astra with High reasoning by default.

| ID | Subtask | Primary owner | Prerequisites | Owned implementation area |
|---|---|---|---|---|
| ST-01 | Freeze shared domain, DTO, error, and storage contracts | Copilot | None | `src/lib/contracts/`, common configuration types |
| ST-02 | Bootstrap application and explicit mode composition | Copilot | ST-01 | App setup, package/config files, `src/lib/runtime/`, composition root |
| ST-03 | Specify X payload mapping and synthetic fixtures | Copilot | ST-01 | `src/lib/platforms/x/fixtures/`, X contract/evidence specification |
| ST-04 | Implement schema, repositories, and equivalent Demo store | Copilot | ST-01, ST-02 | `db/migrations/`, `src/lib/db/`, `src/lib/store/` |
| ST-05 | Implement atomic lease and deadline/budget infrastructure | Copilot | ST-04 | `src/lib/sync/lease.ts`, `src/lib/sync/budget.ts` |
| ST-06 | Implement official X client and normalized adapter | Copilot | ST-02, ST-03 | `src/lib/platforms/x/client.ts`, `adapter.ts`, payload decoding |
| ST-07 | Implement identity and focal-branch classification | Copilot | ST-03 | `src/lib/collection/identity.ts`, `classify-focal.ts` |
| ST-08 | Implement stream recovery and atomic page mutation plans | Copilot | ST-04, ST-05, ST-06, ST-07 | `src/lib/collection/streams.ts`, `page-commit.ts` |
| ST-09 | Implement ancestor continuation and unavailable-content handling | Copilot | ST-08 | `src/lib/collection/ancestors.ts`, `content-lifecycle.ts` |
| ST-10 | Implement versioned sentiment/theme analyzer | Copilot | ST-01, ST-02 | `src/lib/analyze/analyzer.ts`, lexicons, theme definitions |
| ST-11 | Implement analysis backlog and rotating catch-up | Copilot | ST-04, ST-05, ST-10 | `src/lib/analyze/catch-up.ts`, analysis scheduling |
| ST-12 | Implement revisit lifecycle and complete sync orchestration | Copilot | ST-08, ST-09, ST-11 | `src/lib/collection/revisit.ts`, `src/lib/sync/job.ts` |
| ST-13 | Implement shared feedback/read models and aggregations | Copilot | ST-04, ST-07, ST-10 | `src/lib/queries/` |
| ST-14 | Implement access gates and verify host integration | Copilot | ST-02, ST-05 | `src/lib/access/`, host deployment/migration instructions |
| ST-15 | Implement HTTP routes and explicit failure responses | Copilot | ST-12, ST-13, ST-14 | `src/app/api/` |
| ST-16 | Implement dashboard and bounded detail UI | Copilot | ST-02, ST-03 | Dashboard routes, `src/components/`, visual styles |
| ST-17 | Integrate and exercise the complete synthetic regression matrix | Copilot | ST-09, ST-11, ST-12, ST-13, ST-15, ST-16 | Cross-module integration and browser tests |
| ST-18 | Execute independent analysis-quality evaluation | Copilot | ST-10, ST-17; approved thresholds/data use | Evaluation harness/report; human labeling coordination |
| ST-19 | Verify X capabilities and real-content policy | Copilot | ST-06, ST-09, ST-14, ST-17; independent bounded authorization | X capability/terms evidence and approved lifecycle policy |
| ST-20 | Final integration, acceptance, and authorized release | Copilot | ST-17, ST-18, ST-19; acceptance/release authorization | Integration fixes, evidence index, release runbook |

ST-18 cannot replace the two human annotators with agent-generated labels and call the result an independent human evaluation. ST-19 owns X-specific execution in ST-20 as well; the Copilot integrator coordinates evidence and release, not ad hoc X requests.

### Parallel work frontiers

- After ST-01: ST-02 and ST-03 can proceed independently.
- After their own prerequisites: ST-04, ST-06, ST-07, ST-10, and ST-16 can proceed on separate paths.
- After storage: ST-05 unlocks recovery, catch-up, and host-gate work; ST-13 can proceed when its classifier/analyzer contracts are accepted.
- ST-12 is the collection integration point. ST-15 integrates orchestration, read models, and access controls.
- ST-16 can initially use the frozen DTOs and synthetic adapter without waiting for routes; real route wiring must pass ST-17 before UI completion is accepted.
- ST-18 and ST-19 can proceed independently after their prerequisites and external authorizations. ST-20 accepts neither as complete on the strength of a plan alone.

## 6. Work package deliverables and acceptance

### ST-01: Shared contracts

Deliver the domain unions, normalized page format, storage interfaces, budget/request context, coverage DTO, query DTOs, error taxonomy, and configuration validation described in Design.md. Resolve implementation-specific naming without changing R5 behavior. Record T11 values before the relevant code relies on them; use measurements and explicit configuration, not zero-as-unlimited defaults.

Accept when all module owners can compile against one contract set and agree on three-state `AuthorIdentity`, `PageMutationPlan`, feedback membership, unknown-identity DTOs/counts, and failure shapes. No storage or client implementation is required yet.

### ST-02: Application and modes

Deliver framework setup, development commands, server-only environment handling, explicit Demo/Live composition, and synthetic-only startup. Declare the Postgres host requirement without claiming automatic injection works.

Accept when a missing or unusable Live dependency produces `live_unavailable`, never sample rows; Demo cannot obtain the real X client or Live store. Keep dependency installation and framework generation within the later authorized implementation task.

### ST-03: X mapping and fixtures

Deliver synthetic timeline, mention, quote, reply-search, lookup, rate-limit, token-expiry, and unavailable-content fixtures. Include a mention that is itself a reply, shared edges across targets, missing ancestors, cycles, a known side branch, and missing/partial author identity later enriched to target or other. Record candidate endpoints/fields and unknown capabilities without making network calls.

Accept when fixtures cover the X-facing cases in Design.md and contain no scraped, copied private, or live user text. Payload interpretation belongs to the Copilot X-module owner.

### ST-04: Persistence

Deliver migrations, constraints/indexes, transactional repositories, seed/reset boundaries, and a Demo implementation with equivalent atomic behavior. Model global edges plus target/root scopes, not target-owned edges.

Accept when uniqueness, target isolation, rollback, idempotency, text hashes, and missing-parent resolution agree across stores. Sparse payloads preserve validated identity; enrichment reconciles derived authored links without discarding independent mention/scoped relations. No production migration is part of this acceptance.

### ST-05: Leases and budgets

Deliver single-row lease acquisition/reclamation, fenced writes, bounded heartbeat/finish, per-lane permits, and time/HTTP/analysis accounting. Escalate to `xhigh` if interleavings or deadline semantics remain ambiguous.

Accept with two competing begins, paused old-owner writes, aborted requests, rejected stale epochs, protected commit time, and exhausted-lane cases. Database writes must not rely on an earlier detached ownership check.

### ST-06: X adapter

Deliver one-attempt HTTP methods, runtime payload validation, exact error classification, official endpoint request construction, and abortable total deadlines. The orchestration layer owns retries and accounting.

Accept entirely against fixtures first: 401/403, 429, 5xx, invalid token, missing fields, and malformed payloads remain distinct. No guessed entitlement, seven-day window, or price is allowed.

### ST-07: Classification

Deliver shared `classifyAuthorIdentity` with `target | other | unknown` outcomes and focal reply/quote classification with stable external IDs. Missing author evidence is not "other". Never infer parentage from text or use the focal ID instead of the true conversation ID.

Accept direct/deep/pending/side-branch cases, identity conflicts, cached-handle collisions, partial/missing identity, enrichment, quote scope, and cross-root isolation. Copilot read-model code must consume these results rather than reproduce the classifier.

### ST-08: Pages and recovery

Deliver checkpoint state transitions, frozen lower bounds, bounded token recovery, and page mutation planning applied through the store transaction interface.

Accept atomic data/relationship/enrollment/lookup/checkpoint rollback, exact token resumption, BigInt ordering, single overlap application, and crash recovery. Filtered side branches never become persisted page content.

### ST-09: Ancestors and content lifecycle

Deliver durable lookup continuation, lease-safe parent/scope/next-hop updates, unavailable-content clearing, and stale-body resurrection prevention. Keep unavailable lookup results recoverable when ancestry is still unknown.

Accept stale-epoch rejection and all-or-nothing continuation. Document the inability to detect deletions never fetched again. Do not invent retention policy or delete derived analyses under an unspecified policy; Live remains blocked until ST-19 supplies it.

### ST-10: Analyzer

Deliver deterministic language/validity classification, versioned text sentiment, negation handling, theme mapping, and the specified heuristic traps.

Accept hash/version behavior, empty/unsupported/low-confidence separation, negative and neutral cases, and theme uniqueness. Unit assertions are not quality-evaluation evidence.

### ST-11: Catch-up

Deliver `needsAnalysis`, the persisted rotating cursor, fenced result/error writes, and the protected pre-HTTP analysis slice.

Accept unchanged-text backlog recovery, stale-result rejection, failed-first-row rotation, and visible capacity debt. A cursor movement is not completed analysis. Raise reasoning to `xhigh` for cross-task crash interleavings if needed.

### ST-12: Revisit and orchestration

Deliver lazy expiry, enrollment/rediscovery, visit outcomes, fair attempt sequence, discovery/revisit budget separation, and final job status assembly.

Accept TTL crossings without a sweeper, 12/24/48-hour backoff, fixed failing prefixes, withheld budgets, lookup caps, and visible unvisited work. Do not promise unconditional next-round service or eventual backlog clearance.

### ST-13: Read models

Deliver the one shared target classification/query path, identical Feed/Overview feedback sets gated on identity `other`, a separate unknown-identity set/count/filter, effective-analysis selection, mutually exclusive unscored categories, UTC buckets, theme counts, and bounded keyset pagination.

Accept no duplicate counts across relations/roots/targets, no target-author or unknown-author feedback, no unsupported/unknown-availability text labeled neutral, and matching mode-aware response DTOs. Identity enrichment updates membership and cached aggregates without requiring text changes or reanalysis; unknown identity is not an unscored bucket within confirmed feedback.

### ST-14: Gates and host

Deliver default-deny gate evaluation, protected route integration, database/environment identity checks, migration procedure, and measured host constraints when separately authorized. Do not turn a token's existence into an authorization record.

Accept explicit rejection for missing/revoked/expired activity evidence and unauthenticated
write access. The remote profile may serve anonymous reads only under the operator's explicit
public-read/data-display scope; it must never grant collection rights to those visitors.
Missing host evidence blocks Live, not synthetic development.

### ST-15: HTTP surface

Deliver bounded read routes, POST-only sync, conflict responses, and sanitized failures with `usedSampleData=false` on Live errors. Validate all IDs, modes, cursors, filters, and ranges.

Accept that GET never initiates sync, concurrent POST returns 409, partial work has explicit reasons, and a database failure does not become an empty successful chart or Demo data.

### ST-16: Dashboard

Deliver Overview, Feed, Detail, and Targets using shared DTOs; preserve slate/teal styling and IBM Plex Sans/Mono. Provide accessible loading, error, empty, partial, missing-parent, depth-cap, and unavailable states.

Accept page sizes of at most 20, persistent mode labels, collected-versus-reported counts, separate authored/feedback series, and a separately labeled unknown-identity count/filter. Identity completion refreshes the relevant views without counting unresolved authors as other users. Integrate with real routes through ST-17; never call X from the browser.

### ST-17: Synthetic integration

Deliver the complete Design.md acceptance matrix using deterministic clocks, scripted adapters, transaction faults, process interruptions, and browser scenarios. Use Postgres for database concurrency/constraint checks; an in-memory-only pass is insufficient.

Accept only recorded passing results for the integrated revision, with no Live calls and no approval claims for external gates. Escalate to `xhigh` when a failure spans transaction, scheduler, and query boundaries.

### ST-18: Quality evidence

Freeze the analyzer/lexicon hashes, 40-sample stratification, guidelines, thresholds, seed, and data permissions. Arrange two blinded human labels plus adjudication; report confusion matrices, per-class and macro-F1, coverage, abstentions, strata, and small-sample limitations.

Accept only against preregistered thresholds. Without approved thresholds or valid data/annotators, report blocked or exploratory, not passed.

### ST-19: X and content evidence

Under a separately authorized bounded task, Copilot verifies endpoint permissions, supported pagination/filtering, quotas, search windows, applicable terms, and content/derived-data/tombstone retention and deletion obligations.

Accept dated evidence with account/environment, permitted fields and calls, request totals, expiry/revocation conditions, and remaining gaps. No real-body persistence precedes the storage gate. Full-archive is not applicable.

### ST-20: Acceptance and release

Integrate accepted work without reopening parallel implementations. Assemble Demo evidence, analysis quality, host evidence, and the separately authorized bounded X run results against explicit per-stream acceptance criteria. Missing external evidence remains blocked; it does not prevent delivery of the independently verified synthetic Demo.

Release only after affirmative acceptance and a separate version/environment/data-scope release authorization. The 2026-11-10 instruction authorizes this integrated synthetic Demo's main merge and branch cleanup, not external access or publication.

## 7. Definition of done

The engineering implementation is complete only when the shared contracts are implemented consistently, the integrated acceptance matrix passes, mode isolation is demonstrated, all relevant limits are visible, and the handoffs identify no unresolved correctness defect.

A Demo milestone can be accepted with synthetic data while Live gates remain blocked. Live acceptance additionally requires actual capability, host, policy, quality, and coverage evidence. Publication additionally requires release authorization. No task, agent, or milestone may collapse these three conclusions into one "done" label.
