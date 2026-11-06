import type {
  AnalysisValidity,
  AuthorIdentity,
  Availability,
  Boundary,
  EdgeType,
  ExternalId,
  JobStatus,
  Mode,
  Sentiment,
  StreamKey,
  StreamStatus,
} from "./domain";
import type { ErrorCode, SanitizedError } from "./errors";

export type FeedFilter =
  | "all"
  | "authored"
  | "feedback"
  | "unknown_identity"
  | "mention"
  | "reply"
  | "quote"
  | Sentiment
  | AnalysisValidity
  | "withheld"
  | "unknown_availability"
  | "missing";

export interface FeedFilters {
  readonly filter: FeedFilter;
  readonly relation?: "authored" | "mention" | EdgeType;
  readonly sentiment?: Sentiment;
  readonly theme?: string;
  readonly from?: string;
  readonly through?: string;
  readonly search?: string;
}

export interface PageRequestDto {
  readonly cursor: string | null;
  readonly pageSize: number;
}

export interface CoverageReason {
  readonly code:
    | ErrorCode
    | "not_visited"
    | "pending_ancestor"
    | "beyond_depth"
    | "window_gap"
    | "expired_root"
    | "withheld"
    | "truncated";
  readonly message?: string;
}

export interface StreamCoverage {
  readonly stream: StreamKey;
  readonly rootExternalId: ExternalId | null;
  readonly status: StreamStatus;
  readonly reasons: readonly CoverageReason[];
  readonly windowId: string | null;
  readonly lowerBound: Boundary | null;
  readonly completedThrough: Boundary | null;
  readonly lastAttemptAt: string | null;
  readonly lastCompletedAt: string | null;
  readonly collectedCount: number;
  readonly truncated: boolean;
}

export interface CoverageDto {
  readonly streams: readonly StreamCoverage[];
  readonly pendingAncestorCount: number;
  readonly beyondDepthCount: number;
  readonly unvisitedRootCount: number;
  readonly openAncestorLookupCount: number;
  readonly analysisBacklogCount: number;
  readonly oldestAnalysisBacklogAt: string | null;
  readonly jobStatus?: JobStatus;
  readonly errors?: readonly SanitizedError[];
}

export interface TargetPostDto {
  readonly id: string;
  readonly externalId: ExternalId;
  readonly authorIdentity: AuthorIdentity;
  readonly availability: Availability;
  readonly postedAt: string | null;
  readonly text: string | null;
  readonly relations: readonly ("authored" | "mention" | "reply" | "quote")[];
  readonly attribution?: "in_focal" | "pending_ancestor" | "beyond_depth";
}

export interface ScopedData {
  readonly targetId: string;
  readonly unknownIdentityCount: number;
}

export interface OverviewData extends ScopedData {
  readonly authoredCount: number;
  readonly feedbackCount: number;
  readonly sentimentCounts: Readonly<Record<Sentiment, number>>;
}

export interface FeedData extends ScopedData {
  readonly posts: readonly TargetPostDto[];
}

export interface DetailData extends ScopedData {
  readonly post: TargetPostDto;
  readonly thread: readonly TargetPostDto[];
  readonly collectedReplyCount: number;
  readonly collectedQuoteCount: number;
}

export interface ReadSuccessDto<T> {
  readonly data: T;
  readonly coverage: CoverageDto;
  readonly nextCursor?: string | null;
}

export type ModeReadSuccessDto<T> =
  | (ReadSuccessDto<T> & {
      readonly mode: Extract<Mode, "demo">;
      readonly usedSampleData: true;
    })
  | (ReadSuccessDto<T> & {
      readonly mode: Extract<Mode, "live">;
      readonly usedSampleData: false;
    });
