# Satya Pulse

Microsoft conversation monitor (Satya-first), built with Next.js, TypeScript, Tailwind, and a Postgres-ready multi-relation data model.

## Status

The dashboard, fixtures, and engineering contracts are Demo-ready. Live X collection is **not implemented or verified**; no screen or endpoint claims complete Live coverage. Product defaults remain **待确认**: text emotion versus stance, reply depth 3, whether quotes expand recursively, per-sync root/page caps, and revisit TTL/exit conditions. See [PLAN.md](PLAN.md) and the [round-2 review](docs/copilot-plan-review-r2.md).

## Run locally

Requires Node.js 22.6 or newer (the test command uses Node's built-in TypeScript stripping).

```sh
npm install
npm run dev
```

Open `http://localhost:3000`. Without `DATABASE_URL` the app runs in Demo mode from in-process fixtures. Demo mode is read-only and never contacts X or writes Live data.

## Environment matrix

| Variable | Local Demo | Live (not yet enabled) | Notes |
|---|---|---|---|
| `DATABASE_URL` | Optional | Required | PostgreSQL connection string; migrations are in `db/migrations/`. No configured database means Demo only. |
| `X_BEARER_TOKEN` | Not used | Required | Server-only official X API credential. Never use a `NEXT_PUBLIC_` prefix. Live still requires endpoint, quota, host-auth, and compliance verification. |
| `APP_MODE` | Optional (`demo`) | Not enabled | Explicitly selecting `live` never falls back to fixtures. The current UI remains Demo until Live gates are implemented and verified. |

`cursor-app.json` declares PostgreSQL for hosts that support the Cursor app manifest. Before Live use, verify database injection/migrations, route authentication, X endpoint permissions and budgets, and applicable data-retention/deletion terms.

## Data contracts

- `posts` is globally unique by `(platform, external_id)`.
- `post_target_links` represents target-scoped `authored` and `mention` relations.
- `post_edges` represents target-scoped reply/quote edges; target ID participates in edge uniqueness.
- The feedback set is mention links **union** target-scoped reply/quote edges, excluding the target author and deduplicating by post ID.
- A checkpoint retains an immutable incremental range and page token; completed high-water advances only when every page in that range has committed. An invalid token restarts the same range.
- Analysis catch-up selects missing/outdated analyses independently of text changes.

Run `npm test`, `npm run lint`, and `npm run build`. The schema is a contract/migration scaffold, not evidence that a production database has been provisioned.
