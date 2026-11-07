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

`authorizeLocalDemoRequest(request, mutation)` permits only local loopback
synthetic use. Both read and write requests reject external host/proxy/origin
claims; mutations require an exact matching Origin. No unverified remote proxy
header is treated as authenticated identity. Demo evidence records only the
owner's explicit 2026-11-07 synthetic implementation assignment. It cannot grant
Live. ST-15 must apply this guard before any data access or mutation.

## Local operation and reproducible evidence

Use `npm run dev -- --hostname 127.0.0.1` and open its localhost address.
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
