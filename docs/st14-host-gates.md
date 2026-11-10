# ST-14: activity gates and local host boundary

Input `27d1d33` combines the verified synthetic prerequisites, including ST-05
`3a9e6e7` and ST-04 `80cba8b`. Owner: Copilot. Paths: `src/lib/access/`, package
scripts and this handoff. No external host was inspected or deployed.

`evaluateActivityGate(activity, context, evidence)` defaults to denial. Evidence
is a trusted **server registry**, never request JSON, a token or a user-supplied
header. Records bind exact design revision, environment, target, database and
account scope; require affirmative conclusion, approver, dated references and
review condition; reject revoked/expired/future/contradictory records. Read,
probe, storage, acceptance and publication permissions are independent. Cached
read checks do not construct a client or require a token/send flag.

`authorizeLocalDemoRequest(request, mutation, isolation)` permits only local loopback
synthetic use. Both read and write requests reject external host/proxy/origin
claims; mutations require an exact matching Origin. Missing trusted server
isolation attestation fails closed regardless of matching Host/Origin.
No unverified remote proxy
header is treated as authenticated identity. Demo evidence records only the
owner's explicit 2026-11-07 synthetic implementation assignment. It cannot grant
Live. ST-15 must apply this guard before any data access or mutation.

## Local operation and reproducible evidence

Use `npm run dev` and open its localhost address. Both `dev` and `start` use
`scripts/local-server.mjs`, which binds only `127.0.0.1`, rejects other bind
arguments, and supplies a server-side isolation marker. Direct Next invocation
has no attestation and cannot access product routes. Never set the marker
manually or put a proxy in front of this local-only launcher.
`readLocalIsolation()` reads server configuration, not request headers.
`Forwarded` is rejected; Next's single loopback `x-forwarded-for` is allowed
only after startup attestation. External/multiple forwarding entries are denied.
For local scripted POSTs, set `Origin` to the same scheme/host/port as the URL.
Do not expose a preview URL or bypass the localhost restriction. A remote host
requires separately verified authentication, explicit environment identity and
authorization; this implementation does not supply or assume those facts.

Executed: `node --conditions=react-server --test src/lib/access/access.test.mjs`
**4/4 passed**; `npm run typecheck` passed. Tests iterate every required permission
for every activity and reject omission, revocation, expiry, contradictory scope,
missing references, false approvals and unauthenticated access. A48/A57 are gate
tests, not real HTTP/X/host evidence.

PostgreSQL validation uses only `npm run test:postgres`'s UUID-owned disposable
local containers. It executes migrations 001 through 003 and production lease
tests. Never point it at `DATABASE_URL`, an existing business database or a
production host. Live migration requires an approved database identity, operator,
backup/rollback procedure, ordered migration artifact hashes and authorized
maintenance window; none is granted by this document.

## Explicitly blocked

E4 database injection, deployed Route Handler authentication, request lifetime
and transaction limits have **no measured host evidence**. E1/E2 endpoint,
entitlement, quota and search-window evidence, P11/E5 retention/deletion/display
policy, Q2 human evaluation, Live acceptance and publication remain unapproved.
The evaluator's positive synthetic test records are not installed as Live
permissions; a positive evaluator result alone does not instantiate a Live
provider. Current composition continues to fail closed without such a provider.

## Review corrections

The full Copilot review identified three authorization gaps, not just missing
host evidence. Acceptance/publication now bind an immutable accepted run,
data snapshot and application version. HTTP records bind a task ID, probe/sync
kind, responsible operator, exact endpoints, fields, request types and positive
count cap. `reserveAuthorizedHttpAttempt` requires an injected **durable atomic**
authorization ledger and consumes one request allowance before a caller could
send; absence of a ledger fails closed. No Live ledger or sender is composed.
The permission evaluator alone is not a request permit.

Regression cases cover run/snapshot/version mismatch, task/operator/surface
widening, competing authorization reservations, missing startup attestation,
both forwarding formats, and refusal to bind a non-loopback server.

After review fixes: `npm run test:access` **7/7**, `npm run typecheck`,
`npm run build`, and the inherited `npm run test:ui` **38/38** passed using the
new loopback launcher. An initial typecheck caught the environment projection
type and was corrected before the successful rerun. Browser cases still use
mock product DTOs until ST-15/ST-17.

The follow-up review found unrelated HTTP tasks interfering in a shared scope.
Evidence contradiction checks and reservation caps now select the exact task ID.
Added two-task independent-cap and within-task revocation regressions:
`npm run test:access` **8/8** and `npm run typecheck` passed.
