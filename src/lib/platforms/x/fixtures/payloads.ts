import type { CandidateHttpResponse } from "./map-payload";

const NOW = "2026-01-01T00:00:00.000Z";

function ok(body: unknown): CandidateHttpResponse {
  return { httpStatus: 200, body, retryAfterHeader: null };
}

export const mappingNow = NOW;

export const timelinePage = ok({
  data: [
    {
      id: "100",
      text: "synthetic:timeline:100",
      author_id: "1",
      conversation_id: "100",
      created_at: "2026-01-01T00:00:10.000Z",
      lang: "en",
      public_metrics: {
        like_count: 1,
        retweet_count: 2,
        reply_count: 3,
        quote_count: 4,
      },
    },
    {
      id: "110",
      text: "synthetic:timeline:repost-wrapper",
      author_id: "1",
      conversation_id: "110",
      created_at: "2026-01-01T00:00:11.000Z",
      referenced_tweets: [{ type: "retweeted", id: "80" }],
    },
  ],
  includes: {
    users: [{ id: "1", username: "fixture_target", name: "Fixture Target" }],
  },
  meta: { next_token: "synthetic-page-2" },
  DO_NOT_RETAIN: "marker-timeline",
});

export const snowflakeOrderPage = ok({
  data: [
    {
      id: "99",
      text: "synthetic:order:99",
      author_id: "1",
      conversation_id: "99",
      created_at: "2026-01-01T00:00:01.000Z",
    },
    {
      id: "100",
      text: "synthetic:order:100",
      author_id: "1",
      conversation_id: "100",
      created_at: "2026-01-01T00:00:02.000Z",
    },
  ],
  includes: { users: [{ id: "1", username: "fixture_target", name: "Fixture Target" }] },
});

export const mentionReplyPage = ok({
  data: [
    {
      id: "310",
      text: "synthetic:mention-reply:310",
      author_id: "2",
      conversation_id: "100",
      created_at: "2026-01-01T00:01:00.000Z",
      referenced_tweets: [{ type: "replied_to", id: "100" }],
    },
  ],
  includes: { users: [{ id: "2", username: "fixture_other", name: "Fixture Other" }] },
});

export const rootQuotePage = ok({
  data: [
    {
      id: "350",
      text: "synthetic:quote:350",
      author_id: "2",
      conversation_id: "350",
      created_at: "2026-01-01T00:02:00.000Z",
      referenced_tweets: [{ type: "quoted", id: "100" }],
    },
  ],
  includes: { users: [{ id: "2", username: "fixture_other", name: "Fixture Other" }] },
});

export const conversationReplyPage = ok({
  data: [
    {
      id: "1201",
      text: "synthetic:reply:depth1",
      author_id: "2",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:01.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1100" }],
    },
    {
      id: "1202",
      text: "synthetic:reply:depth2",
      author_id: "2",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:02.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1201" }],
    },
    {
      id: "1203",
      text: "synthetic:reply:depth3",
      author_id: "2",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:03.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1202" }],
    },
    {
      id: "1204",
      text: "synthetic:reply:depth4",
      author_id: "2",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:04.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1203" }],
    },
    {
      id: "1300",
      text: "synthetic:sibling:1300",
      author_id: "3",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:05.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1000" }],
    },
    {
      id: "1400",
      text: "synthetic:pending-parent:1400",
      author_id: "3",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:06.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1399" }],
    },
    {
      id: "1501",
      text: "synthetic:cycle:1501",
      author_id: "3",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:07.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1502" }],
    },
    {
      id: "1502",
      text: "synthetic:cycle:1502",
      author_id: "3",
      conversation_id: "1000",
      created_at: "2026-01-01T00:03:08.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1501" }],
    },
  ],
  includes: {
    users: [
      { id: "2", username: "fixture_other", name: "Fixture Other" },
      { id: "3", username: "   ", name: "   " },
    ],
  },
});

export const unknownAuthorPage = ok({
  data: [
    {
      id: "410",
      text: "synthetic:unknown-author:410",
      conversation_id: "410",
      created_at: "2026-01-01T00:04:00.000Z",
    },
  ],
});

export const emptySuccessPage = ok({ data: [], meta: { next_token: null } });

export const withheldLookup = ok({
  data: [
    {
      id: "800",
      text: "synthetic:must-not-survive-withheld",
      author_id: "2",
      created_at: "2026-01-01T00:05:00.000Z",
      conversation_id: "800",
      referenced_tweets: [{ type: "replied_to", id: "100" }],
      withheld: { country_codes: ["XX"] },
    },
  ],
});

export const deletedItemLookup = ok({
  data: [{ id: "801", text: "synthetic:must-not-survive-deleted", deleted: true }],
});

export const idOnlyLookup = ok({
  data: [{ id: "802" }],
});

export const notFoundLookup = ok({
  data: [],
  errors: [{ title: "Not Found Error", resource_id: "803", resource_type: "tweet" }],
});

export const lookupRepost = ok({
  data: [
    {
      id: "804",
      text: "synthetic:lookup-repost",
      created_at: "2026-01-01T00:05:04.000Z",
      referenced_tweets: [{ type: "retweeted", id: "1" }],
    },
  ],
});

export const permissionDenied = {
  httpStatus: 403,
  body: { data: [{ id: "1", text: "synthetic:must-not-leak-from-403" }] },
  retryAfterHeader: null,
} satisfies CandidateHttpResponse;

export const unauthorized = {
  httpStatus: 401,
  body: { title: "Unauthorized", detail: "synthetic" },
  retryAfterHeader: null,
} satisfies CandidateHttpResponse;

export const rateLimited = {
  httpStatus: 429,
  body: { title: "Too Many Requests" },
  retryAfterHeader: "120",
} satisfies CandidateHttpResponse;

export const upstream500 = {
  httpStatus: 500,
  body: { title: "Internal Error" },
  retryAfterHeader: null,
} satisfies CandidateHttpResponse;

export const upstream503 = {
  httpStatus: 503,
  body: { title: "Service Unavailable" },
  retryAfterHeader: null,
} satisfies CandidateHttpResponse;

export const expiredPageToken = {
  httpStatus: 400,
  body: {
    title: "Invalid Request",
    errors: [{ parameters: { pagination_token: ["synthetic-expired"] } }],
  },
  retryAfterHeader: null,
} satisfies CandidateHttpResponse;

export const genericBadRequest = {
  httpStatus: 400,
  body: { title: "Bad Request", errors: [{ parameters: { query: ["synthetic"] } }] },
  retryAfterHeader: null,
} satisfies CandidateHttpResponse;

export const malformedIdentifier = ok({
  data: [
    {
      id: "0100",
      text: "synthetic:bad-id",
      created_at: "2026-01-01T00:00:00.000Z",
    },
  ],
});

export const malformedMetric = ok({
  data: [
    {
      id: "100",
      text: "synthetic:bad-metric",
      created_at: "2026-01-01T00:00:00.000Z",
      public_metrics: { like_count: -1 },
    },
  ],
});

export const malformedTimestamp = ok({
  data: [
    {
      id: "100",
      text: "synthetic:bad-time",
      created_at: "January 1, 2026",
    },
  ],
});

export const sparseStoredObservation = ok({
  data: [
    {
      id: "900",
      text: "synthetic:identity:900",
      author_id: "2",
      conversation_id: "900",
      created_at: "2026-01-01T00:09:00.000Z",
    },
  ],
  includes: { users: [{ id: "2", username: "fixture_other", name: "Fixture Other" }] },
});

export const sparseBlankObservation = ok({
  data: [
    {
      id: "900",
      text: "synthetic:identity:900",
      conversation_id: "900",
      created_at: "2026-01-01T00:09:00.000Z",
    },
  ],
});

export const enrichedObservation = ok({
  data: [
    {
      id: "901",
      text: "synthetic:identity:901",
      author_id: "4",
      conversation_id: "901",
      created_at: "2026-01-01T00:09:01.000Z",
    },
  ],
  includes: { users: [{ id: "4", username: "fixture_enriched", name: "Fixture Enriched" }] },
});

export const enrichedBefore = ok({
  data: [
    {
      id: "901",
      text: "synthetic:identity:901",
      conversation_id: "901",
      created_at: "2026-01-01T00:09:01.000Z",
    },
  ],
});

export const enrichedTargetObservation = ok({
  data: [{
    id: "901",
    text: "synthetic:identity:901",
    author_id: "1",
    conversation_id: "901",
    created_at: "2026-01-01T00:09:01.000Z",
  }],
  includes: { users: [{ id: "1", username: "fixture_target", name: "Fixture Target" }] },
});

export const unknownMentionReplyPage = ok({
  data: [{
    id: "411",
    text: "synthetic:unknown-mention-reply:411",
    conversation_id: "100",
    created_at: "2026-01-01T00:04:01.000Z",
    referenced_tweets: [{ type: "replied_to", id: "100" }],
  }],
});

export const unknownQuotePage = ok({
  data: [{
    id: "412",
    text: "synthetic:unknown-quote:412",
    conversation_id: "412",
    created_at: "2026-01-01T00:04:02.000Z",
    referenced_tweets: [{ type: "quoted", id: "100" }],
  }],
});

export const conversationRootsPage = ok({
  data: [
    {
      id: "1000",
      text: "synthetic:conversation-root:1000",
      author_id: "3",
      conversation_id: "1000",
      created_at: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "1100",
      text: "synthetic:focal-mention-reply:1100",
      author_id: "2",
      conversation_id: "1000",
      created_at: "2026-01-01T00:01:00.000Z",
      referenced_tweets: [{ type: "replied_to", id: "1000" }],
    },
  ],
});

export const missingAncestorLookup = ok({
  data: [{
    id: "1399",
    text: "synthetic:resolved-parent:1399",
    author_id: "3",
    conversation_id: "1000",
    created_at: "2026-01-01T00:03:00.000Z",
    referenced_tweets: [{ type: "replied_to", id: "1100" }],
  }],
});
