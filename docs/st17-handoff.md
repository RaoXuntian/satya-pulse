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
resume, both identity enrichment outcomes, bounded backlog pages and an explicit
deadline failure. Mode banners and `usedSampleData` are asserted, not inferred.

## Executed full pipeline

**2026-11-07 17:21:42.936Z–17:24:40.267Z**:

| Required command | Actual result |
|---|---:|
| `npm run typecheck` | passed |
| `npm run test:unit` | **373/373** |
| `npm run test:acceptance` | **15/15** (10 integration + 5 registry) |
| `npm run build` | passed, Next.js 16.4.5 |
| `npm run test:http:built` | **12/12**, actual HTTP, including nested cases |
| `npm run test:postgres` | **100/100**, real PostgreSQL 17.11 |
| `npm run test:ui -- --workers=1` | **60/60** (57 mocked regressions + 3 actual UI) |
| `npm run test:ui:acceptance -- --workers=1` | **14/14**, actual product APIs |
| Executed registry join | **63/63 passed**, no unresolved/omitted IDs |

**574 tests passed**, zero failed/cancelled/skipped/todo/flaky; no retries.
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

- Artifact: `.test-build/acceptance/f5c14cdb-d1ec-4174-9dcb-548609808915/evidence.json`
- Artifact SHA-256:
  `86d2f26276ba9dd2ed52165f9572a76e42bb08fa4e796be64d48119d13fdf8c8`
- Executable source-tree SHA-256:
  `1b12af4f9d0243f6f31ea084e72e977081b9aa2bd36bfaed58fdb199fc1d09ab`
- Whole-tree hash at execution:
  `da1258807d781339cfd0b8178bb961b6c8940d5c023e02b943d4bc45812ae3b0`
- Build ID: `6QwLX6Mcm5vPl195vb1KV`.
- Execution HEAD was the input SHA with ST17 changes present: **dirty=true**,
  recorded honestly. The subsequent committed evidence index changes Markdown,
  not the tested executable source tree.

Source hashing includes sorted nonignored tracked/untracked paths and bytes,
excluding Markdown and `docs/`; machine evidence records both this definition
and the whole-tree hash. Every stage must retain the same source hash and fresh
build ID. `latest.json` points to the latest attempt including failed attempts.
JSONL/Playwright reports retain exact executed names/counts; logs are ignored,
not inflated committed evidence. A registry-only pass is explicitly insufficient.

## Development failures and boundaries

Initial typecheck failed for missing `next`; only then restored locked packages.
Initial browser execution failed for absent Chromium; only then installed it in
this worktree's `.test-build/browsers`, using repository-local scratch storage.
Early new-test failures exposed harness assumptions: nested edge projection,
unsupported pending filter, and backlog including non-C rows. Assertions were
corrected to actual contracts, not invented counts. Browser strict locator
ambiguity was scoped to the real sync region. All final checks above passed.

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

Draft PR creation, requested Copilot review and bounded returned-review
disposition are recorded here after delivery. No approval is implied by tests.
