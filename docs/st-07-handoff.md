# ST-07: Identity and focal classification

Input `d3e0541` is the synthetic integration foundation: main `dc708c7`,
ST-03 `7494103`, ST-04 `8fb859b`, ST-10 `72081ad`. The branch is not main
and does not authorize merging or Live activity. All owners are now Copilot.

Paths: `src/lib/collection/identity.ts`, `classify-focal.ts`, classification test,
package scripts and this handoff. No shared DTO or identity formula was replaced.

Interfaces:

- `classifyAuthorIdentity`: re-export of the ST-01 function.
- `classifyDiscoveryPost`: target-relative identity, derived link relations and
  explicit conflicting-timeline `identity_anomaly`. Unknown timeline authors do
  not acquire authored links; unknown mentions retain mention evidence.
- `validateResolvedIdentity`: frozen target ID conflict check.
- `isPureRepost`: repost exclusion without excluding mixed quotes.
- `classifyFocal(candidate, root, ancestry, limits)`: uses shared classification
  unions, immediate edge, actual proven depth, missing IDs and pending reason.
  Ancestry combines page candidates and persisted facts at the caller.
- `replyParent`: rejects contradictory parents rather than choosing one.
- `classifyRootQuote`: requires a target-correlated authored/mention root link.
  It never enrolls quote results or enables recursive expansion.

Focal traversal compares true conversations, follows only immediate reply
parents and tracks cycles/safety hops. Missing or unavailable ancestry without
parent evidence stays pending; merely exceeding the depth cap is not proof of
membership. Reaching the root through a known unavailable parent's references
is valid structural evidence. This pure module never deletes global content or
another target/root's scope. ST-08 owns retained-only page mutation plans.

Executed: `node --conditions=react-server --test
src/lib/collection/classification.test.mjs` **12/12 passed**;
`npm run typecheck` passed. Tests consume the accepted ST-03 synthetic graph and
cover A01/A29/A30/A41/A45/A60, unknown identities, missing/cyclic/safety-capped
ancestry and cross-root results. Runtime/store integration remains ST-08/ST-17.
No X requests, credentials, real text, deployment or external-capability claims.

Copilot review of `5f55504` found an off-by-one terminal inspection at the
safety-hop limit. Fixed in the same branch: inspect the last loaded node's
terminal state, but never follow an extra edge. Added limit-1 and limit-30
regressions; `npm run test:classification` passed **13/13**, and
`npm run typecheck` passed.

The next review's folded previously-missed finding requested direct authored-link
coverage. Added matching-ID (including conflicting cached handle) and both
handle-fallback directions, asserting timeline `["authored"]` and mention
`["mention", "authored"]`. The classifier implementation did not change.
`npm run test:classification` passed **14/14** and `npm run typecheck` passed.
