# ST-03 X payload mapping and synthetic fixtures

Status: implementation evidence for ST-03 only. `Plan.md` and `Design.md` remain authoritative. Candidate X routes, parameters, and error titles below are **unverified**. Nothing in this task called X, opened an X socket, stored a credential, or copied live post text.

Input contract: `120445c180f30ebc0ba5d351397fec161a820d83` (`src/lib/contracts`). This task does not change those types.

## Owned surface

| Path | Role |
|---|---|
| `src/lib/platforms/x/fixtures/map-payload.ts` | Pure interpreter from a status, body, and optional `Retry-After` header into frozen `AdapterResult`, `NormalizedPage`, and `NormalizedPost` values |
| `src/lib/platforms/x/fixtures/payloads.ts` | Synthetic response vectors |
| `src/lib/platforms/x/fixtures/structural-fixtures.ts` | One global edge with two target scopes, plus parent pointers for a later classifier |
| `src/lib/platforms/x/fixtures/fixtures.test.mjs` | Node test harness, same `tsc` then `node:test` shape as ST-01 |

ST-06 still owns the HTTP client and `PlatformAdapter`. ST-07 still owns focal classification and is the only owner of `classifyAuthorIdentity` behavior. Tests call the frozen contract function; they do not reimplement it. `mergeSparseIdentity` only fills absent author id, handle, and name on an already decoded post. It is not a store and not a focal walk.

## Candidate surfaces

These names are a decoding hypothesis for fixtures. They are not evidence of access, price, window, or parameter support. Full-archive is not a candidate and is not represented.

| Use | Candidate route | Boundary kind passed by the caller |
|---|---|---|
| Resolve handle | `GET /2/users/by/username/:username` | Not a page |
| Timeline | `GET /2/users/:id/tweets` | `snowflake` |
| Mentions | `GET /2/users/:id/mentions` | `snowflake` |
| Root quotes | `GET /2/tweets/:id/quote_tweets` | `snowflake` |
| Conversation replies | `GET /2/tweets/search/recent` with the stored conversation id | `time` |
| Lookup | `GET /2/tweets?ids=` | Item list, not a checkpoint |

Candidate item fields: `id`, `text`, `author_id`, `conversation_id`, `created_at`, `lang`, `public_metrics` (`like_count`, `retweet_count`, `reply_count`, `quote_count`), `referenced_tweets[].type` of `replied_to`, `quoted`, or `retweeted`, `withheld`, `deleted`. Candidate user expansion: `includes.users[].id`, `username`, `name`. Candidate page token: `meta.next_token`. No host is contacted. Normalized posts set `url` to null so fixtures do not synthesize live status URLs.

## Decoding rules locked by the vectors

- 401 and 403 become `permission_denied`. A body that looks like tweets is discarded, not turned into deleted content.
- 429 becomes `rate_limited`. A delta `Retry-After` needs the caller clock; the mapper does not sleep. An unusable header leaves `retryAfter` null.
- 500–599 become `transient_upstream`.
- HTTP 400 whose error parameters include `pagination_token` becomes `page_token_invalid`. Any other 400, including a different parameter, becomes `invalid_payload`.
- A 200 page with a non-array `data`, a bad id, a bad timestamp, or a bad metric is `invalid_payload`, not an empty success.
- Pure reposts (`retweeted`) are omitted from `posts` and lookup posts. Their id still counts toward a snowflake `candidateBoundary`. Quotes stay.
- `candidateBoundary` uses `BigInt` order for snowflakes. `"100"` outranks `"99"`.
- Withheld maps to `unavailable` and drops the body. `deleted: true` maps to `deleted` and drops the body. Lookup id-only objects map to `unknown` with null `postedAt`. `Not Found Error` is unresolved absence, not a placeholder post.
- Missing author expansions stay null. Whitespace-only handles and names become null. The decoder does not infer an author from the endpoint or mention text.
- `mergeSparseIdentity` keeps a stored author id, handle, or name when the later observation has that field null, and accepts a later non-null value. Different external ids do not merge.

Focal, sibling, deep, missing-parent, and cycle cases are present as reply references in `conversationReplyPage`. This module does not assign `in_focal` or walk cycles. `sharedReplyScopes` shows the same external edge under two targets without a second edge row.
