# ST-05: atomic leases, bounded budgets, and fenced storage seams

## Revision and ownership

- Owner: Copilot only; no Cursor or subagents.
- Input: `copilot/demo-foundation`, `d3e05417a47bba0e71abed28265092ade8b99fda`.
  This includes accepted ST03 `7494103`, ST04 `8fb859b`, ST10 `72081ad`.
- Also merged the requested ST04 review fixes
  `80cba8b96b33c5ef53cc9cf22bf277ba4cf252dc`; integration commit `8a4d878`.
  Migration 003, author-name enrichment, and canonical external-ID validation are retained.
- Branch: `copilot/st-05-leases-budgets`; isolated worktree: session `files/st05`.
- Read `Plan.md`, all of `Design.md` (especially 10/11/18), all contracts and
  their test vectors/tests, and `docs/st04-handoff.md`. Shared contracts were not changed.
- **xhigh reason:** singleton contention, process pauses, two-clock deadline
  reconciliation, transaction/callback lifetime revocation, and atomic metadata
  rollback require concurrency/crash reasoning. The runtime exposes no verifiable
  model/reasoning-setting identifier; this records the reason, not a claimed setting change.

## Changed paths

- `src/lib/sync/{lease,budget,clocks,demo-config}.ts`
- `src/lib/sync/{sync,lease.postgres}.test.mjs`
- `src/lib/sync/testing/{compiled,fixtures}.mjs`
- `src/lib/store/{demo,metadata,index}.ts`
- `src/lib/db/repositories.ts`
- `package.json` (test selectors only; no new dependencies)
- `docs/st05-handoff.md`

Inherited ST04 fixes are a merge, not a reimplementation. No collection,
analyzer, query, UI, route, X client, runtime composition, or production migration
was implemented/run by ST05.

## Lease API (`src/lib/sync/lease.ts`)

Both `DemoLeaseStore` and `PostgresLeaseStore` expose:

| Method | Result / guarantee |
|---|---|
| `beginJob(config, mode)` | Shared `LeaseStartResult`; Busy creates no job. Expired owner interruption, new job, epoch increment and expiry are one transaction. |
| `withLease(token, writeDeadline, async tx => value)` | Shared `FencedWriteResult<T>`; ownership, epoch, running job, expiry and content deadline are checked under the singleton lock and rechecked before COMMIT. |
| `checkLease(token, writeDeadline)` | Fenced no-op for **HTTP admission only**. Never a replacement for fencing subsequent writes. |
| `heartbeat(token)` | Fenced token; expiry cannot exceed persisted start + runtime + grace; no work-deadline movement. |
| `finishJob(token, finalStatus, coverage)` | Fenced void; status/coverage and clearing owner are atomic. Can use finalization reserve, never grace as extra work time. |

Constructors:

```ts
new DemoLeaseStore(existingDemoStore, { transactionTimeoutMs, clocks? });
new PostgresLeaseStore(pool, {
  lockTimeoutMs, statementTimeoutMs, idleInTransactionTimeoutMs, transactionTimeoutMs,
});
```

All timeouts must be positive explicit values; there are no Live defaults.
`SyncClocks` is `{ monotonicNow(): number; wallNow(): number }` (milliseconds).
Demo uses its injected wall clock as the database-clock analogue; PG always uses
`clock_timestamp()` **after** acquiring the row lock, not `now()`/transaction start.
The job's persisted config clamps a distant caller-supplied content deadline.
Content deadlines tighten queue/checkout waits, SQL timeouts and the whole-operation
watchdog. Heartbeat/finish retain bounded transactions and recheck their own cutoff.

`DemoLeaseTransaction = { token, writeDeadline, repositories: DemoTransaction }`.
`PostgresLeaseTransaction` instead has `repositories: PostgresTransaction` plus
`query<Row>(sql, values?)`, using the **same active client** as
`inTransaction -> withPostgresRepositories`. Query/repository handles are revoked
after commit, rollback or timeout. Caught failures still poison the transaction.
Do not issue transaction-control SQL, HTTP, analysis, or standalone store/repository
transactions inside either callback. PG `query` is a trusted internal storage seam,
not an endpoint accepting arbitrary SQL.

The ST04 SQL seam also adds optional `TransactionLimits.transactionTimeoutMs` to
`inTransaction` (mandatory for `PostgresLeaseStore`) and
`limitTransactionTime(activeClient, milliseconds)`, which can only tighten that
lifetime. A custom `SqlClient.release(true)` must really discard/close its connection;
the real `pg` driver does so in the executed tests. Pool checkout, late checkout
cleanup, callback lifetime and query-handle closure are covered.

These are lease infrastructure APIs, **not an implementation of the complete
`SyncStore` orchestration interface**. Downstream implements `commitPage` orchestration,
lookup continuation, due selection, analysis catch-up and query composition.
Repository `commitPage` returns `"committed" | "stale"` inside a fenced result;
it does not itself produce a shared `StreamCheckpoint` DTO.

## Public atomic Demo seam (`src/lib/store/index.ts`)

`DemoTransaction` retains every ST04 primitive and adds:

- `commitPage(plan, expectedCheckpoint?)`: applies the existing complete page on
  this draft; never reacquires the store mutex.
- `snapshot()`: reads this transaction's draft, including all metadata.
- `metadataGet<T>(table, key)`, `metadataSet(table, key, value)`,
  `metadataDelete(table, key)`, `metadataEntries<T>(table)`.
- `limitTime(milliseconds)`: **tightens**, never extends, the current lifetime.

All metadata lives inside the same mutex-protected copy-on-write state as posts,
links, edges, scopes and checkpoints. Input rows are copied/deep-frozen JSON values;
reads cannot mutate state. Failure, swallowed repository error, deadline or expiry
rolls back metadata and content together. Reentrant calls to `store.transaction`,
`store.commitPage`, etc. fail with `nested_demo_transaction` and poison the outer
transaction instead of deadlocking. Use the callback's repositories, not the store.

`DemoMetadataTable` and key conventions:

| Table | Key |
|---|---|
| `lease` | `"singleton"`; infrastructure-owned, not scheduler-owned |
| `jobs` | job UUID; `SyncJobRecord` exported from `lease.ts`; update counts/errors while preserving lease-owned fields |
| `revisitRoots` | `metadataKey(targetId, rootExternalId)` |
| `ancestorLookups` | `metadataKey(targetId, rootExternalId, missingExternalId)` |
| `analyses` | `metadataKey(postExternalId, analyzerVersion)` |
| `analysisCursors` | target ID |
| `analysisAttempts` | caller's stable attempt ID |

`metadataKey(...parts)` is exported; it JSON-encodes a tuple, avoiding delimiter
collisions. Canonical decimal IDs are validated in new metadata mutation paths
as well as the inherited ST04 paths. Analysis rows require an existing post,
valid hash, sentiment/validity combination and deduplicated themes.
`DemoAnalysisRow` is exactly **`EffectiveAnalysisDto & { postExternalId, textHash }`**,
not a second analysis/transport contract.

Enrollment/lookup primitives now create rows in these maps rather than separate
sets. They seed only identity/open-work markers and preserve an existing row.
ST08/09/11/12 add their complete lifecycle/attempt/cursor fields in the **same**
fenced callback; ST05 does not implement their scheduling policies or pretend
the identity-only enrollment marker is a full `revisit_roots` lifecycle row.

`store.snapshot()` and `tx.repositories.snapshot()` return one immutable version:

- Existing `posts`, `links`, `edges`, `scopes`.
- `targets`.
- `storedPosts: { id, value: NormalizedPost, textHash }[]`; **`id` is the actual
  internal UUID**, not `externalId`. Use this mapping for `TargetPostDto.id`.
- `analyses: DemoAnalysisRow[]`.
- `checkpoints: [metadataKey(targetId, stream), StreamCheckpoint][]`.
- `metadata`: frozen `[key, row][]` entries for **all seven tables**, including
  jobs/coverage, lease, revisit, lookup and analysis metadata.

For Feed/Overview consistency, capture **one snapshot**, derive target, UUID map,
analysis rows and coverage from it, and pass that snapshot to all read models.
Do not combine separately sampled `store.posts`, job and analysis reads.

```ts
await lease.withLease(token, writeDeadline, async ({ repositories: tx }) => {
  const outcome = tx.commitPage(plan); // no nested store.commitPage(...)
  if (outcome === "stale") return outcome;
  const saved = tx.snapshot().storedPosts.find(p => p.value.externalId === rootId)!;
  tx.metadataSet("analysisCursors", targetId, {
    postedAt: saved.value.postedAt, externalId: rootId,
  });
  // Add lookup/revisit/analysis/job mutations here on this same draft.
  return outcome;
});
```

The generic metadata seam is internal storage, not full scheduler schema validation.
Consumers own their row shape and lifecycle checks; they must preserve lease/job
ownership fields. No metadata is stored in a loose side map outside the mutex.

## Budget API (`src/lib/sync/budget.ts`)

`new SyncBudget({ config, token, startedAt, startedMonotonicMs, clocks?,
dueRootCount, hasAnalysisBacklog, verifiedHostDeadline, signal?, verifyLease })`.
Snapshot due/backlog **before** analysis/discovery. Capture `startedMonotonicMs`
before `beginJob` (conservatively includes acquisition time), never after a retry.
For a newly returned begin token, recover persisted start as
`Date.parse(token.expiresAt) - config.maxRuntimeMs - config.leaseGraceMs`;
or obtain `SyncJobRecord.startedAt`. Host deadline is absolute and job-scoped.
`verifyLease` is `(token, deadline) => lease.checkLease(token, deadline)`.

| API | Use |
|---|---|
| `snapshot(token)` | Shared `JobBudgetSnapshot`, frozen lanes/counts/deadlines. |
| `reserveAnalysis()` | `AnalysisPermit | null`; only protected initial or post-collection slice; one active attempt. |
| Analysis permit | `deadline`, `deadlineMonotonicMs`, `signal`, `assertActive()`, `finish(succeeded)`; bounded cooperative compute outside storage transactions. |
| `initialAnalysisNotRunReason` | `"no_time" | null`; do not fabricate analysis progress when no bounded unit fits. |
| `finishInitialAnalysis(backlogRemaining)` | Protects 20% initial slice; allocates remaining collection time **after actual analysis duration**. |
| `finishDiscovery()` | Only after discovery legitimately finishes; transfers unused time/allowance forward to revisits, never backward. No initially due roots means tail analysis, not new-root revisits. |
| `finishCollection()` | Ends revisits and permits tail analysis within original work deadline. |
| `reserveRequest(token, lane, endpoint, now, hostDeadline)` | Shared `RequestPermitResult`; fresh permit per attempt/retry/lookup; rechecks after awaited lease admission. |
| `runRequest(permit, async context => result, signal?)` | Exactly one callback, with shared `RequestContext`; cancellable **total** deadline including lease admission and connection/body consumption/decoding. |
| `assertCanCommit(permit)` | Checks a normally completed response and full commit guard; returns absolute write deadline for `withLease`. |
| `assertResponseActive(permit)` | Recheck cancellation/time **inside** fenced callback just before return; does not reserve a second commit guard. |
| `cancel()` | Cancels pending attempts and rejects further work. |

With due roots, discovery receives `floor(remaining / 2)` time and attempts,
revisit receives the remainder. No exhausted lane can borrow reserved resources.
Request timeout is the minimum endpoint cap, lane/work time less commit guard,
and host deadline. Monotonic time prevents wall-clock rollback/retries from
extending work; advancing wall time can only tighten admission.
Unknown host deadline is permitted only for synthetic Demo; Live fails closed.
Budgets are not activity authorization.

```ts
const grant = await budget.reserveRequest(token, "discovery", "fetchPage", nowIso, hostDeadline);
if (grant.kind === "permitted") {
  const candidate = await budget.runRequest(grant.permit, ctx => adapter.fetchPage(request, ctx));
  // Validate/map successful candidate OUTSIDE the transaction.
  const writeDeadline = budget.assertCanCommit(grant.permit);
  const result = await lease.withLease(token, writeDeadline, async tx => {
    const outcome = await tx.repositories.commitPage(plan);
    budget.assertResponseActive(grant.permit);
    return outcome;
  });
}
```

Permits are in-memory capabilities; copying/reusing one is rejected. Reservation
burns allowance even if cancellation prevents emission: safe conservative
accounting, **not** an emitted-HTTP metric. Callers record actual outcomes, do not
refund/retry a permit. All analysis attempts consume elapsed phase time; successful
computations consume the success cap even if later persistence fails (conservative).
Call `finish(false)` on computation failure and `finish(true)` after a bounded
successful computation; persist only via a separate fenced transaction.
Timers cannot interrupt CPU-bound JavaScript: ST10's cooperative injected-deadline
checks remain required. An abort-ignoring callback may settle later, but its result
is discarded and cannot acquire a commit guard.

## T11 provenance and gates

`createDemoSyncConfig(overrides?)` returns a validated immutable **Demo-only**
snapshot; even an untyped `mode: "live"` override cannot change its mode.
`DEMO_T11_PROVENANCE` records:

- Per-analysis limit **20ms**, based on the **supplied** ST10 local synthetic
  1,000-run report: p99 < 1ms, maximum 3.1ms. Not rerun or claimed as host evidence.
- resolve-target / page / lookup caps **1000 / 2000 / 1000ms**, commit guard
  **100ms**: explicit **synthetic configuration**, not measured X/host limits.
- Other product defaults match Design §3.2. Fault-test budgets/timeouts are
  separately synthetic (e.g. 1s jobs, 20ms request timeouts; PG 1s lock,
  1.5s statement/idle, 2s whole-operation limits, tightened during fault tests).

Production transaction composition has no environment/credential lookup and no
silent Demo fallback. Live callers must separately supply approved T11/E4 values
and pass activity gates. E1/E2/E4/E5, P11 retention, Q2 independent evaluation,
Live acceptance and publication remain **unpassed/not authorized** by this task.
No real X traffic, real bodies, deployment, settings changes, new PR or main write.

## Verification

Final executed results after the PR19 review fixes (2026-11-07), from the assigned worktree:

```text
npm test
  tests 125; suites 0; pass 125; fail 0; cancelled 0; skipped 0; todo 0
  (24 ST05 tests; 101 inherited tests, including the ST04 review additions)
npm run test:postgres
  PostgreSQL 17.11
  tests 51; suites 0; pass 51; fail 0; cancelled 0; skipped 0; todo 0
  (16 production ST05 lease tests; 35 storage tests, including the new CPU-delay regression)
  ST04 PostgreSQL container and anonymous volume removed (both isolated suites)
npm run typecheck
  Types generated successfully; tsc --noEmit exit 0
git diff --check
  exit 0
```

`npm run build` was not rerun by ST05; no build result is claimed here.
Initial typecheck failed with `next: not found`; only then was `npm ci` used.
Development failures (metadata typing, a test SQL column name, and preserving
ST04's caught-SQL versus caught-domain error shapes) were fixed before this
complete passing run. Shared-contract and prior persistence tests were not weakened.

Tests use synthetic records only. Real PG tests reuse `src/lib/db/testing/postgres-cluster.mjs`
(UUID-owned isolated local PostgreSQL 17.11 container and database, explicit
connection, no `DATABASE_URL`, owned container/volume cleanup). They exercise
**production `PostgresLeaseStore`**, not `testing/lease-contract.mjs` as a substitute.
The inherited ST04 test-only protocol remains only as its own regression evidence.

Acceptance coverage: A25/A36/A37 competing begin, Busy/no orphan jobs, reclaim,
paused old owner, stale epoch/heartbeat/finish/checkpoint, non-running jobs;
A38/A49/A54 reserved time/attempt exhaustion, initial analysis, fresh retry/lookup
permits, host cutoff, wall rollback, total body deadline, external/global abort,
late-response rejection, atomic page/metadata rollback, caught errors, closed
handles, bounded pool/lock/SQL/callback waits, no transaction reentry, and finish
reserve. Full ST04 migration/name/canonical-ID regressions run after its merge.

Remaining boundaries: no ST08/11/12 integrated orchestration acceptance, host
performance claim, HTTP/client entitlement claim, or analysis-quality evaluation.
As with any database transaction, losing a COMMIT acknowledgement is an ambiguous
outcome; consumers must reload persistent checkpoint/job state rather than assert
an unacknowledged commit certainly did not happen. Timer cancellation does not
make arbitrary CPU work safe inside transactions.

## PR19 review follow-up

Input implementation SHA: `3a9e6e785f53fb12806fd62a4d54af79b5a0890c`.
Read the complete review `5812859762` and all three full comments:

| Comment | Fix and executed regression |
|---|---|
| `4502171253` (HIGH) | `inTransaction` compares `performance.now()` with the original/tightened `expires` immediately before COMMIT. Synchronous CPU work that starves the timer now rejects and rolls back. Unit tests cover both original and tightened limits; real PG stages a full page, tightens the deadline, blocks the timer phase, and asserts **no COMMIT was sent** plus an unchanged complete snapshot. |
| `4502171271` | The crash test attaches its error listener to a test-only raw checkout adapter, not the scoped client. It asserts complete page/checkpoint staging, a successful owned-backend `pg_terminate_backend(pid, 1000)`, expected PostgreSQL/connection failure (not TypeError), connection destruction, absent backend PID, full rollback and successful replay. |
| `4502171303` | `runRequest` installs its timeout/abort race **before** `verifyLease`. Admission uses the minimum permit/host deadline, also capped by the published ISO permit cutoff to prevent millisecond rounding from extending it. Timed-out or cancelled late admission never invokes HTTP or obtains a commit guard. Tests cover a nonsettling admission, external/global cancellation, late resolution, and a real singleton lock blocking a 20ms permit while finish remains possible. |

The original 121/121 and 49/49 command counts were genuine outputs, but the
original crash test was a **false-positive crash assertion**: an unrelated TypeError
could satisfy it. Those counts must not be used as evidence of actual backend
termination. The corrected test above now establishes that evidence.

Before the production fixes, all four new targeted unit tests failed (CPU overrun
and three admission interruption cases), and the real-PG CPU test detected an
overdue COMMIT being sent. After the fixes, the complete 125/125 and 51/51 suites
and typecheck passed. The narrowed error assertion was not weakened to accept
an arbitrary rejection.

This follow-up changes `db/repositories.ts`, `sync/budget.ts`, their unit/PG tests,
the test compiler export and this handoff only. Public signatures and shared DTOs
remain compatible with ST08/ST11 consumers based on the input SHA. No scheduler,
query/UI, migration or gate changed. The xhigh reason additionally covers
microtask-versus-timer interleavings and avoiding false-positive crash evidence;
the runtime setting remains unverifiable. Downstream must merge and revalidate
its integrated suites; local passing tests do not constitute external review approval.

## Suggested Draft PR body (parent creates the PR)

**Summary:** Implement ST05 production/Demo single-row leases, deadline/budget
infrastructure and atomic fenced Demo metadata/snapshot seam. Integrate accepted
ST04 review fixes. Preserve shared DTOs and expose real internal UUIDs.

**Validation:** `npm test` 125/125; `npm run test:postgres` 51/51 on isolated
PostgreSQL 17.11 (16 production lease tests + 35 storage regressions);
`npm run typecheck` and `git diff --check` pass. A25/A36/A37/A38/A49/A54 covered.

**Review focus:** same-client fences and deadline rollback; stale owner rejection;
protected analysis/revisit/finish budgets; abort/late-result handling; copy-on-write
metadata/UUID snapshot consistency and rejection of nested transactions.

**Limits/gates:** synthetic only, Demo T11 provenance is not host/Live evidence;
no collection/analyzer/UI implementation, no X/network authorization, no deploy/merge.
Request review without blocking downstream handoff on external review latency.
