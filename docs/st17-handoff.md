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
  or weakened. No npm dependency was added. The latest process-ownership
  follow-up requires Linux and existing Python 3 standard-library support.

## Final integration follow-up: deterministic UI and orphan ownership

The parent reported an honest `partial` / `deadline_exceeded` in the inherited
manual-sync smoke on candidate `959d6c0`, with correct 9/3/1 counts. Its failed
artifact is `.test-build/acceptance/4800d902-08ce-42ae-a16d-381d3d9ee0ef` in the
parent worktree; it was not copied or reclassified as passed here.

`tests/ui/http.spec.ts` now starts the inherited manual-sync success case with
the existing `tests/acceptance/browser/fixtures.ts` / `runtime-preload.cjs`.
Its actual four pages, application, adapter, HTTP and persisted-job GET remain
authoritative, without intercepts. Strict UI/API `succeeded` assertions remain;
both sync responses additionally assert mode, `usedSampleData`, and the same
persisted job ID. Only this inherited success case gains the frozen test clock;
the two 200-character search cases retain the ordinary built server. The 57
mocked regressions and explicit deadline/partial matrix cases are unchanged.
This proves synthetic integration, **not host performance**.

The full text of aggregate review comment **4503195924** was also read. A
shutdown-time process scan cannot retain a detached orphan with independent
stdio. `process-supervisor.py` now establishes Linux `PR_SET_CHILD_SUBREAPER`
**before launching any command**, retaining kernel ownership across launcher
exit, reparenting and `setsid`. The supervisor stays alive until owned descendants
are gracefully stopped or force-stopped and reaped. It inspects only its own
descendant IDs (including children of non-main threads), never process names or
ambient groups. Controller-channel loss also initiates cleanup. Startup/cleanup
failures remain fail-closed. Python 3.12.3 was already available; no installation
or production change was made.

Exact new regression in `tests/acceptance/processes.test.mjs`:
`ST17 review: detached independent-stdio server remains owned after its launcher has exited`.
It awaits actual launcher exit, verifies the detached HTTP leaf remains
responsive with no inherited stdio, then proves force cleanup and idempotent
awaited shutdown. All four prior process regressions remain intact.

### Executed follow-up validation

On the final follow-up executable tree:

| Command | Actual result |
|---|---:|
| `npm run typecheck` | passed |
| `npm run test:acceptance` | **20/20**, including all **5/5** real-process regressions |
| `npm run test:ui -- tests/ui/http.spec.ts --workers=1 --reporter=list,json` | **3/3** |
| `npm run test:ui -- --workers=1 --reporter=list,json` | **60/60** |
| `npm run test:ui:acceptance -- --workers=1 --reporter=list,json` | **14/14** |
| `git diff --check` | passed |

Final browser runs: **2026-11-07 18:31:43Z–18:33:40Z**; zero failures, skips,
flaky results or retries. Shared-port runs used
`flock /root/.copilot/session-state/7fdca0d8a5f74646b2f77d6b9ac2d6b0/files/ui-ports.lock`.
The matrix uses independent dynamic ports. An earlier explicit three-repeat
focused run also passed **9/9**, before the orphan-supervisor follow-up.

Machine reports are under ignored `.test-build/st17-ui-clock-followup/`:

- `focused-final.json`: SHA-256 `8283c6dfca7145e09e2f6aa2ef134bccb9791ed63d65e08a54c8a297af6cf240`
- `ui.json`: SHA-256 `6b61310ff5176bd4f5b2978ac5031efd7b7863e2b26923a032d60c64c0a55411`
- `browser.json`: SHA-256 `beaa761cd88fc16d6f865a233337c8ca67d88205d9a37e788ec58e5d546af120`
- Executable source hash: `f59de852ed636a6e49567e30ea04ade9c3f5f74b3dfe0eaa12a0af468e4d8e2b`
- Reused unchanged production build: `qgIcX9ar1Jn6DNYKNTh-4`.

An additional complete-verifier attempt failed, and is **not** claimed green:
`.test-build/acceptance/7d340392-832c-4314-b0fb-520333b98845/evidence.json`.
Typecheck passed; units were **372/373**. The unchanged ST11 test
`default per-job cap is 200 successful computations across initial/tail; failures do not spend it`
observed `167 !== 200`. Its isolated unchanged rerun passed **1/1**. No ST11
assertion or budget was changed. A subsequent browser bootstrap failure exposed
Playwright's CommonJS transform of `import.meta`; the supervisor path now uses
the required worktree cwd, and the final full browser runs above passed.
That failed attempt remains failed. The subsequent clean committed ST17-only
pipeline below passed; the parent still owns the expanded ST18/ST19/ST20
aggregate rerun. When integrating the one new process regression, preserve
the parent's additional integration tests/minimum instead of replacing their
selector with this branch's ST17-only minimum of 20. No
`tests/ui/theme-route.spec.ts` or other owner worktree was edited.

### Subsequent clean committed full ST17 pipeline

Ran `flock /root/.copilot/session-state/7fdca0d8a5f74646b2f77d6b9ac2d6b0/files/ui-ports.lock npm run verify:demo`
on clean head **`99260dc0df0fe03e4f0f3607edc60726a8113e1c`**, **dirty=false**,
**2026-11-07 18:36:17.195Z–18:39:58.716Z**:

| Stage | Actual result |
|---|---:|
| Typecheck / fresh production build | both passed |
| Unit | **373/373** |
| Integration / registry / processes | **20/20**, including all **5/5** process regressions |
| Actual HTTP | **12/12** |
| Real PostgreSQL | **100/100** |
| Inherited UI | **60/60** |
| Actual-API browser matrix | **14/14** |
| Executed obligations | **63/63** |

**579/579 tests**, zero failures/cancelled/skipped/todo/flaky; no retries.
Real backend termination and worker SIGKILL ran; all six owned PG
containers/volumes recorded cleanup. The verification lock was removed only
after awaited process cleanup. This independently covers the new supervisor
around every verifier stage, not just direct fixture use.

- Evidence: `.test-build/acceptance/7ff6f4f1-080c-41e3-a235-53213e912b7f/evidence.json`
- Artifact SHA-256: `baf920f21b0cd1cbeb615fdd9d463a1159307274400571b91eef74616f5ea266`
- Source SHA-256: `f59de852ed636a6e49567e30ea04ade9c3f5f74b3dfe0eaa12a0af468e4d8e2b`
- Whole-tree SHA-256: `12466c85ce1b569beedc1c1d7d0846341b24d251758497bd80035c9852a7daec`
- Fresh build ID: `YHfLkO2HUVEZfUi0-3xKX`.

The final evidence-index update changes only Markdown, not that verified
executable tree. This is synthetic acceptance, not independent quality, host,
Live, publication or CI acceptance.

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
  `processes.test.mjs`: shared owned-process shutdown and five real subprocess/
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

## Earlier executed full pipeline (before the final integration follow-up)

**Review-fix tree later committed as `ef7139f`: 2026-11-07 17:45:10.098Z–17:48:13.068Z**:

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
These four real-process regressions passed in the earlier full pipeline. That
delivery did not claim approval or a subsequent rereview.

### Follow-up review disposition

Fresh Copilot review was requested on original PR26 at **18:35:13Z**, started
at **18:35:38Z**, and returned as **5814352576**, `COMMENTED`, at **18:40:31Z**
on `99260dc0df0fe03e4f0f3607edc60726a8113e1c`. Its full body, both folded
sections and linked inline findings were read. It said **“Needs a closer look”**:
the committed handoff available to review lacked a successful complete verifier
run of the new Linux subreaper through real Next/PostgreSQL. It carried forward
**4503032645** and **4503032663**, marked **4503032635** resolved, and added
**no new inline comments**.

The clean committed **579/579 + 63/63** run above supplies precisely that
missing evidence on the reviewed executable tree, including real PG crashes,
all 74 browser cases and all five process regressions. The initial focused-only
handoff is superseded by this committed full-run index; both carried-forward
threads receive the exact source/artifact binding. No approval or additional
review is claimed, and no repeated-review wait is needed. The parent owns the
separate aggregate thread **4503195924** and final expanded integration.
