# ST-09: durable ancestors and unavailable-content lifecycle

## Input, sequencing and status

- Owner: Copilot only, no Cursor or subagents.
- Worktree: session `files/st08`; independent branch
  `copilot/st-09-ancestor-lifecycle`.
- Implementation SHA **`3894c646252430a2bb3012cee7c697dfbe1244cd`**;
  independent Draft PR **#23**, base `copilot/st-08-page-recovery`, Copilot
  review requested on 2026-11-07. Review-correction input is
  **`71e0fc933671284112830246611693f2b1fceabf`**. No PR/main merge is authorized.
- Initial input **`fe6e4f3f460baa00b67c6f9a5f5d54c5d3a29018`**: accepted ST08
  after ST05 correction `37e3132d59daf10631ac40102accf0f80e8d7262`.
  ST08 had passed 223 unit/56 real-PG tests and typecheck before this branch began.
- Subsequently read complete ST08 reviews **5812992400**, **5813074614**, all
  inline comments and the folded DST item. Paused ST09, fixed all four issues on
  the original ST08 branch, tested 27 collection/8 real-PG cases plus typecheck,
  pushed **`806e42405c4e2c1332143267a5b446664ab0d98c`**, then merged forward.
  ST09 merge input **`9b702ac485acdec892b8e2d48f852d525f9b1bbe`**.
- Latest complete ST08 review **5813192379**, reviewing `806e424`, reports
  **no open issues**, state **COMMENTED**, "Needs a closer look" because it cannot
  independently verify execution evidence from the snapshot. This is not APPROVED.
  Actual executed full integrated results are below; no indefinite review wait.
- No unrelated `demo-services` integration. Required `37e3132` is an ancestor.
- Read current Plan/Design, especially §§7–12/18, shared contracts and predecessor
  handoffs. Concurrency/crash reasoning was necessary; no unverifiable runtime
  model/effort-setting assertion.

## Changed paths and minimal storage extension

- `src/lib/collection/{ancestors,content-lifecycle}.ts`
- `src/lib/collection/ancestors{,.postgres}.test.mjs`
- `src/lib/collection/page-commit.ts`: add same-transaction body-free audit for
  retained and lifecycle-only unavailable/deleted page observations; keep checkpoint
  last. Page and continuation enqueue share history-preserving lookup reopening.
- `src/lib/collection/testing/compiled.mjs`, package test selectors.
- `src/lib/db/repositories.ts`: expose existing edge/scope/reconciliation helpers
  as one minimal `applyRelationships` transaction primitive (29 added lines);
  no lease/budget/transaction-control refactor.
- `src/lib/store/metadata.ts`: add `contentEvents` to the same copy-on-write state.
- `src/lib/contracts/storage.ts`: optional `PageMutationPlan.lifecycleObservations`
  extension for the review correction, notified before implementation.
- `src/lib/store/demo.ts` and `src/lib/db/repositories.ts`: reject unconsumed
  lifecycle observations on raw page writes rather than silently ignoring them.
- `db/migrations/004_content_events.sql`: additive body-free first-observation audit.
- `src/lib/db/postgres.test.mjs`: include the new table in exact schema inventory,
  rollback snapshots and cleanup; additionally assert exact table names.
- This handoff. No parallel DTOs, analysis, queries, UI or scheduler implementation.

The need for the generic primitive/audit storage was reported before implementation.
Apply 001–004 in order for synthetic PG consumers. Only isolated test databases
were migrated; no production migration was performed.

## Complete consumer API

### Ancestors (`src/lib/collection/ancestors.ts`)

`new DemoAncestorCollector(options: DemoStreamOptions)` uses the **same existing**
ST08 options: `{store,lease,budget,token,config,adapter,clocks?,
verifiedHostDeadline}`. It refuses non-Demo mode.

`await collector.visit(targetId, rootExternalId)` returns internal orchestration
data `{reason, attempts, requestedIds, openCount}`:

- `reason=null` means no remaining open lookup; `unresolved` means this visit's
  attempted IDs still have debt; `ancestor_lookup_capped` means unseen open IDs
  remain beyond the distinct-ID cap; exhausted phase permits return `no_time`.
  Adapter/budget/lease errors are sanitized codes, never payloads.
- `attempts` counts actual adapter invocations in this call; requested IDs are
  those invocations' inputs. Missing/excluded responses are not fabricated posts.
- The caller completes initial analysis, legitimately finishes discovery and calls
  `budget.finishDiscovery()` before eligible revisit visits. This consumer only
  reserves **revisit** `lookupPosts` permits. It cannot issue inline discovery
  lookup or borrow reserved phases; no network occurs under a transaction lock.
- ST12 selects eligible active roots and enforces root-attempt scheduling/caps.
  This consumer does not expire memberships, re-enroll roots, or implement visits'
  backoff/fairness. ST12 must preserve `jobs.collectionStreams` and
  `jobs.ancestorVisits` while updating other job metadata.
- `jobs.ancestorVisits[metadataKey(targetId,rootId)]` persists conservatively
  admitted distinct IDs, capped at `min(20, config.maxLookupIdsPerRoot)` per
  root/job, including next hops. Batching or recreating a consumer does not reset
  it. Pre-send cancellation may consume an admission without HTTP. A later job
  may retry open debt. Each ID is attempted at most once in this job; no implicit
  retries/sleep. Every batch/next hop consumes a fresh global/phase permit.
- In-memory use is serial, as with ST08; ST12 must serialize the single owner's
  mutation planning. This is a callable consumer, not runtime/route wiring.

Atomic composition helpers (call **inside** production `withLease`, never on a
detached ownership check):

```ts
applyDemoLookupContinuation(
  tx, targetId, rootExternalId, requestedIds, normalizedPosts, now, limits
): "continued" | "unresolved" | "stale"

applyPostgresLookupContinuation(
  tx, targetId, rootExternalId, requestedIds, normalizedPosts, now, limits
): Promise<"continued" | "unresolved" | "stale">

stampDemoLookupAttempt(tx, targetId, rootExternalId, ids, now): void
stampPostgresLookupAttempt(tx, targetId, rootExternalId, ids, now): Promise<void>
orderOpenLookups(rows: readonly AncestorLookupRow[]): AncestorLookupRow[]
```

`limits` is a `Pick` of existing validated config (`maxReplyDepth`,
`parentSafetyHops`). Requests are distinct canonical decimal IDs, 1–20 per batch.
These helpers use existing `NormalizedPost`, scopes and shared `PageMutationPlan`
field types, not new public DTOs. `orderOpenLookups` sorts open work by null-first
last attempt, creation time, then **BigInt** ID, never lexicographic/Number IDs.
Attempt stamps update only still-open rows' time/count/error.

Continuation verifies still-open work under the fence. Unexpected/duplicate
returned IDs invalidate the batch; no candidate content is written. Missing IDs
remain open with `invalid_payload`; a valid subset may commit while absent IDs
remain open. Responses are first upserted through ST04, then **persisted** ancestry
is reclassified through ST07. Parent, repaired global endpoints, known edges,
target/root-specific scope updates/removals, next-hop work and current resolution
commit together. No checkpoint advances during lookup.

Unavailable/unknown/deleted parents with no known parent evidence remain open and
pending; verified references may prove ancestry without a body. Available terminal
parents can prove out-of-focal. Depth/cycle/safety behavior is ST07's, not a second
classifier. Proven side-branch removal touches only that pending attribution:
global content, independent mentions and other target/root scopes remain.

Call `budget.assertCanCommit(permit)` before fencing, and
`budget.assertResponseActive(permit)` inside the callback before return. The Demo
consumer does both. A stale/timeout/failed continuation returns without sending
the next hop. The successor can safely re-request still-open durable work.

The PG helper uses the supplied `tx.query` and `tx.repositories` **same client**.
It acquires the shared repair lock before lookup locks, reads only the bounded
parent closure of this root's source rows, and uses the existing relationship
helpers. It is an atomic composition seam, **not an enabled full PG/Live runner**;
PG caller scheduling/budget/whole-visit ID accounting are not claimed implemented.

### Content lifecycle (`src/lib/collection/content-lifecycle.ts`)

- `applyDemoContent(tx, posts, now): void`
- `applyPostgresContent(tx, posts, now): Promise<void>`
- `auditDemoContent(tx, posts, now): void`
- `auditPostgresContent(tx, posts, now): Promise<void>`
- `applyDemoLifecycleObservations(tx, observations, now): void`
- `applyPostgresLifecycleObservations(tx, observations, now): Promise<void>`
- Internal stored `ContentEvent`:
  `{postExternalId,availability:"unavailable"|"deleted",observedAt,jobId,leaseEpoch}`.

`apply*` delegates body/hash/availability merging to **existing ST04** upsert/
resolve methods; it does not duplicate retention/merge policy. Unavailable/deleted
observations clear body/hash and stale available/unknown payloads cannot resurrect
them. Audit is in the same fence/transaction and contains no body, raw response,
token or content hash. Page composition calls `audit*` before its existing final
repository commit; continuation calls `apply*`.

The shared `PageMutationPlan` now has one **optional, additive** field:

```ts
readonly lifecycleObservations?: readonly {
  readonly externalId: ExternalId;
  readonly availability: "unavailable" | "deleted";
}[];
```

`buildPagePlan` carries verified unavailable/deleted observations for already-stored
candidates excluded from the current focal plan in that separate body-free field.
`posts` remains retained content only. Existing `buildPagePlan`, `commitDemoPage`
and `commitPostgresPage` signatures and return types are unchanged. Consumers must
preserve the optional field when passing/serializing the shared plan.

Fenced page composition first checks the semantic checkpoint, then rechecks
observation IDs against stored content in the same transaction. It uses sparse
ST04 lifecycle updates to clear body/hash without adopting excluded candidate
references/identity, creating posts for unseen side branches, or introducing
target/root memberships. It audits only existing rows. Unknown/available signals
are not deletion evidence. Clearing/audit/relationships/checkpoint commit or roll
back together; stale plans change nothing and stale bodies cannot revive content.

The composition consumes this field before calling the raw repository. Calling
raw `DemoStore`/`DemoTransaction`/`PostgresTransaction.commitPage` with a **nonempty**
field throws `lifecycle_requires_fenced_page_commit`, preventing silent data loss
from older forwarding code. Use the existing fenced collection composition.
Invalid observation availability throws `invalid_lifecycle_observation`.
Plans omitting the new field retain their prior behavior.

Demo event key is `metadataKey(postExternalId,availability)` in `contentEvents`;
PG equivalent is `(post_external_id,availability)` in `content_events`, with
observed timestamp/job/epoch only. This records first observation per irreversible
status idempotently; repeated fetches do not grow an unbounded per-request audit.
It does **not** invent an audit/tombstone retention duration.

### Minimal generic storage primitive

`PostgresTransaction.applyRelationships(plan)` accepts exactly
`Pick<PageMutationPlan,"edges"|"scopes"|"pendingScopeRemovals">`, returns
`Promise<void>`, uses existing repair/external-ID locks, upsert helpers and authored
link reconciliation. Caught failures poison/roll back the transaction; handles
are revoked after closure. `PostgresRepositories` exposes its ordinary standalone
wrapper for offline composition, **not** for use inside a fenced callback.
Demo already had every needed primitive; no second mutex/side-map was added.

`page-commit.ts` additionally exports
`ensureDemoOpenLookup(tx, lookup, now): void` and
`ensurePostgresOpenLookup(tx, lookup, now): Promise<void>`, where `lookup` is the
existing `PageMutationPlan["ancestorLookups"][number]`. Both page-created work and
continuation next hops use them. Absent rows use `newLookup`; resolved rows become
open while preserving creation time, last-attempt time/count and last error;
already-open rows remain unchanged. Actual subsequent requests stamp/increment
attempt history as before. Reopening does not reset per-job distinct-ID/permit
accounting. PG takes the shared repair lock before this upsert.

## Executed evidence

Final commands from this worktree on 2026-11-07:

```text
npm test                     254/254, failed/cancelled/skipped 0
                             = 200 inherited + 27 ST08 + 27 ST09
npm run test:postgres         PostgreSQL 17.11, 72/72, failed/cancelled/skipped 0
                             = 35 ST04 + 16 production ST05 + 8 ST08 + 13 ST09
npm run typecheck            pass
git diff --check             pass
```

All isolated owned PG containers/anonymous volumes were removed. The existing
UUID-isolated runner uses explicit generated local connection configuration, not
ambient `DATABASE_URL`, and never attaches to a business database.

Initial development type/syntax errors were fixed before testing. First full PG
run was **65/66**, correctly rejecting the old 13-table expectation after adding
the 14th audit table. The inventory and complete rollback snapshots now include
the actual new table, with an additional exact-name assertion; the full run was
repeated **66/66**. No assertion was weakened or failure recast as success.
An additional real PG persistence regression recreates the consumer, reloads the
exact opaque token, persists first/second invalidations, manual generation reset,
frozen lower bound and terminal completion without leaking the old pass's BigInt
candidate. The generic-poisoning assertion now requires SQLSTATE **23514**, not
an arbitrary rejection. The whole PG suite was rerun again: **67/67**.
No new dependency/install was needed by ST09. The original delivery had no
returned ST09 review at its bounded check; the later returned review and executed
correction are recorded below. No waiting loop or auto-merge was started.

A17/A28/A52/A53/A59 evidence includes scope/target isolation, partial/mismatched
response handling, unavailable no-parent debt, verified unavailable ancestry,
body/hash/audit rollback and non-resurrection, unchanged derived analysis,
unobserved deletion honesty, 20 distinct IDs including chained next hops/batches,
durable caps, null-first/BigInt ordering, phase protection, stale epoch/timeouts
and no next hop after failed fencing. Real production lease transactions assert
staged parent/edge/scope/current-resolution/next-work before injected failure,
full rollback, replay, missing responses, body-free audits, stale epochs and
poisoned/closed relationship handles. Corrected ST05 real backend termination,
CPU deadline/no-COMMIT and admission-cancellation tests remain included.

## PR23 returned review correction

Read full **5813287980** (`COMMENTED`, reviewing `3894c646...`) and exact comments
**4502493102** / **4502493129**, including the complete review's folded sections.
Fixed on the same ST09 branch/PR; no new PR, unrelated integration or ST12 startup.

| Finding | Correction and actual evidence |
|---|---|
| Excluded stored unavailable/deleted post loses body clearing/audit | Add the optional shared lifecycle field above, separate from memberships. Demo and PG tests stage cleared body/hash, audit and terminal checkpoint, inject a named crash, verify the entire prior snapshot, then replay successfully. Both unavailable and deleted signals are tested; unrelated target/root scopes and links remain unchanged, unseen side-branch content stays absent, stale refetch cannot resurrect. Additional tests reject raw forwarding and invalid observations, reject stale plans, and recheck nonexistence under the fence. |
| Resolved next-hop lookup cannot retry | Shared collection enqueue helpers reopen only state and preserve full history. Tests seed an available terminal 125 with resolved history, observe it unavailable, then continue 150→125. Demo and PG assert atomic reopen/current resolution/parent/scope updates, whole rollback on a named crash, preserved history on replay and a real subsequent attempt resolving ancestry. New-page pending ancestry uses the same helpers and also reopens historical work. |

Before production changes, the three new selected Demo and three new real-PG
cases **all failed** on their actual state assertions: old body/hash/availability
remained present, or lookup state remained `resolved`. These were not arbitrary
rejections accepted as crash evidence. After fixing, both complete ancestor suites
passed **40/40** (27 Demo + 13 real PG). Final **full** commands passed **254/254**
unit and **72/72** PostgreSQL, plus typecheck and diff whitespace. Isolated
container/volume cleanup completed. Requested re-review does not imply approval
or require an unbounded wait.

## Limits and stop point

No background deletion detector: deletion never fetched again remains unknown.
Derived analyses are deliberately retained under the existing unspecified-policy
boundary; clearing display text does not establish compliance. Body/analysis/
tombstone/backup retention and deletion deadlines require P11/E5/ST19 before any
real-body storage. No invented retention horizon or automated deletion sweep.

No X request/token/real body, deployment, production migration, settings or main
write, branch deletion, quality evaluation or Live-capability claim. The only shared
contract change is the optional lifecycle field above; no parallel DTO or complete
Live provider/runtime was added. ST12 must wait for ST11 and
is **not started** by this task. Bounded review follow-up does not waive these gates.
