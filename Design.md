# Satya Pulse: Technical Design

## 1. Authority, scope, and interpretation

This is the final English technical baseline derived from the owner's accepted R5 plan. [Plan.md](Plan.md) owns delivery sequencing and agent assignments. This document consolidates the R3 model and R5 corrections so implementers do not need to reconstruct current behavior from conflicting historical drafts.

The original [R5 design](docs/design-r5.md), [R5 disposition](docs/design-r5-disposition.md), and [R3 design](docs/design-r3.md) preserve their original text beneath historical-status notices for provenance. The owner's 2026-11-06 approval supersedes their pre-approval status wording, not their warnings about unverified capabilities. No code, benchmark, evaluation, or external capability is claimed to exist.

The owner's identity-contract correction on 2026-11-06 replaces the Boolean author test with `target | other | unknown`. Unknown identity is not evidence of another user; only `other` may enter confirmed feedback. This correction applies to the current English contracts, not the historical review text.

Normative words:

- **MUST** identifies a correctness or authorization requirement.
- **Default** identifies an accepted configurable starting value, not measured capacity.
- **Gate** requires actual affirmative evidence or authorization before the activity.
- **Refinement** makes an R5 implementation seam concrete without changing its behavior; module names and storage type spellings are refinements.

The v1 target is X `@satyanadella`. Only authored/mention roots and their configured descendants/quotes are collected. No scraping, full-archive, background worker, cron, or independent deletion sweeper is introduced.

## 2. Architecture and module ownership

```text
Browser: Overview / Feed / Detail / Targets
                    |
        authenticated Next.js routes
                    |
      mode + authorization composition
         /                         \
  bounded read models        synchronous SyncJob
         |                    /      |       \
    classify(target)    analyzer  collection  lease/budgets
         |                           |
         |                 normalized PlatformAdapter
         |                    /              \
         |              FixtureAdapter     XAdapter
         |              (Demo only)       (gated Live)
         +-------------------+----------------+
                             |
                 transactional store interface
                      /                 \
            isolated Demo store       Postgres
```

Use Next.js App Router, TypeScript, Tailwind, and shadcn/ui. Use the existing slate/teal visual direction, IBM Plex Sans/Mono, subtle grid/gradient, and chart-centered Overview. Declare Postgres where required by the host, but verify injection and migration support rather than assuming them.

| Boundary | Responsibility | Primary task owner |
|---|---|---|
| `src/lib/contracts/` | Domain types, normalized inputs, DTOs, errors, interfaces | ST-01 / Copilot |
| `src/lib/runtime/` | Explicit mode, server-only configuration, composition | ST-02 / Copilot |
| `src/lib/db/`, `src/lib/store/`, `db/migrations/` | Constraints, transactions, repositories, Demo parity | ST-04 / Copilot |
| `src/lib/sync/lease.ts`, `budget.ts` | Fenced writes, clocks, request/time permits | ST-05 / Copilot |
| `src/lib/platforms/x/` | Official requests, payload decoding, synthetic X fixtures | ST-03, ST-06 / Copilot |
| `src/lib/collection/` | Identity, scope, streams, pages, ancestors, lifecycle, revisit | ST-07, ST-08, ST-09, ST-12 / Copilot |
| `src/lib/sync/job.ts` | Complete discovery/analysis/revisit orchestration | ST-12 / Copilot |
| `src/lib/analyze/` | Pure analysis and persisted catch-up | ST-10, ST-11 / Copilot |
| `src/lib/queries/` | Single shared classification and read-model layer | ST-13 / Copilot |
| `src/lib/access/` | Authorization records, runtime gates, host integration | ST-14 / Copilot |
| `src/app/api/` | Validated transport boundary, not a second domain implementation | ST-15 / Copilot |
| Dashboard routes and `src/components/` | Presentation using shared DTOs | ST-16 / Copilot |

The paths above are implementation targets, not claims that the files already exist. The storage owner owns generic repository primitives; collection owners supply mutation plans and use those primitives. They do not independently create competing migrations or bypass the store.

## 3. Modes, configuration, and defaults

### 3.1 Mode boundary

`mode` is explicitly `demo | live`. A requested mode is a selector, not permission to access that mode.

| Condition | Required behavior |
|---|---|
| Demo | Synthetic fixture store only; no X HTTP, no Live connection, persistent Sample Data banner |
| Live requested, prerequisites missing | Explicit `live_unavailable` error and no sample rows |
| Live database/API fails | Preserve the last committed real state; display the error/coverage gap; never switch stores |
| No `DATABASE_URL` | Demo remains possible; Live persistence is unavailable |
| Existing Live rows requested | Read-specific authorization and P11/E5 apply; reading MUST NOT trigger X |

Compose the store and adapter on the server. Do not let a client query string bypass a gate or provide a database URL. Demo and Live use separate store instances; no shared fixture seed runs against the Live database. The Demo adapter simulates normalized responses without opening sockets to X.

Keep `X_BEARER_TOKEN` and database credentials server-only, never `NEXT_PUBLIC_*`, logs, browser bundles, fixtures, or git. A send-enabled flag is necessary for Live HTTP but does not replace authorization. Read-only Live access must not require constructing an HTTP-enabled client.

### 3.2 Configuration contract

ST-01 defines a validated immutable configuration snapshot for each job. Endpoint-specific caps and host constraints are configuration with provenance, not guesses in adapters.

| Key / original ID | Default or requirement |
|---|---|
| `maxReplyDepth` / P1 | 3 |
| `expandQuoteReplies` / P2 | false; quote roots must have an authored/mention link |
| `maxNewRoots`, `maxRevisitRoots`, `maxPagesPerStream` / T3 | 20, 30, 5 |
| `revisitTtl` / P7, T8 | 14 days from enrollment; no sliding extension |
| `baseVisitInterval`, `maxVisitInterval` / P8, T2 | 12 hours, 48 hours |
| `searchOverlap` / T1 | 30 minutes on a new time window only |
| `maxRuntime`, `finalizeReserve`, `leaseGrace` / T4 | 25 seconds, 2 seconds, 5 seconds |
| `maxHttpAttempts`, `maxAnalyses` / T4 | 80, 200 per job |
| `maxLookupIdsPerRoot`, `parentSafetyHops` / T4 | 20 per root visit, 30 |
| Requested page size / T4 | 100 only where the verified endpoint permits it |
| `initialAnalysisShare` / T10 | 20% of usable runtime when backlog exists |
| Discovery/revisit split / T10 | Half of remaining collection time and HTTP budget each when revisits are due |
| `analyzerVersion` / T5 | `heuristic-lexicon-1` |
| Feed/thread page size | Default and maximum 20 |
| `perAnalysisBudget`, per-endpoint `requestCap`, `commitGuard` / T11 | Positive values below the relevant phase budget; values must be established before the dependent implementation runs |
| `hostRequestLimit`, transaction time limits | Measured E4 evidence; unknown is not infinite |
| Initial stream boundary | Endpoint-supported, explicitly recorded bootstrap scope; do not invent a universal history window |

Reject invalid configuration with a typed error. Zero does not mean unlimited. Runtime parameters may be tightened to actual endpoint/host limits; any change to product coverage must be explicit, not disguised as a performance optimization.

Use UTC timestamps for persisted time and a monotonic elapsed clock for in-process deadlines. Inject clocks into tests. Reconcile elapsed deadlines with database wall-clock lease expiry; never extend a job's overall runtime by restarting a timer after a retry.

## 4. Domain types and persistence

### 4.1 Scalar and enum rules

Internal IDs are database-generated UUIDs. Platform IDs are canonical decimal strings at JSON/TypeScript boundaries and text in storage; validate them and compare X snowflakes using `BigInt`, never JavaScript `number` or lexical string ordering. Store timestamps as `timestamptz` and serialize UTC ISO-8601.

| Type | Values |
|---|---|
| `Platform` | `x` in v1 |
| `Availability` | `available`, `unavailable`, `deleted`, `unknown` |
| `AuthorIdentity` | `target`, `other`, `unknown`; derived relative to a target, not a global post property |
| Link relation | `authored`, `mention` only |
| Edge type | `replied_to`, `quoted` |
| Persisted attribution | `in_focal`, `pending_ancestor`, `beyond_depth` |
| Classifier-only results | `is_focal`, `out_of_focal`, `different_conversation` |
| Sentiment | `positive`, `neutral`, `negative`, `uncertain` |
| Analysis validity | `ok`, `low_confidence`, `unsupported_lang`, `empty` |
| Job status | `running`, `succeeded`, `partial`, `failed`, `interrupted` |
| Stream/coverage status | `not_run`, `in_progress`, `complete`, `truncated`, `failed`, `recovery_required` |
| Revisit status | `active`, `expired`; no `retired_empty` |
| Lookup status | `open`, `resolved` |

Use CHECK constraints or database enums plus runtime decoders. Do not cast unvalidated API JSON to these types.

### 4.2 Tables, keys, and required fields

| Table | Identity and constraints | Required content |
|---|---|---|
| `watch_targets` | UUID PK; unique `(platform, handle)` after case normalization | `platform`, `handle`, nullable frozen `external_user_id`, `display_name`, `enabled`, creation/update timestamps |
| `posts` | UUID PK; unique `(platform, external_id)` | Author external ID/handle/name, nullable body, language, URL, `posted_at`, nullable `conversation_id`, reported metrics, availability, collection/update timestamps, `text_hash` |
| `post_target_links` | Unique `(post_id, watch_target_id)`; FKs to posts/targets | Nonempty relation set restricted to authored/mention; `discovered_via` |
| `post_edges` | UUID PK; unique `(platform, from_external_id, to_external_id, edge_type)` | Nullable internal `from_post_id`/`to_post_id`; required external IDs and edge type; no target column |
| `edge_target_scopes` | Unique `(edge_id, watch_target_id, root_external_id)` | Edge/target FKs, root external ID, attribution; optional known depth and update timestamp |
| `analyses` | Unique `(post_id, analyzer_version)` | Current-input `text_hash`, sentiment, nullable score, deduplicated themes, language, validity, update timestamp |
| `sync_checkpoints` | Unique `(watch_target_id, stream_key)` | Cursor kind, completed boundary, complete open-window tuple, stream state/reason and update timestamp |
| `revisit_roots` | Unique `(watch_target_id, root_external_id)` | Nullable root internal ID; enrollment/expiry/due/last-visit timestamps; empty streak; last engagement; state/gap warning; `last_attempt_at`, `last_attempt_seq` |
| `sync_jobs` | UUID PK; no unique index on `status=running` | Mode, status, manual trigger, start/finish times, configuration/budget snapshot, counts, sanitized errors and coverage |
| `sync_lease` | One singleton row per isolated store | Nullable owner job FK, monotonically increasing epoch, nullable expiry, monotonically increasing global revisit attempt sequence |
| `ancestor_lookups` | Unique `(watch_target_id, root_external_id, missing_external_id)` | State, creation/last-attempt timestamps, attempt count, last error code; no copied raw body |
| `analysis_cursor` | One row per target | Last traversal `(posted_at, external_id)`; not a completed-analysis watermark |
| `analysis_attempts` | Auditable attempt identity; FKs to post/job | Post ID, input hash, analyzer version, job ID, attempt time, optional error code; no body |

`discovered_via` is one of `timeline | mentions | search | quote_endpoint | lookup`. Demo fixtures pass through the same normalized source categories. Re-observation preserves independently established mention links; the derived authored relation is reconciled with current identity under section 6.1 rather than blindly unioned forever.

Nullable author fields represent missing evidence. Sparse responses must not erase already validated author IDs/handles merely because an expansion is absent or a field is null/blank; explicit lifecycle policy remains separate. Enrichment updates the existing post and recomputes affected target-relative identity without changing content/edge identity.

There is no `posts.kind`, no `posts.watch_target_id`, and no target ID on `post_edges`. An edge is a global content fact; target/root relevance lives in scopes. Resolving a missing parent fills an internal ID without changing the external edge key.

Hash the exact decoded body UTF-8 bytes with SHA-256; do not normalize case or whitespace before hashing. An absent/unavailable body has no analyzable hash; a present empty string has its own hash and can yield `empty`. Preserve reported metrics as reported, not as local collection counts. Do not retain raw API payloads.

`validity=ok` requires positive/neutral/negative, never uncertain. Numeric scores, when provided, are finite and in `[-1, 1]`; v1 may leave scores null rather than invent calibration.

### 4.3 Indexes and integrity

Create indexes supporting:

- Post lookup by platform/external ID and deterministic `(posted_at, external_id)` traversal.
- Target links by `(watch_target_id, post_id)`.
- Scope lookups by target/attribution/root and edge, without join-induced duplicate posts.
- Parent-edge traversal by external source/target IDs.
- Due roots by target/state/due time and attempt sequence; the scheduler still applies all eligibility predicates.
- Open lookups by target/root/state, `last_attempt_at NULLS FIRST`, creation time, external ID.
- Effective analysis lookup by post/version/hash and lookup of current backlog.
- Jobs by start time and target stream checkpoints by their unique key.

Postgres textual external IDs require numeric ordering where order matters, for example validated decimal-to-`numeric` comparison or a length-plus-lexical canonical-decimal key. Use the same order in SQL, cursors, and Demo; do not assume a text index gives snowflake order.

Do not delete a global post because one root proves it is a side branch. Delete only that `(target, root)` scope. Rows with no links/scopes are invisible to target queries. This is query isolation, not a retention policy; P11/E5 still govern any real body left in storage.

### 4.4 Store contract

ST-04 exposes domain repositories rather than exposing a database client to every agent:

```text
beginJob(config, mode) -> LeaseToken | Busy
withLease(token, writeDeadline, transactionCallback) -> result | LeaseLost | DeadlineExceeded
commitPage(token, PageMutationPlan, expectedCheckpoint) -> committed checkpoint
applyLookupContinuation(token, lookupKey, responseCandidate) -> continuation outcome
selectDueRoots(target, now, cap) -> eligible ordered roots
selectAnalysisCandidate(target, cursor, version) -> candidate | none
readTargetClassification(target, filters, page) -> target-scoped rows
finishJob(token, finalStatus, coverage) -> completion | LeaseLost
```

`expectedCheckpoint` prevents committing a stale page against a different window/pass. `writeDeadline` distinguishes content writes from finalization within the reserved interval. Network calls and analysis computation MUST occur outside repository transactions.

The Demo store uses one mutex around equivalent atomic operations and rollback-on-failure semantics. It must not use a weaker check-then-write protocol. Migrations initialize the singleton lease row before the application can accept sync.

## 5. Shared adapter and transport contracts

### 5.1 Normalized platform boundary

These are specification shapes for ST-01, not installed application code:

```ts
type Mode = "demo" | "live";
type ExternalId = string;
type Instant = string;
type StreamKey =
  | "authored_timeline"
  | "mentions"
  | `quotes:${string}`
  | `replies:${string}`;

type Availability = "available" | "unavailable" | "deleted" | "unknown";
type AuthorIdentity = "target" | "other" | "unknown";
type Reference = {
  type: "replied_to" | "quoted" | "retweeted";
  externalId: ExternalId;
};

interface NormalizedPost {
  externalId: ExternalId;
  authorExternalId: ExternalId | null;
  authorHandle: string | null;
  authorName: string | null;
  text: string | null;
  lang: string | null;
  url: string | null;
  postedAt: Instant | null;
  conversationId: ExternalId | null;
  availability: Availability;
  references: readonly Reference[];
  metrics: {
    likeCount: number | null;
    repostCount: number | null;
    replyCount: number | null;
    quoteCount: number | null;
  };
}

type Boundary =
  | { kind: "snowflake"; value: ExternalId | null }
  | { kind: "time"; value: Instant | null };

interface PageRequest {
  targetExternalId: ExternalId;
  stream: StreamKey;
  rootExternalId: ExternalId | null;
  conversationId: ExternalId | null;
  lowerBound: Boundary;
  pageToken: string | null;
  requestedPageSize: number;
}

interface RequestContext {
  jobId: string;
  epoch: string;
  lane: "discovery" | "revisit";
  deadline: Instant;
  signal: AbortSignal;
}

interface NormalizedPage {
  posts: readonly NormalizedPost[];
  nextToken: string | null;
  candidateBoundary: Boundary;
}

type AdapterErrorCode =
  | "permission_denied"
  | "rate_limited"
  | "transient_upstream"
  | "page_token_invalid"
  | "invalid_payload"
  | "request_timeout"
  | "request_cancelled"
  | "transport_error";

type AdapterResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      error: {
        code: AdapterErrorCode;
        httpStatus: number | null;
        retryAfter: Instant | null;
      };
    };

interface PlatformAdapter {
  resolveTarget(
    handle: string,
    context: RequestContext
  ): Promise<AdapterResult<{ externalId: ExternalId; handle: string }>>;
  fetchPage(
    request: PageRequest,
    context: RequestContext
  ): Promise<AdapterResult<NormalizedPage>>;
  lookupPosts(
    ids: readonly ExternalId[],
    context: RequestContext
  ): Promise<AdapterResult<readonly NormalizedPost[]>>;
}
```

Each adapter method performs at most one HTTP attempt. The caller must obtain a fresh budget permit and validate its lease before every attempt, including identity lookup, retry, and ancestor lookup. No hidden retries, prefetching, or background refresh occur in the client.

Both author ID and handle may legitimately be absent from a normalized item. Preserve that absence; do not infer an author from the endpoint, root, mention text, display name, or null equality. `AuthorIdentity` is computed after matching the item to a particular target, and is exposed by target-scoped read DTOs rather than attached globally to `NormalizedPost`.

Validate response IDs, required fields, references, timestamps, and token types at runtime. Reject a malformed page without advancing its checkpoint; do not convert it to an empty successful page. `postedAt=null` is allowed only for a bodyless lookup placeholder that cannot contribute a time watermark. New available content requires its actual source timestamp; do not substitute collection time.

### 5.2 X mapping owned by the Copilot X-module task

Candidate official surfaces are user-by-username resolution, user timeline, mentions, quote tweets, recent conversation search, and ID lookup. Their current routes, authentication, parameter support, access tier, quotas, and fees must be verified under E1, not assumed from this list.

Request the verified equivalents of ID, author, text, language, creation time, conversation ID, referenced posts, and public metrics, plus author handle/name expansions. Resolve a target ID once and freeze it.

- Timeline, mentions, and quotes use snowflake checkpoints only if the endpoint supports the verified filtering contract.
- Reply search uses the true conversation ID and the frozen time boundary.
- Full-archive is not called, including as a fallback.
- Pure reposts do not create posts or roots; quotes remain eligible under their own relation.
- `candidateBoundary` reflects the source page's valid ordering keys even when some candidates are excluded from storage. This does not authorize persisting irrelevant candidates.

HTTP errors, lookup-level unavailable items, and malformed payloads are different. The adapter must not label arbitrary 400 responses as token expiry or convert 401/403 into content deletion.

## 6. Identity and focal attribution

### 6.1 Target identity

`classifyAuthorIdentity(post, target): AuthorIdentity` is a total three-state function:

| Evidence, evaluated in order | Result |
|---|---|
| Both target and post author external IDs exist and are equal | `target` |
| Both external IDs exist and differ | `other`, regardless of handles |
| At least one external ID is missing, but both normalized handles are nonempty and equal case-insensitively | `target` using the existing handle fallback |
| At least one external ID is missing, but both normalized handles are nonempty and differ | `other` using the existing handle fallback |
| Neither comparison has sufficient evidence | `unknown` |

Normalize handles before testing presence; null, empty, and whitespace-only handles are missing, not comparable values. One known ID without a comparable ID or two usable handles is still unknown. A display name, source endpoint, or mention/edge relation cannot supply the missing author identity.

Use this one function for authored classification and feedback eligibility. Create/expose an authored relation only for `target`; admit otherwise qualifying feedback only for `other`. Never use the negation of a target check or a default false value to infer another user. `unknown` is neither authored nor confirmed feedback.

When a later authorized fetch/lookup supplies identity evidence, merge it into the same post under the lease. Recompute identity for every affected target and reconcile derived authored links in that transaction; remove only a stale authored flag, preserving independent mention links and scopes (remove an empty link row rather than violating its nonempty constraint). Stronger ID evidence overrides earlier handle fallback. Target queries must use current evidence, not trust a stale authored flag; invalidate any cached classification/aggregates before exposing the new state.

An unknown post enters confirmed feedback only after classification becomes `other` and section 14.1's relation predicate holds. If it becomes `target`, it remains excluded from feedback and appears as authored instead. Repeated enrichment is idempotent. Identity-only changes do not require a body change, analyzer-version change, or reanalysis of an unchanged body to update membership. There is no new background identity resolver or unbudgeted request; unresolved identity remains visible until an authorized collection path supplies evidence.

On later resolution to a different target ID, fail that target with `identity_conflict`; do not clear the frozen ID or merge identities. A timeline item with a conflicting known author ID gets `identity_anomaly`, not an authored link.

### 6.2 Focal branch algorithm

Search using the root's stored `conversation_id`, not the root's post ID. A missing conversation ID fails only that reply stream with `missing_conversation_id`; quote collection can still use the root ID.

Walk only `replied_to` parent pointers using the fetched page plus persisted ancestry. A direct reply has depth 1. Track visited IDs and stop after the configured safety limit.

| Result | Rule | Persistence |
|---|---|---|
| `is_focal` | Candidate is the root | No self-reply scope |
| `different_conversation` | Known candidate/root conversation IDs differ | No new post/edge/scope for this search |
| `in_focal` | Complete path reaches root at depth 1..3 | Post, immediate-parent edge, in-focal scope |
| `beyond_depth` | Path reaches root at depth greater than 3 | Post, immediate-parent edge, depth-capped scope |
| `pending_ancestor` | Missing parent, cycle, or safety-hop exhaustion prevents proof | Post, known immediate-parent edge, pending scope; durable lookup for missing IDs |
| `out_of_focal` | Complete known path proves it does not pass through root | Do not create content; remove only prior pending scope for this target/root |

Depth greater than three alone is insufficient to classify a missing chain as `beyond_depth`; the root must be reached. A timeout or repeated empty visit never proves a branch is unrelated.

Classify against current ancestry on each visit or lookup continuation. Pending may become in-focal, beyond-depth, or proven outside. Processing root A cannot remove root B's links, scopes, or global posts.

Quotes of authored/mention roots create a `quoted` edge with in-focal scope. A quote without an explicit mention qualifies as feedback only when its author identity is `other`; unknown authors remain separately visible. Do not recursively collect replies to quote results or quote a reply-only root.

## 7. Checkpoint and pagination state machine

### 7.1 Persistent state

Every `(target, stream_key)` has its own checkpoint. Never share one `last_synced_at` across streams.

```text
cursor_kind: snowflake | time
completed_through: Boundary
open_window:
  window_id
  recovery_generation
  lower_bound                 # frozen for the whole window
  page_token                  # next page to fetch, null for a pass start
  candidate_high_water        # current pass only
  pages_committed
  automatic_rescan_count      # zero or one in this generation
state/reason
```

Use an atomic nullable tuple or equivalent constrained representation; a partially populated open window is invalid. The implementation may retain the existing R3 `open_*` field names if these semantics remain explicit.

The completed boundary is exclusive: a snowflake filter requests IDs greater than that boundary, and a time filter requests source creation times greater than the frozen lower bound. If a verified endpoint has different boundary semantics, the adapter must implement and test the equivalent filter explicitly. Stream `not_run` is distinct from a completed empty interval; root-level `not_visited` and lookup/analysis debt are additional coverage fields, not alternative checkpoint watermarks.

### 7.2 Transitions

| Event | Required transition |
|---|---|
| Start a new window | Freeze supported lower boundary and assign window/generation; initialize candidate from completed state |
| Start a new time window | Apply the 30-minute overlap once; record the resulting frozen lower bound |
| Commit page with next token | Commit relevant data/work and candidate/token together; completed boundary unchanged |
| Commit page without next token | Commit relevant data/work; monotonically advance completed boundary using this pass's candidate; clear open tuple |
| Empty terminal page | Complete the pass without lowering completed state |
| Transport error, process death, exhausted cap | Keep the last committed open tuple and completed boundary |
| First confirmed invalid token in generation | Clear token, reset candidate to prior completed boundary, restart from the same frozen lower bound, set rescan count to one |
| Invalid token again in generation | Retain window; mark `recovery_required`; no automatic loop |
| Next explicit manual sync after `recovery_required` | Increment generation, preserve window/lower/completed values, reset token/candidate/count, begin a new pass |

Candidate values from an incomplete old pass must not leak into a restarted pass. Restoring a saved time window does not subtract overlap again. An unspecified initial boundary is resolved from verified endpoint support and authorized bootstrap scope before Live execution.

Example: completed ID `10`; first page returns `100, 90` with `T2`; a failure leaves completed `10`. Resume with lower bound `10` and `T2`, not `since_id=100`. Only the terminal page of a complete pass can advance to `100`.

### 7.3 Errors and limits

- 401/403: no retry, no completion advance; record permission failure.
- 429: no sleeping or immediate retry; retain recovery state and record rate limiting.
- 5xx: one immediate retry of the same page, if a new permit fits; charge it separately. A second failure retains the token.
- Invalid payload or unclassified transport failure: explicit error, unchanged checkpoint; do not guess success or token expiry.
- Page/request/time exhaustion with unfinished pagination: `truncated`, not complete or zero results.

Apply the page cap per stream per sync across resumed passes; token recovery cannot reset the job's caps. Count every emitted HTTP attempt, including failed requests and retries. API sorting, token lifetime, indexing, and retention still bound actual coverage; a correct state machine cannot recover data the endpoint does not expose.

## 8. Atomic page commit

Build a `PageMutationPlan` from transient normalized candidates plus a store snapshot. The plan contains only:

1. Authored/mention roots and retained in-focal, pending, or beyond-depth interaction posts.
2. Their known target links.
3. Deterministic global edges and target/root scopes.
4. Enrollment for newly discovered authored/mention roots, including roots not visited this round.
5. Open ancestor-lookup records for unresolved missing parents.
6. The expected checkpoint/window identity and its next checkpoint state.

Excluded candidates, pure reposts, absent lookup responses, and analysis results are not page mutations. Existing global content needed by another target/root is never deleted by filtering.

Apply through one `withLease` transaction:

```text
lock singleton lease; validate owner, epoch, job, lease and content deadline
lock/check expected stream checkpoint and recovery generation
upsert retained posts and monotonic availability state
preserve mention links; reconcile authored identity; upsert edges and scoped attribution
expire/enroll discovered roots
upsert open missing-parent lookup tasks
write candidate/token or completed checkpoint LAST
recheck deadline as required; commit everything or roll back everything
```

Do not hold the transaction while fetching HTTP. One valid sync owner serializes mutation planning; checkpoint expectation checks still reject stale continuations.

A crash before commit exposes none of the page, including its checkpoint. A crash after commit leaves every required link/scope/enrollment/lookup recoverable from storage. A stored quote without a persisted scope cannot be skipped forever by an advanced watermark.

## 9. Ancestor continuation and unavailable content

### 9.1 Durable lookups

Read open lookups ordered by `last_attempt_at NULLS FIRST`, then creation time and numeric external ID. Each root visit may request at most 20 distinct lookup IDs, including next-hop IDs. Batching may reduce HTTP calls; it does not increase the ID cap.

Ancestor HTTP runs in the revisit/lookup phase after page commits and consumes that phase's permits and the shared global budget. Discovery may persist lookup work but must not issue an inline lookup that spends protected revisit resources. If no lookup time/permit is available, retain the open work for a later eligible visit and expose the debt; do not create an unbudgeted continuation.

After HTTP returns, treat it only as candidate input:

1. In `withLease`, verify owner/epoch/job/lease/deadline and that the lookup is still open.
2. Verify each returned ID corresponds to a requested missing ID. Record a sanitized error for missing/mismatched responses and leave the lookup open.
3. Upsert a valid parent and its known edges, then re-evaluate affected scopes using the now-persisted parent chain.
4. Insert any next-hop open task, or update/remove only the proven target/root attribution.
5. Mark the current lookup resolved only with all required parent/edge/scope/next-hop writes in the same commit.

Unavailable or missing responses may update known availability but do not prove parentage. Keep unresolved ancestry pending. If a valid unavailable response contains sufficient verified reference data, use that data without inventing a body; resolve only work actually completed.

Stale epoch, timeout, or transaction failure means no continuation commit. The old task cannot mark work resolved or send a next-hop request. The successor can re-request open work idempotently. ID caps produce `ancestor_lookup_capped` coverage, not zero interactions.

### 9.2 Availability and deletion reaction

| Verified item signal | Internal availability |
|---|---|
| Deleted | `deleted` |
| Withheld, suspended, otherwise explicitly unavailable | `unavailable` |
| Valid available content including a present empty body | `available` |
| ID-only placeholder without availability evidence | `unknown` |

Do not infer deletion from a page-level permission error. On a confirmed unavailable/deleted item, atomically clear any retained body/raw-body material, update availability, block stale body resurrection, and record a body-free audit event. Hide its text and classify it as `withheld` in statistics.

The design has no full-database deletion detector. A deletion never observed again remains unknown. Clearing displayed text does not establish compliance: derived analyses, tombstones, source/backup retention, deletion signals, and deadlines need P11/E5 policy before the first real-body write. Until then Live storage is blocked; synthetic lifecycle tests may still be implemented.

## 10. Lease and transaction fencing

### 10.1 Begin

Use one row lock on `sync_lease` in one short database transaction:

1. Evaluate lease expiry using the current database clock.
2. If an unexpired owner exists, return Busy/409 with job ID and expiry; insert no new job.
3. If an expired owner exists, mark its job interrupted with `lease_expired` in this transaction.
4. Create the new running job, increment epoch, and set owner.
5. Set lease expiry to `started_at + maxRuntime + leaseGrace`; commit.

Concurrent starts serialize on this row. Do not implement query-then-insert, a detached "is owner" predicate, or a unique-running-job index as a substitute.

### 10.2 Shared writes

Every shared mutation locks that same row and verifies:

```text
lease.owner_job_id == token.job_id
lease.epoch == token.epoch
job.status == running
lease.expires_at > current_database_time
the operation's write deadline has not expired
```

Use a clock that advances within a transaction, such as Postgres `clock_timestamp()`, for expiry checks; transaction-start time alone is insufficient for a delayed transaction. Use bounded statement/lock/transaction lifetimes compatible with T11/E4; an HTTP reserve cannot compensate for unbounded database locks.

Shared mutations include posts, edges, scopes, checkpoint state, enrollment, lookup attempts/results, analysis cursor/results/errors, job state, heartbeat, and revisit sequence allocation. On failure roll back all writes and report lease/deadline loss explicitly.

No network operation or analysis calculation occurs while holding the row lock. Initial offline seed/migration is a separate controlled operation, never an exception that lets a running sync bypass fencing.

### 10.3 Heartbeat and finish

A heartbeat requires the same owner/epoch and cannot extend past `started_at + maxRuntime + leaseGrace`. Renewal does not move `work_deadline`.

Finalization may use the reserved finalization interval, but cannot fetch or analyze. `finish` updates the job and clears owner only if fencing still succeeds. An old `finish` cannot alter its successor. If the process disappears, the next begin reclaims the expired lease; there is no background reaper.

## 11. Budgets, deadlines, and scheduling

### 11.1 Phase construction

```text
usable = maxRuntime - finalizeReserve
work_deadline = started_at + usable
```

After begin and lazy expiry, snapshot the already-eligible due-root count before analysis or discovery. If backlog exists, protect the initial analysis slice, defaulting to `20% * usable`, before any HTTP.

After the actual initial analysis duration, allocate remaining collection time. If due-root count is positive:

```text
discovery_http = floor(remaining_http / 2)
revisit_http = remaining_http - discovery_http
discovery_time_ms = floor(remaining_collection_ms / 2)
revisit_time_ms = remaining_collection_ms - discovery_time_ms
discovery_deadline = work_deadline - revisit_time_ms
```

Rounding remainder belongs to revisits. Discovery includes target resolution and new-root requests. If no root was due at the initial snapshot, discovery can use the collection budget; newly enrolled but unvisited roots remain due for a subsequent sync.

Discovery may transfer unused resources to revisit only after its work legitimately finishes. It may never consume the reserved revisit resources. Revisit resources do not flow back to discovery. Counts, retries, and lookup requests all consume real permits.

### 11.2 Per-attempt timeout

Before every request, confirm the owner/epoch remains valid, check lane HTTP allowance, and compute:

```text
timeout = min(
  endpoint_request_cap,
  work_deadline - now - commit_guard,
  lane_deadline - now - commit_guard,
  verified_host_request_deadline - now
)
```

Use a cancellable total deadline covering connection and response body consumption, not just idle timeout. Unknown host limits cannot relax the local bound and block Live until E4 is satisfied. A nonpositive bound, exhausted permit, or inability to reserve commit time means do not send.

Before committing a normal response, require remaining phase/work time to cover the configured commit guard and then use the fenced transaction. Timeout, abort, loss of ownership, or failed commit leaves the checkpoint at its last successful commit.

### 11.3 Full job order

1. Validate activity gates and runtime configuration.
2. Begin the lease; lazily expire due memberships; snapshot due revisits and analysis backlog.
3. Run the initial analysis slice if at least one bounded attempt fits.
4. Resolve the target if necessary; process authored timeline and mentions, then bounded new-root interaction visits.
5. Process eligible revisit roots, quotes, focal replies, and durable open lookups within the revisit slice.
6. If collection finishes early, use remaining eligible time for the same analysis cursor.
7. Finalize job status, per-stream coverage, unvisited counts, backlog, and sanitized errors.

Analysis computation failure is visible and not fabricated into progress. If a valid analysis can finish in its protected slice, it must precede HTTP; an impossible slice records `analysis_not_run/no_time`. T11 must make the chosen work units meaningfully bounded.

## 12. Revisit lifecycle and fairness

### 12.1 Expiry and enrollment

`expireDue(now)` changes active memberships with `expires_at <= now` to expired under the lease. Run it before enrollment and selection.

| Existing state | Enrollment behavior |
|---|---|
| No membership | Create active, enrollment=now, expiry=now+14 days, due=now, empty streak=0, attempt sequence=current global sequence |
| Expired and rediscovered by a discovery stream | Reinitialize as a new membership window |
| Active and not expired | Preserve enrollment, expiry, streak, and due time |
| Expired without rediscovery | Remain expired; do not re-enroll merely because a lookup or scheduler sees it |

Enroll every new root in the discovered page even if the new-root visit cap prevents visiting it. Fourteen-day membership is neither a fourteen-day searchable window nor a coverage guarantee.

### 12.2 Selection and outcomes

Eligibility is active, unexpired, and due. Sort by ascending `last_attempt_seq`, then numeric root ID. Exclude roots already visited in this job's new-root slice.

Immediately before an actual attempt, atomically increment the global sequence in the lease row and stamp that root's attempt sequence/time. A missing-conversation failure still consumes a root-attempt slot and receives a sequence; a root merely considered but not attempted does not.

| Outcome | Update |
|---|---|
| Completed visit with new post/scope | Reset empty streak; next due=now+12 hours; do not slide expiry |
| Completed empty visit | Increment streak, then schedule `min(48h, 12h * 2^(streak - 1))` |
| Permission error, timeout, 429, exhausted retries, missing conversation, or truncation | Do not increase empty streak; keep root due; retain its updated attempt sequence |
| Not selected/attempted | Keep due state and report `not_visited` |

A visit is empty only when its required interaction streams complete and produce no new retained post/scope. Failure or unexecuted work never counts as an empty visit.

For a finite stable eligible set, repeated slices that actually allocate at least one attempt and have a positive root cap rotate through the set. This guarantees scheduling opportunities only. It does not guarantee successful HTTP, discovery of engagement, a fixed round under continuous arrivals, or service to roots that expire before their turn.

## 13. Analysis, catch-up, and quality

### 13.1 Effective analysis

`needsAnalysis(post)` is true exactly when the body is available and no analysis matches both current `text_hash` and configured analyzer version. Restrict scheduling to the target working set. Metrics-only changes do not force reanalysis; missing analysis does not require changed text.

Only a successful fenced upsert matching the current availability/hash/version completes analysis. Preserve older versions if policy permits, but never substitute an old positive result for a missing current result.

### 13.2 Fair traversal

Each target has a cursor `(posted_at, external_id)`. With a cursor, select the next eligible row in ascending timestamp/numeric-ID order; wrap after the end. On the first selection without a cursor, use the priority of confirmed feedback, authored, pending, then beyond-depth, followed by any remaining unknown-identity rows, with timestamp/ID tie-breaking. Subsequent selections use the persisted traversal order. Available unknown-identity rows may receive text analysis, but analysis does not prove authorship or admit them to feedback aggregates.

Before computation, fence and advance the cursor. Compute outside the transaction. Recheck availability/hash/version and lease before upserting the result; write a sanitized attempt error on failure only while the lease remains valid.

The cursor is not a completion watermark. A crash after cursor advancement leaves the row in backlog; it returns on a later wrap. No failed first row may monopolize every slice. Corrupt cursor state triggers a reported cursor-recovery event and a bounded rebuild from the minimum ordering key; do not silently claim analysis completion.

Charge elapsed time on every attempt, including failures; enforce the per-job analysis cap on successful results and a finite time budget on all attempts. Backlog, oldest outstanding age, and recent errors remain visible. Stable finite work gets opportunities; capacity below arrival rate may never clear it.

To enforce T11 in a synchronous runtime, bound analyzer complexity and check the injected deadline during long tokenization/scanning steps. A timer or `Promise.race` alone cannot interrupt CPU-bound JavaScript. If the approved per-item budget cannot be met, record a bounded analysis error and retain backlog; do not silently truncate the source text or mark it analyzed.

### 13.3 Heuristic contract

The baseline is deterministic lexicon + emoji + bounded negation, with English and light Chinese support. It is not a calibrated model or stance detector.

| Input | Required output |
|---|---|
| Empty/whitespace | `empty`, uncertain, null score, no themes |
| Supported-language factual statement without polarity | neutral + ok |
| Unsupported script without matching support | `unsupported_lang`, not neutral |
| Negation before polarity | Apply the bounded language-specific negation rule; "not good" must not be positive |
| Praise mixed with failure/waiting/layoff signals | `low_confidence`, never ok+positive |
| Reported speech or quotation attribution | `low_confidence` |
| Conflicting English/Chinese polarity | `low_confidence`, never ok+positive |
| Clear positive/negative emoji | Consistent polarity unless a conflict/low-confidence rule applies |

Fix exact lexicon contents, tokenization, negation window, and precedence with the analyzer version and its tests. A dictionary or algorithm change requires a new version, not silent historical metric changes.

Themes: `ai/copilot`, `windows`, `azure/cloud`, `security`, `layoffs/org`, `gaming/xbox`, `openai`, `regulation`, otherwise `other`. Deduplicate themes per post. Empty text yields none; query eligibility decides which other validity classes contribute.

### 13.4 Independent quality evaluation

Before evaluation, freeze the text-emotion labeling guide, code/lexicon hashes, version, sample frame, seed, metrics, pass thresholds, and failure response.

Use 40 planned distinct examples, covering clear polarity (8), negation (8), sarcasm/praise-plus-failure (6), reported speech (6), mixed text (6), and empty/unsupported text (6). Features may overlap; record actual stratum counts and shortages without duplicating examples to inflate sample size. Include language/length/emoji strata and state the small-sample limitation.

Two humans independently label the complete set without seeing analyzer outputs; an adjudicator resolves disagreement. Report raw agreement, defined Cohen kappa, validity and sentiment confusion matrices, per-class precision/recall/F1, macro-F1, ok-output coverage, abstention/low-confidence rates, stratum results, and important errors.

No numeric pass threshold was supplied by R5; it must be preregistered before the run. Without it, results are exploratory, not passed. Tuning on the evaluated set requires a separate holdout or new test set. Real text requires P11/E5 and permitted analytical use; approved synthetic/licensed material must disclose representativeness limits.

## 14. Shared classification and statistical read models

### 14.1 Target working set and feedback

`classify(targetId)` is the only membership implementation for Feed, Overview, and detail read models.

The working set contains posts with a link for that target, or the source side of an edge with a scope for that target. Labels are mention from links, authored only when current identity is `target` and the authored relation is reconciled, reply from an in-focal replied-to scope, and quote from an in-focal quoted scope. Every target-scoped row also carries `authorIdentity`.

```text
C = distinct post IDs where
    classifyAuthorIdentity(post, target) == "other"
    AND (
      has target mention link
      OR has target in_focal replied_to scope
      OR has target in_focal quoted scope
    )
```

Use target-correlated `EXISTS` predicates or a deduplicated union before aggregation. Do not join all scopes and then count rows. A post may qualify through one root even if another root is pending or beyond depth.

Define `U` as distinct working-set post IDs with identity `unknown`, displayed/filterable as `unknown_identity`. `U` and C are disjoint. Unknown identity is independent of pending ancestry and availability; these diagnostic dimensions may overlap and must not be added as disjoint totals.

Default Feed is authored union confirmed feedback union unresolved union beyond-depth union U, deduplicated by post ID. It is wider than C. The `feedback` filter returns exactly C; the `unknown_identity` filter returns U. Relation filters may show unknown-identity posts with the explicit identity label, but must not call them confirmed other-user feedback. Reply/quote filters still require the matching in-focal scope; pending and depth-capped rows do not masquerade as confirmed replies.

### 14.2 Mutually exclusive statistics

Apply the confirmed-other identity gate before these categories. Unknown-identity posts contribute to neither feedback volume/daily buckets, sentiment counts/denominators, theme heat, nor C's unscored categories, even when their bodies and analyses are valid. Show their distinct count separately. `unknown_identity` is not `unknown_availability`: the latter is a category only for posts already admitted to C.

For each post in C, stop at the first matching category:

| Priority | Category | Predicate |
|---|---|---|
| 1 | `withheld` | Deleted or unavailable |
| 2 | `unknown_availability` | Availability unknown |
| 3 | `missing` | No effective version/hash analysis |
| 4 | `empty` | Effective validity empty |
| 5 | `unsupported_lang` | Effective validity unsupported |
| 6 | `low_confidence` | Effective validity low confidence |
| 7 | positive / neutral / negative | Effective validity ok with one valid sentiment |
| 8 | `invalid_analysis` | Any remaining malformed combination; surface an integrity error, do not drop it |

`uncertain` is an analysis value, not another additive statistics bucket. The category counts MUST sum to `|C|`.

Sentiment percentages use only category 7. If its total is zero, return a null/undefined percentage with "No scorable samples", not 0%. Feedback volume includes unscored posts in C; authored volume is separate.

Daily volume uses UTC `posted_at` and distinct post IDs. Missing source timestamps must be reported separately rather than invented or silently assigned to a day; the full feedback total and daily coverage metadata must explain the difference.

Theme counts use available C posts with an effective analysis of validity ok or low confidence. Each post contributes at most one count per theme; a multi-theme post can contribute to multiple themes, so their sum may exceed volume. Unknown, unavailable, empty, unsupported, or missing analyses do not contribute.

### 14.3 Pagination and detail

Feed and thread pages are capped at 20. Use a deterministic keyset cursor with ordering and filter/mode identity; validate decoded data and parameter ranges. Keep absent timestamps in a stable explicitly marked partition, not a fabricated time bucket.

Detail shows only the root's in-focal, pending, and beyond-depth items, with unresolved parent IDs rather than fabricated parent bodies. Display separately:

- Distinct collected in-focal reply/quote counts.
- Platform-reported metrics, which may exceed collected counts.
- Pending, beyond-depth, unvisited, and unavailable counts.
- Unknown-author identity labels and distinct counts, separate from confirmed feedback. Collected relationship counts describe structural coverage and may include these posts; they are not other-user feedback counts.

Do not describe the difference between reported and collected counts as proven unrelated content.

## 15. HTTP and UI contracts

### 15.1 Planned routes

| Route | Responsibility |
|---|---|
| `GET /api/targets` | Target configuration and enabled state; no implicit account activation |
| `GET /api/overview` | Shared feedback/authored aggregates and coverage for validated mode/target/range |
| `GET /api/posts` | Bounded Feed filters and keyset pagination |
| `GET /api/posts/[id]` | Target-scoped focal detail and bounded thread |
| `GET /api/sync/[jobId]` | Read persisted job/coverage only; no restart or X request |
| `POST /api/sync` | Authorized bounded synchronous job, not a queued worker |

Validate mode, target, ID, date interval, filter enum, page size, and cursor. Route access protection applies to reads as well as writes where the deployment requires private/team access; verify the host actually protects Route Handlers.

Requests cannot supply credentials, arbitrary upstream URLs, budgets above configured caps, or another store identity. POST must meet the chosen host's authentication and request-origin/CSRF requirements. Unknown protection fails closed.

### 15.2 Response shapes and status codes

Successful read DTOs contain `mode`, `usedSampleData`, data, coverage, and a nullable next cursor where applicable. Coverage includes stream/root identity, status, reason codes, window/boundaries, last attempt/completion, collected counts, truncation, pending/depth/unvisited counts, and analysis backlog.

Target-scoped post DTOs include `authorIdentity: AuthorIdentity`. Overview and relevant Feed/detail responses include `unknownIdentityCount`, computed over distinct U posts in the same target and time/search scope, separately from feedback totals and without being zeroed by the `feedback` membership filter. Identity enrichment must update these counts and C together in a consistent read snapshot; absent identity is never serialized as `other`.

For Live failures, return a non-2xx error shape with `mode=live`, `usedSampleData=false`, an empty result where the endpoint has a result collection, and a sanitized error code. Do not return an empty successful chart.

| Outcome | Transport behavior |
|---|---|
| Invalid input | 400, explicit validation error |
| Unauthenticated / unauthorized | 401 / 403, no collection side effects |
| Active lease conflict | 409 with current job ID/expiry |
| Missing gate/configuration/database | 503 `live_unavailable` or a specific gate/dependency code |
| Finished succeeded/partial job | 200 with explicit job status and complete coverage/reason fields; partial is not labeled full success |
| Failed job due to upstream collection | 502 with persisted job ID/status and sanitized error |
| Unexpected internal failure | 500, sanitized error and correlation/job ID if available |

If the host kills the request, the client can later read the persisted job; the next authorized sync reclaims an expired owner. Do not return a fabricated completion after losing the lease.

### 15.3 UI behavior

Overview separates authored, confirmed other-user feedback, and an "Unknown author identity" count; the last is not an unscored-feedback category. It displays all unscored explanations and captions sample limitations. Feed exposes relation/sentiment/theme/date/search and `unknown_identity` filters without changing the underlying feedback definition; Feed and detail label unknown authors and reclassify them after enrichment. Targets enables only Satya; other handles are disabled future placeholders.

Every view has loading, genuine empty, explicit error, partial/truncated, and appropriate unavailable states. Keep mode banners persistent. Never render not-run, permission denied, pending ancestry, or missing conversation as "0 replies". Keep missing-parent markers and bounded navigation accessible by keyboard and screen readers.

Heuristic text emotion is visibly labeled; the accepted product defaults need not remain labeled "awaiting approval". Unverified coverage, quality, and capability facts must remain visibly unverified.

## 16. Job status, errors, and observability

| Status | Meaning |
|---|---|
| `running` | The current unexpired lease owner |
| `failed` | Identity failure or failure before any stream succeeds |
| `partial` | Started work failed/truncated, recovery is required, analysis remains, or budget stopped work |
| `succeeded` | All started streams completed and no analysis backlog remains |
| `interrupted` | A later begin reclaimed the expired lease |

Pending ancestry alone need not make a job permanently partial, but its count must remain visible. A succeeded job is not full coverage: untouched due roots, expired roots, pending ancestry, depth limits, and search-window gaps remain separate coverage dimensions.

Persist errors with code, stream/root, attempt, and safe timing/status information. Include `identity_conflict`, `identity_anomaly`, `missing_conversation_id`, `permission_denied`, `rate_limited`, `recovery_required`, `ancestor_lookup_capped`, `analysis_backlog`, `analysis_not_run`, and lease/deadline failures where applicable.

Operational counters are observations, not the source of truth for checkpoints or completed analyses. Logs may contain external IDs and error classes, never bearer tokens or post bodies. Explain persistent debt rather than hide it behind a global success badge.

## 17. Authorization and external evidence

P0 design approval is recorded in Plan.md. The later explicit assignment authorizes isolated synthetic implementation. The owner's 2026-11-10 instruction separately authorizes merging the integrated bilingual Demo into `main` and cleaning up its branches. External activity and publication remain separately gated.

The subsequent remote/real-data request authorizes a remote deployment implementation with
anonymous dashboard reads and server-only collection authorization. This supersedes the
local-only access assumption, not the evidence or no-fallback requirements. The server
operator approves public display/read for an exact scope; anonymous visitors never inherit
the operator's right to send X requests. The remote activation process and its finite initial
capacity are documented in [live-activation.md](docs/live-activation.md). The selected
VM topology and isolated runtime are in [vm-deployment.md](docs/vm-deployment.md);
the existing port 443 service is not replaced.

The follow-up X-login requirement adds an OAuth 2.0 PKCE session as a refresh-admission
credential; it does not replace the operator's endpoint/policy/billing authorization.
Anonymous GETs always read Postgres. The dashboard refresh remains the last 24 hours.
`collectionLookbackHours` is an operator setting for a temporary cold-start backfill, not
a dashboard control ([live-activation.md](docs/live-activation.md)). In-progress pagination
retains its frozen filter. A longer lookback opens a new window instead of reusing that
token or a finished stream's `since_id`.
A persistent shared post-read reservation budget and per-subject/global admission limits
bound collective use. These are conservative accounting limits, not verified invoices.
The Deleted-original retention/display proposal is unresolved; existing body-clearing
behavior remains in force and anonymization is not treated as platform permission.

An evidence record identifies activity, exact design revision, environment/account/data scope, affirmative conclusion, evidence references, approver, approval time, expiration/review condition, and revocation state. Runtime gates reject missing, contradictory, expired, or revoked evidence.

| Activity | Required positive evidence |
|---|---|
| Synthetic implementation/Demo | Accepted design plus explicit implementation assignment; isolated synthetic environment |
| Read existing Live rows | Explicit read scope, verified database identity/source, P11/E5 display and retention policy; no X side effects |
| Any X HTTP, including a probe | Separately authorized bounded verification/run task, account/environment, endpoints/fields, request types/count cap, responsible operator, validity conditions; token/send preflight |
| Real synchronization and body persistence | Implementation scope, all necessary HTTP authorization, E1 endpoint/auth/quota evidence, E2 window evidence or explicit unknown/no-backfill claim, E4 host evidence, concrete P11/E5 policy, DB/token/send preflight |
| Live coverage acceptance | Defined required streams/depth/boundaries/error tolerance, a bounded run with per-stream results and unexplained-gap counts, affirmative acceptance |
| Publication | Accepted run plus retention/display/publication permission and approved version/environment/data scope |
| Private real-body storage without publishing | The same storage and lifecycle gates; private storage is not an exemption |
| Full-archive | Not used; E3 is not applicable rather than passed |

External facts:

- **External E1:** actual official endpoint support, authentication, pagination/time filtering, access tier, limits and price.
- **External E2:** actual recent-search window; never assume seven days.
- **External E3:** unused full-archive.
- **External E4:** host Postgres, migrations, route authentication, total request deadline, and database transaction limits.
- **External E5:** applicable display, caching, retention, deletion, and analytical-use terms.
- **External E6:** no Live probe has been performed by this documentation work; it is a fact record, not a permission.

These external E identifiers are distinct from R5's edge-identity invariants also labeled E1-E3. Copilot owns X-specific evidence/content policy under ST-19 and host/access infrastructure under ST-14. These remain independent activity gates; passing one cannot imply the other passed.

## 18. Acceptance matrix

These are future implementation obligations, not executed results. Keep their IDs for R5 traceability. Tests use synthetic fixtures unless explicitly authorized otherwise.

| Case | Required assertion | Primary implementation task |
|---|---|---|
| A01 | A mention that is itself a reply uses its real conversation and excludes sibling branches without deleting another root's links | ST-07 |
| A02 | Mention plus quote creates one content row and one feedback count with both labels | ST-13 |
| A03 | Page-two failure preserves old completed boundary and resumes its token without skipping older items | ST-08 |
| A04 | Invalid token rescans the frozen lower bound idempotently; numeric ID 100 sorts after 99 | ST-08 |
| A05 | Time overlap is subtracted once, not again on recovery | ST-08 |
| A06 | Empty terminal page never lowers completed state | ST-08 |
| A07 | Page-cap exhaustion leaves an open truncated interval, not complete/zero | ST-08 |
| A08 | 401/403 preserves recovery state and displays permission failure | ST-06 |
| A09 | 429 makes no immediate retry and retains the token | ST-06 |
| A10 | 5xx gets at most one budgeted retry for the same page | ST-08 |
| A11 | An old eligible root's new interaction is found through revisit, not only new discovery | ST-12 |
| A12 | Repeated empty visits do not end unexpired membership | ST-12 |
| A13 | Failed visits do not increment the empty streak | ST-12 |
| A14 | Unknown search window is labeled unverified without a backfill claim | ST-06 |
| A15 | One global edge can have multiple target scopes with isolated queries | ST-04 |
| A16 | Filling a parent's internal ID does not create another edge identity | ST-04 |
| A17 | Pending is excluded unless independently qualified; lookup changes only the relevant scope | ST-09 |
| A18 | Beyond-depth-only rows are visible separately, not in reply filter or feedback | ST-13 |
| A19 | Pure replies/quotes with identity other qualify; target-authored/self-mention and unknown-identity content do not | ST-13 |
| A20 | Feed feedback IDs equal Overview feedback-volume IDs under identical filters | ST-13 |
| A21 | Old-version analysis cannot supply a current positive classification | ST-11 |
| A22 | Low-confidence sentiment is neither included nor counted neutral | ST-13 |
| A23 | Unchanged bodies missing analysis receive future processing opportunities and successful rows leave backlog | ST-11 |
| A24 | Changed text replaces the same-version row only for the current hash | ST-10 |
| A25 | Expired owner is interrupted; active owner yields 409; old finish/checkpoint writes fail | ST-05 |
| A26 | Repeated successful sync is idempotent for post and edge counts | ST-12 |
| A27 | Live failure contains no fixture rows; Demo sends no X requests | ST-02 |
| A28 | Unavailable content has no displayed body and stale payload cannot resurrect it | ST-09 |
| A29 | A pure repost never becomes a collected root | ST-07 |
| A30 | Quote requests target authored/mention roots only | ST-06 |
| A31 | Succeeded UI explicitly avoids claiming full coverage | ST-16 |
| A32 | Negation, sarcasm, reported speech, unsupported-language, neutral, and mixed-language traps satisfy the analyzer contract | ST-10 |
| A33 | New roots beyond the visit cap are enrolled and receive later opportunities only under R5's eligibility/resource premises | ST-12 |
| A34 | A two-theme post increments each theme once and volume once | ST-13 |
| A35 | A pre-commit crash rolls back the complete page; replay is idempotent and does not skip it | ST-08 |
| A36 | Concurrent begin calls create exactly one lease owner | ST-05 |
| A37 | Old-epoch heartbeat and content writes cannot affect the new owner | ST-05 |
| A38 | Insufficient work time prevents sending; timed-out responses never consume commit reserve or advance a page | ST-05 |
| A39 | Quote post, edge, scope, and checkpoint commit or roll back together | ST-08 |
| A40 | Discovered link, enrollment, and checkpoint commit or roll back together | ST-08 |
| A41 | Proven out-of-focal candidates are absent from page mutations | ST-07 |
| A42 | TTL crossing expires lazily; rediscovery re-enrolls; no rediscovery means no visit | ST-12 |
| A43 | A fixed failing prefix moves behind still-eligible earlier attempt sequences; selection remains conditional | ST-12 |
| A44 | A schedulable successful backlog analysis completes before the first HTTP despite expensive discovery | ST-11 |
| A45 | Different known author IDs remain different despite equal cached handles | ST-07 |
| A46 | Within C, empty, unavailable, and unknown availability each occupy exactly one statistics category; unknown identity is excluded before this partition | ST-13 |
| A47 | Empty backoff starts at 12 hours, then 24, then 48 | ST-12 |
| A48 | Unknown E1 blocks sync; authorized cached reads do not call X; full-archive is never called | ST-14 |
| A49 | Discovery cannot spend reserved revisit attempts or time | ST-05 |
| A50 | Second token invalidation marks recovery_required; explicit later sync starts a new bounded generation | ST-08 |
| A51 | All page-follow-up work survives post-commit crash through persistent records | ST-08 |
| A52 | Stale lookup response cannot write parent/scope, resolve work, or send next-hop | ST-09 |
| A53 | Valid parent/edge/scope, current resolution, and next-hop task commit atomically | ST-09 |
| A54 | Request fitting global time but exceeding its lane/commit guard is not sent | ST-05 |
| A55 | One scheduling slot rotates a finite stable eligible set; zero-slot rounds claim no progress | ST-12 |
| A56 | First-row analysis failure advances traversal but retains missing analysis until successful retry | ST-11 |
| A57 | Missing activity-specific approval/evidence blocks that activity independently | ST-14 |
| A58 | Category sum equals feedback total; UTC volume and nonexclusive theme counts follow their formulas | ST-13 |
| A59 | Unobserved deletion is not claimed detected; a written quality plan is not claimed evaluated | ST-09 |
| A60 | Exercise all five identity evidence branches, including both author fields absent, blank handles, one incomparable ID, handle fallback, and known IDs overriding matching/conflicting handles | ST-07 |
| A61 | Unknown-author mention/reply/quote fixtures, including valid analyses and multiple relations, appear once in U/default Feed but never in C, feedback daily volume, sentiment, themes, or C's unscored buckets; distinguish unknown availability | ST-13 |
| A62 | Enrich the same post from unknown to other and to target in separate fixtures; update Feed/Overview/detail and counts consistently without changed text or reanalysis, preserve independent relations, reconcile authored flags after stronger IDs, and repeat without duplication | ST-13 |
| A63 | Sparse re-fetch does not erase validated identity; classification remains target-relative when one global post is target for one account and other/unknown for another | ST-04 |

ST-17 owns integrated execution and evidence for A01-A63, not the implementation areas above. A60-A63 cover the identity-contract correction; A01-A59 retain their R5 IDs. A33 and A44 explicitly use R5's conditional opportunity premise, not the earlier unconditional "next round" claim. A35 uses the R5 whole-page transaction, not the old post-before-token partial-write interpretation.

### 18.1 Test layers

- Pure tests: numeric IDs, identity, focal paths/cycles, state transitions, backoff, analysis, classification, counters.
- Adapter contract tests: scripted official-shape synthetic responses, aborts, bad fields, unavailable item signals, token recovery.
- Postgres tests: real constraints, singleton row contention, fencing, transaction rollback, uniqueness, and query equivalence.
- Scheduler tests: deterministic clocks, finite budgets, interrupted attempts, failed prefixes, and injected computation/commit delays.
- HTTP/UI tests: authorization, method restrictions, no Live-to-Demo fallback, bounded pages, accessible coverage/error states.
- Independently authorized tests: host evidence, quality evaluation, and bounded Live acceptance, separated from synthetic pass results.

Do not add dependencies during the present documentation task. ST-02 chooses and records the actual project test/build/lint commands; subsequent agents use those commands. Fixture-only green tests do not establish Postgres concurrency, host behavior, X capability, or analysis accuracy.

## 19. R5 traceability and completion boundaries

| R5 invariant family | English specification |
|---|---|
| C1-C14: windows, recovery, atomic pages | Sections 7-8 |
| A1-A6 and I1: focal scope and author identity | Section 6 |
| R1-R7 and S1/S5: revisit and conditional fairness | Section 12 |
| S2-S4, L5, N13: protected work slices and timeouts | Section 11 |
| Edge E1-E3: global identity and target/root scope | Section 4 |
| F1-F5: shared feedback/statistics | Section 14 |
| N1-N3 and AN1: effective analysis and catch-up | Section 13 |
| L1-L4/L6 and N12: atomic leases and continuation | Sections 9-10 |
| M1-M4/N10/N15: activity-specific positive gates | Sections 3 and 17 |
| D1-D3: unavailable content and honest deletion limits | Section 9 |
| U1-U2: coverage and job interpretation | Sections 15-16 |
| Q1-Q2: regression versus independent evaluation | Sections 13 and 18 |

Missing P11 details, T11 values, quality thresholds, actual capabilities, and release authorization are concrete remaining gate inputs, not permission for an agent to invent favorable defaults. Conversely, an external fact not yet verified is not a reason to reopen accepted product scope or spawn another design revision automatically.

Follow the task DAG and routing in Plan.md. The owner's later assignment routes all tasks, including X modules/evidence, to Copilot using GPT-6 Astra (`gpt-6-astra`) at `high`; complex reasoning can be raised to `xhigh` as recorded in the handoff. This ownership update changes no technical requirement or external authorization gate.
