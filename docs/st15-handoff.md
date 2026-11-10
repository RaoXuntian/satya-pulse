# ST-15: bounded local synthetic HTTP surface

## Input and scope

- Exact input: `ee6fad1d38ad864a438e1bb46d1fc32806b61a64`, accepted ST-12/13/14
  and ST-16 on `copilot/demo-services`.
- Worktree `files/st15`, branch `copilot/st-15-http-routes`; one Draft PR to
  `copilot/demo-services`, Draft PR **#25**. No PR template exists in this revision.
- Copilot only, no nested agents. Requested xhigh reasoning applied to the
  cross-bundle instance, mode, authorization, lease and failure boundaries.
  No independently verifiable model-setting change is claimed.
- Implements ST-15, not the complete ST-17 matrix or whole-Demo acceptance.
  No Live factory, X request, real credential/content, deployment, production
  database, repository settings, main merge/push, or branch deletion.

## Paths and interfaces

- Six route modules: `src/app/api/{targets,overview,posts,posts/[id],sync,sync/[jobId]}/route.ts`.
  Node runtime, dynamic, uncached; GET exports for reads, only POST for sync.
- `src/lib/http/validation.ts`: bounded allowlisted query/body transport parsing.
- `src/lib/http/authorization.ts`: compensate only for Next's normalization of
  the native `127.0.0.1` URL into `localhost`, using the native Request URL getter.
  This is not an origin/host alias bypass: actual Host must match the native
  address, and the unchanged guard still verifies exact Host, forwarded host
  and Origin. Localhost requests retain their normal request URL.
- `src/lib/http/application.ts`: server-only application provider and
  `Symbol.for("satya-pulse.http.demo-application.v1")` process registry.
  Stores one initialization promise (including sticky rejection); differing
  scenario selection cannot silently replace a running instance.
- `src/lib/http/handlers.ts`: shared transport composition and error mapping.
  `createHttpHandlers({environment?, application?, log?})` supplies read-only
  constructor seams. No magic header or HTTP fixture/provider override exists.
  `createApplicationProvider(registry, factory?)` supplies isolated unit seams.
- Existing shared queries/classifier and `createDemoApplication` are reused;
  no second DTO classifier, collection sequence or C/U membership algorithm.
- Shared `SyncJobData`: `jobId`, `status`, optional public `startedAt` and
  nullable `finishedAt` (always emitted by these routes). No config, attempts,
  internal orchestration, raw payload or content body appears in job data.
  Coverage remains the existing separate shared DTO. FailureDto adds optional
  `correlationId`; existing error-code union is unchanged.
- UI temporary target/job projections now alias shared types; `use-sync`
  imports `SyncJobData` directly. One necessary integration fix removes
  `pageSize` from Overview's nonpaginated request. No UI restyle/redesign.
- Inherited “unwired real route” test now explicitly intercepts a 404 and
  asserts no fallback. It no longer expects the implemented route to fail.

## Callable HTTP contract

Every product request explicitly selects `mode=demo|live`. Server mode defaults
to Demo. Server Live plus requested Demo remains Live 503, never Demo. Requested
Live on a Demo server is also Live 503. Invalid server mode returns Live-tagged
`invalid_config`, never Demo. No credentials/dependencies are read in this branch.

| Route | Allowed inputs |
|---|---|
| GET `/api/targets` | `mode` only |
| GET `/api/overview` | `mode,targetId` plus filters below |
| GET `/api/posts` | same scope/filters, `pageSize,cursor` |
| GET `/api/posts/[externalId]` | `mode,targetId,pageSize,cursor`; ID is external decimal, not internal UUID |
| GET `/api/sync/[jobId]` | `mode,targetId`; persisted job read only |
| POST `/api/sync` | no query parameters; JSON exactly `{mode,targetId}` |

- Target/job IDs are canonical lowercase RFC UUID strings with recognized
  version/variant. Target must be known and enabled; job must belong to it.
  External IDs are canonical nonnegative decimal strings, at most 20 digits.
- Page size defaults to 20 and must be an integer 1–20 with canonical syntax.
  Opaque cursors are at most 2048 base64url characters; transport checks UTF-8,
  JSON shape, hash/ID/date fields before composition, including Live requests.
  The existing query layer validates mode/target/filter/detail-root binding.
- Filter values are the exact shared FeedFilter union; relation is `authored`,
  `mention`, `replied_to`, `quoted`; sentiment is `positive`, `neutral`,
  `negative`, `uncertain`.
- Theme values: `ai/copilot`, `windows`, `azure/cloud`, `security`, `layoffs/org`,
  `gaming/xbox`, `openai`, `regulation`, `other`. Unknown theme is invalid,
  not a fabricated successful empty result.
- Search is at most 200 characters with no ASCII control characters.
- `from`/`through` accept strictly validated Gregorian `YYYY-MM-DD`.
  From becomes `00:00:00.000Z`; through includes `23:59:59.999Z`.
  Exact full UTC `YYYY-MM-DDTHH:mm:ss[.sss]Z` is also supported and normalized.
  Leap days are checked; rollover, offsets, ambiguous dates and reversed ranges
  are rejected. Normalized equal dates share cursor identity.
- Unknown/duplicate query parameters, including encoded duplicates, are 400.
  Query string is bounded to 4096 characters.
- POST requires `application/json` (optional UTF-8 charset), no content encoding,
  max 1024 streamed bytes and a 5-second body-read deadline. Dishonest/missing
  Content-Length cannot bypass the actual byte cap. Invalid UTF-8, duplicate
  JSON keys, extra/missing keys, arrays, wrong types and malformed JSON are 400.

Default target UUID `11111111-1111-4111-8111-111111111111`. Real Demo detail root
is `100`, not the mock browser ID `900000001`. Authored seed `200`, mention `300`,
unknown author `160`, missing parent `180 -> 179`, beyond-depth `113`, unavailable
`170`; sync discovers `500/510`. Shared query identity behavior remains ST-13.

## Authorization, state and failures

Every product handler calls
`authorizeLocalDemoRequest(request, mutation, readLocalIsolation(environment))`
with all three arguments before application access. The server attestation is
never derived from Host. The launcher binds `127.0.0.1`; Next-generated single
loopback forwarding headers are accepted only with attestation. External/multi
forwarding, `Forwarded`, protocol spoofing, cross-site/origin mismatch and
Authorization/proxy-authorization/API-key headers are rejected. Mutations
require an exact same-address Origin; localhost and 127.0.0.1 are not
interchangeable Origins. This launcher serves HTTP, not an unverified TLS proxy.

`/api/status` deliberately preserves ST-02 tests and behavior: public empty
bootstrap data/mode only, no product store, seed, job or operational secret.
It is a health response, not an authorization bypass. Layout likewise receives
only that bootstrap mode; product data requires guarded route reads.

| Outcome | Response |
|---|---|
| Invalid transport input | 400 `invalid_input` |
| Missing isolation / unauthorized | 403 `unauthorized`, no app access |
| Missing or disabled target / absent job or post | 404 `invalid_input` (existing taxonomy has no `not_found`) |
| Concurrent POST | 409 `active_lease`, existing `jobId`, `leaseExpiresAt`; no second job |
| Missing Live implementation / mode conflict | 503 `live_unavailable`, `mode=live`, `usedSampleData=false`, empty endpoint collections, no coverage/success chart |
| Invalid explicit server configuration | 503 `invalid_config`, no fallback |
| Succeeded or partial sync | 200, explicit persisted `data.status` and full coverage |
| Upstream failed sync | 502, persisted `jobId`, public job data/coverage, allowlisted error code |
| Lease loss / deadline loss | 503, job ID and last persisted state where available; no fabricated completion |
| Unexpected exception / internal failed job | 500 `unexpected_internal`, UUID correlation ID, persisted job ID when available |

Unexpected logs contain only code/correlation ID/surface. No exception message,
stack, header, token or post body is logged or reflected. Failed persisted job
GET remains 200 with explicit failed status/coverage: polling is a successful
read of a failed job, never a new POST.

The original request AbortSignal reaches the runner. Its existing bounded
deadline/permit/finalization rules persist cancellation where possible. After
disconnect, GET returns the last persisted job, not an invented completion.
Offline initialization is promise-once before first app access and requires an
empty store; no GET analysis, collection, lease begin, or sequence allocation.
One process shares POST/GET state across Next bundles. Restart resets all memory.
There is **no durable or cross-process state guarantee**.

## Startup and trusted scenario configuration

```sh
npm ci
npm run dev
# http://127.0.0.1:3000 or http://localhost:3000
# Production local server: npm run build && npm start
SATYA_PULSE_DEMO_SCENARIO=partial npm run dev
```

Use only the repository launcher, never set the isolation marker manually,
never expose/proxy this local server. Scenario is trusted startup environment
only, from `DEMO_SCENARIOS`: `standard`, `partial`, `pagination`,
`unknown-identity`, `identity-target`, `identity-other`, `missing-parent`,
`depth`, `unavailable`, `empty`, `backlog`. Default is standard; invalid values
fail explicitly. Live never reads the scenario. Restart to change it.
README contains exact curl examples and job-read URL.

## Executed evidence

- Initial `npm run typecheck` failed because `next` was missing; only then ran
  `npm ci --no-audit --no-fund --cache .npm-cache` and moved cache under ignored
  `.test-build/`. No dependency changes/install workaround preceded the failure.
- First implementation typecheck found the internal job field `id` and narrowing
  mistakes; fixed before successful reruns.
- First unit run: 11/12; fixed a test expecting the controller's signal identity
  instead of Request's derived signal. Expanded final route suite: **17/17**.
- First actual HTTP run caught Next URL normalization causing 403s; native URL
  handling corrected it without changing ST-14 guard. Final actual production
  HTTP suite: **12/12**, including nested cases. Tests own ephemeral loopback
  ports and terminate all spawned servers.
- `npm run test:http`: **17 unit + 12 actual HTTP passed**, production build
  passed. Checks actual separate bundles, stable internal IDs, post-sync target
  identity/new root, consistent persisted coverage, both localhost forms,
  strict exact Origin, spoofed/missing isolation, methods, partial/Live/config.
- Trusted test-process preload supplies a delayed finite adapter to the real
  `DemoSyncRunner`; it demonstrates actual concurrent 409/running GET,
  persisted 502, and closed-connection cancellation. The preload is only in
  `tests/http`, not imported by the application; no HTTP override exists.
- Browser first failed for missing Chromium; installed only then into
  worktree-local `.test-build/browsers` with local TMPDIR. Actual smoke exposed
  Overview's accidental pageSize; fixed that request and test selectors.
- Full `npm run test:ui`: **58/58** (57 inherited mock/regression scenarios plus
  actual four-page/read/manual-sync/persisted-GET browser smoke).
- First unconstrained aggregate run: **360/361**, inherited catch-up wall-time
  budget test lost its time slice under parallel compiler load. Isolated
  `npm run test:catch-up`: **43/43**. Retained all tests/assertions and set
  aggregate file concurrency to one. Final `npm test`: **363/363 unit**, then
  production build and **12/12 actual HTTP** passed.
- Final `npm run typecheck` and `git diff --check`: passed.
- `test:http` and `test:http:server` added; all prior selectors retained.
  `npm test` includes new unit and actual HTTP coverage (and builds first for HTTP).

No PostgreSQL modules changed or new PG acceptance is claimed. Parent-provided
100/100 real-PG baseline remains input evidence, not a rerun here. ST-17 still
owns the full real-browser scenario/A01–A63 matrix and cross-module acceptance.
E1/E2/E4, P11/E5, Q2, Live acceptance and publication remain unapproved.

## Same-PR hardening and review state

Initial implementation was pushed as
`80f67b1a53fe6bc13e19675a4982688a0c3fbc0a`. Requested Copilot review through the
requested-reviewers API at **2026-11-07 16:38:20Z**; timeline confirmed
`copilot_work_started` at **16:38:45Z**. Initial full-review/comment checks
returned nothing. The review subsequently arrived during final persistence
verification; its complete findings and correction are recorded below.
No bounded review-wait loop or extra PR was started.

Direct follow-up found malformed opaque cursor JSON reached composition before
the shared query could reject it. A new targeted regression failed (500 instead
of 400 with a faulting provider); transport shape validation now rejects it
before any provider access and before Live's unavailable response. Shared query
binding remains authoritative. Also reject spoofed forwarded ports and keep
endpoint collections explicitly empty on every Live failure, including 400/403.

Post-hardening validation: focused routes **16/16**, complete aggregate
**362/362**, production HTTP **11/11**, typecheck/build passed, and complete
browser suite **58/58**. No inherited assertion was removed or weakened.

## Returned review and same-PR regression fix

Read complete Copilot review **5813728892**, including both open/folded details
sections, the entire inline comment **4502804008**, and issue comments (none).
Review body references input `80f67b1a53fe6bc13e19675a4982688a0c3fbc0a`;
the inline finding was located on the updated `86e0e9b` diff. Conclusion was
**Changes recommended**, not approval; there was exactly one substantive finding.

The null-coverage fallback paired an interrupted job with the latest target
snapshot's successor coverage, losing `lease_expired` and failing the UI's
status-consistency guard. New real-lease regression reproduced
`coverage.jobStatus=succeeded` while `data.status=interrupted` before the fix.

Both job GET and lease/deadline-loss POST responses now call one shared
`jobCoverage` helper. Already-persisted job coverage stays authoritative.
Otherwise the existing ST-12 `demoCoverage` projector receives the **requested
job**, its config, finish time, runs and errors, never the latest job's coverage.
This is a read-only projection of currently persisted content/ancestry with
job-specific execution state, not a claim that an unfinalized job has a durable
historical content snapshot. No core lease/runtime modules or UI logic changed.

Regression evidence:
- Actual Demo lease begin/expiry/reclaim/finish with different old/new jobs.
  GET and both ownership-loss outcomes preserve interrupted status,
  `lease_expired` and the old job's stream completion timestamp.
  Store snapshots remain byte-for-byte unchanged after the reads.
- Actual production Next with a trusted preload/clock jump reclaims the old
  lease through the real runner. After successor completion, separate GETs
  preserve both jobs' respective status/coverage and the old lease error.
- `npm run test:http`: **17/17 unit + 12/12 actual HTTP**, build passed.
- `npm run typecheck`: passed.
- `npm test`: **363/363 unit + 12/12 actual HTTP**, production build passed.
- `npm run test:ui`: **58/58**, including actual API/manual sync/persisted read.
- `git diff --check`: passed.

The correction is pushed on the same branch/Draft PR, with an inline reply.
One follow-up Copilot review is requested; no bounded wait loop or approval
claim is made. ST-17 and external authorization gates remain separate.

### Returned folded search-boundary finding

The full follow-up review **5813806859** contained one previously missed issue,
despite its “No open issues” banner: the client accepted 500 search characters
while both shared queries and HTTP accept 200. Input `maxLength` and client
validation now both enforce 200; the server limit is unchanged.

Two actual browser regressions failed before the fix. On both Overview and Feed,
200 characters now receive a real 200 API response, while a 201-character URL is
rejected locally without sending the invalid product request. The input reports
`maxlength=200`. Rebuilt focused HTTP browser tests **3/3**, typecheck and build
passed. No extra review loop or whole-matrix claim.
