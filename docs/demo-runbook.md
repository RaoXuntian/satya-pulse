# Synthetic Demo delivery and acceptance runbook

**Scope: local synthetic Demo. Live is not approved. Nothing is published.**

The owner's 2026-11-10 instruction authorizes the integrated Demo's merge into
`main` and deletion of the remaining branches. The final integration uses PR #29
and preserves its task ancestry, including the English/Chinese dashboard toggle.
Record the exact checkout commit with `git rev-parse HEAD`; machine acceptance
records the tested source/build identity. Use `main` after integration, not the
retired task branches. Live access and publication are still not authorized.
The original source input to ST20 was `11e069dbdeedca10f90237ffb9494471cbf65b6a`.

## Start and operate

Recorded verification uses Linux, Node **26.12.1**, Python **3.12.3**, npm, local
Docker and Chromium. The application declares Node >=20.9, but other versions are not the
recorded complete-run evidence. No database or X credential is needed to run
the Demo.

```sh
git fetch origin
git switch main
git pull --ff-only
npm ci
npm run dev
# Open http://127.0.0.1:3000
```

For the same built-server path used by acceptance:

```sh
npm run build
npm start
# Open http://127.0.0.1:3000
```

Use only the repository launcher, which binds **127.0.0.1**. Do not expose a
forwarded/preview port, add a proxy, or set the isolation attestation manually.
POST Origin must exactly match the browser/server address. A direct `next`
launch has no trusted attestation and product routes fail closed.

Open Overview, Feed, Post Detail `/posts/100`, and Targets. Click **Sync now**,
then **Check job status**. Only the POST collects/analyzes synthetic data;
page loads and job GETs do not restart a sync. Initial GETs perform only the
controlled offline seed initialization.

Before the standard first sync, Overview shows 6 confirmed feedback posts,
2 target-authored posts and 1 unknown author. The successful standard sync
resolves ancestry and adds fixture discoveries; counts become 9, 3 and 1.
These are deterministic fixture observations, not platform measurements.
Unknown identity is never treated as another user or an unscored-feedback
bucket. Heuristic sentiment is text emotion, not stance or public opinion.

Stop with Ctrl-C. Restart resets **all in-memory Demo state**, jobs, identities,
cursor progress and observations to the seed. Different server processes do not
share a Demo store. PostgreSQL durability is tested separately; no complete
Live/PG HTTP provider is enabled.

### Scripted read and manual sync

Target UUID: `11111111-1111-4111-8111-111111111111`.
Its synthetic external ID `"1"` is not the real account ID.

```sh
curl 'http://127.0.0.1:3000/api/overview?mode=demo&targetId=11111111-1111-4111-8111-111111111111'
curl 'http://127.0.0.1:3000/api/posts?mode=demo&targetId=11111111-1111-4111-8111-111111111111&filter=unknown_identity'
curl 'http://127.0.0.1:3000/api/posts/100?mode=demo&targetId=11111111-1111-4111-8111-111111111111'
curl -X POST 'http://127.0.0.1:3000/api/sync' \
  -H 'Origin: http://127.0.0.1:3000' -H 'Content-Type: application/json' \
  --data '{"mode":"demo","targetId":"11111111-1111-4111-8111-111111111111"}'
# Use returned data.jobId in:
# GET /api/sync/<jobId>?mode=demo&targetId=11111111-1111-4111-8111-111111111111
```

Dates accept strict UTC days; `through` includes the end of that UTC day.
Search is capped at 200 characters, Feed/Detail pages at 20. Cursor bindings
include mode, target, filters and detail root. Missing/invalid data is an
explicit error, never a successful empty chart or Demo fallback.

## Reproducible synthetic scenarios

Stop the server before switching trusted startup configuration:

```sh
SATYA_PULSE_DEMO_SCENARIO=partial npm run dev
```

| Scenario | What to operate and observe |
|---|---|
| `standard` | Four pages, manual sync, persisted status, deduplicated counts and current analyses |
| `unknown-identity` | Feed's unknown filter shows post `160` once; it is excluded from C/sentiment/themes |
| `identity-other` | Sync enriches `160` to confirmed other; Feed/Overview/Detail change consistently |
| `identity-target` | Sync enriches `160` to target, never admitting it as feedback |
| `missing-parent` | Detail `100` starts with `180 -> 179` pending; sync supplies `179 -> 100` |
| `depth` | Detail retains `113` at depth 4 as beyond-depth, outside confirmed reply feedback |
| `unavailable` | Sync observes `150` unavailable and clears its body; `170` is already withheld |
| `partial` | Fixture mentions 403 produces explicit partial status/reason; permitted work is not fabricated as complete |
| `pagination` | One-item fixture pages hit the five-page cap; a later manual sync resumes the stored token |
| `empty` | Completed empty interactions are distinct from not-run, unknown or pending; filter to feedback |
| `backlog` | More than 200 analyzable fixture rows leave visible analysis debt and bounded next pages |

Unknown/missing/depth are named views over the rich seed, not claims that other
dimensions disappear. Configuration is server-owned; HTTP cannot override
scenarios, budgets, credentials, upstream URLs or store identity.

Loading, explicit read-error and deadline states are reproducible through the
actual-API browser harness below. Its fault controls are test-process preloads,
not public endpoints or magic headers. Success tests use an injected synthetic
clock; they do not prove host latency. Real local timing may legitimately yield
`partial`/deadline debt under contention. Do not increase limits, hide errors or
rename partial as success to make a demonstration look complete.

## Complete repeatable verification

```sh
python3 --version  # verification supervisor; not needed to run the Demo
mkdir -p .test-build/tmp
export TMPDIR="$PWD/.test-build/tmp"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.test-build/browsers"
npx playwright install chromium  # only if Chromium is missing
npm run verify:demo
```

The single runner now includes typecheck, unit, cross-module/process/registry,
quality-harness, offline-evidence and Docker-locality guard tests; one production build; actual HTTP;
real PostgreSQL; inherited UI regressions and actual-route search/theme/sync;
and 14 additional actual-API browser cases. It requires the complete executed
A01-A63 join, not just a static list.
No skip, retry, flaky success or reduced suite is accepted.

The final runner fingerprints **all nonignored inputs**, including the Markdown
labeling guide and JSON policy/evidence. It rechecks source and build identity
after every stage, including the last. Do not edit the checkout or rebuild it
during verification. Failed runs remain failures and retain distinct evidence.
An interrupted run retaining its lock requires inspecting its recorded owned
processes and stopping only those specific processes before removing that lock.
Verification requires Linux `/proc` and `python3` with standard-library
`ctypes`/libc `prctl`; no pip packages or native compilation are needed. Its
test-only supervisor registers `PR_SET_CHILD_SUBREAPER` before launching work,
retains detached orphans after a launcher exits, then waits for termination,
reaping and stdio closure. Failure to verify cleanup keeps the lock held.

Machine evidence: `.test-build/acceptance/latest.json` points to the exact
`evidence.json`, with head SHA, dirty flag, source hash, build ID, commands,
counts, named assertions and 63 dispositions. Logs/artifacts are ignored.
The final execution record is [ST20 handoff](st20-handoff.md).

PG tests create UUID-owned PostgreSQL 17.11 containers/databases and apply
migrations 001-004 there only. They exercise constraints, rollback, idempotency,
concurrency, real backend termination and worker SIGKILL. They never use an
ambient `DATABASE_URL` or an existing business database. Container/volume and
owned server cleanup are bounded and checked. Do not point them at production.
The harness resolves the effective Docker context from local metadata **before**
contacting a daemon, rejects non-Unix endpoints and pins all commands/cleanup
to the validated endpoint. `DOCKER_CONTEXT` can override `DOCKER_HOST`; merely
setting a Unix host does not make an explicitly selected remote context safe.
The 17 fake-CLI locality/creation-cleanup regressions are counted separately
from the 100 real PostgreSQL integration cases. A creation CLI error still
triggers a pinned ownership check; only matching owned resources are removed,
and cleanup failures preserve the original error rather than claiming success.

There was no independent repository test CI workflow at handoff; recorded
checks are executed local commands. GitHub's successful **Copilot review**
workflows are not test CI or formal approval. No protection/check was bypassed.

## Quality tools and external blocks

```sh
npm run check:evidence
npm run quality:prepare -- --out .test-build/quality/my-new-run
npm run quality:evaluate -- --run .test-build/quality/my-new-run
# With blank human templates: expected exit 2, BLOCKED, null metrics.
```

The 40 distinct original examples follow the 8/8/6/6/6/6 planned primary strata.
Packets contain no generated labels or analyzer output. Two independent humans
and adjudication are still missing; thresholds/data-use remain unapproved.
The harness has no quality-PASS path. Unit-test labels are not human evidence.
See [ST18](st18-handoff.md) and its frozen labeling guide.

[ST19](st19-evidence-register.md) records E1/E2/E4/E5/P11, quality, Live acceptance
and publication as blocked. E3 full-archive is not applicable; E6 probe was not
performed. Candidate endpoints/fields/window/permissions/quotas remain
unverified. Retention and deletion deadlines remain null, not guessed.

The minimal external prerequisites are independently scoped authorization,
account/host/database evidence, concrete content policy, genuine human
evaluation/approved thresholds, affirmative Live acceptance and separate release
authorization. None is requested or assumed by startup. Credentials alone do
not enable Live, and there is no installed Live provider.

## Per-ST revision and review index

These are the **delivered source-branch revisions**, not necessarily historical
PR snapshot heads. Full hashes resolve through Git; each linked handoff records
input SHA, changed paths, interfaces, actual commands, limitations and gates.
All follow-up work was Copilot-owned. Closed experimental work was not restored.

| ST | Source revision | PR | Delivery state / evidence |
|---|---|---|---|
| 01 | `120445c` | #6 | Shared contracts already on main; not reimplemented |
| 02 | `322cf25` | #10 | Mode bootstrap already on main; not reimplemented |
| 03 | `7494103` | #11 | Demo mapping/architecture accepted; [handoff](st-03-x-mapping.md) |
| 04 | `e2d97ea` | #13 | Real PG persistence/constraints and ownership-checked Docker lifecycle; [handoff](st04-handoff.md) |
| 05 | `37e3132` | #19 | Fenced leases/budgets; [handoff](st05-handoff.md) |
| 06 | `213fb4e` | #17 | Fixture-only X adapter; [handoff](st-06-handoff.md) |
| 07 | `2134f93` | #15 | Shared identity/focal classifier; [handoff](st-07-handoff.md) |
| 08 | `806e424` | #21 | Durable page recovery; [handoff](st-08-handoff.md) |
| 09 | `7c3efc8` | #23 | Ancestor/lifecycle atomicity; [handoff](st-09-handoff.md) |
| 10 | `b9e2513` | #14 | Versioned heuristic analyzer; [handoff](st-10-handoff.md) |
| 11 | `185dcfc` | #22 | Rotating fenced catch-up, real crash; [handoff](st11-handoff.md) |
| 12 | `dcd2b7d` | #24 | Complete Demo sync/revisit; [handoff](st12-handoff.md) |
| 13 | `9a2d7e3` | #16 | One C/U read model; [handoff](st-13-handoff.md) |
| 14 | `cea6eeb` | #20 | Local access gates; deployed host blocked; [handoff](st14-host-gates.md) |
| 15 | `9c09273` | #25 | Real HTTP and shared process instance; [handoff](st15-handoff.md) |
| 16 | `c7e665c` | #18 | Four-page UI, canonical themes and scoped Detail corrections; [handoff](st16-handoff.md) |
| 17 | `8884a9d` | #26 | Executed A01-A63, deterministic UI and retained orphan ownership; [handoff](st17-handoff.md) |
| 18 | `0920646` | #28 | Harness delivered; human quality acceptance **blocked**; [handoff](st18-handoff.md) |
| 19 | `b94b631` | #27 | Offline evidence delivered; external verification **blocked**; [handoff](st19-evidence-register.md) |
| 20 | This branch's clean verified head | #29 | Demo delivery; Live/release **blocked**; [handoff](st20-handoff.md) |

### Historical non-main integration exception and merge order

The following describes the pre-2026-11-10 delivery state. It does not override
the owner's subsequent main-merge and branch-cleanup authorization above.

Main remained **`dc708c74e3eaa5a254e8528efcbef2144942c491`** at final input
verification. No main push or merge was performed.

There was one workflow deviation: merging ST12/ST15 heads into their then-current
**non-main** PR base caused GitHub to automatically mark #24 and #25 merged
(integration commits `ee6fad1` and `c69b712`). Their historical PR heads remain
`b4fae21` and `4a12279`; later review fixes are on the **same original branches**
at the table's newer revisions, included in this delivery and documented in
those PR comments. They are not main merges, release authorization or current
Drafts. No replacement PR or branch deletion concealed the event.

Subsequent PR bases are frozen: `demo-services` for ST17 and `demo-accepted`
for ST18/ST19. Forward integration uses separate branches. All other new task
PRs remain Draft pending user action; review state COMMENTED/recommendation
is not a formal APPROVED vote.

After explicit merge authorization, the **preferred integration unit is this
final ST20 PR against main**, containing the tested task commits and corrections.
Use normal protection/checks and preserve ancestry; do not duplicate the implementation.
If reviewing individual tasks first, dependency order is:
03/04/10, then 05/06/07, then 13/14/16 and 08, then 09/11, then 12,
15, 17, 18/19, 20. Retarget/revalidate stacked PRs only after their prerequisites
are accepted; #24/#25's newer commits are included via the final integration.
Frozen integration bases themselves are not release approval.
