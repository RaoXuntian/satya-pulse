# ST20: final synthetic Demo integration

## Input and changes

Input `11e069dbdeedca10f90237ffb9494471cbf65b6a` combines accepted ST17 plus the
non-external ST18/ST19 deliverables. Branch `copilot/st-20-demo-delivery` is the
final integration review unit against main. The user has not authorized a main
merge, Live execution, deployment or publication.

Changed paths:

- `tests/acceptance/commands.mjs`, package scripts: include quality-harness and
  evidence-gate tests in the same complete verification.
- `tests/acceptance/source-tree{,.test}.mjs`, `scripts/verify-demo.mjs`: fingerprint
  every nonignored input, including documentation/JSON/labeling guides. The
  previous documentation exclusion is unsafe once those files feed checks.
- `Plan.md`, `Design.md`: record only the explicit current ownership/synthetic
  implementation authorization override. Technical defaults, DAG, matrices,
  identity/storage/budget rules and external gates are unchanged.
- `docs/demo-runbook.md`, README and environment example: exact startup,
  scenarios, per-ST source/PR index, merge order, limitations and blocked gates.

No product collection, classifier, analyzer, query or authorization behavior
was weakened. No dependency, production migration or deployment was added.

## Executed targeted verification

`npm run test:acceptance`: **21/21**; includes two new fingerprint regressions
for JSON/Markdown mutations and deterministic added/deleted input detection.
`npm run test:quality`: **79/79**. `npm run test:evidence`: **4/4**.
`npm run typecheck`: passed.

`npm run check:evidence`: valid offline index, authorization false, Live and
publication blocked. Actual `quality:prepare -- --out .test-build/quality/delivery-run`
exited 0; `quality:evaluate -- --run .test-build/quality/delivery-run` exited
**2**, with persisted BLOCKED status and null metrics. These are harness checks,
not independent human quality or external evidence.

## Complete-run history

The first clean candidate `959d6c0cada5211df56fac195c6a3c96f8a7298b` ran
`npm run verify:demo`: typecheck/build, 373 unit, 21 integration, 79 quality,
4 evidence, 12 actual HTTP and 100 real PG tests passed. Inherited UI was
**59/60**, so the entire verification **failed** and the final 14-case matrix
was not run. Failure artifact:
`.test-build/acceptance/4800d902-08ce-42ae-a16d-381d3d9ee0ef/evidence.json`.

The remaining inherited success smoke depended on real 20ms analysis timing,
despite single-worker execution. The UI correctly displayed
`partial/deadline_exceeded`; the assertion required `succeeded`. The correction
belongs to the original ST17 acceptance branch and reuses its synthetic-clock
actual-API fixture. Production time limits and the strict success assertion
must remain unchanged, with deadline/partial cases still separately tested.
This failed record is retained, not relabeled or retried into acceptance.

### Clean integrated run

`npm run verify:demo` on clean
`14e049b0f2203f9c77776391dd27a268674b7d6a` passed **685/685** tests and
**63/63** executed obligations, with zero failed/skipped/cancelled/todo/flaky
cases. Typecheck and production build also passed.

| Executed stage | Passed |
|---|---:|
| Unit | 373 |
| Cross-module/registry/process/fingerprint | 22 |
| Quality harness (not human quality acceptance) | 79 |
| Offline evidence gates | 4 |
| Docker locality guards (fake CLI) | 12 |
| Actual HTTP | 12 |
| Actual isolated PostgreSQL | 100 |
| UI (65 mocked regressions, 4 actual-route cases) | 69 |
| Additional actual-API browser matrix | 14 |

Artifact:
`.test-build/acceptance/62f22a03-dbab-4167-92d5-4f24bbdf82d5/evidence.json`.
SHA256: `a936ae89ff57080ea4a79d6cd23d9e581458e59955a215ef65570038ac64760f`.
All-input source fingerprint:
`9d1b70d4fcf348c5af6a48f3e6af4bede47be0e1c86ceed5d9e79fe287ad50e6`.
Build ID: `PvNOnOb0MOMavDvAn57rI`; `dirty=false`.

The subsequent aggregate review 5814436959 found one additional failed-Docker-
creation cleanup path (4503312138). It was corrected on the original ST04
branch at `e2d97eaa39a421acf3ba01fb702955b11ad3bb62`, not dismissed because the
preceding run was green. Five new fake-CLI regressions reproduced the failure,
then all **17/17** safety tests passed; the owner also reran **34/34** real
PostgreSQL persistence tests and typecheck. The parent integrated that source
at `7ffe7cb`. A lost creation response now triggers inspection on the pinned
daemon, removal requires the generated ownership label, and cleanup failures
retain the original error.

The final required suite is **690 tests**: the above composition with **17**
Docker safety cases instead of 12. Actual final clean-head results, all 63
obligations, source/build hashes and artifact digest are published directly as
the machine-derived receipt on PR29 after execution. This avoids a
self-referential commit hash or an unverified documentation-only tail commit.
No new whole-PR review was requested merely to remove the already-addressed
summary; the precise finding receives its regression-backed disposition.

## Final aggregate review regressions

The complete review body and all three inline threads on PR29 were read; the
successful review workflow alone was not treated as approval.

| Thread | Original owner | Required regression |
|---|---|---|
| 4503195874 | ST04 | Effective Docker context resolved before daemon access; all commands pinned to validated local endpoint |
| 4503195924 | ST17 | Detached child with independent stdio remains owned after its launcher has already exited |
| 4503195960 | ST16, integrated by ST20 | Canonical Theme selector, all nine actual API values and explicit clearing; noncanonical input remains rejected |

The new `tests/ui/theme-route.spec.ts` uses the real built API and deterministic
runtime fixture, not response interception. Its first run failed as expected
because the old Theme field was a textbox, not the required canonical selector:

```sh
PLAYWRIGHT_BROWSERS_PATH="$PWD/.test-build/browsers" \
  npm run test:ui -- tests/ui/theme-route.spec.ts --workers=1
```

Result: **0/1**, missing accessible Theme combobox, retained in the session
`st20-theme-red.log`. The correction and final green results follow on the
original implementation branches and the final integrated head.

Docker locality fix source: `cb99245390a765f5312a46c0be0b672e701eaf65`
(original ST04 branch). Parent integration `d6f2e71` independently ran
`npm run test:postgres:safety`: **12/12 fake-CLI guard tests**, and
`npm run test:postgres`: **100/100 real PostgreSQL integration tests**.
The guard suite is a separate required verification stage, not inflated PG
integration evidence. Package merging retained every existing test command.

ST17 correction source: `8884a9db56b6b7b161196a7199bdcc501ba5a41a`.
Its owner ran a clean complete **579/579 + 63/63** verification; review
5814352576 requests the very full-run evidence subsequently supplied in replies
4503268540/4503268547. Parent integration `25f4b31` independently passed
**22/22** acceptance tests (including five process regressions and two input
fingerprint cases), typecheck, and **4/4** actual-route browser cases for
search boundaries, canonical themes and strict successful persisted sync.
The failed real-clock smoke is now deterministic; production timing, explicit
deadline/partial cases and the success assertion are unchanged.

The test-only supervisor requires Linux `/proc`, Python 3 (tested 3.12.3) and
standard-library `ctypes`/libc `prctl`. It establishes subreaper ownership before
launch, then retains/reaps detached descendants and waits for stdio closure
before reporting successful cleanup. Unverified cleanup retains the lock.
No new package, native compilation or production runtime dependency is added.

ST16 final Detail correction source:
`c7e665c5ca81baab3d9e48457fec321afe8d1cec`. The four findings from review
5814333949 were reproduced as four failing cases, then corrected in the original
branch: Feed/Detail navigation retains target and filters but excludes cursors;
relationship diagnostics respect stream/root; both matching reply/quote scopes
are displayed on one post card; established empty threads require both streams.
Owner checks: **65/65** mocked UI regressions, typecheck/build. Existing matrix
assertion names are unchanged. The integrated UI stage additionally includes
three inherited actual-route cases and the new theme case.

The documented development startup was also exercised without clock injection:
`npm run dev -- --port 3199`; Overview/Feed/Detail/Targets each returned **200**,
the real manual POST returned **succeeded**, and its job GET matched.
The owned server was stopped, its port confirmed closed, and generated route
types restored with `npm run typecheck`. This one local observation is not a
host-performance or latency guarantee.

## Gates and audit

Demo acceptance is distinct from Q2 quality, E1/E2 X capabilities/window, E4
host, P11/E5 content policy, Live acceptance and publication. Those external
activities remain blocked. Human labels, thresholds and retention periods were
not manufactured. E3 is not applicable, E6 not performed.

The runbook records the automatic non-main closure of #24/#25 and their later
same-branch corrections. Main is not changed. All task reviews were requested;
full returned bodies/folded findings/threads were read and corrections have
regressions. Code-review workflow success is not test CI or human approval.
