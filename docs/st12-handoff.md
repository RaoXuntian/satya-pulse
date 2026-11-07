# ST-12: fenced revisit lifecycle and callable synthetic Demo

## Input, authority and boundaries

- Input: **`d9d8c4d349588f33081ef5dea077e2cdaeeed014`**, accepted
  ST03/04/05/06/07/08/09/10/11/13/14/16 on `copilot/demo-services`.
- Assigned worktree: session `files/st12`; branch
  `copilot/st-12-sync-orchestration`; one Draft PR targeting
  `copilot/demo-services`, **Draft PR #24**. No PR template exists in this revision.
  Initial implementation: `04dd2da24d8a22e7258b9fca5cbaa34302086354`.
- Copilot only, no nested agents/Cursor. Current owner assignment supersedes
  older routing prose in Plan/Design. Read current Plan/Design, ST05/06/08/09/11
  handoffs and their accepted source contracts.
- Requested model **`gpt-6-astra`**, reasoning **`xhigh`**: cross-layer budget
  transitions, atomic global sequence allocation, current-input analysis,
  concurrent begin/lease handover and same-client rollback require that depth.
  The runtime exposes no independently verifiable setting switch; no claimed
  model/effort-setting change.
- No routes/UI, ST15/ST17 work, Live provider, X request/token/real body,
  production database/migration, deploy, settings/branch deletion, main push or
  merge. All transport responses below are synthetic.

## Paths and minimal coordinated extensions

- `src/lib/collection/revisit.ts`: shared membership policies, production Demo
  and PostgreSQL fenced lifecycle/selection methods.
- `src/lib/sync/job.ts`: callable serial Demo job, coverage projection,
  protected analysis, resolution, discovery/new roots, revisits/lookups, tail,
  status/error assembly and fenced finish.
- `src/lib/runtime/{application,fixtures}.ts`: explicit server composition,
  controlled offline synthetic seed and finite fixture-only X transport.
- `src/lib/sync/{job.test.mjs,testing/orchestration.mjs}`,
  `src/lib/collection/revisit.postgres.test.mjs`.
- `src/lib/collection/page-commit.ts`: delegate existing enrollment to the
  lifecycle helpers; lazy expiry precedes enrollment, still in the page fence.
  Lifecycle-only observations and checkpoint-last behavior are retained.
- `src/lib/collection/streams.ts`: optional
  `beforeRequest(context, guard)` admission hook after the fresh permit/owner
  check and before adapter emission. It stamps root attempts, not considered
  candidates; persisted page usage now includes `lastAttemptAt` for honest
  in-flight coverage. Existing page/ancestor caps and contract are unchanged.
- `src/lib/sync/budget.ts`: `abandonDiscovery()` for incomplete discovery,
  discarding unused discovery HTTP/time rather than transferring them. Existing
  `finishDiscovery()` transfers only after legitimate completion. The revisit
  lane now has its own deadline so early failed discovery cannot silently lend
  its unused time to revisits. `assertRequestActive(permit)` checks the original
  monotonic/wall/host cutoff around awaited root admission.
  `assertLaneActive(lane)` synchronously checks cancellation, the active phase,
  and both monotonic/wall lane and work cutoffs inside settlement's existing
  before/after-write guard. It does not allocate or require another HTTP permit.
- `src/lib/sync/lease.ts`: optional **Demo-only** final metadata on `finishJob`
  persists counts/orchestration with coverage and owner release in the existing
  finish fence. Metadata is copied, cannot override lease-owned job fields,
  preserves collector extensions, and cannot perform content work in reserve.
  The PostgreSQL finish API remains unchanged.
- `src/lib/store/demo.ts`: one transaction primitive,
  `freezeTargetIdentity(targetId, externalId, handle)`. It validates canonical
  ID and normalized handle, refuses frozen-ID/cross-target conflicts and
  reconciles authored relations in the same draft. No detached target update.
- `package.json`: add selectors, retain all existing selectors and aggregate
  suites. No dependencies, shared HTTP DTOs, identity rules or migrations changed.
- `README.md`, this handoff.

## Exact server-consumer API

```ts
import { createDemoApplication } from "@/lib/runtime/application";
import { readOverview, readFeed, readDetail } from "@/lib/queries";

const app = createDemoApplication(); // server-owned, never from request JSON
await app.initialize();             // explicit boot, offline seed, once per instance

const targets = app.listTargets();  // readonly TargetDto[]
const snapshot = app.readSnapshot(); // existing queries.ReadSnapshot
const overview = readOverview(snapshot, { filter: "all" });
const feed = readFeed(snapshot, { filter: "all" }, { cursor: null, pageSize: 20 });
const detail = readDetail(snapshot, "100", { cursor: null, pageSize: 20 });
const result = await app.runSync(undefined, { signal: requestAbortSignal });
// After a returned job ID:
const persistedJob = app.readJob(jobId); // DemoJobRecord | null
```

Default target UUID **`11111111-1111-4111-8111-111111111111`**, handle
`satyanadella`, display **`Satya Nadella — SYNTHETIC DEMO`**. Synthetic external
user ID `"1"` is resolved by the offline adapter; it is not the real account ID.
Target external identity initially remains null to exercise actual resolution.

`createDemoApplication(options?: DemoApplicationOptions)` accepts constructor-only
`scenario?: DemoScenario`, `clocks?: SyncClocks`, and
`config?: Partial<Omit<RuntimeConfigInput,"mode">>`. These are internal synthetic
test controls, **not an HTTP request schema**. `runSync(targetId?, {signal}?)`
accepts no scenario, credentials, URL, store or budget override.

`initialize()` is promise-idempotent and uses one controlled transaction before
any sync exists. Reads/runSync before initialization throw `demo_not_initialized`.
Reads never initialize, begin a lease, analyze, collect, or restart a job.
`readSnapshot(targetId?)` captures exactly one immutable store version for
target, real internal UUID map, analyses and coverage; pass this same snapshot
to all query surfaces. C/U membership remains exclusively the shared classifier.
`readJob(jobId)` returns the actual persisted record, not a synthetic success.
During a running job, coverage projects its current admitted stream usage and
checkpoint. Current-job `rootAdmissions` excludes a root from the unvisited count
as soon as its attempt fence commits, even while its first request is pending.
After finish, `readSnapshot().coverage` uses that job's authoritative
persisted coverage, matching `readJob().coverage` even when the last content
metadata write ran out of time.

`runSync` returns internal orchestration results (not a second HTTP DTO):

```ts
{ kind: "finished"; job: DemoJobRecord }
| { kind: "busy"; jobId: string; expiresAt: string }
| { kind: "rejected"; code: ErrorCode }
| { kind: "lease_lost" | "deadline_exceeded"; jobId: string }
```

`finished` includes `succeeded`, `partial` or `failed`, not just success.
Busy inserts no new job. Lease loss/overdue finish does not claim completion.
ST15 must map outcomes to existing HTTP contracts, enforce route authorization
and origin protections, and own cross-bundle instance sharing. This factory is
usable in a local server instance now; it does not pretend a Next module cache is
a verified singleton across bundles.

### Fixture scenario IDs

Exported from `runtime/fixtures.ts` as `DEMO_SCENARIOS`:

| Constructor scenario | Synthetic behavior |
|---|---|
| `standard` | Meaningful initial seed, protected analysis, resolution, new root and old-root revisits, actual missing-parent continuation |
| `partial` | Mentions returns fixture 403; authored work and reserved revisits still proceed, failed coverage visible |
| `pagination` | One-item fixture pages; five-page truncation persists the token for a later job |
| `unknown-identity` | Rich baseline retains unknown author `"160"` separately from confirmed feedback |
| `identity-target` | Reply observation enriches `"160"` to synthetic target; C/U update via shared classification |
| `identity-other` | Reply observation enriches `"160"` to confirmed other identity |
| `missing-parent` | Rich baseline begins with `"180" -> "179"` pending; lookup supplies `"179" -> "100"` |
| `depth` | Rich baseline retains the fourth-hop descendant `"113"` as beyond-depth |
| `unavailable` | Previously available quote `"150"` receives withheld evidence; body clears through ST09 |
| `empty` | Single authored root and genuine completed empty interaction pages |
| `backlog` | Additional 220 distinct synthetic replies exceed the shared 200-analysis success cap; debt stays visible |

`unknown-identity`, `missing-parent`, and `depth` are named lenses over the rich
standard seed, not claims that the other dimensions disappear. Seed roots:
`100`, `200` authored; `300` mention. New discovery root `500`, quote `510`.
Other seed IDs: replies `110/111/112/113`, quote `150`, unknown reply `160`,
withheld quote `170`, pending reply `180`. No real post or user identity is used.
The finite transport recognizes only its fixture routes/conversations/lookup
IDs/tokens and throws on unsupported requests; it never falls back to `fetch`
or a fabricated empty response when a script/request is unknown. The ST06 X
adapter maps candidate payloads and receives current target/root link evidence.
Injected clocks supply both wall and monotonic readings plus timer scheduling.

## Runner order and persisted metadata

`new DemoSyncRunner({store, lease, config, adapter, clocks?, gate?, analyze?})`
and `.run(targetId, {signal}?)` are the lower-level server/test API.
Gate/config validation occurs before `beginJob`; monotonic start is captured
before acquisition. The standard Demo T11 snapshot retains its synthetic-only
provenance; no host limit is asserted. Higher constructor caps are clamped to
20 new roots, 30 revisits, five page attempts and 20 lookup IDs; lower positive
caps remain useful for finite-slice tests. Fixed TTL/12/48-hour lifecycle values
are validated rather than silently accepting contradictory snapshots.

Under the lease, lazy expiry, original due-root count and backlog derive from
one snapshot. Initial analysis owns `finishInitialAnalysis` and must return
`collectionReady` before any HTTP, including resolution. The same token,
budget, clocks, cursor and success cap serve the tail after `finishCollection`.
Unknown/failing initial observations cannot become a zero-backlog success.

Discovery resolves only an unresolved target, freezes identity in the fence,
collects authored and mentions, and enrolls all discovered roots before visiting
at most 20. Collection includes one fresh-permit 5xx retry per ST08; target
resolution likewise permits one 5xx retry, never 401/403/429 sleeps/retries.
Explicit null initial boundaries are synthetic bootstrap only, not verified
search-window/history claims.

Discovery completion transfers unused resources only if its bounded work
completed. Failure/truncation uses `abandonDiscovery`, preserving the originally
reserved revisit allocation. With zero initially due roots, new unvisited roots
wait for a subsequent eligible job. Revisit selection excludes already-visited
new roots; durable lookup HTTP only runs in the revisit lane. Open deferred
lookup work does not receive a false empty backoff.

Every shared mutation uses existing `withLease`. Network and analysis calculation
remain outside locks. Job metadata spreads the current row on every update,
preserving ST08 `collectionStreams` and ST09 `ancestorVisits`. Added
`orchestration` records target, original due count, actual new/revisit root IDs
and current-run stream results. Optional `DemoJobRecord.rootAdmissions` maps
`metadataKey(targetId, rootExternalId)` to the actual `RootAttempt`, written in
the same Demo attempt fence as the global sequence and root timestamp. It is
job-local, does not mark merely considered roots, and survives subsequent
metadata updates and finalization. Operational counts distinguish emitted adapter
calls from conservative admitted page/lookup usage. Counts are observations, not checkpoint/analysis truth. Final
counts, target association, orchestration, errors and coverage commit atomically
in the finish fence even if the last normal metadata update missed its deadline.

Coverage exposes not-run versus completed-empty, failed/truncated/recovery
streams, unvisited roots, expired membership reasons, pending/depth and open
lookup debt, analysis backlog and sanitized errors. A succeeded job is not
complete platform coverage. Untouched due/expired roots and pending ancestry
remain visible; pending ancestry alone need not force permanent partial status.
No exception messages, post text, raw payloads or credentials become job errors.

## Atomic Demo and PostgreSQL lifecycle API

All rows reuse ST08 `RevisitRootRow`; lossless attempt sequence is a decimal
string internally, never narrowed to the older shared `DueRoot.number` field.

```ts
new DemoRevisitStore(lease: DemoLeaseStore, clocks?: SyncClocks)
new PostgresRevisitStore(lease: PostgresLeaseStore)

store.select(token, writeDeadline, targetId, cap, excludedRootIds?)
  // FencedWriteResult<readonly RevisitRootRow[]>
store.attempt(token, writeDeadline, {targetId, rootExternalId}, guard?)
  // FencedWriteResult<RootAttempt | null>
store.settle(token, writeDeadline, attempt, "engagement" | "empty" | "incomplete", guard?)
  // FencedWriteResult<boolean>
```

Same-transaction helpers used by ST08 page commits:

```ts
expireDemoRoots(tx, now) / expirePostgresRoots(tx, now)
enrollDemoRoots(tx, roots, now) / enrollPostgresRoots(tx, roots, now)
orderDueRoots(rows, now, excludedRootIds?)
REVISIT_TTL_MS // exactly 336 elapsed hours
```

Call helpers only within the existing lease callback, using its repositories and
same client. Enrollment is discovery-only; selection/lookup does not renew
expired membership. Replay preserves all active times/streaks. SQL expiry and
selection use advancing database time. SQL order is sequence, decimal ID length,
then C-collation ID, matching BigInt order without floating-point narrowing.

Selection does not allocate sequence. Immediately before a root visit, the
runner checks positive lane opportunity and obtains actual request admission,
then atomically increments the singleton sequence and stamps that eligible root
immediately before adapter invocation. Request guards run before/after stamping
under the fence and after the await; failed admission does not allocate a root
sequence. Missing-conversation visits count as
attempts; unselected/zero-resource roots do not. Incomplete visits keep due time
and streak. Successful empty visits schedule 12/24/48 hours, never retire or slide
expiry. New retained posts/scopes reset streak and schedule 12 hours; text,
metrics, attribution enrichment and discarded side branches are not new
retention. Settlement requires a non-null actual attempt timestamp, matches the
attempt sequence/time and is replay-safe. Optional synchronous guards run inside
the same fence and roll mutations back on cancellation/deadline failure.

The Demo-only finalization extension is:

```ts
type DemoFinishMetadata = {
  readonly counts?: Readonly<Record<string, number>>;
  readonly extensions?: Readonly<Record<string, unknown>>;
};
// Optional fourth argument on DemoLeaseStore only:
lease.finishJob(token, finalStatus, coverage, metadata);
```

The runner supplies only `extensions.orchestration`. Existing `collectionStreams`
and `ancestorVisits` come from the current locked job, not a stale read snapshot.
Reserved core job keys are rejected, and caller mutation after invocation cannot
change the copied metadata. No finalization callback can fetch, analyze or mutate
posts.

These are complete production **PG lifecycle/selection** methods, not a claimed
full PG/Live HTTP runner. Actual PG transaction persistence survives a recreated
runner/lease owner; Demo only survives runner recreation **within the same store**.
Recreating the application or restarting the process resets Demo to its seed.
No sweeper, background worker, unconditional next-round service, successful-fetch
guarantee, or eventual backlog clearance is claimed. Finite stable eligible sets
rotate only while positive attempt slots/resources exist before expiry.

## Executed verification

Original implementation baseline at
`b4fae21d28595e9f69184b9c59bdd9eeaef6f8f0` (2026-11-07), all zero
skipped/cancelled. The later bounded-repair commands/counts are recorded below.

```text
npm run test:orchestration    39/39
npm run test:revisit:postgres 11/11, PostgreSQL 17.11
npm run test:collection      54/54
npm run test:sync            24/24
npm test                    346/346 (307 accepted + 39 ST12)
npm run test:postgres        100/100 (89 accepted + 11 ST12)
npm run typecheck            pass
npm run build                pass, Next.js 16.4.5 production build
git diff --check             pass
```

Real PG tests use existing `db/testing/postgres-cluster.mjs`: UUID-owned local
container/database, explicit connection, migrations 001–004, no ambient
`DATABASE_URL`, owned container/volume cleanup. Added evidence covers fixed
TTL/DST, real backoff, failure rotation/zero slots, concurrent singleton sequence
allocation above JS safe integer, staged same-client mutations and genuine
rollback, interrupted lease and stale settlement/finish. Existing actual backend
termination and fencing tests also ran in the aggregate suite. No daemon restart.

Unit integration covers A11/A12/A13/A26/A33/A42/A43/A47/A55; before-HTTP analysis,
Busy/no orphan job, hard per-lane caps, fresh retry signals, missing conversation,
metrics/text versus retention, cancellation, delayed begin with wall rollback,
lease handover, recreated runners, pagination resume, 20-ID durable continuation,
analysis success cap/undated debt, read-model consistency and every scenario.
Passing a previously selected membership to `attempt` cannot overwrite newer
streak/gap fields; only identity and new sequence/time are copied from its input.
ST02 mode-isolation tests ran unchanged. The production build does not claim the
ST15 APIs or ST17 end-to-end UI integration exist.

Initial `npm run test:sync` failed because this assigned worktree lacked
TypeScript; only then ran `npm ci --no-audit --no-fund --quiet`. Initial typecheck
exposed missing gate-context flags and optional map-entry typing; corrected.
One development assertion incorrectly expected an attempt number on the frozen
`RequestContext`; corrected to verify separate request signals and emitted calls,
without changing the shared contract. No failing inherited test was waived.

## Gates and review

E1/E2/E4/E5, P11 retention, independent quality thresholds/evaluation, Live
acceptance and publication remain unpassed/not authorized. Demo T11 timings are
explicit synthetic configuration, not X or host evidence. No real-body policy,
endpoint entitlement, host deployment or acceptance publication is invented.

### Complete returned review and same-branch corrections

Copilot review requested through the requested-reviewers API on 2026-11-07;
timeline recorded `review_requested` at 16:00:38Z and work started at 16:01:08Z.
Read the **entire** returned review **5813483943**, including both `<details>`
sections and all five full inline comments, against
`04dd2da24d8a22e7258b9fca5cbaa34302086354`. State was `COMMENTED`, conclusion
**Changes recommended**, not approval. There was no additional folded
"previously missed" finding in this returned body.

| Comment | Correction and regression |
|---|---|
| `4502641036` | Reject null/unallocated attempt timestamps in both stores; selected membership cannot settle as empty. Demo and real PG tests prove unchanged sequence, row and due time. |
| `4502641065` | Persist admitted page timestamp; use current job usage/checkpoint to project in-progress coverage while a second page is held. No false not-run/not-visited or missing attempt time. |
| `4502641072` | Drop provisional slice-level `analysis_backlog`; final snapshot decides remaining debt. Tail-drained job succeeds; a separate computation-failure case still retains `invalid_analysis` and remains partial. |
| `4502641084` | Cancellation invalidates complete visit settlement and is guarded inside the fence. Aborting during quote metadata persistence leaves skipped ancestor work due with unchanged streak. |
| `4502641099` | Atomically finalize target/orchestration/counts with coverage in the existing finish fence; finished snapshot reads use persisted coverage. Work-deadline rollback and total absence of prior orchestration metadata are covered; collector extension preservation, copied input and stale owner rejection are tested. |

Before these five fixes, their five targeted Demo regressions all failed and
the real PG unattempted-settlement regression failed. After correction all
39 targeted Demo and 11 real PG tests pass, followed by the full **346/346** and
**100/100** runs plus typecheck/build above. Assertions were not weakened.

Independent admission tightening additionally ensures a root merely considered
before failed HTTP admission does not consume an attempt sequence. Both stores
roll back a guard failure after actual staged sequence writes. A delayed hook
with monotonic expiry/wall rollback emits zero adapter requests.
The final composition also preserves receiver binding for injected wall and
monotonic clock methods; its executable application regression is included in
the final totals.

The five review corrections were committed/pushed as
**`3ea1eb424b25f98c2eb6468f9c2707ea73d4e3d7`**. Replied to all five inline
findings with the fix and failing-before/passing-after evidence. Follow-up
Copilot review was requested through the API at **16:17:11Z**, with work started
at **16:17:39Z**. At the original handoff, the bounded follow-up check had returned
no additional substantive review; the five empty review records associated with
our inline replies contain no review conclusion. The completed follow-up is
dispositioned below, not treated as approval. The later clock-binding regression
and final handoff stayed on the same branch/PR.

All corrections remain on the original branch and Draft PR; no extra PR, merge
or deployment. Do not wait indefinitely for extra review rounds. No unresolved
correctness finding from the returned review is knowingly left in the code.

### Bounded follow-up: review 5813589031

Repair input: **`b4fae21d28595e9f69184b9c59bdd9eeaef6f8f0`** on the existing
`copilot/st-12-sync-orchestration` worktree and Draft PR #24. Read Design
sections 11/12/16, this handoff, all review bodies from
`gh api repos/RaoXuntian/satya-pulse/pulls/24/reviews --paginate`, and existing
inline replies. The full review **5813589031** targets
`3ea1eb424b25f98c2eb6468f9c2707ea73d4e3d7`, state `COMMENTED`, conclusion
**Needs a closer look**. Despite its “No open issues” banner, its folded body
contains **two previously missed issues**. Its five resolved findings were
retained, not reimplemented.

| Folded finding | Correction and regression |
|---|---|
| `job.ts:119`, active root counted unvisited | Persist per-job `rootAdmissions` in the same attempt fence as sequence/time, spreading the locked job. Coverage includes these admissions before orchestration is updated. Held first discovery/revisit requests report 2 remaining out of 3 roots; later jobs cannot inherit old admissions. Atomicity, no dirty reads, no admission for failed/merely considered requests, rollback and collector-extension/finalization preservation are covered. |
| `job.ts:298`, settlement after elapsed budget | Add synchronous `SyncBudget.assertLaneActive("discovery" \| "revisit"): void` and invoke it through the existing settlement guard before/after writes. Quote-metadata await regressions cross work, discovery-lane and reserved-revisit-lane cutoffs while rolling wall time back. Due time, streak and last visit remain unchanged; actual attempt sequence/time and admission metadata survive; `deadline_exceeded` stays explicit. A post-staging expiry regression proves transaction rollback. Cancellation and the five old correction regressions still pass. |

No captured-wall-only admission check or new `Promise.race` was added. Existing
application/runner/lifecycle signatures, shared HTTP contracts, PostgreSQL APIs
and ST15 entry points are unchanged. Only the optional Demo job metadata field
and additive concrete-budget guard are new. No ST15 code, parent integration
merges, new branch/PR or main changes were pulled into this branch.

Executed against this repair on 2026-11-07, all successful runs zero
skipped/cancelled:

```text
node --conditions=react-server --test --test-name-pattern='review follow-up:|two-clock lane guard' src/lib/sync/job.test.mjs src/lib/sync/sync.test.mjs
  BEFORE production fix: 0 passed / 10 failed (expected red)
  AFTER production fix: 10/10 passed
node --conditions=react-server --test src/lib/sync/job.test.mjs src/lib/sync/sync.test.mjs
  73/73 (47 orchestration + 26 sync; original 39 + 24 retained)
npm run test:revisit:postgres  11/11, isolated real PostgreSQL 17.11
npm run typecheck             pass
npm test                     356/356 (346 original + 10 regressions)
npm run test:postgres         100/100, isolated real PostgreSQL 17.11
npm run build                pass, Next.js 16.4.5 production build
git diff --check             pass
```

Before the fix, held requests reported **3 instead of 2** unvisited roots, and
all three quote-metadata expiry cases incorrectly advanced an empty root's due
time by **12 hours** and streak to **1**. The same assertions pass unchanged
after repair. Aggregate runs cover the shared collectors, analysis and fencing
consumers; these are this branch's results, **not** the parent's later ST15/HTTP
integration totals. Existing isolated PostgreSQL harnesses cleaned up their
owned containers/volumes. No additional review cycle is requested: delivery is
the same-branch push and a disposition comment on PR #24; merge-forward and
full ST15/ST17 integration validation remain with the parent.
