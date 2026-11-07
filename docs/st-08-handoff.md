# ST-08: stream recovery and atomic pages

## Provenance and acceptance

- Owner: Copilot only, no Cursor or subagents.
- Input: `copilot/demo-core`, `27d1d3331b1a2b6f5130a74bbfc553227add9d4e`.
- Read current Plan, Design §§7–12/18, frozen contracts and ST04/05/06/07 handoffs.
- Worktree: session `files/st08`; branch `copilot/st-08-page-recovery`.
- Implementation SHA: `08c916264637663a96d0b2348d1bc87a477d36f0`;
  Draft PR **#21**, base `copilot/demo-core`. Copilot review requested via the
  requested-reviewers API on 2026-11-07. No PR template was present.
- **Synthetic ST08 acceptance passed after prerequisite correction.** Merged
  ST05 `37e3132d59daf10631ac40102accf0f80e8d7262` without changing its public APIs;
  integrated tested revision `ba4fe9c948c50b70f58a9f2edc85787ac9d05b24`.
  Full corrected unit/PG suites and typecheck passed before starting ST09.
  The earlier crash-test false positive is explicitly superseded, not waived.
- Concurrency/crash reasoning required; no independently verifiable model/effort
  setting is exposed, so no claimed setting change.

## Paths

`src/lib/collection/{streams,page-commit}.ts`, their Demo/PG tests,
`src/lib/collection/testing/{compiled,fixtures}.mjs`, package test selectors and
this handoff. No shared DTO, adapter, lease, budget or repository primitive changed.

## Consumer interfaces

`streams.ts` exports:

- `maximumBoundary(a,b)`: same-kind boundaries, canonical decimal BigInt ordering.
- `openStreamWindow(previous,initial,now,overlapMs,manualRecovery?,windowId?)`:
  frozen lower bound; overlap only at new time-window creation.
- `pageCheckpoint(previous,page,now)`: candidate/token or monotonic completion.
- `invalidTokenCheckpoint(previous,now)`: one automatic rescan; second
  invalidation retains the window and requires explicit later manual recovery.
- `new DemoStreamCollector({store,lease,budget,token,config,adapter,clocks?,
  verifiedHostDeadline})`.
- `.collect({targetId,stream,initialBoundary,lane,manualRecovery?})` returns
  `{checkpoint,reason,attempts}`. `attempts` counts adapter invocations in this
  call; caller assembles shared coverage/final job status in ST12.

Caller captures job clocks and initial due/backlog snapshot, completes
`budget.finishInitialAnalysis(...)`, then uses discovery. Only after discovery
legitimately finishes may it call `finishDiscovery()` and use revisit. Consumer
does not move budget phases or issue inline lookup HTTP. `initialBoundary` is
explicit; null is synthetic bootstrap, not authorized Live history. Reply streams
require the persisted real conversation ID. Quote streams require this target's
authored/mention link.

One job owner must serialize collection mutation planning. Per-instance concurrent
calls are rejected. Job metadata additionally persists conservative **admitted page
attempt counts** by `metadataKey(targetId,stream)` and manual-recovery use, so a
recreated collector or rescan cannot reset the cap. A pre-send interruption may
consume a slot without emitting; retries consume both a fresh global permit and
a stream slot. Default maximum is five. The scheduler may not overwrite these
`jobs.collectionStreams` fields while updating other job metadata.

Each 5xx page has at most one immediate fresh-permit retry; 401/403/429 and other
failures are not retried. Failed pages preserve completed/token/candidate state.
Cap exhaustion persists truncated, never completed empty. Budget/deadline/lease
failure never fabricates a commit. Responses must pass `assertCanCommit`, fenced
write and in-transaction `assertResponseActive`; no network under a lock.

`page-commit.ts` exports:

- `buildPagePlan({target,stream,rootExternalId,page,snapshot,previous,next,limits})`
  returns the **shared** `PageMutationPlan`. `CollectionSnapshot` is a `Pick` of
  existing snapshot fields; target uses the shared `TargetIdentity` plus ID.
- `emptyPagePlan`, `checkpointExpectation`, `sameCheckpoint`, `knownEdges`.
- `commitDemoPage(tx,plan,previous,now)` and
  `commitPostgresPage(tx,plan,previous,now)` return committed/stale. **Call only
  inside production `lease.withLease`**, passing its actual transaction.
- `readPostgresCheckpoint(tx,targetId,stream)` uses that same client/row lock.
- `newLookup(identity,now)`, internal `AncestorLookupRow` and `RevisitRootRow`
  storage shapes (not alternate shared transport DTOs).

Both composition paths compare the complete semantic previous checkpoint,
including page token/candidate/pages, not just window/generation. PG's own
`updated_at` is excluded from that comparison. Complete enrollment and lookup
records are staged before repository `commitPage`, which writes checkpoint last.
Failure rolls every mutation back.

`revisitRoots[metadataKey(targetId,rootId)]` contains `targetId,rootExternalId,
status,enrolledAt,expiresAt,dueAt,emptyStreak,lastVisitAt,lastEngagementAt,
lastAttemptAt,lastAttemptSequence,gapWarning`. Sequence is a lossless decimal
string copied from the lease. First discovery/expired rediscovery creates an
active **fixed 14-day** membership, due immediately, streak zero; active
unexpired membership is preserved, never slid by replay. This supplies ST12's
membership input; selection/backoff/attempt allocation remain ST12.

`ancestorLookups[metadataKey(targetId,rootId,missingId)]` contains identity,
`state,createdAt,lastAttemptAt,attemptCount,lastErrorCode`. New work is open with
null last attempt/error and zero attempts. It is in the page transaction,
including discovery-only pending debt; not an in-memory follow-up queue.

Planner uses ST07 classification, target/root scopes and global edges. It filters
side branches/pure reposts before mutation; never deletes global content or another
scope. Pending removal is target/root/edge-specific. Existing sparse identity and
structural facts inform classification; ST04 remains authoritative for persisted
identity/body availability merges. No analysis calculation or retention policy.

## Verification

Initial executed baseline (before the final sparse-discovery regression):

```text
npm test                     215/215 (196 inherited + 19 ST08)
npm run test:postgres         54/54 (49 inherited + 5 ST08), PostgreSQL 17.11
npm run typecheck            pass
git diff --check             pass
```

After adding sparse validated-author discovery coverage, `npm run
test:collection` passed **20/20** and typecheck passed before the implementation
commit above. This does not substitute for the required post-ST05-merge run.

Final post-ST05-merge verification (2026-11-07):

```text
npm test                     223/223 (200 inherited + 23 ST08), no skips
npm run test:postgres         56/56 (51 corrected inherited + 5 ST08), no skips
npm run typecheck            pass
git diff --check             pass
```

The corrected real PG run asserts staged writes, owned backend termination,
expected connection failure (not TypeError), missing PID, rollback and replay;
it also asserts CPU-expired transactions send no COMMIT and request admission
cannot spend commit/finish reserve. All isolated containers/volumes were cleaned.
No ST08 review had returned at this bounded acceptance check; review was requested,
not claimed approved. Additional ST08 tests reject Live mode, stale same-window
Demo token plans and pure repost enrollment.

Initial missing `next` dependency failure was followed by
`npm ci --no-audit --no-fund --quiet`; lockfile/manifests dependencies unchanged.

Tests cover A03–10/35/37/38/39/40/41/50/51: exact opaque-token resume, BigInt,
once-only overlap, discarded old-pass candidates, terminal empties, durable caps,
bounded/manual generations, no forbidden retries, crash/replay, new/expired
membership, pending work, retained-only classification, timeout and old owner.
The ST06 scripted fixture adapter also runs through the Demo consumer.
Real PG tests use the existing UUID-isolated runner and **production**
`PostgresLeaseStore`, exercise rollback after the actual checkpoint write,
same-client visibility, stale same-window tokens/epochs and complete lifecycle
rows. Owned containers/volumes are removed. No external database configuration.

## Boundaries

This is a callable complete Demo page consumer plus production same-client PG
page-commit composition, **not an enabled full Live collection provider**.
No runtime/routes/UI wiring, ST12 orchestration, real X requests/tokens/bodies,
deployments, production migrations, settings changes, branch deletion or main
write. E1/E2/E4/E5/P11, retention, host timings and Live acceptance remain blocked.
Post-COMMIT acknowledgement loss remains ambiguous: reload persistent state.

## Returned review disposition

Read complete reviews **5812992400** and **5813074614**, all inline findings and
the folded "previously missed" DST finding. Review states were COMMENTED with
"Changes recommended", not approvals. Fixed on the original ST08 branch before
merging forward to ST09:

- `4502275044`: classify sparse quotes from the preserved ancestry entry; keep raw
  candidates for ST04 persistence. Regression updates body and restores missing scope.
- `4502334335`: acquire the identical endpoint-repair advisory lock before reading
  the checkpoint. Real PG interleaving observes repair-lock waiting while another
  transaction obtains the checkpoint lock, proving no inverted lock order.
- `4502334371`: reply and quote HTTP require this target's authored/mention root
  evidence, before opening a window. Planner also checks root evidence.
  Quote-only, reply-only and other-target roots emit zero HTTP and change no state.
- Folded DST item: use PostgreSQL `interval '336 hours'`, not calendar days;
  real `America/New_York` spring/fall transition tests both prove fixed elapsed TTL.

Executed after these fixes: collection **27/27**, real page PostgreSQL **8/8**
(owned container/volume removed), typecheck passed. The full corrected prerequisite
run above remains separately identified; ST09's final full run includes these new
regressions. Re-review requested; no unbounded wait or external approval claim.
