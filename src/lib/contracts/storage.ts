import type {
  Boundary,
  EdgeTargetScope,
  ExternalId,
  JobStatus,
  NormalizedPost,
  PostEdge,
  PostTargetLink,
  StreamKey,
  StreamStatus,
} from "./domain";
import type { CoverageDto } from "./read-models";
import type { ValidatedConfigSnapshot } from "./config";

export interface OpenCheckpointWindow {
  readonly windowId: string;
  readonly recoveryGeneration: number;
  readonly lowerBound: Boundary;
  readonly pageToken: string | null;
  readonly candidateHighWater: Boundary | null;
  readonly pagesCommitted: number;
  readonly automaticRescanCount: 0 | 1;
  readonly queryStartTime?: string;
}

export interface StreamCheckpoint {
  readonly cursorKind: Boundary["kind"];
  readonly completedThrough: Boundary;
  readonly openWindow: OpenCheckpointWindow | null;
  readonly status: StreamStatus;
  readonly reason: string | null;
  readonly updatedAt: string;
}

export interface CheckpointExpectation {
  readonly targetId: string;
  readonly stream: StreamKey;
  readonly windowId: string | null;
  readonly recoveryGeneration: number | null;
}

export interface PendingScopeRemoval {
  readonly targetId: string;
  readonly rootExternalId: ExternalId;
  readonly fromExternalId: ExternalId;
  readonly toExternalId: ExternalId;
  readonly type: EdgeTargetScope["type"];
  readonly attribution: "pending_ancestor";
  readonly reason: "out_of_focal";
}

export interface PageMutationPlan {
  readonly posts: readonly NormalizedPost[];
  // Fenced page composition applies these signals only to already-stored content.
  readonly lifecycleObservations?: readonly {
    readonly externalId: ExternalId;
    readonly availability: Extract<NormalizedPost["availability"], "unavailable" | "deleted">;
  }[];
  readonly targetLinks: readonly PostTargetLink[];
  readonly edges: readonly PostEdge[];
  readonly scopes: readonly EdgeTargetScope[];
  readonly pendingScopeRemovals: readonly PendingScopeRemoval[];
  readonly rootEnrollments: readonly {
    readonly targetId: string;
    readonly rootExternalId: ExternalId;
  }[];
  readonly ancestorLookups: readonly {
    readonly targetId: string;
    readonly rootExternalId: ExternalId;
    readonly missingExternalId: ExternalId;
  }[];
  readonly expectedCheckpoint: CheckpointExpectation;
  readonly nextCheckpoint: StreamCheckpoint;
}

export interface LeaseToken {
  readonly jobId: string;
  readonly epoch: string;
  readonly expiresAt: string;
}

export interface LeaseTransaction {
  readonly token: LeaseToken;
  readonly writeDeadline: string;
}

export type LeaseStartResult =
  | { readonly kind: "started"; readonly token: LeaseToken }
  | {
      readonly kind: "busy";
      readonly jobId: string;
      readonly expiresAt: string;
    };

export type FencedWriteResult<T> =
  | { readonly kind: "committed"; readonly value: T }
  | { readonly kind: "lease_lost" }
  | { readonly kind: "deadline_exceeded" };

export interface DueRoot {
  readonly targetId: string;
  readonly rootExternalId: ExternalId;
  readonly dueAt: string;
  readonly lastAttemptSequence: number;
}

export interface AnalysisCandidate {
  readonly postExternalId: ExternalId;
  readonly text: string;
  readonly textHash: string;
  readonly analyzerVersion: string;
}

export interface TargetReadRequest {
  readonly targetId: string;
  readonly filters: import("./read-models").FeedFilters;
  readonly page: import("./read-models").PageRequestDto;
}

export interface SyncStore {
  beginJob(config: ValidatedConfigSnapshot, mode: "demo" | "live"): Promise<LeaseStartResult>;
  withLease<T>(
    token: LeaseToken,
    writeDeadline: string,
    operation: (transaction: LeaseTransaction) => Promise<T>,
  ): Promise<FencedWriteResult<T>>;
  commitPage(
    token: LeaseToken,
    plan: PageMutationPlan,
    expectedCheckpoint: CheckpointExpectation,
  ): Promise<FencedWriteResult<StreamCheckpoint>>;
  applyLookupContinuation(
    token: LeaseToken,
    targetId: string,
    rootExternalId: ExternalId,
    requestedMissingExternalIds: readonly ExternalId[],
    responseCandidate: readonly NormalizedPost[],
  ): Promise<FencedWriteResult<"continued" | "unresolved" | "stale">>;
  selectDueRoots(
    targetId: string,
    now: string,
    cap: number,
  ): Promise<readonly DueRoot[]>;
  selectAnalysisCandidate(
    targetId: string,
    cursor: string | null,
    analyzerVersion: string,
  ): Promise<AnalysisCandidate | null>;
  readTargetClassification(
    request: TargetReadRequest,
  ): Promise<import("./read-models").TargetPostDto[]>;
  finishJob(
    token: LeaseToken,
    finalStatus: Exclude<JobStatus, "running">,
    coverage: CoverageDto,
  ): Promise<FencedWriteResult<void>>;
}
