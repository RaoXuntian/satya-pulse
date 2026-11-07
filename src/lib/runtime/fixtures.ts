import "server-only";
import type { EdgeTargetScope, NormalizedPost } from "../contracts";
import type { FixtureTransport, CandidateRequest } from "../platforms/x/client";

export const DEMO_TARGET_ID = "11111111-1111-4111-8111-111111111111";
export const DEMO_SCENARIOS = [
  "standard", "partial", "pagination", "unknown-identity", "identity-target", "identity-other",
  "missing-parent", "depth", "unavailable", "empty", "backlog",
] as const;
export type DemoScenario = typeof DEMO_SCENARIOS[number];
const postedAt = "2026-11-01T12:00:00.000Z";
function post(id: string, text: string, extra: Partial<NormalizedPost> = {}): NormalizedPost {
  return {
    externalId: id, authorExternalId: "2", authorHandle: "synthetic_reader", authorName: "Synthetic reader",
    text: `[SYNTHETIC] ${text}`, lang: "en", url: null, postedAt, conversationId: id,
    availability: "available", references: [],
    metrics: { likeCount: 7, repostCount: 2, replyCount: 3, quoteCount: 1 }, ...extra,
  };
}
const reply = (id: string, to: string, text: string, extra: Partial<NormalizedPost> = {}) =>
  post(id, text, { conversationId: "100", references: [{ type: "replied_to", externalId: to }], ...extra });

/** Offline, finite synthetic dataset; unknown requests fail instead of becoming empty success. */
export function createSyntheticFixture(scenario: DemoScenario = "standard") {
  if (!DEMO_SCENARIOS.includes(scenario)) throw new Error("invalid_input");
  const authored = [
    post("100", "Our new AI tools make developers more productive.", { authorExternalId: "1", authorHandle: "satyanadella", authorName: "Synthetic target" }),
    post("200", "Cloud security and open source developer updates.", { authorExternalId: "1", authorHandle: "satyanadella", authorName: "Synthetic target" }),
    post("500", "Thank you for the excellent developer feedback.", { authorExternalId: "1", authorHandle: "satyanadella", authorName: "Synthetic target" }),
  ];
  const mentions = [post("300", "I love these great AI tools, @satyanadella!")];
  const interactions = [
    reply("110", "100", "Excellent tools and a great experience!"),
    reply("111", "110", "I am worried about privacy and security."),
    reply("112", "111", "The documentation describes the new release."),
    reply("113", "112", "Deep synthetic reply beyond the supported depth."),
    post("150", "Great cloud innovation!", { references: [{ type: "quoted", externalId: "100" }] }),
    reply("160", "100", "Unidentified synthetic author's neutral update.", {
      authorExternalId: null, authorHandle: null, authorName: null,
    }),
    post("170", "This body is never retained.", {
      text: null, availability: "unavailable", references: [{ type: "quoted", externalId: "100" }],
    }),
    reply("180", "179", "I love the improvement after the missing parent."),
    post("510", "The new developer tools are excellent.", { references: [{ type: "quoted", externalId: "500" }] }),
  ];
  const parents = [reply("179", "100", "Synthetic missing ancestor now observed.")];
  if (scenario === "backlog") {
    for (let i = 0; i < 220; i++) interactions.push(reply(String(1000 + i), "100", `Excellent synthetic developer experience ${i}.`));
  }
  const isEmpty = scenario === "empty";
  const seededPosts = isEmpty ? [authored[0]] : [...authored.slice(0, 2), ...mentions, ...interactions.filter((row) => row.externalId !== "510")];
  const rootIds = isEmpty ? ["100"] : ["100", "200", "300"];
  const scopes: EdgeTargetScope[] = isEmpty ? [] : interactions.filter((row) => row.externalId !== "510").map((row) => {
    const reference = row.references[0];
    return {
      targetId: DEMO_TARGET_ID, rootExternalId: "100", fromExternalId: row.externalId,
      toExternalId: reference.externalId, type: reference.type as "replied_to" | "quoted",
      attribution: row.externalId === "180" ? "pending_ancestor" : row.externalId === "113" ? "beyond_depth" : "in_focal",
      depth: row.externalId === "180" ? null : row.externalId === "113" ? 4 :
        row.externalId === "112" ? 3 : row.externalId === "111" ? 2 : 1,
    };
  });
  const observations = [...interactions].map((row) => {
    if (row.externalId === "160" && (scenario === "identity-target" || scenario === "identity-other")) {
      return { ...row, authorExternalId: scenario === "identity-target" ? "1" : "2",
        authorHandle: scenario === "identity-target" ? "satyanadella" : "synthetic_reader" };
    }
    if (row.externalId === "150" && scenario === "unavailable") {
      return { ...row, text: null, availability: "unavailable" as const };
    }
    return row;
  });
  const calls: CandidateRequest[] = [];
  function body(rows: readonly NormalizedPost[], nextToken: string | null) {
    return {
      data: rows.map((row) => ({
        id: row.externalId, ...(row.authorExternalId === null ? {} : { author_id: row.authorExternalId }),
        ...(row.text === null ? {} : { text: row.text }),
        created_at: row.postedAt, conversation_id: row.conversationId, lang: row.lang,
        referenced_tweets: row.references.map((reference) => ({ type: reference.type, id: reference.externalId })),
        ...(row.availability === "unavailable" ? { withheld: { country_codes: ["XX"] } } : {}),
        public_metrics: { like_count: row.metrics.likeCount, retweet_count: row.metrics.repostCount,
          reply_count: row.metrics.replyCount, quote_count: row.metrics.quoteCount },
      })),
      includes: { users: [
        { id: "1", username: "satyanadella", name: "Synthetic target" },
        { id: "2", username: "synthetic_reader", name: "Synthetic reader" },
      ] },
      meta: { result_count: rows.length, ...(nextToken ? { next_token: nextToken } : {}) },
    };
  }
  const transport: FixtureTransport = {
    kind: "fixture",
    async send(request, signal) {
      if (signal.aborted) throw new Error("fixture_cancelled");
      calls.push(structuredClone(request));
      const response = (value: unknown, httpStatus = 200) => ({
        httpStatus, retryAfterHeader: null, async readBody() { return structuredClone(value); },
      });
      if (request.path === "/2/users/by/username/satyanadella") {
        return response({ data: { id: "1", username: "satyanadella" } });
      }
      if (scenario === "partial" && request.path === "/2/users/1/mentions") {
        return response({ title: "Synthetic permission failure" }, 403);
      }
      let rows: readonly NormalizedPost[];
      if (request.path === "/2/users/1/tweets") rows = isEmpty ? [authored[0]] : authored;
      else if (request.path === "/2/users/1/mentions") rows = isEmpty ? [] : mentions;
      else if (request.path === "/2/tweets") {
        const ids = request.query.ids?.split(",") ?? [];
        if (!ids.length || ids.some((id) => !parents.some((row) => row.externalId === id))) throw new Error("fixture_unknown_lookup");
        return response(body(parents.filter((row) => ids.includes(row.externalId)), null));
      } else if (request.path === "/2/tweets/search/recent") {
        const match = /^conversation_id:(100|200|300|500) is:reply -is:retweet$/u.exec(request.query.query);
        if (!match) throw new Error("fixture_unknown_conversation");
        rows = isEmpty ? [] : observations.filter((row) => row.conversationId === match[1] &&
          row.references.some((reference) => reference.type === "replied_to"));
      } else {
        const match = /^\/2\/tweets\/(100|200|300|500)\/quote_tweets$/u.exec(request.path);
        if (!match) throw new Error("fixture_unknown_request");
        rows = isEmpty ? [] : observations.filter((row) =>
          row.references.some((reference) => reference.type === "quoted" && reference.externalId === match[1]));
      }
      rows = rows.filter((row) => (!request.query.since_id || BigInt(row.externalId) > BigInt(request.query.since_id)) &&
        (!request.query.start_time || Date.parse(row.postedAt!) > Date.parse(request.query.start_time)));
      const token = request.query.pagination_token ?? request.query.next_token;
      if (token && !/^synthetic-offset:\d+$/u.test(token)) throw new Error("fixture_unknown_page");
      const offset = token ? Number(token.split(":")[1]) : 0;
      if (offset > rows.length) throw new Error("fixture_page_exhausted");
      const size = scenario === "pagination" ? 1 : Number(request.query.max_results);
      if (!Number.isSafeInteger(size) || size <= 0) throw new Error("fixture_invalid_page_size");
      const selected = rows.slice(offset, offset + size);
      return response(body(selected, offset + size < rows.length ? `synthetic-offset:${offset + size}` : null));
    },
  };
  return {
    scenario, seededPosts, rootIds, scopes, transport,
    get calls(): readonly CandidateRequest[] { return structuredClone(calls); },
  };
}
