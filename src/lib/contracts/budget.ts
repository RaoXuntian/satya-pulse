import type { EndpointKey, PositiveNumber } from "./config";
import type { LeaseToken } from "./storage";

export interface LaneBudget {
  readonly lane: "discovery" | "revisit";
  readonly deadline: string;
  readonly remainingHttpAttempts: number;
}

export interface JobBudgetSnapshot {
  readonly workDeadline: string;
  readonly discovery: LaneBudget;
  readonly revisit: LaneBudget;
  readonly remainingAnalysisTimeMs: number;
  readonly remainingAnalysisCount: number;
}

export interface RequestPermit {
  readonly jobId: string;
  readonly epoch: string;
  readonly lane: "discovery" | "revisit";
  readonly endpoint: EndpointKey;
  readonly attempt: number;
  readonly timeoutMs: PositiveNumber;
  readonly deadline: string;
}

export type RequestPermitResult =
  | { readonly kind: "permitted"; readonly permit: RequestPermit }
  | { readonly kind: "exhausted" }
  | { readonly kind: "lease_lost" }
  | { readonly kind: "deadline_exceeded" };

export interface RequestBudget {
  snapshot(token: LeaseToken): Promise<JobBudgetSnapshot>;
  reserveRequest(
    token: LeaseToken,
    lane: "discovery" | "revisit",
    endpoint: EndpointKey,
    now: string,
    verifiedHostDeadline: string | null,
  ): Promise<RequestPermitResult>;
}
