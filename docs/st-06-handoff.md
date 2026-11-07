# ST-06: fixture-only X adapter handoff

## Status and provenance

2026-11-07: implementation and offline acceptance only. Copilot completed this
assignment without subagents or Cursor. No PR creation, main merge, deployment,
settings change, X probe, credential acquisition, or real-content collection.

- Worktree: `/root/.copilot/session-state/7fdca0d8a5f74646b2f77d6b9ac2d6b0/files/st06`.
- Delivery branch: `copilot/st-06-fixture-adapter`.
- Foundation input: `d3e05417a47bba0e71abed28265092ade8b99fda`.
- Accepted ST-03 ancestor: `7494103c53fc96ffef3626285a6ebbe65dfa24df`.
  The assignment supplied its “Approval recommended” review conclusion with
  GitHub review state `COMMENTED`; that is not a formal `APPROVED` review.
- Read normative Plan/Design, especially Design 5/7/17/18, shared contracts and
  `docs/st-03-x-mapping.md`. Delivery SHA is reported after commit/push; reproduce
  with `git rev-parse HEAD` on this branch.
- Review follow-up: original PR #17, review `5812741307` (`COMMENTED` / “Changes
  recommended”), inline comment `4502082538`, reviewed revision
  `101a080ad93b727fc8b1eac42d4a696d0b7598b1`. Read both full bodies; the single
  finding was adjustable wall time incorrectly used for the endpoint elapsed cap.
  The correction below stays on the same branch/PR.

## Owned paths

| Path | Change |
|---|---|
| `src/lib/platforms/x/client.ts` | Fixture-only one-attempt transport, total deadline, candidate metadata |
| `src/lib/platforms/x/adapter.ts` | Shared adapter implementation, request construction, target freeze, root gate |
| `src/lib/platforms/x/internal.ts` | Request/config validators and sanitized local preflight exception |
| `src/lib/platforms/x/fixture-adapter.ts` | Deterministic scripted transport/adapter |
| `src/lib/platforms/x/scenarios.ts` | Seven reusable ST-12/ST-17 scenario factories |
| `src/lib/platforms/x/adapter.test.mjs` | Offline network-denied acceptance/regressions |
| `package.json` | Add `test:adapter`; preserve every existing script |
| `docs/st-06-handoff.md` | This handoff/API inventory |

No existing ST-03 mapper/fixture, shared DTO, storage, collection, runtime, or UI
file changes. Runtime Demo bootstrap remains unchanged and is **not wired** to
this new factory. Live runtime remains unavailable. No database or checkpoint
implementation is claimed here.

## Complete consumer API inventory

All implementation entry points are server-only. Imports below are relative to
`src/lib/platforms/x/`.

### `adapter.ts`

`createXAdapter(options: XAdapterOptions): PlatformAdapter` returns exactly the
shared interface:

```ts
resolveTarget(handle, context):
  Promise<AdapterResult<{ readonly externalId: string; readonly handle: string }>>
fetchPage(request: PageRequest, context):
  Promise<AdapterResult<NormalizedPage>>
lookupPosts(ids: readonly string[], context):
  Promise<AdapterResult<readonly NormalizedPost[]>>
```

Each invocation sends **zero or one** fixture request. No implicit resolution,
pagination, ancestor request, retry, sleep, prefetch, refresh, or request batching.
`XAdapterOptions` extends `CandidateClientOptions` with:

- `frozenTargets?: readonly { handle: string; externalId: string }[]`: caller's
  previously persisted target bindings, copied into an instance-local registry.
- `rootRelations?(targetExternalId, rootExternalId): readonly LinkRelation[]`:
  synchronous, current target-scoped evidence supplied by caller. Only a nonempty
  array containing `authored`/`mention` permits quotes. Missing, invalid, sparse,
  unrelated-target or removed evidence refuses before sending. Never inferred
  from quote/reply endpoints, text, author absence, or previously fetched roots.

`resolveTarget` normalizes input handle case/outer whitespace/one leading `@`,
validates candidate `data.id`/`data.username`, and freezes the first successful
ID per normalized handle. Explicit later invocations each require a new caller
permit and compare against that ID, including concurrent completions. A conflict
never replaces the accepted ID. Persist/reseed bindings across adapter instances;
this module does not write target rows or silently cache/suppress explicit calls.

**Contract-compatible exception boundary:** the shared `AdapterErrorCode` does
not include identity/configuration errors. `XAdapterPreflightError` is exported
from `client.ts` with sanitized `name`, `message = code`, and `code`:
`live_unavailable`, `invalid_input`, `identity_conflict`, or
`missing_conversation_id`. Factory gate/config failures throw synchronously;
resolution conflicts and a null reply conversation reject the method promise.
Callers must catch these named errors and record the existing shared `ErrorCode`;
never reinterpret them as deletion, token invalidation, or retryable transport.
No shared union/DTO is extended. Other invalid method/context inputs return
`invalid_payload` with null HTTP status and **zero** attempts.

### `client.ts`

- `createCandidateClient(options)` returns
  `request(CandidateRequest, RequestContext):
  Promise<AdapterResult<CandidateHttpResponse>>`.
- `CandidateClientOptions`: required `mode: "demo"`, `transport: FixtureTransport`,
  positive integer `endpointRequestCapMs`; optional `clock: FixtureClock`.
- `CandidateRequest`: `{ method: "GET", path: string, query: Readonly<Record<string,string>> }`.
  This is an offline request description, not a URL sender; allowed paths exclude
  full-archive, absolute/external URLs and path injection.
- `FixtureTransport`: `{ kind: "fixture"; send(request, signal): Promise<FixtureResponse> }`.
- `FixtureResponse`: `{ httpStatus; retryAfterHeader: string | null;
  readBody(signal): Promise<unknown> }`.
- `FixtureClock`: `now(): number` returns UTC epoch milliseconds;
  **required `monotonicNow(): number`** returns monotonically increasing elapsed
  milliseconds independent of UTC adjustments; `schedule(callback, delayMs):
  () => void` schedules by elapsed time and returns timer cancellation.
  **Downstream API change for ST-12/ST-17:** injected clocks must implement the
  new method and schedule against their elapsed clock. Missing methods fail
  `invalid_input` at construction; nonfinite initial readings fail before send.
  No compatibility fallback silently treats `now()` as monotonic.
- `systemFixtureClock`: UTC uses `Date.now()`, elapsed time uses
  `performance.now()`, scheduling uses `setTimeout`. It is **not** a transport
  or network implementation. Adapter timestamps/Retry-After still use UTC.
- `xCandidateCapabilities`: frozen candidate-only metadata, all six paths, local
  limits, `recentSearchWindow: "unverified"`, `recentSearchWindowDays: null`,
  `backfillClaim: false`, `liveEnabled: false`, `fullArchive: "never_called"`.
- `XAdapterPreflightError`: exception described above.

At attempt start, the elapsed allowance is
`min(endpointRequestCapMs, context.deadline - utcStart)`. Freeze
`elapsedCutoff = monotonicStart + allowance` and schedule only its remaining elapsed
time. Expiry checks before send, after headers and before return reject either
`monotonicNow() >= elapsedCutoff` **or** `now() >= context.deadline`.
Forward wall-clock jumps cannot shorten the endpoint cap while the UTC context
deadline remains future; crossing that UTC deadline still fails conservatively at
these checks. Backward wall-clock jumps cannot extend the initial UTC allowance
or the endpoint cap. A wall change is not a reason to restart either timer.

One timer/signal covers send **and complete body consumption**, with no reset at
headers. Already aborted/expired contexts do not send. Promise racing releases
the caller even if an injected transport ignores abort; late completions cannot
become success or start a late body read, including when a timer callback is late.
Success, failure, timeout and cancellation clear the timer/remove the parent
listener/abort the attempt's signal.

There is **no default fetch/HTTP client, socket implementation, environment read,
bearer-header builder, or token loader**. All three adapter/client factories
reject non-Demo mode before accessing transport/steps/config getters; providing
credentials or an approval-shaped object does not enable Live. Injection is an
offline-test trust boundary, not a sandbox for arbitrary caller-supplied code;
tests separately deny actual networking.

### `fixture-adapter.ts`

- `FixtureOutcome`: `{ type: "response", response: CandidateHttpResponse }`, or
  `{ type: "transport_error" | "malformed_json" | "body_error" |
  "stall_headers" | "stall_body" }`.
- `FixtureStep`: `{ expect: { path; query?: Record<string,string> }; outcome }`.
  Query expectations are subset matches; complete emitted requests are recorded.
- `createScriptedFixtureTransport(steps)` returns `{ transport, calls, assertDone() }`.
  It clones inputs, consumes one ordered step per attempt, and has no implicit
  empty-success fallback. `assertDone` rejects mismatched, extra or unused steps;
  a mismatch also produces adapter `transport_error`.
- `ScriptedFixtureAdapterOptions`: `XAdapterOptions` without `transport`, plus
  `steps: readonly FixtureStep[]`.
- `createScriptedFixtureAdapter(options)` returns `{ adapter, script }`, where
  `script` is the complete transport harness above.

### `scenarios.ts`

`createFixtureScenario(name: FixtureScenarioName): FixtureScenario` creates fresh
`{ name, operations, steps, rootRelations }`. `FixtureOperation` is a discriminated
union of `{ method: "resolveTarget", handle }`, `{ method: "fetchPage", request }`,
or `{ method: "lookupPosts", ids }`. It is an explicit caller-driven script, not
an orchestrator hidden inside an adapter method.

| Scenario name | Explicit attempts | Deterministic outcome |
|---|---:|---|
| `pagination` | 5 | Resolve, timeline/token/terminal page, mention, eligible-root quote |
| `ancestors` | 3 | True conversation/branches/cycle, missing 1399, later lookup fills 1399 |
| `identity-other` | 4 | Same post unknown → other → repeated other → sparse |
| `identity-target` | 4 | Same post unknown → target → repeated target → sparse |
| `unavailable` | 5 | Withheld, deleted, unknown, not-found, excluded repost |
| `revisit` | 3 | Same old eligible root: empty, empty, new quote |
| `faults` | 14 | 401/403/429/500/503/token/generic400/malformed/missing-time/transport/body faults |
| **Total** | **38** | All seven scenarios executed in the adapter suite |

Consumer composition (supply a deterministic clock and caller-owned contexts):

```ts
const scenario = createFixtureScenario("revisit");
const { adapter, script } = createScriptedFixtureAdapter({
  mode: "demo",
  steps: scenario.steps,
  rootRelations: scenario.rootRelations,
  clock,
  endpointRequestCapMs: 100,
});
for (const operation of scenario.operations) {
  const context = nextFixtureContext(); // revisit lane; explicit fixture deadline/signal
  if (operation.method === "resolveTarget") await adapter.resolveTarget(operation.handle, context);
  else if (operation.method === "fetchPage") await adapter.fetchPage(operation.request, context);
  else await adapter.lookupPosts(operation.ids, context);
}
script.assertDone();
```

`internal.ts` is not a consumer entry point. Its exported implementation helpers
are `failure`, `record`, `canonicalId`, `instantMillis`, `normalizedHandle`, and
the re-exported exception class. They validate requests/configuration, not posts.
Post/page/lookup payload interpretation and status decoding reuse the accepted
ST-03 `mapCandidatePage`/`mapCandidateLookup` unchanged. The only new response
shape decoded here is user resolution, which ST-03 did not implement.

## Candidate endpoint/parameter inventory — not verified capabilities

All descriptions use the candidate origin `https://api.x.com` only as metadata;
transport receives relative path/query descriptions and never contacts that host.

| Shared operation | Candidate GET path | Constructed query |
|---|---|---|
| Resolve | `/2/users/by/username/:username` | `user.fields=id,username` |
| Authored | `/2/users/:id/tweets` | `max_results`, optional `since_id`, `pagination_token` |
| Mentions | `/2/users/:id/mentions` | Same snowflake parameters |
| Eligible-root quotes | `/2/tweets/:id/quote_tweets` | Same snowflake parameters |
| Replies | `/2/tweets/search/recent` | `query=conversation_id:<stored conversation ID> is:reply -is:retweet`, `max_results`, optional exact frozen `start_time`, `next_token` |
| Lookup | `/2/tweets` | `ids` (deduplicated); no pagination/checkpoint |

All post requests add
`tweet.fields=id,text,author_id,lang,created_at,conversation_id,referenced_tweets,public_metrics,withheld`,
`expansions=author_id`, `user.fields=id,username,name`.
No `deleted` field request is claimed official; ST-03's explicit deletion signal
remains an invented fixture hypothesis.

Snowflake requests forward the frozen lower bound, never a current page's high
water. Reply requests use the real stored conversation ID, not the focal root ID,
and do not subtract overlap again. Local post filtering enforces exclusive
snowflake/time lower bounds even if candidate endpoint filtering is inclusive.
The source-page candidate boundary/opaque next token remain ST-03's outputs,
including excluded repost ordering keys. No focal/branch classification is
performed; sibling/pending/cycle facts pass through for the owning tasks.

Endpoint support, expansions, authentication, entitlement, minimum/maximum page
sizes, filtering, sorting, token lifetime, indexing, recent-window duration,
quota, price, host and content policy are **unverified**. No seven-day assumption
or backfill/completeness claim. `/2/tweets/search/all` is never constructed,
accepted by the low-level client, or used as fallback.

## Error, missing-ID and ownership boundaries

- 401/403 → `permission_denied`; 429 → `rate_limited` and ST-03's strictly parsed
  optional Retry-After; 5xx → `transient_upstream`. These do not read response
  bodies, so a malformed/stalled error body cannot turn a permission/rate failure
  into malformed content. No sleeps or automatic retries, including 5xx.
- `page_token_invalid` is only ST-03's exact candidate 400
  `errors[].parameters.pagination_token` signal **on a page call with a token**.
  Resolution/lookup/tokenless pages cannot report token expiry. Arbitrary/mixed
  400s and candidate `next_token` errors remain `invalid_payload`; recent-search
  token-expiry evidence is not invented or translated into ST-03's shape.
- Malformed JSON (`SyntaxError` during body consumption) → `invalid_payload`;
  send/body transport failures → `transport_error`; abort/timeout are distinct.
  Error text, payloads, headers and credential-shaped details are never reflected
  in the shared sanitized error.
- `lookupPosts` projects **only** successful `mapped.value.posts`. No unresolved/
  excluded wrapper, synthetic absence post, new shared DTO, or swallowed failure.
  Callers compare distinct requested IDs with returned `externalId`s, preserving
  missing IDs as discoverable/retryable debt. A returned unknown/bodyless post
  also does not prove ancestry resolution. Shared contracts cannot distinguish a
  missing item from an excluded repost; do not silently mark either resolved.
- Target freeze persistence, lease checks, budget permits, separate retry charges,
  commit guard/lane/host deadline calculation, checkpoints, page-cap enforcement,
  lookup continuations, tombstone lifecycle and root evidence ownership remain
  the caller's tasks. `RequestContext.deadline` must already be the effective
  deadline after those reservations. No settings are read to infer authorization.

## Explicit local limits

- Page size: integer **1–100**, local fixture bound, not verified X support.
- Lookup input: **1–100 entries**, canonical decimal strings; duplicates coalesce
  within one request. Empty/oversized/sparse/invalid input fails without sending.
  No chunking bypasses the one-attempt contract.
- Handle: ASCII letters/digits/underscore, **1–15** after input normalization;
  candidate-only local validation, not live capability evidence.
- IDs: ST-03-compatible canonical decimal strings, kept losslessly; comparisons
  use BigInt, never JS number.
- Endpoint cap: explicit integer **1–2,147,483,647 ms** (timer implementation
  bound); no zero/unlimited/default cap. Use a conservative cap and the caller's
  earlier per-method effective context deadline. Tests normally use 50/100 ms
  with a deterministic clock, **not approved production T11 measurements**.
- Per-method attempts: **0–1**; automatic retry/pagination/full-archive: **0**.

## Executed verification

Node `v26.12.1`, pinned TypeScript `5.9.3`. The initial worktree lacked Next and
TypeScript dependencies (`npm run typecheck`: `next: not found`). Reused the
existing checkout's installed dependencies via ignored `node_modules/` entry
symlinks, with no install, lockfile change, package download or network call.
An initial direct contract test command lacked `tsc` on PATH; rerun below fixes
the command rather than changing another task's tests. The first adapter run
found a test-helper spread evaluating its deliberate credential getter; corrected
the harness to pass that getter directly to the factory being tested.

```sh
npm run test:adapter
PATH="$PWD/node_modules/.bin:$PATH" node --conditions=react-server --test \
  src/lib/platforms/x/adapter.test.mjs \
  src/lib/contracts/contracts.test.mjs \
  src/lib/runtime/runtime.test.mjs \
  src/lib/platforms/x/fixtures/fixtures.test.mjs
npm run typecheck
git diff --check
```

- Adapter: **43 passed**, zero failed/skipped/cancelled.
- Combined relevant suites: **81 passed** = adapter **43** + ST-03 **25** +
  contracts **7** + unchanged runtime **6**; zero failed/skipped/cancelled.
- Full Next route generation + TypeScript check passed; diff whitespace passed.
- All seven scenarios ran, **38 scripted scenario attempts**; additional tests
  exercise malformed runtime inputs, concurrent freeze conflicts, body/connection
  cancellation, uncooperative transports, late responses, timer cleanup, A30
  target isolation, sparse evidence and missing fields.
- The review correction adds **9 tests** and augments existing abort/timeout
  cases with wall jumps: default/injected forward and backward adjustments,
  unchanged UTC Retry-After timestamps, conservative UTC expiry, shorter initial
  UTC reservation, unreset body deadlines, late timer callbacks and clock API
  validation. Four selected new regressions first failed against the reviewed
  implementation (premature timeout, missed elapsed timeout, rate error masked
  by timeout), then passed after the monotonic correction. Reproduce the selected
  regression command:

  ```sh
  node --conditions=react-server --test \
    --test-name-pattern='default clock separates|injected forward|monotonic cutoff|Retry-After timestamps' \
    src/lib/platforms/x/adapter.test.mjs
  ```

- Network-denial hooks cover module initialization/execution: fetch, HTTP(S),
  HTTP/2, TCP connect/listen, TLS, UDP send/bind, DNS lookup/resolve. Environment
  credential reads are trapped. **0 real network attempts; 0 credential reads.**
  No actual X or full-archive request; no real response/credential was provided.

A08/A09 are adapter error/single-attempt/input-preservation evidence, not proof of
database checkpoint recovery or UI rendering. A14 is explicit unverified
capability metadata, not UI integration. A30 exercises the adapter gate using
caller-supplied scoped evidence, not persisted root selection. Identity scenarios
test shared classification/merge helpers, not storage reconciliation/read models.
Deadline tests prove the adapter boundary, not a measured hosted runtime.

ST-12/ST-17 may consume these scripts; collection/runtime integration and
PostgreSQL/browser/quality acceptance remain separate. E1/E2/E4/E5, ST-19 bounded
verification, real-content policy, Live acceptance and publication are still
blocked. Parent created the original Draft PR; this follow-up is authorized to
reply and request re-review on that same PR after push, not create another PR.
No external review wait is part of this assignment.
