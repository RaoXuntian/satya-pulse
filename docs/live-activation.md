# Real-data activation after VM installation

## What this delivery does, and does not prove

The owner requested anonymous dashboard browsing, protected collection, persistent real X data,
on 2026-11-10. The selected host is now an existing Ubuntu 24.04 x86_64 VM with
co-located PostgreSQL, not paid Render resources. This delivery adds the remote startup profile,
Postgres-backed Live composition, bounded official-API transport, persistent authorization
accounting, and integration tests. No X credentials belong in this repository.

The implementation is not proof of actual X entitlement, successful hosting, legal compliance,
independent sentiment quality, or a completed real-data import. A token alone cannot supply
these facts. Do not remove the gates or relabel synthetic data to obtain a successful screen.

`npm start` remains the isolated localhost Demo. The VM's remote service binds
`127.0.0.1:3000` behind its HTTPS proxy, without claiming the local no-proxy attestation.

## 1. Owner-only setup on the VM

1. Follow [VM installation](vm-deployment.md). Do not alter another application's Node,
   proxy, database, firewall or existing port 443 service.
2. Edit `/etc/satya-pulse/app.env` privately on the VM. Put the application Bearer Token in
   `X_BEARER_TOKEN`, never in chat, git, a URL, or a client-side `NEXT_PUBLIC_*` variable.
3. Configure `SATYA_PULSE_ADMIN_PASSWORD_HASH` and `SATYA_PULSE_AUTH_SECRET` privately.
   The password hash and session-signing key remain server-only. See the admin setup below.
4. Initially leave `SATYA_PULSE_X_SEND_ENABLED=false` and
   `/etc/satya-pulse/live-settings.json` empty. The page shows **Live unavailable**, not
   sample data. That is an intentional bootstrap state, not an actual-data acceptance result.

The pre-deploy migration command connects only to the configured database, applies checksum-tracked
migrations 001 onward, and logs a **non-secret database identity** (`database-name:installation-uuid`).
Use that exact identity for the activation scope. There is no fixture seed in this path.
Existing databases must be reviewed before running migrations; do not point this deployment at
another application's database.

`/api/health` is process liveness only and returns no product data. A green health check
does not establish that `/api/targets?mode=live` can read real data.

## 2. Configure the explicit Live scope

Start from [live-settings.example.json](live-settings.example.json) outside git and place the
completed JSON in `/etc/satya-pulse/live-settings.json` (owner root, group `satya-pulse`,
mode `0640`). The service reads it using `SATYA_PULSE_LIVE_SETTINGS_FILE`; do not also set
the inline `SATYA_PULSE_LIVE_SETTINGS` variable. The example is deliberately
invalid/incomplete: it grants no authorization, has no retention period, and does not pretend
the host or endpoints have been verified.

Fill:

- The reviewed/deployed commit, a stable VM environment ID, actual X app ID, operator, and
  database identity. An app ID is not a token.
- An authorized initial reply-search time. Do not assume a universal seven-day window or
  promise historical completeness.
- `retentionDays`, after agreeing the applicable body/derived-data lifecycle policy. The
  implementation hides aged body/analysis data on reads and clears aged bodies and analyses
  during an authorized sync. Tombstone/audit/backup disposition and deletion discovery remain
  separate operator responsibilities. There is no background deletion scanner.
- Measured host request/transaction limits and explicit T11 settings. The example's 25-second
  job, 2-second finalization reserve, 2-second commit guard, and short request caps are bounded
  starting values, not platform measurements.
- Whether public display/read is approved and its evidence reference.
- A dated HTTP authorization task with endpoint, field and request-type scope. There is no
  application-local cumulative request-count ceiling. `http.maxRequests`, including a legacy
  value of 30, is accepted and ignored. Every real attempt, including failures/retries, still
  increments the durable database ledger. That count is history, not an admission limit.
  Changing a running process, editing the old field, or deleting the count is not required
  and is not performed automatically. A new task identity is an explicit operator action.
- A stable `credits.id` for the shared grant. Do not rotate this ID to bypass the budget.
  Legacy `credits.totalUnits` / `credits.dailyUnits` apply only to incremental sync, not
  cold start. Cold start settles actual returned resources in a durable dollar ledger:
  $0.005 per post and $0.010 per author, deduplicated by resource and UTC day.
  There is no application-local monetary cap. These are owner-provided estimates,
  not actual X billing, account balances or verified current X pricing.

### Evidence records

The `evidence` array uses `EvidenceRecord` from `src/lib/access/index.ts`. Each record repeats
the exact top-level scope and adds:

```json
{
  "permission": "read_approval",
  "approved": false,
  "approver": "actual approving operator",
  "approvedAt": "actual UTC approval time",
  "expiresAt": "actual UTC expiry or null",
  "reviewCondition": "when the evidence must be rechecked",
  "revoked": false,
  "references": ["actual supporting evidence reference"]
}
```

The fragment above is not a complete record or approval. `approved=false` is intentional.
The `http_authorization` record also includes the exact top-level `http` scope.

Required permissions:

| Activity | Required records |
|---|---|
| Public reads | `read_approval`, `database_identity`, `content_policy`, plus explicit public-read approval |
| Protected sync | `implementation_assignment`, `database_identity`, `http_authorization`, `endpoint_capabilities`, `window_scope`, `host_capabilities`, `content_policy` |

Use real account/host/policy evidence, not the synthetic evidence in tests. Unknown, contradictory,
expired or revoked records fail closed. No record may claim actual quality evaluation or Live
acceptance just because the implementation tests pass.

Restart `satya-pulse-web.service` after configuring the scope. Migrations initialize the single enabled Satya target,
but fetch no posts. Before the first successful sync, empty Live counts mean no observations
have yet been imported; coverage must still show `not_run`.

## 3. First bounded import

Only after the scoped authorization and actual account/host/policy prerequisites are satisfied,
set `SATYA_PULSE_X_SEND_ENABLED=true` and restart the web service. The installer sets
`SATYA_PULSE_PUBLIC_ORIGIN` to the exact HTTPS IP-and-port origin. It has no path,
credentials or query.

Open `/admin/login`, sign in with the single administrator password, then open `/admin`.
Choose **同步最近 24 小时**, or **冷启动采集** with **3 天 / 5 天 / 最近 7 天（接口上限）**.
Review the fixed UTC range, resource-cost estimates and page limits before confirming. Do not repeatedly
retry a timeout without checking persisted progress first.

- Anonymous visitors get database-only pages/API responses and a small **管理员登录** link.
- POST `/api/sync` and admin APIs require a valid admin session. Mutations also require
  exact-origin protection. An arbitrary cookie, proxy header, or app X token is not authorization.
- GET requests never collect or analyze posts.
- A 401/403 from X indicates a real permission problem, not an empty timeline.
- Ordinary rate limits leave recovery state intact. Credit/payment/usage-cap responses stop
  as `stopped_x_credits_exhausted`, never complete.
- One cold-start click automatically continues bounded server-side runs. This is not a scheduled
  collector and never calls Full Archive or any X write endpoint.

### Password-only administrator login

The application Bearer Token is not a website login credential. In the X application's
settings, no user OAuth setup is needed: X user login and its callback routes are removed.
The app-only `X_BEARER_TOKEN` remains exclusively for authorized GET collection.
Store the password hash and signing secret only in `/etc/satya-pulse/app.env`, never in git,
chat, logs, command arguments, or browser configuration.

Use `scripts/hash-admin-password` or `npm run --silent hash:admin-password` with the password
supplied on **stdin**, not argv. The helper hides terminal input when run interactively.
Run it privately with terminal echo disabled, and securely place its output in
`SATYA_PULSE_ADMIN_PASSWORD_HASH`; do not copy the output into repository files.
The format is `scrypt$32768$8$1$<32 lowercase hex salt characters>$<64 lowercase hex digest characters>`.
It uses scrypt N=32768, r=8, p=1, a random 16-byte salt and a 32-byte derived key.
Passwords must be single-line, 12–1024 UTF-8 bytes. The verifier compares derived keys in constant time.
Use a separately generated signing key of at least 32 characters for `SATYA_PULSE_AUTH_SECRET`.

Sessions expire after 12 hours. The cookie is signed, HttpOnly, SameSite=Lax and Secure in
production. Logout clears it. Changing the signing secret invalidates existing sessions.
Login failures are limited to five per 15 minutes in process memory, followed by a
`Retry-After` backoff until that window ends. This resets on restart and is not shared
between web processes. `SATYA_PULSE_TRUST_PROXY_IP=true` uses `X-Real-IP` only behind an HTTPS
proxy that overwrites that header; otherwise every request shares one conservative bucket.
A multi-worker deployment needs a shared rate-limit store.
Read-only product GET APIs stay public; admin job/ledger APIs require the session.

### Cold-start progress, costs and recovery

The optional `coldStart` settings default to `maxPagesPerStream: 20`,
`maxRequestsPerBatch: 60`, and `maxBatchRuntimeMs: 25000`. Each page requests 100 items.
Those per-batch and per-job limits remain, as do deadlines, leases and provider rate limits.
They are not a cumulative request ceiling and not a guarantee of 1000 results or completion.
Legacy `http.maxRequests` on settings or evidence does not have to match and does not admit
or reject a request. Legacy incremental unit budgets do not debit cold starts.

The job persists its selected 3/5/7-day UTC range. Seven days starts at the recent-search
floor (now minus seven days plus five minutes). Collection priority is own timeline,
replies under every own root, mentions, the `@satyanadella -is:retweet` supplement, then
quotes for each root, then missing-author lookup through GET `/2/users` (up to 100 IDs).
That endpoint must also be present in the scoped HTTP authorization/evidence.
All returned author expansions are retained. The supplement upserts
the same post IDs as other streams. Quotes send no time parameters and stop at older results.
Pure retweets remain excluded from displayed posts.

Progress shows pages, stored counts, summed source `meta.result_count`, final status and
the durable spend ledger. Stored counts and result counts can differ due to duplicates,
retweets, local time filtering and focal classification. `exhausted`, `truncated_by_limit`
and `outside_7d_window` are terminal stream states; the latter means
**已超出 7 天窗口，无法补齐**. A job is `completed` only when every stream is `exhausted`.
When all streams have stopped but any is truncated or outside the supported window, the job is
`incomplete` with `incomplete_coverage`; inspect each stream's status for the specific gap.
For HTTP 200 responses with provider partial errors, usable data and its cost estimates are committed,
the affected page cursor is held for retry, and the job pauses as `provider_partial_errors`.
Resume retries that same page; only a clean retry clears its persisted warning. Author lookups
mark only returned profiles with a usable handle as resolved. Missing profiles and sanitized
per-ID errors remain queued for bounded retry; unresolved IDs at the configured page limit leave
the job `incomplete` and are shown in admin progress.

Before each page the server records an estimate reservation for 100 posts and 100 authors
($1.50); author-only lookup reserves $1.00 and target resolution $0.01. These are accounting
records, not admission limits. Actual returned resources settle the **estimate** at
$0.005/post and $0.010/author with UTC-day deduplication.
An estimate for 1000 distinct posts and A distinct authors is **$5.00 + $0.01 × A**:
100 authors give a $6.00 estimate; 444 give $9.44; 1000 give $15.00.
Neither estimates nor reservations represent actual X billing or an account balance.
No resource-count or completion guarantee follows from these estimates.

Legacy `coldStart.budgetUsd` and legacy `http.maxRequests` are accepted and ignored, regardless
of their old values. Existing jobs paused as `stopped_budget_cap` or
`stopped_http_authorization` remain paused until an authorized administrator explicitly
chooses **继续采集**. A `stopped_http_authorization` pause can be the old request count or a
later request that the username check allowed but the endpoint, field, or evidence did not.
Verify that authorization still matches the request before continuing. Nothing in startup,
status polling, or a page reload resumes either pause.
Resume retains the same ID, fixed window, saved cursor and historical configuration. The
HTTP attempt ledger is not reset, deleted or raised to a substitute ceiling. All other
authorization, request/page/runtime, lease and provider gates still apply.
X credit exhaustion still saves `stopped_x_credits_exhausted`; resolve the provider-side
restriction before explicitly resuming.
An interrupted process leaves saved progress for resume. Concurrent jobs return 409.
No browser disconnect should cancel the server's bounded continuation.
If the process loses an in-flight response before its resource IDs can be committed,
the request's reservation remains visible separately from settled spend. It is not
silently refunded or reported as an actual charge; reconciling that uncertain provider
charge requires operator review. Open/uncertain records stay visible in the daily estimate
ledger and never block new requests because of their monetary amount. No historical records
or migrations are rewritten for this change. See [the restriction inventory](application-restrictions.md)
for base/final code evidence; all production settings remain unverified.

The old CLI/service sync path is retired. On an existing installation, use the reviewed
upgrade procedure to remove its old service and configure the password hash; never
mint a browser session from an administrative bearer token.

Migration 007 adds cold-start job/progress, resource spend and author persistence in place.
Migration 008 adds the `incomplete` terminal job state and reclassifies previously completed
jobs that contain truncated or outside-window streams. Migration 009 stores sanitized provider
page warnings and per-author lookup errors for retry and admin reporting. Migrations 001–008
remain unchanged: existing posts, IDs, links, analyses, checkpoints and legacy tables are
preserved. Old OAuth tables are inert, not dropped. Apply migrations with the existing
checksum-tracked migration command after taking a policy-approved backup; this task does not run
migrations against the VM or authorize deployment.

### Historical cache and the recent window

Every dashboard read comes from Postgres, regardless of post age. Incremental admin refresh
uses the last 24 hours. Cold-start jobs persist their own immutable start and end times instead
of changing the global incremental lookback.

`collectionLookbackHours` is an optional operator setting for the collector. It defaults to
24. Keep it at 24 for normal incremental collection; use the explicit admin cold-start job
for 3, 5 or 7 days instead of temporarily changing this setting. A new incremental window starts at the
later of `initialReplyFrom` and that lookback. Timeline, mentions, and recent-search replies
may send `start_time`. Quote-tweet requests still omit it; posts outside the window are
dropped locally.

Endpoint support for `start_time` must be part of E1 evidence. Returned available posts
outside that window are not newly imported; every accepted page is committed to Postgres.
Cached old roots can still receive new replies/quotes. Missing ancestry may require separately
budgeted lookups of older parent IDs.

An unfinished page sequence keeps its original start time and page token. Changing that
filter under an existing token would risk data loss. When the configured lookback would
start earlier than an open window's frozen `queryStartTime`, collection opens a new window
with a new `windowId`, that earlier start, and no page token. It does not rewrite the
in-flight filter or reuse the old token. On that new window, a snowflake stream does not
keep `since_id` from `completedThrough`, and a time stream does not keep a later
`completedThrough` lower bound; either bound would hide posts older than the previous
cutoff. Posts already stored are upserted by the existing page commit. A window whose
frozen start is already at or before the configured lookback keeps its original start and
token, including when the setting later returns to 24 hours.

A finished checkpoint does not keep `queryStartTime`. Its `completedThrough` cursor only
proves coverage back through the 24-hour product window (a snowflake's embedded time, or a
time high water minus the search overlap, and never earlier than that 24-hour horizon).
If the configured start is earlier than that implied coverage, collection opens a new
window the same way: new `windowId`, no page token, snowflake `since_id` cleared, and the
time lower bound set to the earlier start. `completedThrough` itself is kept. If that
implied coverage is already at or before the lookback, the next window stays incremental.
A 24-hour lookback therefore keeps `since_id`. A finished stream with no high water already
omits `since_id` and uses the configured start.

Consequently a resumed old window can include posts that have aged beyond the lookback
since it began. That is explicit recovery, not a repeated full-history fetch or a promise
of complete coverage.

The refresh horizon is not a retention TTL: it never deletes yesterday's cache. Historical
content remains subject to the separately approved `retentionDays` policy; preserving more
than a day of history needs a policy permitting that duration.

### Deleted posts: policy decision still pending

The request to keep a Deleted placeholder is compatible with retaining structural metadata.
Continuing to store/display the original deleted text, even after removing author names or
exact times, has **not** been enabled: anonymization alone does not establish permission under
the applicable X deletion/display terms. Until that is resolved, the existing explicit
unavailable/deletion path clears the body and suppresses its display; it does not physically
erase the global post identity. Missing list results, 401/403 or failed lookups do not prove
deletion. No claim is made that unobserved deletions are detected.

## 4. Verify actual data, not just deployment

1. Read `/api/targets?mode=live`: response must have `mode=live`, `usedSampleData=false`,
   and the resolved actual Satya ID after synchronization.
2. Inspect the returned sync job and per-stream reasons/counts. `succeeded` describes that
   bounded run; it does not prove complete coverage or independent sentiment accuracy.
3. Open Feed/Detail and follow **View original on X** to corroborate sampled post IDs, text,
   author attribution and source timestamps. No synthetic prefix should appear.
4. Check unknown-author separation, current analysis version, and visibly unresolved coverage.
5. Restart the service: posts, checkpoint state, job IDs and authorization debits must remain
   in the same Postgres database.
6. Verify anonymous sync is denied, admin login enables collection, logout clears the
   session, and no secret appears in page source, network DTOs or logs.

Only these actual deployment/import checks can establish that this particular website shows
real data. Local integration tests use owned Postgres and injected synthetic HTTP responses.

## Operational limits and rollback

The current query composition fails explicitly above 10,000 retained target-projection posts
rather than silently presenting a truncated complete dataset. Scale requires paginated SQL
read models and appropriate retention maintenance. Full-archive is not used.

Public reads filter expired body/analysis content immediately. Sync clears expired bodies and
analyses, but cannot discover a platform deletion that was never fetched again, nor clean an
external backup. If the applicable terms require stronger deletion coverage, do not enable
real storage/publication until that mechanism exists.

Keep the admin token out of public automation logs. Rotate it privately on the VM if disclosed. Use the
database authorization ledger and provider billing limits together; a request count is not
a dollar estimate. Back up according to the agreed content policy, test restore into a separate
database, and update the database-identity scope rather than silently accepting a new database.

For rollback, disable X sends first, then roll back the application to a compatible commit.
Do not roll back by serving Demo rows as Live. Migrations are additive; reverting code does
not automatically delete production data or undo a migration.
