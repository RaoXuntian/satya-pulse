import type { AdapterErrorCode, AdapterResult } from "../../contracts/errors";

export function failure(
  code: AdapterErrorCode,
  httpStatus: number | null = null,
): AdapterResult<never> {
  return { ok: false, error: { code, httpStatus, retryAfter: null } };
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function canonicalId(value: unknown): value is string {
  return typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value);
}

export function instantMillis(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) &&
    new Date(millis).toISOString() === `${match[1]}.${(match[2] ?? "").padEnd(3, "0")}Z`
    ? millis
    : null;
}

export function normalizedHandle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const handle = value.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(handle) ? handle : null;
}

export class XAdapterPreflightError extends Error {
  constructor(
    readonly code:
      | "live_unavailable"
      | "invalid_input"
      | "identity_conflict"
      | "missing_conversation_id",
  ) {
    super(code);
    this.name = "XAdapterPreflightError";
  }
}
