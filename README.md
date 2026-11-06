# satya-pulse

Microsoft opinion monitor (Satya-first): a Next.js web dashboard that ingests `@satyanadella` authored posts, @-mentions, and correctly scoped replies/quotes via the official X API, with heuristic sentiment/theme analysis.

## Status

Design / plan iteration in progress. See `PLAN.md` (revised after Copilot reviews). Round-2 review still flags a few Live-collection engineering contracts (checkpoint recovery, feedback-set query, analysis catch-up) before trusting Live sync.

## Docs

- `PLAN.md` — current implementation plan
- `docs/copilot-plan-review-r1.md` — first Copilot plan review
- `docs/copilot-plan-review-r2.md` — second Copilot plan review

## v1 intent

- Web dashboard (not mini-program)
- Depth: browse + sentiment/themes
- Coverage: Satya posts, others' @ mentions, and those posts' replies/quotes
- Official X API only; Demo vs Live isolation

Remote agent sessions (Cursor cloud agent + GitHub Copilot coding agent) will implement against this repo.
