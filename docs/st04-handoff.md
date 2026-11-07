# ST-04 persistence handoff

## Revision, ownership and gates

- Owner: Copilot only; no Cursor or subagents.
- Input branch revision: `a095787f656f8e600f7ab2fcad273e5f303cc60d`.
- Latest review follow-up input: `8fb859b89524e7395769356d9205068548eef554`;
  complete review `5812454341` and all three inline comments were read.
- Main / shared contracts / runtime baseline: `dc708c74e3eaa5a254e8528efcbef2144942c491`.
  Main is already an ancestor; no merge or shared-contract modification was needed.
- Worktree: `/root/.copilot/session-state/7fdca0d8a5f74646b2f77d6b9ac2d6b0/files/st04`.
- Existing branch: `copilot/st-04-persistence-migrations-repositories`; existing Draft PR: #13.
- Read current `Plan.md`, `Design.md`, contracts/runtime and all 12 saved reviews,
  all 9 review threads, and the complete PR body/comments, including collapsed findings.
  No applicable `AGENTS.md` was found.
- **xhigh reason: PostgreSQL concurrency/crash atomicity validation.**
  The runtime does not expose a verifiable model/reasoning-setting identifier.
- Synthetic storage gate: passed the commands below. This is not ST-05 acceptance,
  Live acceptance, host verification, or permission to store real bodies.
- No X requests, unknown `DATABASE_URL`, existing business database, production migration,
  repository setting change, new PR, or main merge. PR stays Draft.

## Changed paths in this follow-up

- `src/lib/db/repositories.ts`
- `db/migrations/002_persistence_integrity.sql` (apply after `001_initial.sql`)
- `db/migrations/003_checkpoint_candidate_boundary.sql` (additive upgrade after 002)
- `src/lib/store/demo.ts`, `src/lib/store/validation.ts`, `src/lib/store/store.test.mjs`
- `src/lib/db/postgres.test.mjs`
- `src/lib/db/testing/postgres-cluster.mjs`, `src/lib/db/testing/lease-contract.mjs`
- `src/lib/db/testing/postgres-cluster.test.mjs` (separate fake-CLI safety suite)
- `package.json`, `package-lock.json` (`pg` is a test-only dev dependency)
- `docs/st04-handoff.md`

The original branch also owns `001_initial.sql`, `src/lib/store/index.ts` and the
Demo store wiring in `src/lib/runtime/demo.ts`; this follow-up does not edit the
shared contracts or runtime.

## Complete delivered API inventory

Import SQL APIs/types from `src/lib/db/repositories.ts`:

| API | Contract |
|---|---|
| `SqlPool.connect()` | `Promise<SqlClient>`; caller-supplied pool, no environment/URL lookup |
| `SqlClient.query<Row>(text, values?)` | `Promise<SqlResult<Row>>` with `rows` and optional driver `command`; preserve node-postgres command metadata |
| `SqlClient.release(destroy?)` | Releases, or discards a connection after failed rollback |
| `TransactionLimits` | Positive integer `lockTimeoutMs`, `statementTimeoutMs`, `idleInTransactionTimeoutMs`; no invented Live defaults |
| `inTransaction<T>(pool, callback, limits?)` | One READ COMMITTED connection, BEGIN/COMMIT/ROLLBACK, local timeout settings, release; callback receives that client |
| `withPostgresRepositories<T>(client, callback)` | Only accepts an active client from `inTransaction`; no nested BEGIN/COMMIT; callback receives `PostgresTransaction`, closed on return |
| `new PostgresRepositories(pool, limits?)` | Standalone/offline transaction wrapper, **not a fenced SyncStore** |
| `.transaction<T>(callback)` | Composes multiple repository writes in one transaction; callback receives `PostgresTransaction` |
| `.commitPage(plan, expectedCheckpoint = plan.expectedCheckpoint)` | `Promise<"committed" \| "stale">`; all page tables and checkpoint are atomic |
| `.enrichPost(post)` | `Promise<void>`; identity/body/reference merge, endpoint repair and authored-link reconciliation |
| `.resolveMissingParent(externalId, parent)` | `Promise<void>`; rejects mismatched IDs, repairs existing global edge endpoints |
| `sha256Text(text, availability)` | Exact UTF-8 SHA-256, or null for absent/non-available body |

`PostgresTransaction` exposes the same `commitPage`, `enrichPost`, and
`resolveMissingParent` signatures, without opening another transaction.
Domain failures poison the surrounding transaction even if a callback catches
them; a PostgreSQL COMMIT returning ROLLBACK is not reported as success.

Import Demo APIs from `src/lib/store/index.ts`:

| API | Contract |
|---|---|
| `createDemoStore()` / `new DemoStore()` | Fresh isolated empty synthetic store; a new instance is its reset boundary |
| `.posts` | Immutable normalized posts |
| `.textHash(externalId)` | Stored hash or null |
| `.addTarget({id, externalId, handle})` | Promise; rejects duplicate normalized handle/non-null external ID |
| `.transaction<T>(callback)` | Mutex + copy-on-write rollback; callback accepts sync/async work; caught repository errors still abort |
| `.commitPage(plan, expectedCheckpoint?)` | Same committed/stale result as PostgreSQL |
| `.enrichPost(post)` | Promise; merged evidence + relationship reconciliation |
| `.resolveMissingParent(parent)` | Promise; **one argument**, unlike the PostgreSQL two-argument method |
| `.snapshot()` | Immutable posts, target links, resolved edge endpoints, scopes |
| `.counts()` | Immutable post/link/edge/scope counts |

Exported types: `DemoTarget`, `DemoStoreSnapshot`, `DemoTransaction`.
`DemoTransaction` supplies `addTarget`, `upsertPost` (returns internal ID),
`upsertTargetLink`, `upsertEdge`, `upsertScope`, `requireTarget`, `hasCheckpoint`,
`getCheckpoint`, `setCheckpoint`, `removePendingScope`, `enrollRoot`, and
`addLookup`. All handles reject use after transaction closure.

### ST-05 integration seam, not an ST-05 implementation

Use `inTransaction` once; acquire the singleton lease row on its client **before**
repository calls; verify owner/epoch/running job using `clock_timestamp()` after
the lock; call `withPostgresRepositories` on that same client; recheck the
operation's deadline/lease before returning to COMMIT. Never call a standalone
`PostgresRepositories` method from a fenced callback (that would borrow another
connection). Sequence operations; do not perform HTTP or analysis inside.

Repository lock order is repair advisory lock, stream/checkpoint lock, then
external-ID locks. The transaction-wide repair lock intentionally serializes
repairs, including scope/link-only writes; throughput is not benchmarked.
Timeout values in tests (2s lock, 3s statement/idle, with shorter fault cases)
are synthetic test values, not T11/E4 production values. Statement/idle timeouts
are not a replacement for ST-05's whole-operation deadline checks.
The review follow-up changes no transaction API/signature or transaction metadata
seam from `8fb859b`, and does not touch `src/lib/sync/` or the ST-05 worktree.

`beginJob`, `withLease`, heartbeat/finish, lookup-continuation orchestration,
due-root selection, analysis selection/writes and target read models are **not**
implemented by this task. The classes do not claim to implement `SyncStore`.
Demo enrollment/lookups remain durable-within-instance sets, not ST-12's full
revisit lifecycle. Targets in PostgreSQL tests are controlled fixture SQL, not
a new administrative API. Checkpoint expectations cover the frozen contract's
target/stream/window/generation; ST-08 must serialize pages within a window.

## Review disposition and real regression evidence

| Previously claimed fix | Executed evidence |
|---|---|
| Handle whitespace / PG uniqueness | Real UNIQUE/CHECK violations and matching Demo rejection for all 25 ECMAScript trim characters surrounding `ALPHA`, plus whitespace-only handles and duplicate external IDs |
| Sparse `references: []` | Both stores preserve prior reply + quote references, identity, body/hash and reported metrics; PostgreSQL now persists normalized references in `posts.post_references` |
| Demo negative/fractional metrics | Each of four metrics tested with -1, 0.5, NaN, Infinity, bigint overflow; expected PostgreSQL SQLSTATE and Demo error, unchanged complete DB snapshot/checkpoint |
| Demo depth validation | -1, 0.5, int32 overflow, NaN, Infinity roll back; null, 0 and int32 maximum accepted in both stores |

### Review 5812454341 follow-up

| Finding | Fix and executed regression |
|---|---|
| Incomplete/mismatched `candidateHighWater` accepted by SQL | Additive migration 003 enforces an object with matching kind and a present null/string value, or a null candidate; snowflake strings must also be canonical decimals. Direct SQL and Demo reject empty objects, absent/null/mismatched kinds, absent/non-string values and noncanonical snowflakes. Null candidates, null values, canonical IDs and valid time strings pass. |
| Blank author names block enrichment | Bind JavaScript-trim-empty incoming names as SQL NULL; preserve usable display names exactly, matching Demo. The upsert also repairs legacy trim-empty stored names. Test all 25 ECMAScript whitespace characters, empty/null names, later usable enrichment, sparse updates and preservation of an existing usable name. |
| Demo accepts malformed external IDs | Validate post IDs, nullable author/conversation IDs, nullable target external IDs, edge endpoints, scope roots/endpoints, enrollment IDs, lookup root/missing IDs, target-link IDs and removal keys before mutation. Invalid writes poison/roll back their transaction. Real PostgreSQL CHECK failures and Demo failures leave page/checkpoint state unchanged. Zero and arbitrarily large decimal strings round-trip without numeric coercion; `01` cannot coexist with `1`. |

Metric/depth rollback fixtures now use canonical IDs so they still reach and
assert `invalid_metric_count` / `invalid_scope_depth`, not the new ID guard.
The JavaScript canonical check requires a full match, including rejection of
trailing line breaks that JavaScript's `$` anchor alone can overlook.

Apply migrations in filename order, including **003**, before using this revision.
003 deliberately supplements 002 rather than silently editing an already-applied
constraint: the real upgrade test removes only the new constraint, inserts a
row allowed by 002, verifies 003 refuses that invalid existing row atomically,
then verifies valid upgrade/replay and direct-SQL rejection. Existing malformed
checkpoints require explicit repair; no destructive automatic repair or
production migration was performed. Time-boundary SQL validation here enforces
kind/value structure; timestamp parsing remains in shared repository validation.

Also executed: migration replay and failed-DDL rollback; PK/FK/enum/body/hash/
analysis constraints; exact UTF-8 and empty hashes; sparse author evidence and
identity conflict rollback; lookup provenance and lookup-only reconciliation;
target-isolated scope removal; self-referencing endpoints; immediate due roots;
stale checkpoint rejection; failures after the actual checkpoint INSERT;
termination of this test's own PostgreSQL backend before COMMIT; retry/idempotency;
real parent/edge races in both orders; incident-chain repair with observed
`pg_stat_activity` lock waits; caller-composed transaction rollback; autocommit
handle rejection; caught SQL/domain failure rollback; READ COMMITTED enforcement.

The test-only `testing/lease-contract.mjs` executes the Design lease protocol
against the real schema and repository transaction seam: competing begins,
Busy without an extra job, expiry reclamation, advancing clock after lock wait,
old-epoch page/parent/heartbeat/finish rejection, non-running jobs, deadline and
lease expiry after staged writes, lock/statement timeouts. This is executable
**storage integration evidence**, not a substitute for testing ST-05's eventual
production implementation.

Tightly coupled fixes: same-transaction repository composition; transaction
poisoning on caught failures; explicit isolation; persisted sparse references;
body clearing for newly observed non-available records; irreversible deleted
state; SQL NULL closed windows and constrained open tuples, with matching Demo
checkpoint validation. Migration 002 cannot reconstruct reference payloads
that old code never stored; existing global edges remain intact.

## Reproducible validation (2026-11-07)

Run from the assigned worktree:

```text
npm test
  tests 36; pass 36; fail 0; cancelled 0; skipped 0
npm run test:postgres
  PostgreSQL 17.11; tests 34; pass 34; fail 0; cancelled 0; skipped 0
  ST04 PostgreSQL container and anonymous volume removed
npm run typecheck
  Types generated successfully; tsc exit 0
npm run build
  Compiled successfully; TypeScript passed; static pages 2/2; exit 0
git diff --check
  exit 0
```

Initial `npm test` failed because TypeScript/node dependencies were missing;
only then was `npm ci` used. After declaring the test-only `pg` dependency,
`npm install --no-audit --no-fund` updated the lockfile. `pg_config`/`initdb`
were absent; `docker info` succeeded, so no host PostgreSQL or daemon was
installed/started. An initial crash test exposed an unhandled client error;
the test now handles its deliberately terminated connection and passes.

The persistent test runner always creates a UUID-named local container and
database, pins the PostgreSQL image digest, binds only 127.0.0.1 on an ephemeral
port, and uses explicit generated credentials/configuration, never
`DATABASE_URL`/PG connection environment fallbacks. It refuses a non-local Docker
endpoint and checks its ownership label before removal. Normal completion,
startup failure, SIGINT and SIGTERM clean up the owned container/volume; SIGKILL
cannot run cleanup. Tests never attach to an existing database or use host
temporary directories. Compiled test artifacts live under this worktree's
ignored `.test-build` and are removed after the suite.

No new CodeQL/security-scan result is claimed. E1/E2/E4/E5, P11 retention,
T11 production limits, quality evaluation and Live/release approvals remain
separate gates. Final SHA and the requested review status are recorded in the
original PR body; external review latency does not block this bounded local
ST-04 handoff.

## Final integration Docker-safety follow-up

Input on the original ST-04 branch/worktree: `80cba8b96b33c5ef53cc9cf22bf277ba4cf252dc`.
Read aggregate review `5814231515` in full (including its collapsed overview and
all three inline findings). This task owns only high finding `4503195874`;
process-group ownership and theme-filter findings remain with their respective
owners. Parent will reply to the aggregate thread.

Compared the helper using `git show` at integration input
`11e069dbdeedca10f90237ffb9494471cbf65b6a` and aggregate head
`959d6c0cada5211df56fac195c6a3c96f8a7298b`: both match the original ST-04 helper.
No integration commits were merged back into this branch. This follow-up changes
only the helper, its new safety test, this handoff, and one additive package script.

### Disposition and environment semantics

The reported defect was reproduced with injected fake commands: the old helper
contacted `info` before checking locality and let a remote `DOCKER_CONTEXT` plus
a Unix `DOCKER_HOST` pass. **Fixed**, without creating or changing any real
context and without contacting any remote daemon:

1. Snapshot the input environment. Run only local CLI metadata commands,
   `docker context show` then `docker context inspect <resolved-name>`, before
   any daemon command. Docker resolves its own selector precedence: explicit
   named context, host override, saved context, including default-context endpoint
   semantics. The inspected context name is explicit, not reselected.
2. Reject unresolved, malformed and non-Unix endpoints. Require an absolute
   `unix:///...` socket address before even `info`.
3. Pin **every** subsequent command to `docker --host <validated-endpoint>`,
   including `info`, `run`, `port`, ownership `inspect` and `rm`. Remove
   `DOCKER_CONTEXT`, `DOCKER_HOST`, `DOCKER_CONFIG`, `DOCKER_TLS`,
   `DOCKER_TLS_VERIFY` and `DOCKER_CERT_PATH` from their frozen environment.
   Later selector/config changes cannot redirect cleanup.

`createIsolatedPostgres()` retains its zero-argument behavior and
`{ pool, dispose, database }` result. Optional `{ command, environment, Pool }`
dependency injection is used only by the fake-CLI tests; defaults remain
`execFileSync`, `process.env`, and `pg.Pool`. No repository or ST-05 API changes.
The 120-second command timeout, UUID names/database/credentials, pinned image,
loopback-only ephemeral publication, readiness/SQL/pool timeouts, ownership-label
check, failure/signal cleanup and anonymous-volume removal are preserved.

### Separately accounted execution evidence

```text
npm run test:postgres:safety   # fake CLI + fake Pool; no daemon or DB access
  RED before the guard fix: 12 tests; 0 passed; 12 failed; 0 skipped; exit 1
  GREEN after the fix:      12 tests; 12 passed; 0 failed; 0 skipped; exit 0
npm run test:postgres         # actual UUID-isolated PostgreSQL 17.11
  34 tests; 34 passed; 0 failed; 0 skipped; exit 0
  ST04 PostgreSQL container and anonymous volume removed
npm test                     # original-branch contracts/runtime/store tests
  36 tests; 36 passed; 0 failed; 0 skipped; exit 0
npm run typecheck
  route generation and tsc exit 0
git diff --check
  exit 0
```

The red suite used only the injection seam with the old guard behavior; no real
Docker commands, remote sockets, or context/config changes were involved.
The 12 safety cases separately cover remote context + Unix host, saved remote
context, explicit Unix host, remote host, named/default context precedence,
metadata failure, malformed endpoint, no pre-validation daemon access, selection
drift, pinned normal/failure cleanup and ownership mismatch.

**Parent verification addition:** include `npm run test:postgres:safety` in the
unit stage or its own stage. Do not count these 12 fake-CLI tests as PostgreSQL
integration tests. This branch's actual PG count is 34; the parent's reported
100-real-PG baseline remains a separate aggregate result, not 112. No new
dependency or lockfile change is needed. Earlier build evidence above belongs
to the preceding storage revision; this test-helper-only follow-up did not rerun
the application build. No main/deploy/Live/X gate changed.

## Failed Docker creation-response cleanup follow-up

Input: `cb99245390a765f5312a46c0be0b672e701eaf65`, still on the original
ST-04 branch/worktree. Read review `5814436959` and its complete body/inline
finding `4503312138` on aggregate `14e049b0f2203f9c77776391dd27a268674b7d6a`.
That aggregate's helper matches this task's input; no integration merge was
needed. This patch changes only the helper, its existing safety test and handoff.
No new script/dependency, production code, ST-05 seam or migration change.

**Disposition: fixed with a reproduced regression.** Mark creation as attempted
before invoking `docker run`, not only after receiving its response. Any failed
attempt therefore inspects the generated UUID name on the already-pinned local
daemon, with `--type=container`, and force-removes the container plus anonymous
volume only after the exact ownership label matches. A positively identified
not-found response for this generated name is a no-op, not a claimed removal.
Unknown inspection errors, another name's not-found message, foreign ownership,
and failed removal are errors, never presumed cleanup success.

Startup failure is always reported: successful cleanup rethrows the original
error unchanged; failed cleanup throws `AggregateError` with the original error
as `cause` and `[originalError, cleanupError]` in `errors`. Signal listeners are
unregistered even when cleanup fails. Public signatures, optional injection
parameters and `{pool, dispose, database}` return structure are unchanged.
All 12 existing locality cases, endpoint/env pinning, UUID, timeout and ownership
guards remain intact.

```text
npm run test:postgres:safety  # fake CLI + fake Pool, not real PostgreSQL
  RED:   17 tests; 12 passed; 5 failed; 0 skipped; exit 1
  GREEN: 17 tests; 17 passed; 0 failed; 0 skipped; exit 0
npm run test:postgres        # actual UUID-isolated PostgreSQL 17.11
  34 tests; 34 passed; 0 failed; 0 skipped; exit 0
  ST04 PostgreSQL container and anonymous volume removed
npm run typecheck
  route generation and tsc exit 0
git diff --check
  exit 0
```

The five new fake-CLI cases cover creation followed by timeout/lost response
(including environment/context drift), no created container, foreign ownership,
inspection failure and removal failure. They assert pinned routing, exact
original-error preservation or aggregate diagnostics, no false success log,
and signal-listener cleanup. No actual remote access or context modification
was used. Failed-creation simulations do not inflate real PG counts: the guard
stage is now **17**, while this branch's real PG stage remains **34** and the
parent's aggregate real PG baseline remains **100**.

No whole-review re-request is made for this precise fix. Parent owns the
aggregate thread response and the final merged-head pipeline. The parent's
reported 685/685 + 63/63 verification applies to its prior `14e049b` input,
not this new patch; it is not claimed as new-head acceptance here. Existing
002/003 disposition is unchanged and no migration logic was reopened.
