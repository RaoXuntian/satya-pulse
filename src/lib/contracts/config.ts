import type { Mode } from "./domain";

export type EndpointKey = "resolveTarget" | "fetchPage" | "lookupPosts";

declare const positiveNumberBrand: unique symbol;
export type PositiveNumber = number & {
  readonly [positiveNumberBrand]: true;
};

declare const positiveIntegerBrand: unique symbol;
export type PositiveInteger = number & {
  readonly [positiveIntegerBrand]: true;
};

export interface T11LimitsInput {
  readonly perAnalysisBudgetMs: number;
  readonly requestCapMs: Readonly<Record<EndpointKey, number>>;
  readonly commitGuardMs: number;
}

export interface RuntimeConfigInput {
  readonly mode: Mode;
  readonly maxReplyDepth: number;
  readonly expandQuoteReplies: false;
  readonly maxNewRoots: number;
  readonly maxRevisitRoots: number;
  readonly maxPagesPerStream: number;
  readonly revisitTtlMs: number;
  readonly baseVisitIntervalMs: number;
  readonly maxVisitIntervalMs: number;
  readonly searchOverlapMs: number;
  readonly analyzerVersion: string;
  readonly maxRuntimeMs: number;
  readonly finalizeReserveMs: number;
  readonly leaseGraceMs: number;
  readonly maxHttpAttempts: number;
  readonly maxAnalyses: number;
  readonly maxLookupIdsPerRoot: number;
  readonly parentSafetyHops: number;
  readonly requestedPageSize: number;
  readonly feedPageSize: number;
  readonly threadPageSize: number;
  readonly initialAnalysisShare: 0.2;
  readonly t11: T11LimitsInput;
}

export class ConfigValidationError extends Error {
  readonly code = "invalid_config" as const;

  constructor(readonly field: string) {
    super(`Invalid runtime configuration: ${field}`);
    this.name = "ConfigValidationError";
  }
}

export interface T11Limits {
  readonly perAnalysisBudgetMs: PositiveNumber;
  readonly requestCapMs: Readonly<Record<EndpointKey, PositiveNumber>>;
  readonly commitGuardMs: PositiveNumber;
}

declare const validatedSnapshotBrand: unique symbol;
export interface ValidatedConfigSnapshot {
  readonly mode: Mode;
  readonly maxReplyDepth: PositiveInteger;
  readonly expandQuoteReplies: false;
  readonly maxNewRoots: PositiveInteger;
  readonly maxRevisitRoots: PositiveInteger;
  readonly maxPagesPerStream: PositiveInteger;
  readonly revisitTtlMs: PositiveNumber;
  readonly baseVisitIntervalMs: PositiveNumber;
  readonly maxVisitIntervalMs: PositiveNumber;
  readonly searchOverlapMs: PositiveNumber;
  readonly analyzerVersion: string;
  readonly maxRuntimeMs: PositiveNumber;
  readonly finalizeReserveMs: PositiveNumber;
  readonly leaseGraceMs: PositiveNumber;
  readonly maxHttpAttempts: PositiveInteger;
  readonly maxAnalyses: PositiveInteger;
  readonly maxLookupIdsPerRoot: PositiveInteger;
  readonly parentSafetyHops: PositiveInteger;
  readonly requestedPageSize: PositiveInteger;
  readonly feedPageSize: PositiveInteger;
  readonly threadPageSize: PositiveInteger;
  readonly initialAnalysisShare: 0.2;
  readonly t11: T11Limits;
  readonly [validatedSnapshotBrand]: true;
}

function positiveNumber(value: number, name: string): PositiveNumber {
  if (!Number.isFinite(value) || value <= 0) {
    throw new ConfigValidationError(name);
  }
  return value as PositiveNumber;
}

function positiveInteger(value: number, name: string): PositiveInteger {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ConfigValidationError(name);
  }
  return value as PositiveInteger;
}

export function createValidatedConfigSnapshot(
  input: RuntimeConfigInput,
): ValidatedConfigSnapshot {
  if (input.mode !== "demo" && input.mode !== "live") {
    throw new ConfigValidationError("mode");
  }
  const maxNewRoots = positiveInteger(input.maxNewRoots, "maxNewRoots");
  const maxRevisitRoots = positiveInteger(
    input.maxRevisitRoots,
    "maxRevisitRoots",
  );
  const maxPagesPerStream = positiveInteger(
    input.maxPagesPerStream,
    "maxPagesPerStream",
  );
  const maxReplyDepth = positiveInteger(
    input.maxReplyDepth,
    "maxReplyDepth",
  );
  const revisitTtlMs = positiveNumber(input.revisitTtlMs, "revisitTtlMs");
  const baseVisitIntervalMs = positiveNumber(
    input.baseVisitIntervalMs,
    "baseVisitIntervalMs",
  );
  const maxVisitIntervalMs = positiveNumber(
    input.maxVisitIntervalMs,
    "maxVisitIntervalMs",
  );
  const searchOverlapMs = positiveNumber(
    input.searchOverlapMs,
    "searchOverlapMs",
  );
  const maxRuntimeMs = positiveNumber(input.maxRuntimeMs, "maxRuntimeMs");
  const finalizeReserveMs = positiveNumber(
    input.finalizeReserveMs,
    "finalizeReserveMs",
  );
  const leaseGraceMs = positiveNumber(input.leaseGraceMs, "leaseGraceMs");
  const usableRuntimeMs = maxRuntimeMs - finalizeReserveMs;
  if (usableRuntimeMs <= 0) {
    throw new ConfigValidationError("finalizeReserveMs");
  }
  if (maxVisitIntervalMs < baseVisitIntervalMs) {
    throw new ConfigValidationError("maxVisitIntervalMs");
  }
  if (input.expandQuoteReplies !== false) {
    throw new ConfigValidationError("expandQuoteReplies");
  }
  if (input.initialAnalysisShare !== 0.2) {
    throw new ConfigValidationError("initialAnalysisShare");
  }
  const perAnalysisBudgetMs = positiveNumber(
    input.t11.perAnalysisBudgetMs,
    "t11.perAnalysisBudgetMs",
  );
  const commitGuardMs = positiveNumber(
    input.t11.commitGuardMs,
    "t11.commitGuardMs",
  );
  const requestCapMs = Object.freeze({
    resolveTarget: positiveNumber(
      input.t11.requestCapMs.resolveTarget,
      "t11.requestCapMs.resolveTarget",
    ),
    fetchPage: positiveNumber(
      input.t11.requestCapMs.fetchPage,
      "t11.requestCapMs.fetchPage",
    ),
    lookupPosts: positiveNumber(
      input.t11.requestCapMs.lookupPosts,
      "t11.requestCapMs.lookupPosts",
    ),
  });
  if (
    perAnalysisBudgetMs >= usableRuntimeMs ||
    commitGuardMs >= usableRuntimeMs ||
    Object.values(requestCapMs).some((cap) => cap >= usableRuntimeMs)
  ) {
    throw new ConfigValidationError("t11");
  }
  const t11 = Object.freeze({
    perAnalysisBudgetMs,
    requestCapMs,
    commitGuardMs,
  });
  const requestedPageSize = positiveInteger(
    input.requestedPageSize,
    "requestedPageSize",
  );
  const feedPageSize = positiveInteger(input.feedPageSize, "feedPageSize");
  const threadPageSize = positiveInteger(
    input.threadPageSize,
    "threadPageSize",
  );
  if (
    requestedPageSize > 100 ||
    feedPageSize > 20 ||
    threadPageSize > 20
  ) {
    throw new ConfigValidationError("pageSize");
  }

  return Object.freeze({
    ...input,
    maxReplyDepth,
    maxNewRoots,
    maxRevisitRoots,
    maxPagesPerStream,
    revisitTtlMs,
    baseVisitIntervalMs,
    maxVisitIntervalMs,
    searchOverlapMs,
    maxRuntimeMs,
    finalizeReserveMs,
    leaseGraceMs,
    maxHttpAttempts: positiveInteger(
      input.maxHttpAttempts,
      "maxHttpAttempts",
    ),
    maxAnalyses: positiveInteger(input.maxAnalyses, "maxAnalyses"),
    maxLookupIdsPerRoot: positiveInteger(
      input.maxLookupIdsPerRoot,
      "maxLookupIdsPerRoot",
    ),
    parentSafetyHops: positiveInteger(
      input.parentSafetyHops,
      "parentSafetyHops",
    ),
    requestedPageSize,
    feedPageSize,
    threadPageSize,
    t11,
  }) as ValidatedConfigSnapshot;
}
