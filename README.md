# satya-pulse

Satya-first public-conversation monitor with a runnable synthetic Next.js Demo
for authored posts, mentions, scoped replies/quotes, and heuristic text emotion.
The local Demo remains synthetic. A separate **VM/Live deployment path** now
exists, but actual X capabilities, data policy, host configuration and deployment
must be supplied and verified; this repository is not proof of a real-data deployment.

## Remote public dashboard and real-data setup

See [Ubuntu VM deployment](docs/vm-deployment.md) and [Live activation](docs/live-activation.md).
The selected setup uses the owner's existing Ubuntu 24.04 x86_64 VM and local PostgreSQL 16.
An independent HTTPS endpoint on port 8443 leaves the existing port 443 application untouched.
The deployment package supplies Node 22 without replacing the server's existing NVM installation.
The remote profile supports anonymous reads, a separate admin-token-protected sync,
official X HTTP transport with durable authorization/credit caps, and persistent Postgres
storage using the existing recovery/identity/analysis contracts. Anonymous visitors read
cached data; X OAuth login permits rate-limited recent-24-hour refresh under the shared app
budget. Private admin authorization remains available for initial import. There is no
fixture fallback for Live failures. Deleted-original archival/display is not enabled.

`npm start` still means **localhost Demo**. Use `npm run start:remote` only with
explicit remote configuration. No new managed-hosting/database subscription is required.
The old paid Render Blueprint was removed. Existing VM charges still apply; no cloud
account, X token, certificate, remote installation or permission is created merely by this code.

Startup, reproducible scenarios, exact verification, per-ST revisions/PRs,
merge order and external blocks: [Demo delivery runbook](docs/demo-runbook.md).

## Application, HTTP routes, and dashboard (ST-02 / ST-15 / ST-16)

The Next.js App Router exposes Overview (`/`), Feed (`/feed`), Post Detail
(`/posts/[externalId]`), Targets (`/targets`), and `GET /api/status`.
It starts in **Demo / Sample Data** mode with a meaningful offline synthetic seed.
The four dashboard pages consume actual target, overview, feed, detail and sync
routes. They do **not** substitute static fixtures on failures. GET initializes
the offline seed once but never syncs or analyzes. Only an authorized manual
POST performs the bounded synthetic job. No X requests or real bodies are used.
The basic actual HTTP/browser checks supplement the inherited mocked UI suite.
ST-17 adds the complete executable synthetic acceptance pipeline below.

Use the **中文 / English** button in the dashboard header to switch the interface
in one click. The choice is kept in a same-site language cookie for one year and
applies immediately to Overview, Feed, Detail, Targets, filters, coverage, sync,
and error messages; it survives navigation and reloads without resetting filters
or an in-progress job. The server renders the saved language and matching HTML
`lang` attribute. English remains the default. Post bodies, account names, IDs,
timestamps (UTC), and API/query values are not translated or changed. If browser
cookies are disabled, switching still works for the current page session.

Use Node.js 20.9+ and npm in a POSIX shell:

```sh
npm ci
npm run dev
# http://localhost:3000

npm run test:runtime  # focused A27 boundary checks
npm test             # all unit suites, production build and actual HTTP checks
npm run test:http    # route regressions, production build and actual HTTP checks
npm run typecheck
npm run build
npm start            # production server after build
```

### Local synthetic HTTP

Always use the repository `dev`/`start` launcher: it binds `127.0.0.1` and supplies
the trusted no-proxy isolation attestation. Do not set the marker manually,
expose a preview/forwarded port, or place a proxy in front of this local server.
Direct Next launches fail closed on product routes. Both localhost and
127.0.0.1 work; POST Origin must exactly match the address used, including port.

```sh
curl 'http://127.0.0.1:3000/api/targets?mode=demo'
curl 'http://127.0.0.1:3000/api/overview?mode=demo&targetId=11111111-1111-4111-8111-111111111111'
curl 'http://127.0.0.1:3000/api/posts?mode=demo&targetId=11111111-1111-4111-8111-111111111111&pageSize=20'
curl 'http://127.0.0.1:3000/api/posts/100?mode=demo&targetId=11111111-1111-4111-8111-111111111111'
curl -X POST 'http://127.0.0.1:3000/api/sync' \
  -H 'Origin: http://127.0.0.1:3000' -H 'Content-Type: application/json' \
  --data '{"mode":"demo","targetId":"11111111-1111-4111-8111-111111111111"}'
# Read returned data.jobId; GET never restarts it:
# /api/sync/<jobId>?mode=demo&targetId=11111111-1111-4111-8111-111111111111
```

Server `SATYA_PULSE_MODE` defaults to `demo`; explicit `live` remains unavailable
and cannot be overridden by `mode=demo`. A requested `mode=live` never falls back
to Demo. Invalid server mode fails closed. The local profile does not install a Live factory;
remote Live requires the separate deployment setup above.

Optional **trusted startup configuration** selects one finite Demo scenario:

```sh
SATYA_PULSE_DEMO_SCENARIO=partial npm run dev
```

Allowed: `standard` (default), `partial`, `pagination`, `unknown-identity`,
`identity-target`, `identity-other`, `missing-parent`, `depth`, `unavailable`,
`empty`, `backlog`. Invalid configuration is an explicit 503, not standard
fallback. Live does not read/use this option. Scenario/budget/URL/credential/store
controls are never accepted over HTTP. Restart after changing configuration.
All route bundles in **one server process** share one initialized application;
restart resets the seed, identities, jobs and observations. This is not durable
storage or shared state across processes/workers.

Query details, errors, exact evidence and limitations:
[`docs/st15-handoff.md`](docs/st15-handoff.md).
The public `/api/status` remains ST-02's empty, metadata-only bootstrap response;
it never exposes product data, job state or configuration and never initializes
the application. Protected product routes—not that health response—are the data
access boundary.

The framework scripts disable Next.js telemetry. IBM Plex Sans/Mono are bundled
locally from the locked Fontsource packages; builds and browser font loads do not
contact a font CDN. The dashboard uses Tailwind and local shadcn/ui-style primitives
with Radix Slot. Backend tests use `node:test` and compile into disposable
repository-local `.test-build/` directories. The `react-server` condition lets the
Node test process load `server-only` modules; it is not a client-side bypass.
`tsconfig.contracts.json` keeps the contract test compiler independent of app files.

### Synthetic browser harness

After a production build, run the deterministic Chromium scenarios:

```sh
mkdir -p .test-build/tmp
export TMPDIR="$PWD/.test-build/tmp"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.test-build/browsers"
npx playwright install chromium  # once, if the browser is missing
npm run test:ui
```

The harness owns local ports 3176 (Demo) and 3177 (Live), starts production servers,
and stops them afterward. Tests cover URL filters, opaque cursor navigation,
loading/error/genuine-empty/not-run, withheld content, unknown identity, missing
parents, depth limits, manual sync/job recovery, local fonts, keyboard navigation,
mobile layouts, and fail-closed Live. Fixtures are precomputed shared DTOs, not a
second classification/statistics engine. `tests/ui/http.spec.ts` additionally
loads all four pages and runs/rechecks a job through the actual API, without
interception. Its manual-sync success case starts a fresh owned server using
ST-17's test-only frozen clock; it does not depend on host scheduling fitting
the production 20ms analysis budget. The two 200-character search-boundary
cases still use the ordinary built server. Mock success is not evidence that the
real HTTP/query/sync integration works. See `docs/st16-handoff.md` for consumer
contracts. ST-17's additional browser matrix uses the actual built product APIs,
runtime, fixture X adapter and UI, without intercepting responses.

### Complete synthetic acceptance (ST-17 / ST-20)

```sh
npm run verify:demo
```

Requires Linux, Python 3 (standard library only), the locked npm dependencies,
local Docker and worktree-local Chromium.
If Chromium is missing, install it with the browser command above, then rerun.
The runner executes typecheck, all unit and cross-module assertions, the quality
harness and offline evidence-gate tests, **one** production build, actual HTTP,
the existing UUID-isolated real PostgreSQL crash/
concurrency suites, all inherited UI tests, and the new real-API browser matrix.
It clears ambient database/token/scenario variables; it never connects to a
production database or sends X requests. Node test files and browser workers run
serially so real 20ms analysis budgets do not compete with another compiler/worker.
No retry or acceptance of `partial` as `succeeded` is enabled.

`tests/acceptance/matrix.mjs` assigns exactly A01–A63 to named assertions and
commands. `npm run test:matrix` checks IDs, declarations and command membership,
**not** execution. Only `verify:demo` accepts matching executed passing tests,
with zero failures/skips/flaky retries and unchanged source/build identities.
Every nonignored input is fingerprinted, including Markdown labeling guides and
JSON evidence/policy. Identity is rechecked after every stage, including the last.
A test-only Linux
subreaper establishes kernel ownership before launching a stage/server, so even
detached descendants with independent stdio remain owned after launcher exit.
Owned groups receive graceful, bounded shutdown followed by awaited force
termination and reaping when necessary; the verification lock remains held until
cleanup is verified. No process-name matching or ambient-group cleanup is used.
Machine evidence lives under ignored `.test-build/acceptance/`; `latest.json`
points to the latest attempt, including failures. See `docs/st17-handoff.md`.

The new browser success scenarios and inherited actual manual-sync smoke use a
**test-only injected synthetic clock**; they are not host measurements.
Explicit deadline, error, partial, truncation,
empty/loading and Live-fail-closed cases remain separate. The trusted preload
reuses the existing process provider and constructor allowlist, not an HTTP
scenario/budget override or fabricated response DTO. Production timing limits
and application composition are unchanged. Synthetic success does not pass
independent quality, X/content-policy, host, Live acceptance or publication gates.

Manual sync request state and recovery job IDs live in the persistent workspace
shell, so client-side navigation does not lose an in-flight result. This is
in-memory navigation continuity, not durable browser storage or a background
worker. A full reload still requires a known job ID for manual status recovery.

### Server-only status bootstrap boundary

This table describes `/api/status`, not the seeded product routes above.

| Server environment | Result |
|---|---|
| `SATYA_PULSE_MODE` absent, or exactly `demo` | HTTP 200, `mode: "demo"`, `usedSampleData: true`, empty data and coverage |
| `SATYA_PULSE_MODE=live` | HTTP 503, `live_unavailable`, `mode: "live"`, `usedSampleData: false`, `data: []` |
| Any other value (including empty or whitespace) | Same fail-closed 503; never defaults to Demo |

```sh
# Stop the other server first, or select a different port.
SATYA_PULSE_MODE=live npm start -- --port 3001
curl -i 'http://localhost:3001/api/status?mode=demo'
# Still 503 / live_unavailable; query strings cannot select a mode.
```

Copy `.env.example` to `.env.local` if desired, or inject the selector into the
server process. Mode is evaluated at request time, not frozen during the build.
Changing an injected process environment normally requires restarting the server,
not rebuilding the app. The pages and status route are dynamic; the status endpoint
sends `Cache-Control: no-store`. Every page shows a sticky mode banner;
the status endpoint is the non-2xx machine-readable proof, not a readiness promise
for Live or a product API.

The ST-02 status composition in `src/lib/runtime/` is guarded by `server-only`.
It accepts no request parameters, credentials, dependency factories, Live store
or X client. Its bootstrap adapter returns empty pages/lookups; target resolution
returns `invalid_payload` because this health-only composition has no fixture.
Its read-only empty store is **not** ST-04's transactional `SyncStore` or the
separate ST-12 seeded product application used by the four dashboard pages.
The status DTO reuses the frozen success/failure, normalized-post and coverage
contracts; an empty bootstrap coverage list does not claim successful collection.

In the default local profile, Live is deliberately unavailable even when
`DATABASE_URL` and `X_BEARER_TOKEN` are present. The separate remote profile requires
scoped settings/evidence, the correct database identity, and explicit send permission;
token presence alone still does not activate it. Raw configuration/error values are never returned or logged.
Keep these names server-only; never create `NEXT_PUBLIC_DATABASE_URL` or
`NEXT_PUBLIC_X_BEARER_TOKEN`, commit credentials, or put them in URLs or browser
code. Query parameters cannot inject credentials or override server mode.

### Host and remaining work

Live requires explicitly provisioned **Postgres** on the chosen host. The owner
must provision the database, inject `DATABASE_URL` into the server environment,
and verify the database/environment identity, credentials, connectivity,
transaction limits and request lifetime. Do **not** assume automatic database
injection works. Migrations 001–006 and isolated PostgreSQL tests now exist, but
their execution against an intended deployed database (including lease
initialization), host limits and route authentication remain separately gated.
There is no authorized production migration or deployment/injection evidence.

X credentials alone grant no authorization. Live remains blocked pending the
implementation and evidence gates in `Plan.md` and `Design.md`, including
read/send authorization, endpoint capability and retention/deletion policy.
No token or scaffold alone authorizes external X calls. The owner's remote/real-data request
authorizes implementation; concrete account, host, policy and bounded-run evidence still
must be supplied to the remote activation gate.

The historical offline gap index is `docs/live-evidence.json`; run
`npm run check:evidence` and `npm run test:evidence` to check its consistency and
the actual default-deny gate. A valid index explicitly returns
`grantsAuthorization=false`, **Live blocked / publication blocked**.
See [ST-19 evidence register](docs/st19-evidence-register.md) for all E1–E6,
quality, content-policy, acceptance and publication gaps. No retention period,
search window, entitlement or host measurement has been invented.

The UI never imports the fixture harness, calls X, computes feedback membership,
or enables another target. The server runtime still fails closed for Live.
ST-15 supplies local synthetic product routes; ST-17's runner above verifies the
integrated synthetic tree without enabling Live.

### Callable synthetic Demo application (ST-12)

`src/lib/runtime/application.ts` now exports `createDemoApplication()`, a separate
server-only composition root. Explicitly `await app.initialize()` once at server
startup; `listTargets()`, `readSnapshot(targetId?)`, and `readJob(jobId)` are
read-only. An authorized POST calls `await app.runSync(targetId?, { signal })`:
this executes the real fenced analysis/discovery/revisit/ancestor/finalization
pipeline, not a list of fixture operations. Feed, Overview and Detail consume the
returned snapshot through the existing `src/lib/queries` functions.

The default dataset is clearly synthetic, with authored posts, feedback, unknown
identity, missing parents, unavailable content and depth limits. Constructor-only
scenarios and the exact callable API are documented in
[`docs/st12-handoff.md`](docs/st12-handoff.md). No fixture/scenario/budget overrides
belong in HTTP request input. ST-15 now supplies routes and cross-bundle instance
sharing; the ST-02 status bootstrap and Live fail-closed behavior are unchanged.

Demo state is process memory: restarting/recreating the application resets it.
Transaction rollback is atomic, but it does not imply process-crash persistence.
Production PostgreSQL lifecycle methods are tested separately against isolated
real PostgreSQL; those tests do not activate any production database or real X provider.

```sh
npm run test:orchestration
npm run test:revisit:postgres  # isolated, UUID-owned local PostgreSQL container
```

## Current documentation

The owner accepted the R5 plan on 2026-11-06. The repository contains incremental
implementation work, not a completed or externally approved application.

| Document | Purpose |
|---|---|
| [Plan.md](Plan.md) | Final English scope, accepted defaults, 20 dependency-aware subtasks, agent routing, and delivery criteria |
| [Design.md](Design.md) | Detailed English schema, interfaces, state machines, transaction fencing, scheduling, statistics, authorization, and acceptance specification |

`Plan.md` replaces the old uppercase `PLAN.md`. These two English documents are the current implementation entry points.

Current owner assignments override the older Cursor routing: implementation is
Copilot-only, with **GPT-6 Astra (`gpt-6-astra`)** requested and documented `xhigh`
reasoning for cross-layer orchestration, fairness and crash invariants.

Task assignments describe scoped work, not completed features. Real-data probing,
storage, acceptance, and publication still require their separate evidence and permissions.

## Historical design evidence

The original [R5 design](docs/design-r5.md), [R5 disposition](docs/design-r5-disposition.md), and [historical decision register](docs/open-decisions.md) retain their original text beneath explicit historical-status notices, as do the earlier R3/R4 designs and dispositions. Earlier review reports remain as evidence. Their pre-approval wording and superseded contracts are historical; use the current English documents for the accepted baseline and remaining gates.

## v1 boundaries

- Web dashboard: Overview, Feed, Post Detail, Targets.
- One enabled X target: `@satyanadella`; official API only.
- Explicit, isolated Demo and Live modes; no sample fallback on Live failure.
- Separate authored content from deduplicated other-user feedback.
- Heuristic text emotion and themes, not platform-wide Microsoft opinion.
- No scraping, full-archive, background synchronization, or automatic publication.
