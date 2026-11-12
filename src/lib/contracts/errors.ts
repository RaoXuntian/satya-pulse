export type AdapterErrorCode =
  | "permission_denied"
  | "rate_limited"
  | "x_credits_exhausted"
  | "outside_7d_window"
  | "transient_upstream"
  | "page_token_invalid"
  | "invalid_payload"
  | "unavailable_resource"
  | "request_timeout"
  | "request_cancelled"
  | "transport_error";

export type ErrorCode =
  | AdapterErrorCode
  | "invalid_input"
  | "invalid_config"
  | "unauthenticated"
  | "unauthorized"
  | "active_lease"
  | "live_unavailable"
  | "database_unavailable"
  | "read_budget_exhausted"
  | "identity_conflict"
  | "identity_anomaly"
  | "missing_conversation_id"
  | "recovery_required"
  | "ancestor_lookup_capped"
  | "analysis_backlog"
  | "analysis_not_run"
  | "partial_response"
  | "no_time"
  | "lease_lost"
  | "lease_expired"
  | "deadline_exceeded"
  | "transaction_failed"
  | "invalid_checkpoint"
  | "invalid_analysis"
  | "cursor_recovery"
  | "unexpected_internal";

export interface SanitizedProblem {
  readonly httpStatus: number | null;
  readonly errorType?: string;
  readonly errorTitle?: string;
  readonly parameters?: readonly string[];
}

export interface AdapterError {
  readonly code: AdapterErrorCode;
  readonly httpStatus: number | null;
  readonly retryAfter: string | null;
  /** Absolute UTC instant from x-rate-limit-reset. Used for backoff, not persisted. */
  readonly rateLimitReset?: string | null;
  readonly problem?: SanitizedProblem;
}

export type AdapterResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: AdapterError };

export interface SanitizedError {
  readonly code: ErrorCode;
  readonly message?: string;
  readonly stream?: string;
  readonly rootExternalId?: string;
  readonly attempt?: number;
  readonly occurredAt?: string;
  readonly httpStatus?: number | null;
  readonly errorType?: string;
  readonly errorTitle?: string;
  readonly parameters?: readonly string[];
}

interface FailureDtoBase {
  readonly error: SanitizedError;
  readonly jobId?: string;
  readonly leaseExpiresAt?: string;
  readonly correlationId?: string;
}

export type FailureDto =
  | (FailureDtoBase & {
      readonly mode: "demo";
      readonly usedSampleData: true;
    })
  | (FailureDtoBase & {
      readonly mode: "live";
      readonly usedSampleData: false;
    });
