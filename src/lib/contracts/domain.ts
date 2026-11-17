import type { SanitizedProblem } from "./errors";

export type Mode = "demo" | "live";
export type Platform = "x";
export type ExternalId = string;
export type Instant = string;

export type Availability = "available" | "unavailable" | "deleted" | "unknown";
export type AuthorIdentity = "target" | "other" | "unknown";
export type LinkRelation = "authored" | "mention";
export type EdgeType = "replied_to" | "quoted";
export type Attribution = "in_focal" | "pending_ancestor" | "beyond_depth";
export type FocalClassification =
  | "is_focal"
  | "out_of_focal"
  | "different_conversation";
export type Sentiment = "positive" | "neutral" | "negative" | "uncertain";
export type AnalysisValidity =
  | "ok"
  | "low_confidence"
  | "unsupported_lang"
  | "empty";
export type JobStatus =
  | "running"
  | "succeeded"
  | "partial"
  | "failed"
  | "interrupted";
export type StreamStatus =
  | "not_run"
  | "in_progress"
  | "complete"
  | "truncated"
  | "failed"
  | "recovery_required";
export type RevisitStatus = "active" | "expired";
export type LookupStatus = "open" | "resolved";
export type DiscoveredVia =
  | "timeline"
  | "mentions"
  | "search"
  | "quote_endpoint"
  | "lookup";
export type StreamKey =
  | "authored_timeline"
  | "mentions"
  | "mentions_search"
  | `quotes:${string}`
  | `replies:${string}`;

export type Boundary =
  | { readonly kind: "snowflake"; readonly value: ExternalId | null }
  | { readonly kind: "time"; readonly value: Instant | null };

export interface Reference {
  readonly type: "replied_to" | "quoted" | "retweeted";
  readonly externalId: ExternalId;
}

export interface PostMetrics {
  readonly likeCount: number | null;
  readonly repostCount: number | null;
  readonly replyCount: number | null;
  readonly quoteCount: number | null;
}

export interface NormalizedPost {
  readonly externalId: ExternalId;
  readonly authorExternalId: ExternalId | null;
  readonly authorHandle: string | null;
  readonly authorName: string | null;
  readonly text: string | null;
  readonly lang: string | null;
  readonly url: string | null;
  readonly postedAt: Instant | null;
  readonly conversationId: ExternalId | null;
  readonly availability: Availability;
  readonly references: readonly Reference[];
  readonly metrics: PostMetrics;
}

export interface PageRequest {
  readonly targetExternalId: ExternalId;
  readonly stream: StreamKey;
  readonly rootExternalId: ExternalId | null;
  readonly conversationId: ExternalId | null;
  readonly lowerBound: Boundary;
  readonly pageToken: string | null;
  readonly requestedPageSize: number;
  readonly startTime?: Instant;
  readonly endTime?: Instant;
  readonly targetHandle?: string;
  readonly fixedWindow?: boolean;
}

export interface RequestContext {
  readonly jobId: string;
  readonly epoch: string;
  readonly lane: "discovery" | "revisit";
  readonly deadline: Instant;
  readonly signal: AbortSignal;
}

export interface NormalizedPage {
  readonly posts: readonly NormalizedPost[];
  readonly authors?: readonly { readonly externalId: ExternalId; readonly handle: string | null; readonly name: string | null }[];
  readonly resultCount?: number;
  readonly returnedPostIds?: readonly ExternalId[];
  readonly oldestPostAt?: Instant | null;
  readonly outsideWindow?: boolean;
  readonly nextToken: string | null;
  readonly candidateBoundary: Boundary;
  /** Usable items were kept from an HTTP 200 that also reported problems. */
  readonly partialErrors?: readonly SanitizedProblem[];
  /** The addressed post is deleted, protected, or missing. Do not page it again. */
  readonly unavailableResource?: "deleted" | "unavailable";
}

export interface PostTargetLink {
  readonly postExternalId: ExternalId;
  readonly targetId: string;
  readonly relations: readonly [LinkRelation, ...LinkRelation[]];
  readonly discoveredVia: DiscoveredVia;
}

export interface PostEdge {
  readonly fromExternalId: ExternalId;
  readonly toExternalId: ExternalId;
  readonly type: EdgeType;
}

export interface EdgeTargetScope {
  readonly fromExternalId: ExternalId;
  readonly toExternalId: ExternalId;
  readonly type: EdgeType;
  readonly targetId: string;
  readonly rootExternalId: ExternalId;
  readonly attribution: Attribution;
  readonly depth: number | null;
}
