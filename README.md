# satya-pulse

Satya-first public-conversation monitor: a planned Next.js dashboard for X authored posts, mentions, scoped replies/quotes, and heuristic text sentiment and themes.

## Application bootstrap (ST-02)

The Next.js App Router application currently exposes only `/` and `GET /api/status`.
It starts in **Demo / Sample Data** mode with an empty, isolated synthetic store.
There are no loaded post/target fixtures, real database connections, X requests,
sync jobs, or product dashboards.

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

The framework scripts disable Next.js telemetry. They do not download remote
fonts. Tests use the existing `node:test` convention and compile into disposable
repository-local `.test-build/` directories. The `react-server` condition lets the
Node test process load `server-only` modules; it is not a client-side bypass.
`tsconfig.contracts.json` keeps the contract test compiler independent of app files.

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
not rebuilding the app. Both routes are dynamic; the status endpoint sends
`Cache-Control: no-store`. The home page shows a persistent mode/error banner;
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

Tailwind, shadcn/ui, IBM Plex fonts and dashboard styling are intentionally deferred
to ST-16; none is needed for this status-only page. ST-03 fixtures, ST-04 repositories/
migrations, analysis, leases, synchronization and product routes remain separate tasks.

## Current documentation

The owner accepted the R5 plan on 2026-11-06. The repository contains frozen ST-01
contracts and the ST-02 bootstrap, not a completed application.

| Document | Purpose |
|---|---|
| [Plan.md](Plan.md) | Final English scope, accepted defaults, 20 dependency-aware subtasks, agent routing, and delivery criteria |
| [Design.md](Design.md) | Detailed English schema, interfaces, state machines, transaction fencing, scheduling, statistics, authorization, and acceptance specification |

`Plan.md` replaces the old uppercase `PLAN.md`. These two English documents are the current implementation entry points.

X-specific work is assigned primarily to Cursor. Other work defaults to Copilot using **GPT-6 Astra (`gpt-6-astra`), High reasoning**, with documented escalation to `xhigh` for complex tasks.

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
