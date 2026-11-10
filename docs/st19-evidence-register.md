# ST-19: offline capability and content-policy gap register

## Delivered scope and provenance

Input **`6b9348317afb616cb0d3096de899594af6bfdf12`**, the accepted synthetic
integration. Copilot is the sole owner under the current assignment; historical
Cursor ownership does not apply. This task performs **no external verification**.
It delivers an executable, default-blocked gap index, not permission to probe.

Changed paths: `docs/live-evidence.json`, this document,
`scripts/check-live-evidence.mjs`, `tests/live-evidence.test.mjs`, package
selectors and directly related README text. No runtime gate, transport, policy,
retention behavior, migration or provider was changed.

The parent ran the complete `verify:demo` on the clean input: **578/578 tests,
63/63 acceptance obligations**, typecheck/build passed. Machine evidence:
`.test-build/acceptance/81ca7264-608c-44d5-9088-d3fc40d2c688/evidence.json`.
That is synthetic engineering evidence, not E1/E2/E4/E5 or independent quality.

## Machine-readable index and check

```sh
npm run check:evidence
npm run test:evidence
```

`checkOfflineEvidence(index)` validates the **current offline gap-index shape**,
complete IDs, unresolved scopes, absent approvals, unset policy, zero reported
external activity and existing repository references. Successful exit means
`indexValid=true`, **`grantsAuthorization=false`**, `live=blocked` and
`publication=blocked`. It cannot approve future evidence and is not imported by
the application. Editing this JSON cannot install runtime permissions.

This session's zero-real-request/body/deploy/publication entries are explicit
task observations, not an audit of every past/future activity or all repository
users. The input SHA binds the source being described. Future independently
authorized external work needs its own dated evidence and scope, not changing
these historical observations to pretend this task executed it.

The actual permission mechanism remains `EvidenceRecord`,
`evaluateActivityGate` and `reserveAuthorizedHttpAttempt` in
`src/lib/access/index.ts`. The latter requires a durable atomic request ledger;
no Live ledger, provider or sender is composed. A token, fixture, local browser
pass or permission-evaluator result does not instantiate one.

## External facts and minimum missing evidence

| Record | Current status | Minimum separate input needed |
|---|---|---|
| E1 | **blocked / unverified** | Exact account/environment; dated official endpoint/authentication/field/filter/pagination support; entitlements, quota and price evidence; independently bounded authorization before any request |
| E2 | **blocked / unverified** | Actual search-window evidence, or explicit approval of an unknown-window/no-backfill scope; never assume seven days |
| E3 | **not applicable** | Full-archive is excluded; no probe, fallback or "passed" claim |
| E4 | **blocked / unverified** | Chosen deployed host and DB identity; injection/migration/authentication proof; measured request and transaction bounds; local launcher/containers do not supply this |
| E5 / P11 | **blocked / unspecified** | Dated applicable terms, permitted display and analytical use, explicit retention/deletion/backup policy for every artifact class below |
| E6 | **not performed** | This task sent zero real X requests; a separately authorized bounded task would be needed to change the evidence state |
| Q2 | **blocked** | Preregistered thresholds, independent human labels/adjudication and authorized evaluation; analyzer unit tests are not quality evidence |
| Live acceptance | **blocked** | Required streams/depth/boundaries/error tolerance, a bounded authorized run and affirmative acceptance of the actual run |
| Publication | **blocked** | Separate authorization bound to accepted run, application version, environment, data snapshot and permitted display/publication scope |

No X token is requested by this handoff. No external task is automatically
scheduled. Authorization alone would not complete the absent Live composition:
implementation and host integration still require their own review and checks.

## Candidate API surfaces, not verified API facts

The current source of candidate capability declarations is
`xCandidateCapabilities` in `src/lib/platforms/x/client.ts`; request construction
is `adapter.ts`. ST-03's mapping document is the restricted decoder hypothesis,
not a newer claim that ST-06 target resolution is still unimplemented.

| Candidate purpose | Candidate route / filter |
|---|---|
| Resolve target | `GET /2/users/by/username/:username` |
| Authored timeline | `GET /2/users/:id/tweets` |
| Mentions | `GET /2/users/:id/mentions` |
| Eligible root quotes | `GET /2/tweets/:id/quote_tweets` |
| Focal replies | `GET /2/tweets/search/recent`, stored conversation ID, `is:reply -is:retweet` |
| Ancestor lookup | `GET /2/tweets?ids=` |

Candidate page fields are `id,text,author_id,lang,created_at,conversation_id,
referenced_tweets,public_metrics,withheld`, `author_id` expansion and
`id,username,name` user fields. Candidate resolve fields are `id,username`.
Pagination tokens, `since_id`/`start_time`, result ordering, field availability,
error/deletion signals, supported sizes and entitlement remain **unverified**.
In particular, fixture `deleted: true` is not a verified X field.

Local adapter limits of 100 page/lookup IDs and application limits of five pages,
20 new roots, 30 revisits and 20 ancestor IDs are **local safety constraints**,
not X quotas, permissions or measured platform maxima. A 14-day root membership
is not a 14-day API window. No origin string or candidate route is a send permit.
All current transport implementations are injected offline fixtures.

## Content lifecycle policy remains unset

`retentionPolicy` deliberately leaves every field null. Required decisions
include bodies/raw material, derived analysis, tombstone/audit records, sources
and backups, deletion discovery, deletion deadlines, display and analytical use.
Do not fill these with guessed durations or infer that private storage is exempt.

The implemented synthetic reaction clears an observed unavailable/deleted body
and hash atomically, records a body-free first-observation audit, and prevents
stale resurrection. It also handles a known stored observation excluded from the
current focal branch without adding memberships. Pending ancestry remains
recoverable. This does **not** detect a deletion never fetched again, establish
backup deletion, choose an analysis/tombstone retention duration, or demonstrate
legal/platform compliance. Derived analysis remains under the explicitly
unspecified-policy boundary; no periodic deletion scanner was added.

## Independent authorization boundaries

Existing Live-row reads require read scope, verified database source/identity and
content/display policy, but must not call X. Any probe needs a distinct bounded
task/operator, exact endpoints/fields/request types/count cap and validity scope.
Real sync/body writes additionally need endpoint/window/host/policy evidence,
database/token/send preflight and durable authorization accounting. Cached-read,
probe, storage, acceptance and publication approvals cannot substitute for each
other. Missing, revoked, expired or contradictory records fail closed.

Local Demo operation remains loopback-only, with exact same-origin POST and the
repository launcher's trusted isolation attestation. Do not expose a preview
URL, put a proxy in front, set the attestation manually, or point tests at an
existing database. PG tests use only their owned disposable database/container.

## Executed task verification

`npm run check:evidence`: exit 0; index valid, Live/publication **blocked**.
`npm run test:evidence`: **4/4 passed**, zero skipped/cancelled.
`npm run typecheck`: passed.

Tests reject invented approvals/retention, nonzero external activity, guessed
scope, omitted/duplicate records, missing/escaping references and unknown
authorization-shaped fields. A direct hardening regression first reproduced
array-valued revision/record IDs being implicitly coerced; explicit string
guards reject them. The suite passed **4/4** again after the fix.
Tests call the **actual** shared gate for every
Live activity with both empty and synthetic evidence, and assert denial even
when token/send flags are true. The actual candidate client rejects Live before
touching its transport; its capability flags/window remain unverified.

These are local gap-index/gate regressions, not four external verifications.
ST-19's non-external deliverables are complete; **real capability/content-policy
verification remains blocked**. No production migration, main write, repository
setting, deployment or publication occurred.

## Returned review

Read complete review **5814137875** and inline **4503117672**, including folded
sections. It reviewed the earlier `0eca2c2` and correctly found array-ID
coercion. The explicit string guards were already corrected in `75ba3da`;
the exact reported duplicate-E1/missing-E2 mutation is now also a regression.
`npm run test:evidence` passed **4/4** again. The review was COMMENTED with
"Changes recommended"; neither its workflow success nor this fix is an
external approval.
