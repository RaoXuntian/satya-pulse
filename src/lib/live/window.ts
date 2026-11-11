import type { Boundary, StreamCheckpoint } from "../contracts";
import { openStreamWindow } from "../collection/streams";

export function collectionRefreshFrom(nowMs: number, lookbackMs: number, initialReplyFrom: string): string {
  return new Date(Math.max(nowMs - lookbackMs, Date.parse(initialReplyFrom))).toISOString();
}

export function planLiveCollectionWindow(input: {
  readonly checkpoint: StreamCheckpoint | null;
  readonly stream: string;
  readonly now: string;
  readonly overlapMs: number;
  readonly refreshFrom: string;
  readonly windowId?: string;
}): "invalid_checkpoint" | { readonly resumed: boolean; readonly checkpoint: StreamCheckpoint } {
  const { checkpoint, stream, now, overlapMs, refreshFrom, windowId } = input;
  if (checkpoint?.openWindow && !checkpoint.openWindow.queryStartTime) return "invalid_checkpoint";
  const frozen = checkpoint?.openWindow?.queryStartTime;
  const earlier = frozen !== undefined && Date.parse(refreshFrom) < Date.parse(frozen);
  // Drop the open window before planning so the old page token cannot be reused
  // with a different start. Snowflake since_id and a later time lower bound would
  // still hide posts older than the previous cutoff, so the new window clears them.
  const basis = earlier && checkpoint ? { ...checkpoint, openWindow: null } : checkpoint;
  const initial: Boundary = stream.startsWith("replies:")
    ? { kind: "time", value: refreshFrom } : { kind: "snowflake", value: null };
  const opened = openStreamWindow(basis, initial, now, overlapMs, !earlier);
  if (!opened.openWindow) return "invalid_checkpoint";
  const startTime = !earlier && frozen ? frozen : refreshFrom;
  const keepWindow = !earlier && checkpoint?.openWindow != null;
  const lowerBound: Boundary = earlier
    ? opened.cursorKind === "time"
      ? { kind: "time", value: startTime }
      : { kind: "snowflake", value: null }
    : opened.cursorKind === "time"
      ? {
          kind: "time",
          value: new Date(Math.max(
            Date.parse(opened.openWindow.lowerBound.value ?? startTime),
            Date.parse(startTime),
          )).toISOString(),
        }
      : opened.openWindow.lowerBound;
  return {
    resumed: keepWindow,
    checkpoint: {
      ...opened,
      openWindow: {
        ...opened.openWindow,
        windowId: keepWindow || windowId === undefined ? opened.openWindow.windowId : windowId,
        queryStartTime: startTime,
        lowerBound,
      },
    },
  };
}
