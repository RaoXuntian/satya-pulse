# ST-11: persisted analysis catch-up

## Revision and ownership

- Owner: Copilot only; no subagents or Cursor delegation.
- Assigned worktree: session `files/st11`; branch `copilot/st-11-analysis-catchup`.
- Input: `copilot/demo-core`, `27d1d3331b1a2b6f5130a74bbfc553227add9d4e`,
  including accepted ST04/ST05/ST10 and the shared ST13 classifier.
- Merged the original ST05 owner's reviewed repair
  `37e3132d59daf10631ac40102accf0f80e8d7262` without rewriting its owned paths;
  merge commit `7465b484d86f91314fc4b2ee4ad8af7b99cb2068`.
  This repairs the pre-COMMIT monotonic check, actual backend-termination
  assertions and request lease-admission timeout/cancellation. The original
  false-positive crash assertion is **not** accepted evidence.
- Read Plan/Design (especially 11/13/18), shared contracts, ST05/ST10 handoffs,
  analyzer, classifier, atomic Demo metadata and production PG lease seams.
- **xhigh reason:** cursor-before-compute crash recovery, current-input fencing,
  epoch handover, CPU versus storage deadlines, shared initial/tail success
  accounting and genuine crash-test evidence require cross-layer reasoning.
  The runtime exposes no verifiable model/reasoning-setting identifier; this
  records the reason, not a claimed setting change.

## Owned changes

- `src/lib/analyze/{analysis-state,catch-up-store,catch-up}.ts`
- `src/lib/analyze/{catch-up,catch-up.postgres}.test.mjs`
- `src/lib/analyze/testing/{compiled,cursor-crash-worker}.mjs`
- `package.json`: add `test:catch-up`, `test:catch-up:postgres`; include their
  suites in existing aggregate selectors. No dependency change.
- `docs/st11-handoff.md`

No ST11 change to shared DTOs, generic metadata validation, migrations,
collection, queries, UI, routes, access gates or runtime composition. The ST05
repair is an upstream merge, not a competing implementation.

## Public API

Import from `src/lib/analyze/catch-up.ts`:

```ts
needsAnalysis(
  post: Pick<NormalizedPost, "externalId" | "availability" | "text"> & {
    textHash: string | null;
  },
  analyses: readonly DemoAnalysisRow[],
  analyzerVersion: string,
): boolean

new DemoAnalysisStore(lease: DemoLeaseStore, wallNow?: () => number)
new PostgresAnalysisStore(lease: PostgresLeaseStore)

store.inspect(token, writeDeadline, targetId)
  // Promise<FencedWriteResult<AnalysisBacklog>>
store.advance(token, writeDeadline, targetId, guard?)
  // Promise<FencedWriteResult<AnalysisSelection>>
store.complete(token, writeDeadline, candidate, effectiveAnalysis, guard?)
  // Promise<FencedWriteResult<AnalysisSettlement>>
store.fail(token, writeDeadline, candidate, errorCode, guard?)
  // Promise<FencedWriteResult<AnalysisSettlement>>

runInitialAnalysis(options: CatchUpOptions): Promise<CatchUpOutcome>
runTailAnalysis(options: CatchUpOptions): Promise<CatchUpOutcome>
analysisCoverage(backlog: AnalysisBacklog)
  // Pick<CoverageDto, "analysisBacklogCount" | "oldestAnalysisBacklogAt">
```

`writeDeadline` is absolute UTC; `guard?: () => void` is an additional synchronous
check before/after transaction work, not a substitute for the lease fence.
`fail` only accepts `invalid_analysis | deadline_exceeded | request_cancelled |
transaction_failed`. Malformed low-level input/storage failure can throw; lease
loss and fenced deadline loss retain the shared discriminated result.

`CatchUpOptions`:

```ts
{
  store: AnalysisStore;
  budget: SyncBudget;
  token: LeaseToken;
  targetId: string;
  clocks?: SyncClocks;       // SAME clock domain as the budget
  analyze?: typeof analyze; // synchronous cooperative function, not a Promise
}
```

Exported types: `AnalysisStore`, `AnalysisAttempt`, `AnalysisBacklog`,
`AnalysisCursor`, `ScheduledAnalysis`, `AnalysisSelection`,
`AnalysisSettlement`, `CatchUpOptions`, `CatchUpOutcome`.
Exported constant: `RECENT_ANALYSIS_ERRORS = 20`.

- `AnalysisSelection`: `{candidate, backlog, cursorRecovered}`. Candidate is
  null when drained; otherwise shared `AnalysisCandidate` plus `attemptId`,
  real internal `postId`, `targetId`, `jobId`, `postedAt`. Candidate text is
  transient computation input, not a log/audit/transport result.
- `AnalysisSettlement`: `{outcome, backlog}` with
  `persisted | failed | stale | already_settled`.
- `AnalysisBacklog`: `{count, oldestPostedAt, oldestAgeMs, observedAt,
  recentErrors}`. Age is source-post age at observation, **not** time since a
  newly configured version first became missing. Recent errors are at most 20
  current-version, current-target-working-set audit rows, newest first.
- `CatchUpOutcome`: `phase`, `reason`, `scheduled`, `attempted`, `computed`,
  `persisted`, `failed`, `stale`, `cursorRecoveries`, `backlog`, `coverage`,
  `errors`, `collectionReady`.
  `scheduled` counts acknowledged durable intents; `attempted` counts CPU
  attempts; `computed` counts bounded successful compute even if persistence
  fails. `persisted` counts acknowledged successful writes. Counters describe
  this invocation, not the entire job or historical attempts.
- Reasons: `drained | budget_exhausted | no_time | lease_lost |
  deadline_exceeded | cancelled | storage_error`.
  Backlog/coverage are the last committed observation, or **null** when no
  observation was available, never a fabricated zero. Returned errors contain
  allowlisted codes/timestamps, not exception messages or stacks.

## ST12 invocation order

1. Capture monotonic start **before** `beginJob`; retain the same budget for the
   complete job. Obtain due-root count under the ST12 lifecycle policy.
2. Before discovery/target-resolution HTTP, inspect backlog under the lease.
   For a newly returned token, persisted start is
   `expiresAt - maxRuntimeMs - leaseGraceMs`; work cutoff is
   `expiresAt - leaseGraceMs - finalizeReserveMs`. Stop on fence failure.
3. Construct `SyncBudget` with that persisted start, conservative captured
   monotonic start, initially due-root count, and `hasAnalysisBacklog` from the
   observation. Supply verified host deadline and lease verifier per ST05.
4. Call `runInitialAnalysis` **once, before any HTTP**. It owns
   `finishInitialAnalysis(backlogRemaining)`. Only `collectionReady=true`
   authorizes progressing to collection; do not transition it again.
5. ST12 performs discovery, calls `finishDiscovery()` only when legitimately
   finished, and performs due revisits if present.
6. ST12 calls `finishCollection()`, then `runTailAnalysis` with the **same**
   budget/token. Do not invoke either helper concurrently or during collection.
   No initially due roots means discovery's unused time may flow directly to
   tail, not to newly enrolled roots.
7. Merge the latest non-null analysis coverage into ST12's full `CoverageDto`,
   retain returned sanitized errors and existing stream/collection coverage,
   and finalize via `finishJob`. On unavailable observations preserve previously
   known coverage and report the failure. ST11 does not set overall job status
   or overwrite collection counts/coverage.

The helpers never call HTTP, finish a job, enroll roots or perform lifecycle
selection. Low-level `advance/complete/fail` exist for composed tests and
controlled integrations; they do not enforce an in-memory budget by themselves.
Production orchestration should use the two helpers.

## Persistence, fairness and fencing

- Eligibility is exactly an available present body/hash missing an analysis
  matching current hash and job-configured version. Empty bodies are eligible.
  Metrics changes do not requeue. An old-version positive result cannot fill
  current-version coverage.
- `classify()` is reused for working-set membership and initial category
  priority: confirmed feedback, authored, pending, beyond-depth, remaining
  unknown identity; ties use timestamp/numeric external ID. PG supplies a
  target-correlated storage projection; it does not duplicate identity or
  feedback formulas. Analysis never changes identity/feedback membership.
- After the first selection, timestamp plus `BigInt` ID is the durable order,
  wrapping after the end. Failed rows remain eligible; no fixed failing prefix
  restarts every slice. Stable finite work gets opportunities, not a guarantee
  of successful analysis or clearance under arrivals exceeding capacity.
- Cursor and initial audit intent commit **together before CPU work**. Demo
  uses `tx.repositories.metadata*` and content from the same atomic snapshot.
  PG uses only `PostgresLeaseStore`'s same-client `tx.query`.
- Demo analysis rows remain exactly
  `EffectiveAnalysisDto & {postExternalId, textHash}`, keyed by
  `metadataKey(postExternalId, analyzerVersion)`. Cursor key is target ID.
  Attempt key is a stable UUID, with actual post UUID, external ID, input hash,
  version, job UUID, time and nullable allowlisted error code; never a body.
  PG uses the existing equivalent tables/foreign keys.
- An initial attempt's `analysis_not_run` code is durable intent, not completed
  work. Success clears that **same** audit row's error; failures settle it with
  a code. Crash-abandoned intents remain historical audit evidence even after
  a later successful attempt clears the backlog.
- A second fenced transaction rechecks the owner/epoch/deadline, current
  availability/hash, persisted job version and current working-set debt.
  Changed inputs cannot replace a current result. Same-version reanalysis
  replaces the row only for the current hash. Replaying a settled attempt is
  idempotent. Stale/error audit retains the original input hash, never a newly
  fetched body. Late epoch writes cannot even change the audit.
- Invalid cursor tuples, including PG infinity timestamps, emit a durable
  `cursor_recovery` job error. One transaction rebuilds from the minimum
  eligible ordering key, not category priority; empty backlog removes the
  corrupt cursor. No repair loop claims completion.

## Budgets, limits and failure semantics

- ST05's protected initial share is 20% of usable runtime: default 4,600ms of
  a 25,000ms job with 2,000ms finalization reserve. It cannot be consumed by
  discovery before the initial helper finishes.
- All attempt/selection/write time consumes the slice. An admission probe
  obtains/releases a non-success permit before cursor selection, then obtains
  the CPU permit **after cursor COMMIT**. Slow database I/O does not consume
  the analyzer's fresh per-item deadline; if no unit still fits, durable intent
  remains pending and `scheduled > attempted` is explicit.
  Slice cutoffs are anchored before awaiting the budget snapshot, so a process
  pause/microtask delay cannot extend storage time beyond the protected slice.
- `permit.assertActive()` wraps cooperative monotonic `analyze(text, {now,
  deadline})`; `finish(true/false)` releases every real compute permit.
  Successful compute spends the shared success cap even if persistence is
  stale or fails. The accepted default is **200 per job**, across both slices.
  Failure does not spend success allowance but does consume finite time.
- No timer/Promise.race is used to pretend to interrupt analysis CPU. ST10's
  100,000 UTF-16-unit limit and scanning checks remain unchanged; oversized or
  expired work retains debt rather than truncating text.
- Demo T11 remains ST05's explicit synthetic 20ms/item, 100ms commit guard and
  1000/2000/1000ms endpoint caps. No new Live/host performance claim.
- Error recording is fenced too. If time/lease is lost before settlement, the
  durable intent remains, and the helper returns failure/last-known coverage.
  An unacknowledged COMMIT is ambiguous; reload persistent state rather than
  assuming no write occurred. A result with `storage_error` does not authorize
  collection or masquerade as zero debt.

## Executed verification

After merging ST05 `37e3132`, from the assigned worktree:

```text
npm run test:catch-up
  33 passed; 0 failed/skipped/cancelled
npm run test:catch-up:postgres
  10 passed; 0 failed/skipped/cancelled; PostgreSQL 17.11
npm test
  233 passed; 0 failed/skipped/cancelled
  (196 accepted-base + 4 ST05 repair regressions + 33 ST11)
npm run test:postgres
  61 passed; 0 failed/skipped/cancelled; PostgreSQL 17.11
  (35 storage + 16 production lease + 10 ST11)
npm run typecheck
  next typegen and tsc --noEmit exit 0
git diff --check
  exit 0
```

The focused commands also ran during development; the final aggregate commands
reran their tests after the prerequisite merge. The initial typecheck failed
with missing `next`; only then was `npm ci --no-audit --no-fund --quiet` run.
No new package/tool dependency or production migration was introduced.

Acceptance coverage: A21/A23/A24/A44/A56; unknown identity excluded despite
successful analysis, unchanged metrics, numeric wrap, first-failure rotation,
success-cap persistence failures, sanitized bounded error history, monotonic
rollback/CPU overrun, no-time/selection-only intent, malformed output, cursor
corruption, stale availability/version/epoch and atomic rollback.

Real PG tests reuse `db/testing/postgres-cluster.mjs`: UUID-owned local
PostgreSQL container/database, no environment `DATABASE_URL`, all migrations
only in that isolated database, owned container/anonymous-volume cleanup.
The ST11 crash test waits for an acknowledged cursor/attempt COMMIT, queries
the actual persisted pending intent and absent analysis, SIGKILLs that exact
worker, asserts exit signal **SIGKILL and empty stderr**, reclaims the lease,
and proves both rotation and eventual retry. It cannot pass on a TypeError.
The integrated suite also executes ST05's corrected backend-termination and
pre-COMMIT CPU-overrun tests.

No build/browser/independent quality evaluation was run or claimed. All content
is synthetic. Live gates remain closed/unpassed: E1/E2/E4/E5, P11 retention,
Q2 evaluation, Live acceptance and publication. No real X request/token/body,
deployment, settings change, production migration or main merge.
