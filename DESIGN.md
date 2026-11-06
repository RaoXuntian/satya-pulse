# Design decisions for review

**Status: proposed, not approved.** This document records contracts for discussion before any further product implementation. Values below are proposals, not user decisions. Existing code is a Demo prototype only; it does not establish that the design is approved or that Live collection works.

## Engineering contracts

### Checkpoint recovery

- Keep a completed high-water mark separate from the active scan range. At range start, persist its stable ID, original lower/upper query bounds, query identity, and any overlap; do not mutate those bounds during recovery.
- Commit each page's idempotent post/link/edge writes and its next-page token in one transaction. Track the highest candidate ID separately; never publish it as completed high water after an intermediate page.
- Advance completed high water and clear the active range only after every page in that original range has committed successfully.
- Resume with the saved token. If the token expires or is rejected, restart the same persisted range from its first page and deduplicate writes. If that range can no longer be queried, leave high water unchanged and report the stream incomplete; a new range must not conceal the gap.
- Bounded overlap may mitigate search indexing delay, but is not a substitute for preserving the incomplete range or reporting coverage.

### Feedback-set query

For one watch target, feedback is the distinct set of posts satisfying either predicate:

1. A target-scoped `post_target_links` row has relation `mention`; or
2. A target-scoped `post_edges` row has edge type `replied_to` or `quoted`, and the post is its `from_post_id`.

Exclude posts authored by the target (prefer resolved author ID, with normalized handle as fallback), then deduplicate by globally unique post ID. Feed filters and Overview must share this set definition. `reply` and `quote` are not link relations; their provenance comes from edges.

### Analysis catch-up

- Each sync spends remaining analysis budget on persisted posts with no analysis for the active analyzer version, independent of whether the post text changed in this run.
- Select stale analyses by analyzer version and, if the implementation stores a source-text fingerprint, by fingerprint mismatch. Process deterministically (oldest collected first) so repeated budget-limited runs make progress.
- A later sync must select work left unfinished by an earlier budget-limited sync. Text changes and analyzer upgrades are additional reasons to enqueue analysis, not prerequisites for catch-up.

### Edge identity and target scope

- Use globally deduplicated posts and target-scoped edges. The edge identity is `(from post, referenced external post ID, edge type, watch target)`.
- Include `watch_target_id` in the uniqueness key. The same relation can therefore be represented for two targets without dropping either scope.
- Use the referenced external ID as stable identity while the parent is missing. Resolving `to_post_id` later updates that edge in place; it must not create a second edge.

## Proposed v1 defaults — approval required

| Parameter | Proposed default | Status |
|---|---|---|
| Sentiment meaning | Heuristic emotion expressed by the post text, not stance toward Microsoft, Satya, or a product. | 待确认 |
| Primary Overview denominator | Other-user feedback set defined above; show authored posts separately. | 待确认 |
| Reply expansion | Descendants of the focal authored/mention post only, to maximum depth 3; never include conversation siblings. | 待确认 |
| Quote expansion | Collect quotes of each authored/mention root; do not recursively expand replies or quotes of quote posts. | 待确认 |
| Trigger and development budget | Manual sync; up to 20 newly discovered roots, 30 revisit roots, and 5 pages per stream per run. These are resource caps, not completeness guarantees. | 待确认 |
| Revisit lifecycle | Enroll each discovered root; revisit when due for 14 days from enrollment, and do not stop early solely because of empty passes. New engagement may refresh the due schedule, but does not silently expand the original enrollment TTL. Show expired-root coverage as a gap. | 待确认 |
| Partial Live | Keep Live disabled until X permissions, host/database behavior, auth, and compliance gates are verified. Any partial-coverage launch additionally requires explicit user acceptance of the missing streams/windows. | 待确认 |

### External verification before Live

Verify X endpoint access, search windows, rate limits and cost; host Postgres injection/migrations, Route Handler authentication and request time limits; and applicable display, retention, deletion, and withholding obligations. Until verified and approved, the only acceptance target is Demo behavior. Never substitute fixtures for failed Live data.
