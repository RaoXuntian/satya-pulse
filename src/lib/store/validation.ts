import type { Boundary, StreamCheckpoint } from "../contracts";

function isCanonicalExternalId(value: unknown): value is string {
  // JavaScript's $ can match before a final line break; require the entire match.
  return typeof value === "string" && /^(0|[1-9][0-9]*)$/.exec(value)?.[0] === value;
}

export function validateExternalId(value: unknown): asserts value is string {
  if (!isCanonicalExternalId(value)) throw new Error("invalid_external_id");
}

export function validateCheckpoint(checkpoint: StreamCheckpoint): void {
  const validBoundary = (boundary: Boundary | null | undefined): boolean =>
    !!boundary && boundary.kind === checkpoint.cursorKind &&
    (boundary.value === null || (typeof boundary.value === "string" &&
      (boundary.kind === "snowflake"
        ? isCanonicalExternalId(boundary.value)
        : Number.isFinite(Date.parse(boundary.value)))));
  const window = checkpoint.openWindow;
  if (
    !["snowflake", "time"].includes(checkpoint.cursorKind) ||
    !validBoundary(checkpoint.completedThrough) ||
    !["not_run", "in_progress", "complete", "truncated", "failed", "recovery_required"].includes(checkpoint.status) ||
    (window !== null && (
      !window || typeof window.windowId !== "string" ||
      !Number.isInteger(window.recoveryGeneration) || window.recoveryGeneration < 0 ||
      window.recoveryGeneration > 2_147_483_647 ||
      !validBoundary(window.lowerBound) ||
      (window.pageToken !== null && typeof window.pageToken !== "string") ||
      (window.candidateHighWater !== null && !validBoundary(window.candidateHighWater)) ||
      !Number.isInteger(window.pagesCommitted) || window.pagesCommitted < 0 ||
      (window.queryStartTime !== undefined && (typeof window.queryStartTime !== "string" || !Number.isFinite(Date.parse(window.queryStartTime)))) ||
      ![0, 1].includes(window.automaticRescanCount)
    ))
  ) throw new Error("invalid_checkpoint");
}
