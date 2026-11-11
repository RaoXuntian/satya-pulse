import "server-only";

import type { PlatformAdapter } from "../../contracts/adapter";
import type { LinkRelation, PageRequest } from "../../contracts/domain";
import type { AdapterResult } from "../../contracts/errors";
import {
  createCandidateClient,
  systemFixtureClock,
  xCandidateCapabilities,
  type CandidateClientOptions,
  type CandidateRequest,
} from "./client";
import { mapCandidateLookup, mapCandidatePage } from "./fixtures";
import {
  canonicalId,
  failure,
  instantMillis,
  normalizedHandle,
  record,
  XAdapterPreflightError,
} from "./internal";
import { clampRecentSearchQuery, omitQuoteWindowParams } from "./reliability";

export interface XAdapterOptions extends CandidateClientOptions {
  readonly frozenTargets?: readonly { readonly handle: string; readonly externalId: string }[];
  /** Current target-scoped store evidence, supplied by the caller; no inferred roots. */
  readonly rootRelations?: (
    targetExternalId: string,
    rootExternalId: string,
  ) => readonly LinkRelation[];
}

const postFields = Object.freeze({
  "tweet.fields": "id,text,author_id,lang,created_at,conversation_id,referenced_tweets,public_metrics,withheld",
  expansions: "author_id",
  "user.fields": "id,username,name",
});

function noTokenError<T>(result: AdapterResult<T>): AdapterResult<T> {
  return !result.ok && result.error.code === "page_token_invalid"
    ? failure("invalid_payload", result.error.httpStatus)
    : result;
}

function pageRequest(
  input: PageRequest,
  rootRelations: XAdapterOptions["rootRelations"],
  nowMs: number,
): CandidateRequest | null {
  if (!record(input) || !canonicalId(input.targetExternalId) ||
      typeof input.stream !== "string" || !record(input.lowerBound) ||
      !Number.isInteger(input.requestedPageSize) || input.requestedPageSize < 1 ||
      (input.startTime !== undefined && instantMillis(input.startTime) === null) ||
      input.requestedPageSize > xCandidateCapabilities.localMaxPageSize ||
      (input.pageToken !== null && (typeof input.pageToken !== "string" || !input.pageToken.trim()))) {
    return null;
  }
  const isReplies = input.stream.startsWith("replies:");
  if (input.lowerBound.kind !== (isReplies ? "time" : "snowflake") ||
      (input.lowerBound.value !== null &&
        (isReplies ? instantMillis(input.lowerBound.value) === null : !canonicalId(input.lowerBound.value)))) {
    return null;
  }
  const query: Record<string, string> = { ...postFields, max_results: String(input.requestedPageSize) };
  let path: string;
  if (input.stream === "authored_timeline" || input.stream === "mentions") {
    if (input.rootExternalId !== null || input.conversationId !== null) return null;
    path = `/2/users/${input.targetExternalId}/${input.stream === "mentions" ? "mentions" : "tweets"}`;
  } else {
    if (!canonicalId(input.rootExternalId) ||
        (!isReplies && !input.stream.startsWith("quotes:")) ||
        input.stream.split(":").length !== 2 ||
        input.stream.split(":")[1] !== input.rootExternalId) return null;
    if (isReplies) {
      if (input.conversationId === null) throw new XAdapterPreflightError("missing_conversation_id");
      if (!canonicalId(input.conversationId)) return null;
      path = "/2/tweets/search/recent";
      query.query = `conversation_id:${input.conversationId} is:reply -is:retweet`;
    } else {
      if (input.conversationId !== null && !canonicalId(input.conversationId)) return null;
      const relations = rootRelations?.(input.targetExternalId, input.rootExternalId);
      if (!Array.isArray(relations) ||
          ![...relations].every((relation) => relation === "authored" || relation === "mention") ||
          relations.length === 0) return null;
      path = `/2/tweets/${input.rootExternalId}/quote_tweets`;
    }
  }
  const isQuotes = input.stream.startsWith("quotes:");
  if (input.lowerBound.value !== null && !isQuotes) {
    query[isReplies ? "start_time" : "since_id"] = input.lowerBound.value;
  }
  if (input.pageToken !== null) {
    query[isReplies ? "next_token" : "pagination_token"] = input.pageToken;
  }
  // quote_tweets rejects start_time; fetchPage still applies input.startTime locally.
  if (input.startTime !== undefined && !isQuotes) {
    query.start_time = new Date(Math.max(Date.parse(input.startTime),
      query.start_time ? Date.parse(query.start_time) : -Infinity)).toISOString();
  }
  if (isQuotes) omitQuoteWindowParams(query);
  if (isReplies) clampRecentSearchQuery(query, nowMs);
  return { method: "GET", path, query };
}

export function createXAdapter(options: XAdapterOptions): PlatformAdapter {
  const client = createCandidateClient(options);
  return createNormalizedXAdapter(client, options);
}

export function createNormalizedXAdapter(
  client: ReturnType<typeof createCandidateClient>,
  options: Pick<XAdapterOptions, "clock" | "rootRelations" | "frozenTargets">,
): PlatformAdapter {
  const clock = options.clock ?? systemFixtureClock;
  if ((options.frozenTargets !== undefined && !Array.isArray(options.frozenTargets)) ||
      (options.rootRelations !== undefined && typeof options.rootRelations !== "function")) {
    throw new XAdapterPreflightError("invalid_input");
  }
  const frozen = new Map<string, string>();
  for (const target of options.frozenTargets ?? []) {
    if (!record(target)) throw new XAdapterPreflightError("invalid_input");
    const handle = normalizedHandle(target.handle);
    if (handle === null || !canonicalId(target.externalId)) {
      throw new XAdapterPreflightError("invalid_input");
    }
    if (frozen.has(handle) && frozen.get(handle) !== target.externalId) {
      throw new XAdapterPreflightError("identity_conflict");
    }
    frozen.set(handle, target.externalId);
  }
  const rootRelations = options.rootRelations;

  return Object.freeze<PlatformAdapter>({
    async resolveTarget(input, context) {
      const handle = normalizedHandle(input);
      if (handle === null) return failure("invalid_payload");
      const response = await client.request({
        method: "GET",
        path: `/2/users/by/username/${handle}`,
        query: { "user.fields": "id,username" },
      }, context);
      if (!response.ok) return response;
      const { httpStatus, body } = response.value;
      if (httpStatus !== 200) {
        const status = noTokenError(mapCandidatePage(response.value, "snowflake", new Date(clock.now()).toISOString()));
        if (httpStatus === 404) {
          const problem = status.ok ? status.value.partialErrors?.[0] : status.error.problem;
          return {
            ok: false,
            error: {
              code: "unavailable_resource", httpStatus, retryAfter: null,
              ...(problem ? { problem } : {}),
            },
          };
        }
        return status.ok ? failure("invalid_payload", httpStatus) : status;
      }
      if (!record(body) || "errors" in body || !record(body.data) ||
          !canonicalId(body.data.id) ||
          typeof body.data.username !== "string" ||
          !/^[a-zA-Z0-9_]{1,15}$/.test(body.data.username) ||
          normalizedHandle(body.data.username) !== handle) return failure("invalid_payload", httpStatus);
      const prior = frozen.get(handle);
      if (prior !== undefined && prior !== body.data.id) {
        throw new XAdapterPreflightError("identity_conflict");
      }
      frozen.set(handle, body.data.id);
      return { ok: true, value: { externalId: body.data.id, handle } };
    },
    async fetchPage(input, context) {
      const request = pageRequest(input, rootRelations, clock.now());
      if (request === null) return failure("invalid_payload");
      // Snapshot the frozen boundary/token before the first await.
      const { kind, value: lower } = input.lowerBound;
      const startTime = input.startTime;
      const hasToken = input.pageToken !== null;
      const response = await client.request(request, context);
      if (!response.ok) return response;
      const mapped = mapCandidatePage(response.value, kind, new Date(clock.now()).toISOString());
      const result = hasToken ? mapped : noTokenError(mapped);
      if (!result.ok) return result;
      // Candidate start_time may be inclusive; enforce the shared exclusive boundary locally.
      return {
        ok: true,
        value: {
          ...result.value,
          posts: result.value.posts.filter((post) => {
            if (startTime !== undefined) {
              if (post.availability === "deleted" || post.availability === "unavailable") return true;
              if (post.postedAt === null || Date.parse(post.postedAt) < Date.parse(startTime)) return false;
            }
            return lower === null || (kind === "snowflake"
              ? BigInt(post.externalId) > BigInt(lower)
              : post.postedAt !== null && Date.parse(post.postedAt) > Date.parse(lower));
          }),
        },
      };
    },
    async lookupPosts(input, context) {
      if (!Array.isArray(input) || input.length === 0 ||
          input.length > xCandidateCapabilities.localMaxLookupIds || ![...input].every(canonicalId)) {
        return failure("invalid_payload");
      }
      const ids = [...new Set(input)];
      const response = await client.request({
        method: "GET",
        path: "/2/tweets",
        query: { ...postFields, ids: ids.join(",") },
      }, context);
      if (!response.ok) return response;
      const mapped = noTokenError(mapCandidateLookup(response.value, ids, new Date(clock.now()).toISOString()));
      return mapped.ok ? { ok: true, value: mapped.value.posts } : mapped;
    },
  });
}
