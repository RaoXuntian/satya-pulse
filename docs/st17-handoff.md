# ST-17: executed synthetic integration acceptance

## Input and scope

- Input **`70be565bc2d09f5dc5811bed27a9176058d734ab`**, including reviewed
  ST09/11/12/13/15/16, on frozen `copilot/demo-services`.
- Worktree `files/st17`; branch `copilot/st-17-synthetic-acceptance`.
  Draft PR targets `copilot/demo-services`, not main. No PR template exists.
  The parent owns forward integration; this task does not merge into the base.
- Copilot only, no nested agents. Requested `gpt-6-astra` / `xhigh` because
  crash/epoch interleavings, statistics and actual browser acceptance cross
  module boundaries. No independently verifiable model-setting switch is exposed.
- No production implementation, deadline, budget, identity rule, provider,
  launcher, migration, or shared DTO was changed. No inherited test was removed
  or weakened. No dependency was added.

## Delivered paths and interfaces

- `scripts/verify-demo.mjs`: `npm run verify:demo`, a sequential, fail-closed
  full pipeline with one production build and machine-readable execution evidence.
- `tests/acceptance/{matrix,registry,commands,node-reporter}.mjs`:
  **exactly A01–A63**, with required assertions, exact test files/names and command
  membership. The registry includes original strong unit/real-PG assertions and
  new cross-layer assertions. `verifyEvidence` requires each named assertion to
  have actually executed once and passed in the same source tree.
- `tests/acceptance/{compiled,harness}.mjs`, `integration.test.mjs`: ten additional
  cross-layer/gate cases through real runner, fences, queries and HTTP handlers.
  `registry.test.mjs`: five negative/positive validator regressions.
- `tests/acceptance/processes.mjs`, `processes.d.mts`, `process-fixture.cjs`,
  `processes.test.mjs`: shared owned-process shutdown and four real subprocess/
  HTTP regressions for the returned review findings.
- `tests/acceptance/browser/{fixtures.ts,matrix.spec.ts}`,
  `runtime-preload.cjs`, `playwright.acceptance.config.ts`: fourteen additional
  actual built-Next browser tests, without `page.route`/DTO response replacement.
- `package.json`: additive focused commands; `test:unit` extracts the unchanged
  373-test selector; `test:http:built` permits one build per complete pipeline.
  Existing `npm test` still runs all units, build and actual HTTP.
- `playwright.config.ts`: one worker, zero retries. Avoids compiler/browser
  contention against real 20ms T11 analysis budgets; limits remain unchanged.
- `README.md`: reproducible commands and evidence boundaries.

The trusted test-only preload constructs the actual `createDemoApplication`,
fixture X adapter and `DemoSyncRunner`, using the existing global-symbol provider
and constructor scenario allowlist. It injects a frozen synthetic clock for
success cases, delayed actual reads for loading, and explicit read/deadline
faults. This is **not host measurement** or an HTTP scenario/budget override.
Product handlers, serialization, queries, browser UI and loopback launcher remain
authoritative. The deadline case must fail, not become accepted partial/success.

## New cross-layer assertions

`integration.test.mjs` verifies:

1. Page-two 429 preserves old completion and exact opaque token/lower bound;
   next runner resumes older data, BigInt completion and distinct HTTP counts.
2. Token reset discards incomplete high water; numeric 100 exceeds 99; time
   overlap remains frozen across failure, resume and invalidation.
3. Injected interruption occurs **after** staged post/edge/scope/lookup/checkpoint
   writes; all roll back, then replay/ancestor continuation reaches detail once.
4. Held old-owner response cannot publish after reclamation; HTTP returns 409
   while active and the old job remains interrupted without changing successor.
5. Discovery cannot spend reserved revisit permits; twenty lookup IDs leave
   explicit debt, and a fresh runner resolves remaining durable work.
6. First-row analysis failure rotates; successful analysis is committed before
   first HTTP; unchanged missing body remains debt until successful retry.
7. Unknown→other and unknown→target, each with mention/reply/quote relations,
   update Feed/Overview/detail consistently without reanalysis; sparse repeated
   refetch preserves identity, hash, internal UUID and deduplicated relations.
8. Excluded stored side-branch unavailable observation clears body/audit without
   focal membership or deleting other-root scope; stale body cannot resurrect.
9. Actual fixture X adapter runs with global `fetch` forbidden. The 200-analysis
   cap, bounded keyset pages, distinct C/U, UTC/undated/category/theme formulas
   remain consistent through HTTP.
10. Synthetic evidence cannot satisfy quality, Live acceptance or publication.

Browser tests exercise all four pages, reproducible loading masks, actual read
errors and Live-empty failures, genuine completed-empty versus not-run, unknown
author, missing-parent resolution, depth cap, unavailable before/after, manual
sync and persisted GET without restart, permission partial, five-page truncation/
resume, both identity enrichment outcomes, bounded Feed and Detail backlog pages
(20 rows, disjoint next-page IDs) and an explicit deadline failure. Mode banners
and `usedSampleData` are asserted, not inferred.

## Executed full pipeline

**Final corrected run: 2026-11-07 17:45:10.098Z–17:48:13.068Z**:

| Required command | Actual result |
|---|---:|
| `npm run typecheck` | passed |
| `npm run test:unit` | **373/373** |
| `npm run test:acceptance` | **19/19** (10 integration + 5 registry + 4 review regressions) |
| `npm run build` | passed, Next.js 16.4.5 |
| `npm run test:http:built` | **12/12**, actual HTTP, including nested cases |
| `npm run test:postgres` | **100/100**, real PostgreSQL 17.11 |
| `npm run test:ui -- --workers=1` | **60/60** (57 mocked regressions + 3 actual UI) |
| `npm run test:ui:acceptance -- --workers=1` | **14/14**, actual product APIs |
| Executed registry join | **63/63 passed**, no unresolved/omitted IDs |

**578 tests passed**, zero failed/cancelled/skipped/todo/flaky; no retries.
This is an actual full 60-test inherited browser run, not the earlier 58-test
baseline plus focused search tests. `git diff --check` also passed.

Real PG ran the unchanged UUID-isolated local Docker harness with no ambient
`DATABASE_URL`. Constraints, rollback, idempotency, concurrent begin, fencing,
actual backend termination and actual worker SIGKILL all executed. The ST11
worker-ready handshake, deliberate 2.1s wait, fresh 2s operation deadline,
acknowledged cursor COMMIT, retained debt and successor recovery remain intact.
All **six** owned containers/volumes recorded cleanup. HTTP/browser fixtures
await termination of their own servers; no wildcard process/container cleanup.

### Machine evidence and revision binding

- Artifact: `.test-build/acceptance/f1a069c6-464d-4cbc-a4f1-d630dccd1ab3/evidence.json`
- Artifact SHA-256:
  `6b3603cfbcec6a956c18f8963e87db54cc8ac92312f28f683abaab3d6568d64c`
- Executable source-tree SHA-256:
  `8ecd11ffa2cbcfaba16fac563c87914f5ebb24e22248721a2356cf40ed1cde78`
- Whole-tree hash at execution:
  `4ac29221eca1ad0a0c3ac0218f9977e791ca3ef6ad9cc9077940b85895def582`
- Build ID: `qgIcX9ar1Jn6DNYKNTh-4`.
- Execution HEAD was `2fe7a148aa7a5d62d848da8ff97787e76393e902` with the
  reviewed fixes and strengthened pagination present: **dirty=true**, recorded
  honestly. The subsequent evidence-index update changes Markdown, not the tested
  executable source tree. Delivery verifies the committed source matches this hash.

Source hashing includes sorted nonignored tracked/untracked paths and bytes,
excluding Markdown and `docs/`; machine evidence records both this definition
and the whole-tree hash. Every stage must retain the same source hash and fresh
build ID, rechecked before and after each stage, including the final one.
Owned POSIX process groups are stopped gracefully, force-stopped if necessary,
and awaited before ownership/lock release. Unverified shutdown retains the lock.
`latest.json` points to the latest attempt including failed attempts.
JSONL/Playwright reports retain exact executed names/counts; logs are ignored,
not inflated committed evidence. A registry-only pass is explicitly insufficient.

## Development failures and boundaries

Initial typecheck failed for missing `next`; only then restored locked packages.
Initial browser execution failed for absent Chromium; only then installed it in
this worktree's `.test-build/browsers`, using repository-local scratch storage.
Early new-test failures exposed harness assumptions: nested edge projection,
unsupported pending filter, and backlog including non-C rows. Assertions were
corrected to actual contracts, not invented counts. Browser strict locator
ambiguity was scoped to the real sync region.

Two earlier complete runs passed 574 tests before the four review regressions.
The first corrected full run (`6a07b339-d224-49fa-af32-8e0e59b6b5f3`) correctly
failed with 13/14 new browser cases: the Feed pagination assertion sampled the
old 20-row page before React navigation completed. It now awaits the changed
first observation before asserting all 20 IDs are disjoint; no retry or weakened
assertion was added. Three explicit focused repetitions passed, then the entire
corrected 578-test pipeline above passed. Failed artifacts remain distinguishable.

The new in-memory fault test proves transaction interruption/replay, **not**
process durability. Actual process/backend crash durability is the executed
PostgreSQL evidence. Demo restarts reset memory; no full PG/Live HTTP provider is
claimed. Deletions never observed remain unknown. Synthetic T11 timing and
analyzer trap assertions are not host or independent quality evidence.

E1/E2/E4/E5, P11 retention, independent human quality evaluation, Live acceptance,
and publication remain unpassed/not authorized. No real X request/token/body,
production DB/migration, deployment, settings/branch deletion, main push or merge.
No CI run is claimed; delivery supplies the reproducible local integration check.

## Review

Draft PR **#26** targets the frozen base. Copilot review **5814034346** returned
`COMMENTED` / “Changes recommended”; its complete body, both folded sections and
all three inline findings were read. All findings were valid harness issues,
fixed on the same branch without production changes:

| Comment | Fix | Exact regression in `tests/acceptance/processes.test.mjs` |
|---|---|---|
| 4503032635 | Recheck source/build identity after every stage and before final acceptance | `ST17 review: final stage rejects build identity changed during successful execution` |
| 4503032645 | Own nested stage process groups; await bounded shutdown before releasing ownership/lock | `ST17 review: stage shutdown owns nested server groups and waits before identity check or lock release` |
| 4503032663 | Stop the actual server tree, even after launcher exit, and await closed stdio | `ST17 review: exited launcher cannot hide a live SIGTERM-ignoring descendant or inherited stdio` |

`ST17 review: graceful group termination permits cleanup hooks without force killing`
also verifies graceful cleanup rather than unconditional force termination.
These four real-process regressions passed in the full pipeline. No review
approval or subsequent rereview is claimed; delivery does not wait indefinitely
for another review.
