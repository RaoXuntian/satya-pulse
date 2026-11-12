import "server-only";
import { getLiveService } from "../live/application";
import { coldStartSettings } from "../live/config";
import { readColdStartJob, startColdStart, resumeColdStart, runColdStartBatch, type ColdStartResult } from "../live/cold-start";
import type { ColdStartHttpService, ColdStartView } from "./admin-cold-start";
import type { RuntimeEnvironment } from "../runtime/environment";

export function adminLiveService(environment: RuntimeEnvironment = process.env): ColdStartHttpService {
  const { pool, settings } = getLiveService(environment);
  const limits = coldStartSettings(settings.coldStart);
  function admitted(result: ColdStartResult) {
    if (result.kind === "busy") throw new Error("active_lease");
    if (result.kind === "rejected") throw new Error(result.code);
    return { runId: result.job.id };
  }
  return {
    async status(): Promise<ColdStartView> {
      const job = await readColdStartJob(pool, settings);
      const terminal = (status: string) => ["exhausted", "outside_7d_window", "truncated_by_limit"].includes(status);
      return {
        options: ([3, 5, 7] as const).map(days => ({ days, maxPagesPerStream: limits.maxPagesPerStream, budgetUsd: limits.budgetUsd, estimatedCostUsd: limits.budgetUsd })),
        run: job ? {
          id: job.id, days: job.windowDays, status: job.status, from: job.windowStart, to: job.windowEnd,
          completedSlices: job.streams.filter(stream => terminal(stream.status)).length, totalSlices: job.streams.length,
          reads: job.streams.reduce((sum, stream) => sum + stream.resultCount, 0),
          spendUsd: job.spendUsd, reservedUsd: job.reservedUsd, remainingUsd: job.remainingUsd, budgetUsd: job.budgetUsd,
          stopReason: job.stopReason,
          resumable: job.status !== "completed",
          slices: job.streams.map((stream, index) => ({
            index, key: stream.key, from: job.windowStart, to: job.windowEnd, status: stream.status, reads: stream.resultCount,
          })),
        } : null,
      };
    },
    async start(days) { return admitted(await startColdStart(pool, settings, environment, days)); },
    async resume(runId) { return admitted(await resumeColdStart(pool, settings, environment, runId)); },
    async run(runId) {
      for (;;) {
        const result = await runColdStartBatch(pool, settings, environment, runId);
        if (result.kind !== "ready" || result.job.status !== "running") return;
      }
    },
  };
}
