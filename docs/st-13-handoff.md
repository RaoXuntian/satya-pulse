# ST-13: Shared target read models

Input: `copilot/demo-domain`, based on `d3e0541` with ST-07 `5f55504` and
ST-10 `4722957`. ST-04 review follow-ups must be included in final integration.
All implementation is Copilot-owned. No main merge or Live authorization.

Paths: `src/lib/queries/`, additive missing `TargetDto`/`TargetsData` in the
shared read-model contract, package scripts, this handoff. No parallel HTTP DTO.

`ReadSnapshot` supplies an immutable target-consistent store snapshot, actual
external-to-internal post UUID map, current-version hash-tagged analyses and
coverage. `readFeed`, `readOverview` and `readDetail` return the existing shared
mode-aware DTOs; missing detail returns null for the route's explicit 404.
Callers must obtain the rows and metadata in one consistent snapshot; no
database/client/network side effect occurs in queries.

One `classify` path uses ST-01 feedback/unknown predicates and ST-07's re-exported
identity function. Current-hash/version effective analysis, category partition,
distinct UTC volume, separate missing timestamps and nonexclusive unique themes
follow Design section 14. Unknown count uses the date/search scope before
membership filtering, so the feedback filter does not conceal U. Detail
attribution is recomputed for the requested root, not borrowed from another
root's scopes. Reported metrics remain distinct from collected counts.

Feed/thread keysets use descending timestamps/numeric external IDs, null
timestamps last, maximum page size 20, and bind mode/target/filter/root.
Invalid inputs fail explicitly. Invalid effective analyses appear in the
Overview integrity-error coverage and invalid-analysis bucket.

Executed: `node --conditions=react-server --test src/lib/queries/queries.test.mjs`
**8/8 passed**, `npm run typecheck` passed. Cases cover C/U, categories, A17
root isolation, A18/A19/A20/A21/A22/A24/A28/A34/A46/A58/A61/A62, sparse enrichment,
bounded cursors and target/filter/mode isolation. These are synthetic repository
and pure read-model tests, **not PostgreSQL query-provider/host evidence**.

ST-05/ST-12 must provide the fenced consistent snapshot and true post UUID map;
ST-15 must enforce access/mode gates before invoking these pure functions.
No Live data source is composed, and no credentials, X requests, real text or
publication were used. Final cross-module/browser acceptance belongs to ST-17.

Read the complete first Copilot review and both findings. Snapshot links/scopes
and effective analyses are now indexed once, with an instrumented access-count
regression proving they are not rescanned per post. Sentiment/theme constraints
reuse the category integrity gate; out-of-range/NaN/infinite-score analyses
cannot enter scored/theme filters. `npm run test:queries` passed **10/10** and
`npm run typecheck` passed after fixes.

The integration contract check additionally projects effective analyses to the
exact shared DTO fields rather than serializing persistence hash/key fields.
The output-shape regression and all prior query tests pass (**11/11**);
typecheck passes.
