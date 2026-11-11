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
3. The installer generates separate `SATYA_PULSE_ADMIN_TOKEN` and `SATYA_PULSE_AUTH_SECRET`
   values. Keep them server-only; neither is sent to dashboard visitors.
4. Initially leave `SATYA_PULSE_X_SEND_ENABLED=false` and
   `/etc/satya-pulse/live-settings.json` empty. The page shows **Live unavailable**, not
   sample data. That is an intentional bootstrap state, not an actual-data acceptance result.

The pre-deploy migration command connects only to the configured database, applies checksum-tracked
migrations 001-006, and logs a **non-secret database identity** (`database-name:installation-uuid`).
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
- A dated HTTP authorization task with endpoint/field scope and an overall `maxRequests`.
  The example allows at most 12 HTTP attempts per run and 30 across the immutable authorized
  task. Every real attempt, including failures/retries, debits the durable database ledger.
  Changing only a running process or repeatedly clicking cannot reset it. New authorization
  is an explicit operator action, not an automatic recovery behavior.
- A stable `credits.id` for the shared grant. Do not rotate this ID to bypass the budget.
  The example reserves at most 1,600 post-read units in total and 200 per UTC day. Using an
  operator-provided estimate of $0.005/post, these are $8 and $1 respectively, not verified
  invoices or a promise about current X pricing. The runtime hard-caps configuration at 2,000
  units; changing config cannot raise a previously initialized grant's stored limits.
  Every page reserves its requested maximum, including duplicate reads and failed attempts;
  lookups reserve their ID count. No unverified billing refund is assumed. Account-resolution
  and login identity reads reserve an additional unit conservatively, but their actual prices
  may differ. Set X's own billing controls too: this estimate is not a provider-enforced dollar cap.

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

Run **once** from the VM's administrator terminal:

```sh
sudo systemctl start satya-pulse-sync.service
sudo journalctl -u satya-pulse-sync.service -n 40 --no-pager
```

The script reads secrets from the service environment, calls the protected POST, and prints
only job/stream metadata. It does not print body text, tokens, or database URLs. The service
allows at most one sync admission per minute, in addition to the database lease and authorized
request cap. Do not repeatedly retry a timeout without checking the persisted job first.

- Anonymous visitors get database-only pages/API responses. X-authenticated visitors may request
  recent refresh through a server-verified session; the private admin token remains available
  only for initial import and maintenance.
- POST `/api/sync` requires either that admin token or a valid X login session with exact-origin
  protection. An arbitrary cookie, proxy header, public visit, or app X token is not authorization.
- GET requests never collect or analyze posts.
- A 401/403 from X indicates a real permission problem, not an empty timeline.
- A 429 leaves recovery state intact. Exhausted budget or unavailable endpoints remain partial.
- Old roots and missing ancestors progress on subsequent authorized manual runs; no hidden
  scheduled collector is installed.

### X account login for dashboard refresh

The application Bearer Token is not a website login credential. In the X application's
OAuth 2.0 user-authentication settings, configure a confidential Web App and the exact callback:

```text
https://YOUR_PUBLIC_IP:8443/api/auth/x/callback
```

Use the custom HTTPS origin instead if configured. Set the website URL to that same origin,
and place the **OAuth 2.0 Client ID / Client Secret** in the private environment file as
`X_OAUTH_CLIENT_ID` and `X_OAUTH_CLIENT_SECRET`. First verify that X accepts this exact HTTPS
IP-and-port callback; public IP certificates do not by themselves prove callback acceptance.
Verify the app's current OAuth endpoint/scopes and allowed callback
in the developer console; the local tests do not establish the external configuration.

Add a distinct bounded login authorization to `SATYA_PULSE_LIVE_SETTINGS`:

```json
"login": {
  "taskId": "a-separate-dated-login-authorization",
  "kind": "probe",
  "operator": "the-same-authorizing-operator",
  "endpoints": ["/2/oauth2/token", "/2/users/me"],
  "fields": ["access_token", "id"],
  "requestTypes": ["POST", "GET"],
  "maxRequests": 40
}
```

Also add its scope-matched `http_authorization` evidence record with `http` equal to this
login scope. `probe` here denotes the bounded identity exchange, not post collection.
Each successful login uses two HTTP attempts; incomplete/replayed callbacks do not silently
receive new authorization. The requested scopes are `tweet.read users.read`, not offline access.
Access tokens are used only for identity verification, never returned to the browser or
stored in the database. Session tokens are random, HttpOnly/Secure/SameSite=Lax cookies;
only hashes and a pseudonymous subject are stored, for at most 24 hours.

PKCE, one-use state, the callback cookie and fixed redirect URI bind the exchange.
The anonymous dashboard remains accessible without X login. Login does **not** make the visitor
pay for collection: the owner's app performs collection under the shared grant. A signed-in
subject gets at most three refresh admissions per UTC day, at least 15 minutes apart, and
still shares the global one-minute admission limit, lease, request caps and post-read budget.
The backend enforces this even if a visitor bypasses the button. Quota exhaustion leaves
cached reads working. No user can change budgets, scopes or credentials through HTTP.

### Historical cache and the recent window

Every dashboard read comes from Postgres, regardless of post age. The signed-in dashboard
refresh is the last 24 hours. The UI does not offer another lookback and does not label a
longer window.

`collectionLookbackHours` is an optional operator setting for the collector. It defaults to
24. Integers from 1 through 168 are valid, so a one-time cold start can set 168 (7 days) and
later return to 24 without a code change. That longer value is a temporary settings override,
not a dashboard control. 168 is only the maximum this setting accepts. It is not evidence
that recent search retains seven days (Design E2). A new collection window starts at the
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
6. Verify anonymous sync is denied, X login enables only bounded refresh, logout revokes the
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
