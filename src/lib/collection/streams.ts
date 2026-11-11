import { randomUUID } from "node:crypto";
import type {
  Boundary, LeaseToken, NormalizedPage, PlatformAdapter, RequestContext, SanitizedProblem, StreamCheckpoint,
  StreamKey, ValidatedConfigSnapshot,
} from "../contracts";
import { validateCheckpoint, validateExternalId } from "../store/validation";
import { metadataKey, type DemoStore } from "../store";
import { BudgetFailure, type SyncBudget } from "../sync/budget";
import type { DemoLeaseStore } from "../sync/lease";
import { systemClocks, type SyncClocks } from "../sync/clocks";
import { buildPagePlan, commitDemoPage, emptyPagePlan } from "./page-commit";
import { errorDetail, retryDelayMs, wait } from "../platforms/x/reliability";

export function maximumBoundary(a: Boundary, b: Boundary): Boundary {
  if (a.kind !== b.kind) throw new Error("invalid_checkpoint");
  for (const boundary of [a, b]) {
    if (boundary.value !== null) {
      if (boundary.kind === "snowflake") validateExternalId(boundary.value);
      else if (!Number.isFinite(Date.parse(boundary.value))) throw new Error("invalid_checkpoint");
    }
  }
  if (a.value === null) return b;
  if (b.value === null) return a;
  return (a.kind === "snowflake"
    ? BigInt(a.value) >= BigInt(b.value)
    : Date.parse(a.value) >= Date.parse(b.value)) ? a : b;
}

export function openStreamWindow(
  previous: StreamCheckpoint | null, initial: Boundary, now: string, overlapMs: number,
  manualRecovery = false, windowId = randomUUID(),
): StreamCheckpoint {
  if (previous) validateCheckpoint(previous);
  const completed = previous?.completedThrough ?? maximumBoundary(initial, initial);
  if (previous?.openWindow) {
    if (previous.status !== "recovery_required" || !manualRecovery) return previous;
    return {
      ...previous, status: "in_progress", reason: null, updatedAt: now,
      openWindow: {
        ...previous.openWindow, recoveryGeneration: previous.openWindow.recoveryGeneration + 1,
        pageToken: null, candidateHighWater: completed, pagesCommitted: 0, automaticRescanCount: 0,
      },
    };
  }
  const lowerBound: Boundary = completed.kind === "time" && completed.value !== null
    ? { kind: "time", value: new Date(Date.parse(completed.value) - overlapMs).toISOString() } : completed;
  return {
    cursorKind: completed.kind, completedThrough: completed, status: "in_progress", reason: null, updatedAt: now,
    openWindow: {
      windowId, recoveryGeneration: 0, lowerBound, pageToken: null,
      candidateHighWater: completed, pagesCommitted: 0, automaticRescanCount: 0,
    },
  };
}

export function pageCheckpoint(previous: StreamCheckpoint, page: NormalizedPage, now: string): StreamCheckpoint {
  const window = previous.openWindow;
  if (!window) throw new Error("invalid_checkpoint");
  const candidate = maximumBoundary(window.candidateHighWater ?? previous.completedThrough, page.candidateBoundary);
  return {
    ...previous, updatedAt: now, reason: null, status: page.nextToken === null ? "complete" : "in_progress",
    completedThrough: page.nextToken === null ? maximumBoundary(previous.completedThrough, candidate) : previous.completedThrough,
    openWindow: page.nextToken === null ? null : {
      ...window, candidateHighWater: candidate, pageToken: page.nextToken, pagesCommitted: window.pagesCommitted + 1,
    },
  };
}

export function invalidTokenCheckpoint(previous: StreamCheckpoint, now: string): StreamCheckpoint {
  const window = previous.openWindow;
  if (!window || window.pageToken === null) throw new Error("invalid_payload");
  if (window.automaticRescanCount === 1) return {
    ...previous, status: "recovery_required", reason: "recovery_required", updatedAt: now,
  };
  return {
    ...previous, status: "in_progress", reason: "cursor_recovery", updatedAt: now,
    openWindow: {
      ...window, pageToken: null, candidateHighWater: previous.completedThrough,
      pagesCommitted: 0, automaticRescanCount: 1,
    },
  };
}

interface PageUsage {
  readonly attempts: number;
  readonly manualRecoveryUsed: boolean;
  readonly lastAttemptAt?: string;
}
type CollectionJob = Record<string, unknown> & { readonly collectionStreams?: Record<string, PageUsage> };

export interface DemoStreamOptions {
  readonly store: DemoStore;
  readonly lease: DemoLeaseStore;
  readonly budget: SyncBudget;
  readonly token: LeaseToken;
  readonly config: ValidatedConfigSnapshot;
  readonly adapter: PlatformAdapter;
  readonly clocks?: SyncClocks;
  readonly verifiedHostDeadline: string | null;
  /** Root scheduling stamp, after request admission and immediately before the adapter. */
  readonly beforeRequest?: (context: RequestContext, guard: () => void) => Promise<void>;
}

export class DemoStreamCollector {
  private running = false;
  private readonly clocks: SyncClocks;
  constructor(private readonly options: DemoStreamOptions) {
    if (options.config.mode !== "demo") throw new Error("live_unavailable");
    this.clocks = options.clocks ?? systemClocks;
  }

  async collect(input: {
    readonly targetId: string;
    readonly stream: StreamKey;
    readonly initialBoundary: Boundary;
    readonly lane: "discovery" | "revisit";
    readonly manualRecovery?: boolean;
  }): Promise<{
    readonly checkpoint: StreamCheckpoint | null;
    readonly reason: string | null;
    readonly attempts: number;
    readonly detail?: SanitizedProblem;
    readonly warnings: readonly SanitizedProblem[];
  }> {
    if (this.running) throw new Error("collection_must_be_serial");
    this.running = true;
    let attempts = 0;
    let detail: SanitizedProblem | undefined;
    const warnings: SanitizedProblem[] = [];
    const { store, lease, budget, token, config, adapter, verifiedHostDeadline } = this.options;
    const { targetId, stream, lane } = input;
    const key = metadataKey(targetId, stream);
    const now = () => new Date(this.clocks.wallNow()).toISOString();
    const checkpoint = () => store.snapshot().checkpoints.find(([id]) => id === key)?.[1] ?? null;
    const outcome = (reason: string | null) => ({
      checkpoint: checkpoint(), reason, attempts, detail, warnings: [...warnings] as readonly SanitizedProblem[],
    });
    try {
      const target = store.snapshot().targets.find((item) => item.id === targetId);
      if (!target?.externalId) return outcome("invalid_input");
      const rootExternalId = stream.includes(":") ? stream.slice(stream.indexOf(":") + 1) : null;
      const root = store.snapshot().posts.find((post) => post.externalId === rootExternalId);
      if (stream.startsWith("replies:") && !root?.conversationId) return outcome("missing_conversation_id");
      if (rootExternalId !== null && !store.snapshot().links.some((link) =>
        link.targetId === targetId && link.postExternalId === rootExternalId && link.relations.length > 0)) {
        return outcome("invalid_input");
      }
      if (root && rootExternalId && (root.availability === "deleted" || root.availability === "unavailable") &&
          (stream.startsWith("quotes:") || stream.startsWith("replies:"))) {
        const previous = checkpoint();
        if (!previous || previous.openWindow || previous.status !== "complete") {
          const closed: StreamCheckpoint = {
            cursorKind: previous?.cursorKind ?? (stream.startsWith("replies:") ? "time" : "snowflake"),
            completedThrough: previous?.completedThrough ?? (stream.startsWith("replies:")
              ? { kind: "time", value: null } : { kind: "snowflake", value: null }),
            status: "complete", reason: null, openWindow: null, updatedAt: now(),
          };
          const saved = await lease.withLease(token, (await budget.snapshot(token))[lane].deadline, async (tx) =>
            commitDemoPage(tx, emptyPagePlan(targetId, stream, previous, closed), previous, now()));
          if (saved.kind !== "committed") return outcome(saved.kind);
        }
        return outcome(null);
      }
      const phase = (await budget.snapshot(token))[lane];
      const truncate = async () => {
        const saved = await lease.withLease(token, phase.deadline, async (tx) => {
          const previous = tx.repositories.getCheckpoint(targetId, stream)!;
          return commitDemoPage(tx, emptyPagePlan(targetId, stream, previous, {
            ...previous, status: "truncated", reason: "page_or_request_cap", updatedAt: now(),
          }), previous, now());
        });
        return outcome(saved.kind === "committed" ? "truncated" : saved.kind);
      };
      const opening = await lease.withLease(token, phase.deadline, async (tx) => {
        const job = tx.repositories.metadataGet<CollectionJob>("jobs", token.jobId)!;
        const usage = job.collectionStreams?.[key] ?? { attempts: 0, manualRecoveryUsed: false };
        const previous = tx.repositories.getCheckpoint(targetId, stream) ?? null;
        const recover = previous?.status === "recovery_required" && input.manualRecovery === true && !usage.manualRecoveryUsed;
        if (previous?.status === "recovery_required" && !recover) return "recovery_required";
        const next = openStreamWindow(previous, input.initialBoundary, now(), config.searchOverlapMs, recover);
        const saved = commitDemoPage(tx, emptyPagePlan(targetId, stream, previous, next), previous, now());
        if (recover) tx.repositories.metadataSet("jobs", token.jobId, {
          ...job, collectionStreams: { ...job.collectionStreams, [key]: { ...usage, manualRecoveryUsed: true } },
        });
        return saved;
      });
      if (opening.kind !== "committed") return outcome(opening.kind);
      if (opening.value !== "committed") return outcome(opening.value);
      let failures = 0;
      while (true) {
        const previous = checkpoint()!;
        if (!previous.openWindow) return outcome(null);
        const job = store.snapshot().metadata.jobs.find(([id]) => id === token.jobId)?.[1] as CollectionJob;
        if ((job.collectionStreams?.[key]?.attempts ?? 0) >= config.maxPagesPerStream) return await truncate();
        const grant = await budget.reserveRequest(token, lane, "fetchPage", now(), verifiedHostDeadline);
        if (grant.kind !== "permitted") return grant.kind === "exhausted" ? await truncate() : outcome(grant.kind);
        const admitted = await lease.withLease(token, grant.permit.deadline, async (tx) => {
          const job = tx.repositories.metadataGet<CollectionJob>("jobs", token.jobId)!;
          const usage = job.collectionStreams?.[key] ?? { attempts: 0, manualRecoveryUsed: false };
          if (usage.attempts >= config.maxPagesPerStream) return false;
          tx.repositories.metadataSet("jobs", token.jobId, {
            ...job, collectionStreams: { ...job.collectionStreams, [key]: {
              ...usage, attempts: usage.attempts + 1, lastAttemptAt: now(),
            } },
          });
          return true;
        });
        if (admitted.kind !== "committed") return outcome(admitted.kind);
        if (!admitted.value) return await truncate();
        const response = await budget.runRequest(grant.permit, async (context) => {
          const guard = () => {
            budget.assertRequestActive(grant.permit);
            if (context.signal.aborted) throw new BudgetFailure("request_cancelled");
          };
          guard();
          await this.options.beforeRequest?.(context, guard);
          guard();
          attempts++;
          return adapter.fetchPage({
            targetExternalId: target.externalId!, stream, rootExternalId, conversationId: root?.conversationId ?? null,
            lowerBound: previous.openWindow!.lowerBound, pageToken: previous.openWindow!.pageToken,
            requestedPageSize: config.requestedPageSize,
          }, context);
        });
        if (response.ok && response.value.partialErrors?.length) warnings.push(...response.value.partialErrors);
        if (!response.ok && response.error.code !== "page_token_invalid") {
          detail = errorDetail(response.error);
          const delay = retryDelayMs({
            code: response.error.code,
            nowMs: this.clocks.wallNow(),
            attempt: failures + 1,
            deadlineMs: Date.parse(phase.deadline),
            retryAfter: response.error.retryAfter,
            rateLimitReset: response.error.rateLimitReset,
          });
          if (delay !== null) {
            failures += 1;
            await wait(delay);
            continue;
          }
          const failure = await lease.withLease(token, budget.assertCanCommit(grant.permit), async (tx) => {
            const saved = commitDemoPage(tx, emptyPagePlan(targetId, stream, previous, {
              ...previous, status: "failed", reason: response.error.code, updatedAt: now(),
            }), previous, now());
            budget.assertResponseActive(grant.permit);
            return saved;
          });
          return outcome(failure.kind !== "committed" ? failure.kind :
            failure.value === "stale" ? "invalid_checkpoint" : response.error.code);
        }
        const next = response.ok ? pageCheckpoint(previous, response.value, now()) : invalidTokenCheckpoint(previous, now());
        const built = response.ok ? buildPagePlan({
          target, stream, rootExternalId, page: response.value, snapshot: store.snapshot(), previous, next, limits: config,
        }) : emptyPagePlan(targetId, stream, previous, next);
        const plan = response.ok && response.value.unavailableResource && rootExternalId && root
          ? {
              ...built,
              lifecycleObservations: [
                ...(built.lifecycleObservations ?? []),
                { externalId: rootExternalId, availability: response.value.unavailableResource },
              ],
            }
          : built;
        const committed = await lease.withLease(token, budget.assertCanCommit(grant.permit), async (tx) => {
          const saved = commitDemoPage(tx, plan, previous, now());
          if (saved === "committed" && next.status === "recovery_required") {
            const job = tx.repositories.metadataGet<CollectionJob>("jobs", token.jobId)!;
            const usage = job.collectionStreams![key];
            tx.repositories.metadataSet("jobs", token.jobId, {
              ...job, collectionStreams: { ...job.collectionStreams, [key]: { ...usage, manualRecoveryUsed: true } },
            });
          }
          budget.assertResponseActive(grant.permit);
          return saved;
        });
        if (committed.kind !== "committed") return outcome(committed.kind);
        if (committed.value === "stale") return outcome("invalid_checkpoint");
        if (next.status === "recovery_required") return outcome("recovery_required");
        if (next.openWindow === null) return outcome(null);
        failures = 0;
        detail = undefined;
      }
    } catch (error) {
      return outcome(error instanceof BudgetFailure ? error.code :
        error instanceof Error && ["identity_anomaly", "missing_conversation_id", "invalid_payload", "invalid_checkpoint",
          "identity_conflict", "live_unavailable", "invalid_input"].includes(error.message) ? error.message : "transaction_failed");
    } finally {
      this.running = false;
    }
  }
}
