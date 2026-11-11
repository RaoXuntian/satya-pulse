import type { Boundary, StreamCheckpoint } from "../contracts";
import { openStreamWindow } from "../collection/streams";
import { recentSearchFloorIso } from "../platforms/x/reliability";

/** Product refresh window. A finished checkpoint does not retain queryStartTime, so this is its previous start. */
const PRODUCT_WINDOW_MS = 24 * 3_600_000;
/** X snowflake epoch: 2010-11-04T01:42:54.657Z. The high 41 bits are milliseconds since then. */
const SNOWFLAKE_EPOCH_MS = 1288834974657n;

export function collectionRefreshFrom(nowMs: number, lookbackMs: number, initialReplyFrom: string): string {
  return new Date(Math.max(nowMs - lookbackMs, Date.parse(initialReplyFrom))).toISOString();
}

function coverageInstantMs(boundary: Boundary): number | null {
  if (boundary.value === null) return null;
  if (boundary.kind === "time") return Date.parse(boundary.value);
  return Number((BigInt(boundary.value) >> 22n) + SNOWFLAKE_EPOCH_MS);
}

function lookbackPrecedesCoverage(
  checkpoint: StreamCheckpoint | null, now: string, refreshFrom: string, overlapMs: number,
): boolean {
  const refreshMs = Date.parse(refreshFrom);
  const frozen = checkpoint?.openWindow?.queryStartTime;
  if (frozen !== undefined) return refreshMs < Date.parse(frozen);
  if (!checkpoint) return false;
  const completedMs = coverageInstantMs(checkpoint.completedThrough);
  // No high water means the next window already omits since_id. A time or snowflake
  // high water only proves coverage back through the product window, not earlier.
  if (completedMs === null) return false;
  const incrementalMs = checkpoint.completedThrough.kind === "time" ? completedMs - overlapMs : completedMs;
  const impliedStart = Math.min(incrementalMs, Date.parse(now) - PRODUCT_WINDOW_MS);
  return refreshMs < impliedStart;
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
  const earlier = lookbackPrecedesCoverage(checkpoint, now, refreshFrom, overlapMs);
  const frozen = checkpoint?.openWindow?.queryStartTime;
  const searchFloor = stream.startsWith("replies:") ? recentSearchFloorIso(Date.parse(now)) : null;
  // A frozen replies start outside the recent-search window cannot keep its page token.
  const staleSearch = searchFloor !== null && frozen !== undefined && Date.parse(frozen) < Date.parse(searchFloor);
  const dropWindow = earlier || staleSearch;
  // Drop the open window before planning so the old page token cannot be reused
  // with a different start. Snowflake since_id and a later time lower bound would
  // still hide posts older than the previous cutoff, so the new window clears them.
  const basis = dropWindow && checkpoint ? { ...checkpoint, openWindow: null } : checkpoint;
  const initial: Boundary = stream.startsWith("replies:")
    ? { kind: "time", value: refreshFrom } : { kind: "snowflake", value: null };
  const opened = openStreamWindow(basis, initial, now, overlapMs, !dropWindow);
  if (!opened.openWindow) return "invalid_checkpoint";
  let startTime = !dropWindow && frozen ? frozen : refreshFrom;
  if (searchFloor && Date.parse(startTime) < Date.parse(searchFloor)) startTime = searchFloor;
  const keepWindow = !dropWindow && checkpoint?.openWindow != null;
  const lowerBound: Boundary = dropWindow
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
