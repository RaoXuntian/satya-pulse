import "server-only";
import type { RuntimeConfigInput, TargetDto } from "../contracts";
import { createDemoStore, metadataKey } from "../store";
import type { ReadSnapshot } from "../queries";
import { createXAdapter } from "../platforms/x/adapter";
import { newLookup, type RevisitRootRow } from "../collection/page-commit";
import { REVISIT_TTL_MS } from "../collection/revisit";
import { DemoLeaseStore } from "../sync/lease";
import { createDemoSyncConfig } from "../sync/demo-config";
import { DemoSyncRunner, demoCoverage, type DemoJobRecord } from "../sync/job";
import { iso, systemClocks, type SyncClocks } from "../sync/clocks";
import { createSyntheticFixture, DEMO_TARGET_ID, type DemoScenario } from "./fixtures";

export interface DemoApplicationOptions {
  readonly scenario?: DemoScenario;
  readonly clocks?: SyncClocks;
  /** Constructor-only synthetic test configuration; never deserialize HTTP input here. */
  readonly config?: Partial<Omit<RuntimeConfigInput, "mode">>;
}

/** A server-owned process-memory instance. ST02 mode selection remains separate and fail-closed. */
export function createDemoApplication(options: DemoApplicationOptions = {}) {
  const clocks = options.clocks ?? systemClocks;
  const config = createDemoSyncConfig(options.config);
  const fixture = createSyntheticFixture(options.scenario);
  const store = createDemoStore();
  const lease = new DemoLeaseStore(store, { transactionTimeoutMs: 2000, clocks });
  const adapter = createXAdapter({
    mode: "demo", transport: fixture.transport, endpointRequestCapMs: 2000,
    clock: {
      now: () => clocks.wallNow(), monotonicNow: () => clocks.monotonicNow(),
      schedule(callback, ms) { const timer = setTimeout(callback, ms); return () => clearTimeout(timer); },
    },
    rootRelations(targetExternalId, rootExternalId) {
      const snapshot = store.snapshot();
      const target = snapshot.targets.find((row) => row.externalId === targetExternalId);
      return snapshot.links.find((row) => row.targetId === target?.id && row.postExternalId === rootExternalId)?.relations ?? [];
    },
  });
  const runner = new DemoSyncRunner({ store, lease, adapter, config, clocks });
  let initializing: Promise<void> | undefined;
  let initialized = false;
  const requireInitialized = () => { if (!initialized) throw new Error("demo_not_initialized"); };
  const readJob = (jobId: string): DemoJobRecord | null => {
    requireInitialized();
    return store.snapshot().metadata.jobs.find(([id]) => id === jobId)?.[1] as unknown as DemoJobRecord ?? null;
  };
  return Object.freeze({
    mode: "demo" as const,
    scenario: fixture.scenario,
    initialize(): Promise<void> {
      initializing ??= store.transaction((tx) => {
        if (tx.snapshot().metadata.lease.length || tx.snapshot().metadata.jobs.length) throw new Error("offline_seed_requires_empty_store");
        tx.addTarget({ id: DEMO_TARGET_ID, externalId: null, handle: "satyanadella" });
        for (const post of fixture.seededPosts) tx.upsertPost(post);
        for (const rootExternalId of fixture.rootIds) {
          tx.upsertTargetLink({
            targetId: DEMO_TARGET_ID, postExternalId: rootExternalId,
            relations: rootExternalId === "300" ? ["mention"] : ["authored"],
            discoveredVia: rootExternalId === "300" ? "mentions" : "timeline",
          });
          const enrolled = clocks.wallNow() - 86400_000;
          tx.metadataSet<RevisitRootRow>("revisitRoots", metadataKey(DEMO_TARGET_ID, rootExternalId), {
            targetId: DEMO_TARGET_ID, rootExternalId, status: "active", enrolledAt: iso(enrolled),
            expiresAt: iso(enrolled + REVISIT_TTL_MS), dueAt: iso(clocks.wallNow() - 3_600_000),
            emptyStreak: 0, lastVisitAt: null, lastEngagementAt: null, lastAttemptAt: null,
            lastAttemptSequence: "0", gapWarning: false,
          });
        }
        for (const scope of fixture.scopes) {
          tx.upsertEdge({ fromExternalId: scope.fromExternalId, toExternalId: scope.toExternalId, type: scope.type });
          tx.upsertScope(scope);
        }
        if (fixture.scopes.some((row) => row.attribution === "pending_ancestor")) {
          const lookup = { targetId: DEMO_TARGET_ID, rootExternalId: "100", missingExternalId: "179" };
          tx.metadataSet("ancestorLookups", metadataKey(DEMO_TARGET_ID, "100", "179"), newLookup(lookup, iso(clocks.wallNow())));
        }
      }).then(() => { initialized = true; });
      return initializing;
    },
    listTargets(): readonly TargetDto[] {
      requireInitialized();
      return store.snapshot().targets.map((target) => ({ ...target, displayName: "Satya Nadella — SYNTHETIC DEMO", enabled: true }));
    },
    readSnapshot(targetId = DEMO_TARGET_ID): ReadSnapshot {
      requireInitialized();
      const snapshot = store.snapshot();
      const target = snapshot.targets.find((row) => row.id === targetId);
      if (!target) throw new Error("invalid_input");
      const job = snapshot.metadata.jobs.map(([, row]) => row as unknown as DemoJobRecord)
        .filter((row) => row.orchestration?.targetId === targetId).at(-1);
      return {
        mode: "demo", target, store: snapshot, analyzerVersion: config.analyzerVersion,
        postIds: new Map(snapshot.storedPosts.map((row) => [row.value.externalId, row.id])),
        analyses: snapshot.analyses, coverage: job?.coverage ?? demoCoverage(snapshot, targetId, config, iso(clocks.wallNow()), job),
      };
    },
    readJob,
    async runSync(targetId = DEMO_TARGET_ID, input: { readonly signal?: AbortSignal } = {}) {
      requireInitialized();
      return runner.run(targetId, input);
    },
  });
}
