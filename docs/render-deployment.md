# Render deployment and real-data activation

## What this delivery does, and does not prove

The owner requested anonymous dashboard browsing, protected collection, persistent real X data,
and Render deployment on 2026-11-10. This delivery adds the remote startup profile,
Postgres-backed Live composition, bounded official-API transport, persistent authorization
accounting, and integration tests. No X credentials belong in this repository.

The implementation is not proof of actual X entitlement, successful hosting, legal compliance,
independent sentiment quality, or a completed real-data import. A token alone cannot supply
these facts. Do not remove the gates or relabel synthetic data to obtain a successful screen.

`npm start` remains the isolated localhost Demo. `npm run start:remote` binds the platform port
on `0.0.0.0`, without claiming the local no-proxy attestation.

## 1. Owner-only setup in Render

1. Connect the repository through Render's GitHub App, selecting only `RaoXuntian/satya-pulse`.
2. Use **New > Blueprint** and select `main` to read `render.yaml`.
3. Review the proposed paid Web Service and Postgres resources before applying. The blueprint
   uses `starter` and `basic-256mb`; those identifiers/prices/availability must be confirmed in
   the current Render UI. This document does not approve payment or claim either resource is free.
   The initial deployment uses one web instance; additional scaling needs load testing.
4. Put the X app's Bearer Token in Render's secret `X_BEARER_TOKEN`. Never paste it into chat,
   an issue, a commit, a URL, or a client-side `NEXT_PUBLIC_*` variable.
5. Render generates `SATYA_PULSE_ADMIN_TOKEN`. Keep it server-only and separate from the X token.
   It authorizes privileged synchronization; it is not sent to dashboard visitors.
6. Leave `SATYA_PULSE_X_SEND_ENABLED=false` and omit `SATYA_PULSE_LIVE_SETTINGS` for the first
   bootstrap. If the Blueprint UI requires a value, leave the input blank. The server may show
   **Live unavailable**, not sample data. That is the expected fail-closed state.

The pre-deploy migration command connects only to the configured database, applies checksum-tracked
migrations 001-005, and logs a **non-secret database identity** (`database-name:installation-uuid`).
Use that exact identity for the activation scope. There is no fixture seed in this path.
Existing databases must be reviewed before running migrations; do not point this deployment at
another application's database.

`/api/health` is process liveness only and returns no product data. A green Render health check
does not establish that `/api/targets?mode=live` can read real data.

## 2. Configure the explicit Live scope

Start from [live-settings.example.json](live-settings.example.json) outside git and place the
completed JSON in Render's secret `SATYA_PULSE_LIVE_SETTINGS`. The example is deliberately
invalid/incomplete: it grants no authorization, has no retention period, and does not pretend
the host or endpoints have been verified.

Fill:

- The reviewed/deployed commit, Render environment/service ID, actual X app ID, operator, and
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

Redeploy after configuring the scope. Migrations initialize the single enabled Satya target,
but fetch no posts. Before the first successful sync, empty Live counts mean no observations
have yet been imported; coverage must still show `not_run`.

## 3. First bounded import

Only after the scoped authorization and actual account/host/policy prerequisites are satisfied,
set `SATYA_PULSE_X_SEND_ENABLED=true` and redeploy. The shell's public origin defaults to
Render's `RENDER_EXTERNAL_URL`; for a custom domain set `SATYA_PULSE_PUBLIC_ORIGIN` to its exact
HTTPS origin (no path, credentials or query).

Run **once** in the service's trusted shell:

```sh
npm run sync:remote
```

The script reads secrets from the service environment, calls the protected POST, and prints
only job/stream metadata. It does not print body text, tokens, or database URLs. The service
allows at most one sync admission per minute, in addition to the database lease and authorized
request cap. Do not repeatedly retry a timeout without checking the persisted job first.

- Visitors get anonymous read-only pages/API responses; they see Refresh, not a Sync button.
- POST `/api/sync` requires the separate admin Bearer token. A browser cookie, proxy header,
  public page visit, or X token is not admin authorization.
- GET requests never collect or analyze posts.
- A 401/403 from X indicates a real permission problem, not an empty timeline.
- A 429 leaves recovery state intact. Exhausted budget or unavailable endpoints remain partial.
- Old roots and missing ancestors progress on subsequent authorized manual runs; no hidden
  scheduled collector is installed.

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
6. Verify anonymous sync is denied and that no token appears in page source, network DTOs or logs.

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

Keep the admin token out of public automation logs. Rotate it in Render if disclosed. Use the
database authorization ledger and provider billing limits together; a request count is not
a dollar estimate. Back up according to the agreed content policy, test restore into a separate
database, and update the database-identity scope rather than silently accepting a new database.

For rollback, disable X sends first, then roll back the application to a compatible commit.
Do not roll back by serving Demo rows as Live. Migrations are additive; reverting code does
not automatically delete production data or undo a migration.
