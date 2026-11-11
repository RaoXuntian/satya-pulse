# ST-03 X mapping: offline acceptance and handoff

## Status and provenance

**2026-11-07: ST-03 synthetic-only implementation and local contract acceptance passed.**
Copilot is the sole implementation/test owner for this reassignment; no Cursor or
sub-agent was invoked. The explicit reassignment overrides the historical routing
in `Plan.md`, not its technical requirements. `Plan.md` and `Design.md` remain normative.
This is not human approval, downstream integration acceptance, X capability evidence,
Live acceptance, or release authorization. The existing PR remains Draft and unmerged.

- Exact candidate input: `f822121a2e8be8ee31ebf70c84709a9c0964abba`.
- Original ST-01 contract input / merge base: `120445c180f30ebc0ba5d351397fec161a820d83`.
- Main compatibility input, merged into the original branch:
  `dc708c74e3eaa5a254e8528efcbef2144942c491`.
- Branch: `cursor/st-03-x-fixtures-36e7`; existing Draft PR: `#11`.
- Worktree: `/root/.copilot/session-state/7fdca0d8a5f74646b2f77d6b9ac2d6b0/files/st03`.
- Shared DTOs and identity implementation are unchanged. Runtime, application,
  package/config files and contract test changes enter only through the main merge;
  no ST-02/04/06/07 implementation was edited.
- Complete historical evidence read: sibling `pr-reviews.json`,
  `data.repository.p11.reviews.nodes` (10 reviews, including collapsed findings) and
  `reviewThreads.nodes` (all four threads and replies, regardless of resolved state);
  sibling `pr11-discussion.json` (entire body and comments). Latest GitHub reviews
  were also checked before editing.

The original PR body described only the first 12-test revision; this handoff replaces
that stale implementation status. Review-request outcome and exact delivered commit
are recorded in the updated PR body after push.

## Owned paths and boundaries

All paths below are relative to the worktree.

| Path | Responsibility |
|---|---|
| `src/lib/platforms/x/fixtures/map-payload.ts` | Pure candidate JSON/status decoding and identity-only merge |
| `src/lib/platforms/x/fixtures/payloads.ts` | Invented synthetic responses, not captured X traffic |
| `src/lib/platforms/x/fixtures/structural-fixtures.ts` | Shared global edge, two target scopes, expected branch facts |
| `src/lib/platforms/x/fixtures/index.ts` | Public fixture exports |
| `src/lib/platforms/x/fixtures/fixtures.test.mjs` | Existing 12 tests retained, 13 additional regressions/acceptance tests |
| `src/lib/platforms/x/fixtures/contract-compatibility.typecheck.ts` | Compile-only assertions against shared adapter, store and read DTOs |
| `docs/st-03-x-mapping.md` | This specification, disposition and reproducible handoff |

Imports reuse `AdapterResult`, `AdapterErrorCode`, `NormalizedPost`, `NormalizedPage`,
`Boundary`, `Reference`, `PostMetrics`, `PostEdge`, `EdgeTargetScope`, and scalar
types from `src/lib/contracts/`. Identity and membership tests call the existing
shared functions, never a parallel Boolean or three-state classifier.

`src/lib/runtime/{index,demo,environment}.ts` was read and revalidated unchanged.
Its Demo bootstrap still has an empty store and adapter; it does **not** load these
fixtures. Live remains `live_unavailable`, with no store/adapter or sample fallback.
No runtime wiring, real adapter, network retry, focal walk, transaction, or storage
lifecycle behavior is implemented here.

## Candidate API and JSON schema

These are deliberately restricted fixture hypotheses, **not verified official API
schemas**. No request, credential acquisition, real content collection or deployment
occurred. No route host, entitlement, authentication, rate/price, window, page size,
filter, ordering or token-lifetime capability has been established.

| Purpose | Candidate route | Decoder / ordering |
|---|---|---|
| Resolve target | `GET /2/users/by/username/:username` | Candidate only; no resolution decoder or verified response fixture |
| Authored timeline | `GET /2/users/:id/tweets` | `mapCandidatePage`, `snowflake` |
| Mentions | `GET /2/users/:id/mentions` | `mapCandidatePage`, `snowflake` |
| Root quotes | `GET /2/tweets/:id/quote_tweets` | `mapCandidatePage`, `snowflake` |
| Conversation replies | `GET /2/tweets/search/recent` using stored conversation ID | `mapCandidatePage`, `time` |
| Requested IDs | `GET /2/tweets?ids=` | `mapCandidateLookup`; never a checkpoint |

Full-archive is excluded, including fallback. ST-06/ST-19 must verify real endpoint
schemas separately; a fixture pass cannot justify sending these candidate requests.

### Successful envelope

- Page: object with `data: Item[]`, optional `includes` object and optional `meta`
  object. A 200 page that omits `data` is an empty success when `meta.result_count`
  is the number `0` and `errors` is absent: zero posts, and a null next token when
  `meta.next_token` is absent or null. Any other omitted `data`, including metadata
  without that count, fails. A present non-array `data` fails. Any present `errors`
  field fails, including an empty array or non-array.
- Lookup: object with at least one of `data: Item[]` or `errors: ItemError[]`.
  Absent counterparts mean empty arrays; present non-arrays fail.
  `{data: []}`, `{errors: []}` and both empty arrays are intentional empty results.
  `{}`, metadata alone, null and non-object bodies are malformed.
- Optional `includes.users` is an array of objects with unique canonical decimal
  string `id`; `username` and `name` may be absent, null, or strings. Blank strings
  normalize to null. All supplied user entries are validated, including unused
  ones; duplicate IDs fail instead of allowing last-write-wins identity.
- Page `meta.next_token` is absent/null or a nonblank opaque string; `"invalid"`
  is a valid token. Lookup does not interpret pagination metadata.
- Unused envelope/expansion metadata is discarded, never copied to normalized posts.

### Item fields

The allowlist is `id`, `text`, `author_id`, `conversation_id`, `created_at`, `lang`,
`public_metrics`, `referenced_tweets`, `withheld`, `deleted`, and
`edit_history_tweet_ids`. That edit-history field is accepted and discarded; it is
not validated and is not copied onto normalized posts. Other unknown item fields
fail closed.

| Field | Candidate rule |
|---|---|
| `id` | Required canonical decimal string; never coerce numbers or leading zeros |
| `author_id` | Absent/null means no ID evidence; supplied strings must be canonical |
| `conversation_id` | Absent or canonical decimal string; never substitute focal/root ID |
| `created_at` | UTC ISO string, zero to three fractional digits; exact calendar round-trip required |
| `text` | Required string for available content, including present empty string; bytes are not normalized |
| `lang` | Absent/null/string, blank becomes null |
| `public_metrics` | Optional object; each known count absent/null or nonnegative safe integer |
| `referenced_tweets` | Optional array of canonical IDs with `replied_to`, `quoted`, `retweeted` types |
| `withheld` | Explicit object is a candidate unavailable signal; malformed value fails |
| `deleted` | Only explicit `true` is a candidate deletion signal; not a verified X field |
| `edit_history_tweet_ids` | Official default field; accepted and discarded, never stored |

Metric mappings are `like_count → likeCount`, `retweet_count → repostCount`,
`reply_count → replyCount`, `quote_count → quoteCount`. Missing metrics become null;
reported counts are never relabeled as collected counts.

Exact duplicate references collapse. Different parents of the same reference type
fail rather than choosing an arbitrary ancestry. A `retweeted` reference combined
with another reference type fails as ambiguous; a quote alone is retained. Cycles
and missing parents remain structural facts for later focal classification.

Only pure reposts are excluded from posts. Supplied fields are still validated,
and page reposts require string text and source time before affecting a boundary.
Lookup reposts may omit text/time because no post is emitted. Page IDs must be unique.

Available content always requires its real source timestamp. All page items,
including unavailable content and excluded reposts, require timestamps. Only
bodyless lookup placeholders can emit `postedAt: null`.

`withheld`/`deleted` items emit null text, retaining valid identity/reference facts.
An ID-only lookup item (also permitting absent/null author ID) has `unknown`
availability, not proof of deletion. Other incomplete available items fail.
Missing author expansions remain null; endpoint, mention text and display name
never supply identity. Every normalized `url` is null.

### Error interpretation

| Input | Result |
|---|---|
| 401/403 | `permission_denied`; body is ignored, never content deletion |
| 429 | `rate_limited`; optional parsed retry instant, no sleep or retry |
| 500–599 | `transient_upstream` |
| 400 with nonempty errors consisting exclusively of `parameters.pagination_token: nonblank string[]` | Candidate `page_token_invalid` |
| Other/malformed/mixed 400 errors | `invalid_payload`, not guessed expiry |
| Other non-200 status | `invalid_payload` |
| Lookup exact `title: "Not Found Error"` for a requested `resource_id` | Unresolved absence only |
| Other lookup error title, service/unavailability/deletion prose, wrong resource, duplicate or unrequested ID | `invalid_payload` |

`resource_type`, if supplied on a not-found error, must be `"tweet"`
(case-insensitive). Ambiguous details never establish deletion, even under the
exact not-found title. No `errors[]` entry creates an availability placeholder.
Only explicit item signals can do that. Request-level failures and sanitized
adapter errors contain no body, detail, raw payload or invented posts.

Retry parsing accepts digit delta-seconds with a valid supplied clock or strict
IMF-fixdate with calendar/weekday round-trip. Invalid/overflowing values return
null, never throw. Obsolete HTTP-date forms are not supported by this restricted
candidate; no actual header support is claimed.

## Local interfaces and integration decision

Public import path: `src/lib/platforms/x/fixtures/index.ts`.

```ts
mapCandidatePage(response, "snowflake" | "time", now?)
// AdapterResult<NormalizedPage>

mapCandidateLookup(response, requestedIds, now?)
// AdapterResult<LookupMapping>

mergeSparseIdentity(stored, observed)
// { ok: true, post: NormalizedPost }
// | { ok: false, reason: "external_id_mismatch" | "author_id_conflict" }
```

`CandidateHttpResponse` is local transport-shaped input:
`{ httpStatus: number; body: unknown; retryAfterHeader: string | null }`.
`now` is an explicit UTC instant, default null, used only for retry arithmetic.
No mapper reads a clock, environment, database or network.

`LookupMapping` is a **local diagnostic wrapper**, not a new domain/adapter DTO:

```ts
{
  posts: readonly NormalizedPost[];
  unresolvedIds: readonly ExternalId[];
  excludedPureRepostIds: readonly ExternalId[];
}
```

On success these are disjoint, duplicate-free partitions of distinct requested IDs.
Data and error IDs must be requested; conflicting duplicate results fail atomically.
Requested IDs absent from both arrays become unresolved without fabricated posts.
Bodyless unknown/unavailable posts appear in `posts`, but their presence does **not**
establish ancestry resolution. Repost exclusion also does not prove a parent chain.

**Accepted local boundary:** retain this wrapper only inside offline mapping/tests.
The shared `PlatformAdapter.lookupPosts` still returns
`Promise<AdapterResult<readonly NormalizedPost[]>>`; a later adapter can explicitly
project successful `value.posts` and preserve failures unchanged. It must not pass
the wrapper to `SyncStore.applyLookupContinuation`, whose final argument is the
same shared post array and which receives requested IDs separately. Missing IDs
are recoverable by comparing requested/returned IDs. Distinguishing an excluded
repost from a missing response across that boundary is **not encoded** in the
shared DTO: any production need for that diagnostic requires contract-owner
coordination, not silently adding fields. No such adapter/projection is installed.

`contract-compatibility.typecheck.ts` proves exact page/post/identity/store parameter
compatibility and uses `@ts-expect-error` to prove the local lookup wrapper is not
assignable to the shared adapter result. It is compile-only, not an adapter factory.

`mergeSparseIdentity` consumes already normalized posts, preserves every stored
nonidentity field and returns a new object. Null/blank later identity fields preserve
validated stored values; nonblank evidence can enrich/correct a cached handle.
Different post IDs reject with `external_id_mismatch`. Different **known author IDs
on the same post** reject with local `author_id_conflict` rather than mixing a new
ID with an old handle/name. Unknown-to-known enrichment remains supported, including
stronger IDs overriding prior handle classification through the shared classifier.
Failures contain no raw evidence and are not new shared error codes.

The helper is not a storage upsert or lifecycle merge. In particular it deliberately
does not apply observed text/availability, clear bodies, reconcile authored links,
invalidate aggregates, or prove a lease. Callers must not use it to bypass the
separate ST-04/ST-09 atomic lifecycle requirements.

## Review disposition and architecture evidence

All earlier tests remain. Historical findings were rechecked, not waived because
their threads were resolved or their overview said “No open issues.”

| Historical concern | Current evidence |
|---|---|
| Impossible calendar timestamps | Calendar round-trip regression |
| Oversized/non-HTTP Retry-After | Null fallback on both mapper paths; valid strict HTTP date |
| Unrequested lookup posts/reposts; omitted requested IDs | Membership rejection and partial/empty unresolved tests |
| Repost validation before exclusion | IDs, time and text validated; ambiguous mixed references rejected |
| Any page-level `errors` | Existing malformed-container regression |
| Exact not-found before deletion hints | Not-found with speculative detail stays unresolved |
| Non-tweet availability errors | Rejected, no post placeholder |
| Opaque token `"invalid"` | Accepted as data, not a string sentinel |
| Ambiguous deletion/service-unavailable prose | Lookup failure, not body-clearing evidence |
| Malformed empty lookup | Missing containers fail; explicit empty arrays remain unresolved success |
| Latest architectural request | Shared type assertions, partition tests, identity-only semantics and integration limits above |

Additional issues found and fixed during this acceptance: conflicting known author
IDs during sparse merge; ambiguous duplicate user expansions; null sparse identity
fields; unsafe metrics; duplicate page IDs/conflicting parent types; malformed/mixed
pagination error parameters; malformed repost text and mixed repost/quote references.

| Design cases / boundary | Offline evidence, not downstream completion |
|---|---|
| A01, A29, A41 | True conversation/focal context, sibling and deep references, cycles and missing parents; no focal walker |
| A04, A06 | BigInt `"100" > "99"` and IDs above safe-number precision; empty boundary null; no checkpoint implementation |
| A08–A10 | Permission/rate/upstream classification; retry orchestration not tested or implemented |
| A15–A16 | One external edge, two scoped targets; database uniqueness not claimed |
| A28 | Decoded unavailable/deleted text stripped; no persistent resurrection prevention claim |
| A45, A60–A63 | Shared identity vectors; unknown mention/reply/quote; enrichment separately to target and other; idempotency; target-relative classification |
| A27 compatibility | Existing runtime tests remain green: Demo isolation, explicit Live failure, zero network attempts |

Unknown identity remains separate from unknown availability. Membership checks use
shared `isConfirmedFeedbackMember` / `isUnknownIdentityMember`; the tests do not
claim Feed/Overview aggregate integration or independent analysis quality.

## Commands and actual outcomes

Run from the worktree above. Node `v26.12.1`, pinned TypeScript `5.9.3`.
The first fixture run failed because the worktree had no local TypeScript package.
Restored the merged lockfile without dependency edits:

```sh
npm ci --ignore-scripts --no-audit --no-fund --cache .test-build/npm-cache
```

The fixture harness now compiles with `node_modules/typescript/bin/tsc`, not the
previous external compiler shim/cache. Build scratch is under `.test-build/` in
the repository and is cleaned after tests. Network-denial hooks cover fixture
module initialization and mapping across fetch, HTTP(S), HTTP/2, TCP, TLS, UDP and
DNS; no network attempts occurred.

```sh
PATH="$PWD/node_modules/.bin:$PATH" node --conditions=react-server --test \
  src/lib/platforms/x/fixtures/fixtures.test.mjs \
  src/lib/contracts/contracts.test.mjs \
  src/lib/runtime/runtime.test.mjs
npm run typecheck
git diff --check
```

- Combined suite: **38 passed, 0 failed**: fixtures **25**, shared contracts **7**,
  unchanged runtime **6**. Fixture compilation includes the type-level acceptance.
- `npm run typecheck`: route type generation and full TypeScript check passed.
- `git diff --check`: passed.
- Initial expanded regressions exposed mapper failures; fixes were applied and the
  same combined suite was rerun successfully. This is executed evidence, not a test plan.
- `npm test` alone still selects only ST-01/ST-02 suites; use the explicit combined
  command above for ST-03. Package script ownership was not changed.

## Remaining gates

Candidate schemas, routes and availability/token signals remain unverified.
ST-06/ST-07 implementation and downstream adapter/storage/focal/query integration
remain separate tasks. No Postgres transaction, lifecycle persistence, host,
browser, independent quality, real data or Live acceptance result is claimed.

E1/E2 endpoint/window evidence, E4 host evidence, P11/E5 retention/deletion and
permitted-analysis policy, T11 dependent runtime budgets, Q2 thresholds/data, explicit
Live acceptance and publication authorization remain gated. No credentials were
requested, real bodies collected, X request sent, deployment made, main written,
new PR opened or PR merged.
