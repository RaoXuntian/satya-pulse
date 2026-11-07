import "server-only";

import type { PageRequest } from "../../contracts/domain";
import type { FixtureStep } from "./fixture-adapter";
import type { XAdapterOptions } from "./adapter";
import {
  conversationReplyPage,
  deletedItemLookup,
  emptySuccessPage,
  enrichedBefore,
  enrichedObservation,
  enrichedTargetObservation,
  expiredPageToken,
  genericBadRequest,
  idOnlyLookup,
  lookupRepost,
  malformedIdentifier,
  malformedMetric,
  malformedTimestamp,
  mentionReplyPage,
  missingAncestorLookup,
  notFoundLookup,
  permissionDenied,
  rateLimited,
  rootQuotePage,
  timelinePage,
  unauthorized,
  upstream500,
  upstream503,
  withheldLookup,
  type CandidateHttpResponse,
} from "./fixtures";

export type FixtureScenarioName =
  | "pagination"
  | "ancestors"
  | "identity-other"
  | "identity-target"
  | "unavailable"
  | "revisit"
  | "faults";

export type FixtureOperation =
  | { readonly method: "resolveTarget"; readonly handle: string }
  | { readonly method: "fetchPage"; readonly request: PageRequest }
  | { readonly method: "lookupPosts"; readonly ids: readonly string[] };

export interface FixtureScenario {
  readonly name: FixtureScenarioName;
  readonly operations: readonly FixtureOperation[];
  readonly steps: readonly FixtureStep[];
  readonly rootRelations: NonNullable<XAdapterOptions["rootRelations"]>;
}

const page = (overrides: Partial<PageRequest> = {}): PageRequest => ({
  targetExternalId: "1",
  stream: "authored_timeline",
  rootExternalId: null,
  conversationId: null,
  lowerBound: { kind: "snowflake", value: "10" },
  pageToken: null,
  requestedPageSize: 10,
  ...overrides,
});

export function createFixtureScenario(name: FixtureScenarioName): FixtureScenario {
  const operations: FixtureOperation[] = [];
  const steps: FixtureStep[] = [];
  const add = (
    operation: FixtureOperation,
    path: string,
    query: Record<string, string>,
    response: CandidateHttpResponse,
  ) => {
    operations.push(operation);
    steps.push({ expect: { path, query }, outcome: { type: "response", response } });
  };
  const lookup = (ids: string[], response: CandidateHttpResponse) =>
    add({ method: "lookupPosts", ids }, "/2/tweets", { ids: ids.join(",") }, response);
  const quotes = page({ stream: "quotes:100", rootExternalId: "100" });
  const replies = page({
    stream: "replies:1100",
    rootExternalId: "1100",
    conversationId: "1000",
    lowerBound: { kind: "time", value: "2026-01-01T00:00:00.000Z" },
  });
  switch (name) {
    case "pagination":
      add({ method: "resolveTarget", handle: "fixture_target" }, "/2/users/by/username/fixture_target", {},
        { httpStatus: 200, retryAfterHeader: null, body: { data: { id: "1", username: "fixture_target" } } });
      add({ method: "fetchPage", request: page() }, "/2/users/1/tweets", { since_id: "10" }, timelinePage);
      add({ method: "fetchPage", request: page({ pageToken: "synthetic-page-2" }) },
        "/2/users/1/tweets", { since_id: "10", pagination_token: "synthetic-page-2" }, emptySuccessPage);
      add({ method: "fetchPage", request: page({ stream: "mentions" }) },
        "/2/users/1/mentions", {}, mentionReplyPage);
      add({ method: "fetchPage", request: quotes }, "/2/tweets/100/quote_tweets", {}, rootQuotePage);
      break;
    case "ancestors":
      add({ method: "fetchPage", request: replies }, "/2/tweets/search/recent",
        { query: "conversation_id:1000 is:reply -is:retweet" }, conversationReplyPage);
      lookup(["1399"], emptySuccessPage);
      lookup(["1399"], missingAncestorLookup);
      break;
    case "identity-other":
    case "identity-target": {
      const enrichment = name === "identity-other" ? enrichedObservation : enrichedTargetObservation;
      lookup(["901"], enrichedBefore);
      lookup(["901"], enrichment);
      lookup(["901"], enrichment);
      lookup(["901"], enrichedBefore);
      break;
    }
    case "unavailable":
      lookup(["800"], withheldLookup);
      lookup(["801"], deletedItemLookup);
      lookup(["802"], idOnlyLookup);
      lookup(["803"], notFoundLookup);
      lookup(["804"], lookupRepost);
      break;
    case "revisit":
      for (const response of [emptySuccessPage, emptySuccessPage, rootQuotePage]) {
        add({ method: "fetchPage", request: quotes }, "/2/tweets/100/quote_tweets", {}, response);
      }
      break;
    case "faults":
      for (const response of [
        unauthorized, permissionDenied, rateLimited, upstream500, upstream503,
        expiredPageToken, genericBadRequest, malformedIdentifier, malformedMetric, malformedTimestamp,
        { httpStatus: 200, body: { data: [{ id: "100", text: "synthetic:missing-time" }] }, retryAfterHeader: null },
      ]) {
        add({ method: "fetchPage", request: page({ pageToken: "saved-token" }) },
          "/2/users/1/tweets", { pagination_token: "saved-token", since_id: "10" }, response);
      }
      for (const type of ["transport_error", "malformed_json", "body_error"] as const) {
        operations.push({ method: "fetchPage", request: page({ pageToken: "saved-token" }) });
        steps.push({ expect: { path: "/2/users/1/tweets" }, outcome: { type } });
      }
      break;
    default:
      throw new Error("unknown_fixture_scenario");
  }
  return {
    name,
    operations,
    steps: structuredClone(steps),
    rootRelations: (targetId, rootId) => targetId === "1"
      ? rootId === "100" ? ["authored"] : ["310", "1100"].includes(rootId) ? ["mention"] : []
      : [],
  };
}
