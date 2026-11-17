import "server-only";
import type { TargetDto } from "../contracts";
import { demoCoverage, type DemoJobRecord } from "../sync/job";
import type { ReadSnapshot } from "../queries";
import type { RuntimeEnvironment } from "../runtime/environment";
import { createLivePool, databaseIdentity, liveRead, readLiveSnapshot } from "./database";
import { assertLiveRead, coldStartSettings, readLiveSettings, type LiveSettings } from "./config";
import { runLiveSync } from "./runner";
import { startColdStart, resumeColdStart, runColdStartBatch, readColdStartJob, coldStartWindow, type ColdStartResult } from "./cold-start";
import type { SqlPool } from "../db/repositories";

export function createLiveApplication(pool: SqlPool, settings: LiveSettings, environment: RuntimeEnvironment) {
  const targetId = settings.scope.targetId;
  const admitColdStart = (result: ColdStartResult) => {
    if (result.kind === "busy") throw new Error("active_lease");
    if (result.kind === "rejected") throw new Error(result.code);
    return { runId: result.job.id };
  };
  const coldStart = Object.freeze({
    async status() {
      const job = await readColdStartJob(pool, settings);
      const limits = coldStartSettings(settings.coldStart);
      const previewNow = Date.now();
      const finished = (status: string) => ["exhausted", "outside_7d_window", "truncated_by_limit"].includes(status);
      return {
        options: ([3, 5, 7] as const).map(days => ({
          days, ...coldStartWindow(days, previewNow),
          maxPagesPerStream: limits.maxPagesPerStream, budgetUsd: limits.budgetUsd, estimatedCostUsd: null,
        })),
        run: job ? {
          id: job.id, days: job.windowDays, status: job.status, from: job.windowStart, to: job.windowEnd,
          finishedSlices: job.streams.filter(stream => finished(stream.status)).length, totalSlices: job.streams.length,
          reads: job.streams.reduce((sum, stream) => sum + stream.resultCount, 0),
          storedPosts: job.storedPosts, ledger: job.ledger,
          spendUsd: job.spendUsd, reservedUsd: job.reservedUsd, remainingUsd: job.remainingUsd, budgetUsd: job.budgetUsd,
          stopReason: job.stopReason, resumable: job.resumable,
          slices: job.streams.map((stream, index) => ({
            index, key: stream.key, from: job.windowStart, to: job.windowEnd, status: stream.status, reads: stream.resultCount,
            pages: stream.pages, storedCount: stream.storedCount, resultCount: stream.resultCount,
            partialErrors: stream.partialErrors, authorErrors: stream.authorErrors ?? [],
          })),
        } : null,
      };
    },
    async start(days: 3 | 5 | 7) { return admitColdStart(await startColdStart(pool, settings, environment, days)); },
    async resume(id: string) { return admitColdStart(await resumeColdStart(pool, settings, environment, id)); },
    async run(id: string) {
      while (true) {
        const result = await runColdStartBatch(pool, settings, environment, id);
        if (result.kind === "rejected") throw new Error(result.code);
        if (result.kind !== "ready" || result.job.status !== "running") return;
      }
    },
  });
  const readSnapshot = (id = targetId): Promise<ReadSnapshot> => {
    if (id !== targetId) throw new Error("invalid_input");
    return liveRead(pool, settings, async client => {
      assertLiveRead(settings, environment, await databaseIdentity(client));
      const store = await readLiveSnapshot(client, targetId, settings.retentionDays);
      const target = store.targets[0];
      if (!target) throw new Error("invalid_input");
      const job = store.metadata.jobs.at(-1)?.[1] as DemoJobRecord | undefined;
      return {
        mode: "live", target, store, analyzerVersion: settings.config.analyzerVersion,
        postIds: new Map(store.storedPosts.map(post => [post.value.externalId, post.id])),
        analyses: store.analyses, coverage: demoCoverage(store, targetId, settings.config, new Date().toISOString(), job),
      };
    });
  };
  return Object.freeze({
    mode: "live" as const,
    async listTargets(): Promise<readonly TargetDto[]> {
      const snapshot = await readSnapshot();
      return snapshot.store.targets.map(target => ({ ...target, displayName: "Satya Nadella", enabled: true }));
    },
    readSnapshot,
    coldStart,
    async readJob(id: string): Promise<DemoJobRecord | null> {
      return liveRead(pool, settings, async client => {
        assertLiveRead(settings, environment, await databaseIdentity(client));
        const row = (await client.query<{ value: DemoJobRecord }>(
          `SELECT jsonb_build_object('id',id,'mode',mode,'status',status,'startedAt',started_at,
           'finishedAt',finished_at,'config',config_snapshot,'counts',counts,'errors',sanitized_errors,
           'coverage',coverage,'orchestration',orchestration,'collectionStreams',collection_streams) AS value
           FROM sync_jobs WHERE id=$1 AND mode='live' AND orchestration->>'targetId'=$2`, [id, targetId],
        )).rows[0];
        return row?.value ?? null;
      });
    },
    runSync: (id = targetId, input: { signal?: AbortSignal } = {}) => id === targetId
      ? runLiveSync(pool, { ...settings, collectionLookbackHours: 24 }, environment, input.signal)
      : Promise.resolve({ kind: "rejected" as const, code: "invalid_input" as const }),
    startColdStart: (windowDays: number) => startColdStart(pool, settings, environment, windowDays),
    resumeColdStart: (id: string) => resumeColdStart(pool, settings, environment, id),
    runColdStartBatch: (id: string) => runColdStartBatch(pool, settings, environment, id),
    readColdStartJob: (id?: string) => readColdStartJob(pool, settings, id),
  });
}

export type LiveApplication = ReturnType<typeof createLiveApplication>;
const registry = globalThis as typeof globalThis & { __satyaLiveApplication?: {
  config: string; app: LiveApplication; pool: SqlPool; settings: LiveSettings;
} };
export function getLiveService(environment: RuntimeEnvironment = process.env) {
  const settings = readLiveSettings(environment);
  const config = JSON.stringify([environment.DATABASE_URL, environment.X_BEARER_TOKEN,
    settings, environment.SATYA_PULSE_X_SEND_ENABLED]);
  // Configuration changes require a clean restart; never mix credentials/scopes within one runtime.
  if (registry.__satyaLiveApplication && registry.__satyaLiveApplication.config !== config) throw new Error("invalid_config");
  if (!registry.__satyaLiveApplication) {
    const pool = createLivePool(environment.DATABASE_URL!);
    registry.__satyaLiveApplication = {
      config, app: createLiveApplication(pool, settings, environment), pool, settings,
    };
  }
  return registry.__satyaLiveApplication;
}
export async function getLiveApplication(environment: RuntimeEnvironment = process.env): Promise<LiveApplication> {
  return getLiveService(environment).app;
}
