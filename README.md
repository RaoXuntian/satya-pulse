# satya-pulse

Satya-first public-conversation monitor: a planned Next.js dashboard for X authored posts, mentions, scoped replies/quotes, and heuristic text sentiment and themes.

## Application and dashboard (ST-02 / ST-16)

The Next.js App Router exposes Overview (`/`), Feed (`/feed`), Post Detail
(`/posts/[externalId]`), Targets (`/targets`), and `GET /api/status`.
It starts in **Demo / Sample Data** mode with an empty, isolated synthetic runtime.
The four dashboard pages consume the planned product APIs; they do **not** substitute
static fixtures when a route is missing. On this ST-16 revision, ST-15 routes are
not yet present, so the real pages show an explicit API-unavailable state.
Successful UI states are exercised with browser-intercepted synthetic DTOs in
`tests/ui/`, never with X requests or real post bodies. This is not ST-17 integration.

Use Node.js 20.9+ and npm in a POSIX shell:

```sh
npm ci
npm run dev
# http://localhost:3000

npm run test:runtime  # focused A27 boundary checks
npm test             # frozen contract tests plus A27
npm run typecheck
npm run build
npm start            # production server after build
```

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
second classification/statistics engine. Mock success is not evidence that the
real HTTP/query/sync integration works. See `docs/st16-handoff.md` for consumer
contracts and remaining integration work.

Manual sync request state and recovery job IDs live in the persistent workspace
shell, so client-side navigation does not lose an in-flight result. This is
in-memory navigation continuity, not durable browser storage or a background
worker. A full reload still requires a known job ID for manual status recovery.

### Server-only mode boundary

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

Composition in `src/lib/runtime/` is guarded by `server-only`. It accepts no request
parameters. Demo receives no credentials, dependency factories, Live store or X
client. Its empty adapter returns empty normalized pages/lookups; target resolution
returns the contract's `invalid_payload` error because no target fixture exists.
The read-only empty bootstrap store is **not** ST-04's transactional `SyncStore`.
The status DTO reuses the frozen success/failure, normalized-post and coverage
contracts; an empty bootstrap coverage list does not claim successful collection.

Live is deliberately unavailable even when `DATABASE_URL` and `X_BEARER_TOKEN`
are present and well formed. ST-02 does not read those values, connect, send, seed,
or test credentials. Raw configuration/error values are never returned or logged.
Keep these names server-only; never create `NEXT_PUBLIC_DATABASE_URL` or
`NEXT_PUBLIC_X_BEARER_TOKEN`, commit credentials, or put them in URLs or browser
code. Query parameters cannot inject credentials or override server mode.

### Host and remaining work

Live requires explicitly provisioned **Postgres** on the chosen host. The owner
must provision the database, inject `DATABASE_URL` into the server environment,
and verify the database/environment identity, credentials, connectivity,
transaction limits and request lifetime. Do **not** assume automatic database
injection works. ST-04 must first supply migrations; ST-14 must document and verify
their execution against the intended database (including lease initialization)
and verify route authentication. There is no migration command or deployment/
injection verification in this bootstrap.

X credentials alone grant no authorization. Live remains blocked pending the
implementation and evidence gates in `Plan.md` and `Design.md`, including
read/send authorization, endpoint capability and retention/deletion policy.
No real data or external X calls are authorized by this scaffold.

The UI never imports the fixture harness, calls X, computes feedback membership,
or enables another target. The server runtime still fails closed for Live; ST-15
product routes and ST-17 integrated verification remain separate work.

### Callable synthetic Demo application (ST-12)

`src/lib/runtime/application.ts` now exports `createDemoApplication()`, a separate
server-only composition root. Explicitly `await app.initialize()` once at server
startup; `listTargets()`, `readSnapshot(targetId?)`, and `readJob(jobId)` are
read-only. An authorized future POST can `await app.runSync(targetId?, { signal })`:
this executes the real fenced analysis/discovery/revisit/ancestor/finalization
pipeline, not a list of fixture operations. Feed, Overview and Detail consume the
returned snapshot through the existing `src/lib/queries` functions.

The default dataset is clearly synthetic, with authored posts, feedback, unknown
identity, missing parents, unavailable content and depth limits. Constructor-only
scenarios and the exact callable API are documented in
[`docs/st12-handoff.md`](docs/st12-handoff.md). No fixture/scenario/budget overrides
belong in HTTP request input. ST-15 still owns routes and cross-bundle instance
sharing; the ST-02 status bootstrap and Live fail-closed behavior are unchanged.

Demo state is process memory: restarting/recreating the application resets it.
Transaction rollback is atomic, but it does not imply process-crash persistence.
Production PostgreSQL lifecycle methods are tested separately against isolated
real PostgreSQL; no Live provider or production database is enabled.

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
