import "server-only";
import {
  createValidatedConfigSnapshot, type CoverageDto, type ErrorCode, type JobStatus,
  type PlatformAdapter, type SanitizedError, type SanitizedProblem, type StreamCoverage, type StreamKey,
  type ValidatedConfigSnapshot,
} from "../contracts";
import { evaluateActivityGate, DEMO_SCOPE, DEMO_EVIDENCE, type EvidenceRecord, type GateContext } from "../access";
import { analysisRows, describeBacklog } from "../analyze/analysis-state";
import { DemoAnalysisStore, runInitialAnalysis, runTailAnalysis, type CatchUpOptions } from "../analyze/catch-up";
import { DemoStreamCollector } from "../collection/streams";
import { DemoAncestorCollector } from "../collection/ancestors";
import { DemoRevisitStore, expireDemoRoots, orderDueRoots, REVISIT_TTL_MS, type RootAttempt } from "../collection/revisit";
import type { AncestorLookupRow, RevisitRootRow } from "../collection/page-commit";
import { metadataKey, type DemoStore, type DemoStoreSnapshot } from "../store";
import { BudgetFailure, SyncBudget } from "./budget";
import { sanitizedErrorFields } from "../platforms/x/reliability";
import { iso, systemClocks, type SyncClocks } from "./clocks";
import { DemoLeaseStore, type SyncJobRecord } from "./lease";

interface StreamRun {
  readonly reason: string | null;
  readonly attempts: number;
  readonly completed: boolean;
  readonly at: string;
}
export interface DemoJobRecord extends SyncJobRecord {
  readonly rootAdmissions?: Readonly<Record<string, RootAttempt>>;
  readonly collectionStreams?: Readonly<Record<string, {
    readonly attempts: number;
    readonly lastAttemptAt?: string;
  }>>;
  readonly orchestration?: {
    readonly targetId: string;
    readonly originalDueRootCount: number;
    readonly newRootIds: readonly string[];
    readonly revisitRootIds: readonly string[];
    readonly streams: Readonly<Partial<Record<StreamKey, StreamRun>>>;
  };
}
export interface DemoSyncOptions {
  readonly store: DemoStore;
  readonly lease: DemoLeaseStore;
  readonly config: ValidatedConfigSnapshot;
  readonly adapter: PlatformAdapter;
  readonly clocks?: SyncClocks;
  readonly gate?: { readonly context: Omit<GateContext, "now">; readonly evidence: readonly EvidenceRecord[] };
  readonly analyze?: CatchUpOptions["analyze"];
}
export type SyncRunResult =
  | { readonly kind: "busy"; readonly jobId: string; readonly expiresAt: string }
  | { readonly kind: "rejected"; readonly code: ErrorCode }
  | { readonly kind: "finished"; readonly job: DemoJobRecord }
  | { readonly kind: "lease_lost" | "deadline_exceeded"; readonly jobId: string };

const errorCodes = new Set<string>([
  "permission_denied", "rate_limited", "transient_upstream", "page_token_invalid", "invalid_payload",
  "unavailable_resource", "request_timeout", "request_cancelled", "transport_error", "invalid_input", "invalid_config",
  "identity_conflict", "identity_anomaly", "missing_conversation_id", "recovery_required",
  "ancestor_lookup_capped", "analysis_backlog", "analysis_not_run", "partial_response", "no_time", "lease_lost",
  "lease_expired", "deadline_exceeded", "transaction_failed", "invalid_checkpoint",
  "invalid_analysis", "cursor_recovery", "live_unavailable", "unexpected_internal",
]);
function safeCode(reason: string): ErrorCode {
  return errorCodes.has(reason) ? reason as ErrorCode : reason === "truncated" || reason === "exhausted"
    ? "no_time" : "unexpected_internal";
}
function exceptionCode(error: unknown): ErrorCode {
  return error instanceof BudgetFailure ? error.code : error instanceof Error ? safeCode(error.message) : "unexpected_internal";
}
const memberships = (snapshot: DemoStoreSnapshot, targetId: string) =>
  snapshot.metadata.revisitRoots.map(([, row]) => row as unknown as RevisitRootRow).filter((row) => row.targetId === targetId);

/** One immutable snapshot feeds coverage and every target read model. No write or lease acquisition. */
export function demoCoverage(
  snapshot: DemoStoreSnapshot, targetId: string, config: ValidatedConfigSnapshot, now: string,
  job?: DemoJobRecord, runs = job?.orchestration?.streams ?? {}, errors = job?.errors ?? [],
): CoverageDto {
  const roots = memberships(snapshot, targetId);
  const keys = new Set<StreamKey>(["authored_timeline", "mentions"]);
  for (const root of roots) {
    keys.add(`replies:${root.rootExternalId}`);
    keys.add(`quotes:${root.rootExternalId}`);
  }
  const checkpoints = new Map(snapshot.checkpoints);
  const streams: StreamCoverage[] = [...keys].map((stream) => {
    const rootId = stream.includes(":") ? stream.split(":")[1] : null;
    const root = roots.find((row) => row.rootExternalId === rootId);
    const checkpoint = checkpoints.get(metadataKey(targetId, stream));
    const run = runs[stream];
    const usage = job?.collectionStreams?.[metadataKey(targetId, stream)];
    const active = job?.status === "running" && !run && (usage?.attempts ?? 0) > 0;
    const expired = root && (root.status === "expired" || Date.parse(root.expiresAt) <= Date.parse(now));
    const reasons: StreamCoverage["reasons"][number][] = [];
    if (expired) reasons.push({ code: "expired_root" });
    if (root?.gapWarning) reasons.push({ code: "window_gap" });
    if (!run && !active) reasons.push({ code: "not_visited" });
    if (run?.reason) reasons.push({ code: run.reason === "truncated" ? "truncated" : safeCode(run.reason) });
    const ids = new Set(rootId === null
      ? snapshot.links.filter((link) => link.targetId === targetId &&
        link.relations.includes(stream === "mentions" ? "mention" : "authored")).map((link) => link.postExternalId)
      : snapshot.scopes.filter((scope) => scope.targetId === targetId && scope.rootExternalId === rootId &&
        scope.type === (stream.startsWith("replies:") ? "replied_to" : "quoted")).map((scope) => scope.fromExternalId));
    return {
      stream, rootExternalId: rootId, reasons,
      status: active ? checkpoint?.status ?? "in_progress" : !run ? "not_run" : run.completed ? "complete" :
        run.reason === "truncated" ? "truncated" : run.reason === "recovery_required" ? "recovery_required" :
        run.reason === "no_time" || run.reason === "exhausted" ? "not_run" : "failed",
      windowId: checkpoint?.openWindow?.windowId ?? null,
      lowerBound: checkpoint?.openWindow?.lowerBound ?? null,
      completedThrough: checkpoint?.completedThrough ?? null,
      lastAttemptAt: usage?.lastAttemptAt ?? (run?.attempts ? run.at : active ? checkpoint?.updatedAt ?? null : null),
      lastCompletedAt: run?.completed ? run.at : active && checkpoint?.status === "complete" ? checkpoint.updatedAt : null,
      collectedCount: ids.size, truncated: run?.reason === "truncated",
    };
  });
  const scopes = snapshot.scopes.filter((row) => row.targetId === targetId);
  const attempted = new Set([
    ...(job?.orchestration?.newRootIds ?? []), ...(job?.orchestration?.revisitRootIds ?? []),
    ...Object.values(job?.rootAdmissions ?? {}).filter((row) => row.targetId === targetId).map((row) => row.rootExternalId),
  ]);
  const backlog = describeBacklog(analysisRows(snapshot, targetId, config.analyzerVersion), [], now);
  return {
    streams,
    pendingAncestorCount: scopes.filter((row) => row.attribution === "pending_ancestor").length,
    beyondDepthCount: scopes.filter((row) => row.attribution === "beyond_depth").length,
    unvisitedRootCount: orderDueRoots(roots, now).filter((row) => !attempted.has(row.rootExternalId)).length,
    openAncestorLookupCount: snapshot.metadata.ancestorLookups.map(([, row]) => row as unknown as AncestorLookupRow)
      .filter((row) => row.targetId === targetId && row.state === "open").length,
    analysisBacklogCount: backlog.count, oldestAnalysisBacklogAt: backlog.oldestPostedAt,
    ...(job ? { jobStatus: job.status } : {}), errors,
  };
}

function retained(snapshot: DemoStoreSnapshot, targetId: string, rootExternalId: string) {
  const scopes = snapshot.scopes.filter((row) => row.targetId === targetId && row.rootExternalId === rootExternalId);
  const ids = new Set(scopes.map((row) => row.fromExternalId));
  return new Set([
    ...snapshot.posts.filter((post) => ids.has(post.externalId)).map((post) => `post:${post.externalId}`),
    ...scopes.map((row) => metadataKey("scope", row.targetId, row.rootExternalId, row.fromExternalId, row.toExternalId, row.type)),
  ]);
}

export class DemoSyncRunner {
  private readonly clocks: SyncClocks;
  constructor(private readonly options: DemoSyncOptions) { this.clocks = options.clocks ?? systemClocks; }

  async run(targetId: string, input: { readonly signal?: AbortSignal } = {}): Promise<SyncRunResult> {
    const { store, lease, adapter } = this.options;
    const now = () => iso(this.clocks.wallNow());
    let config: ValidatedConfigSnapshot;
    try { config = createValidatedConfigSnapshot(this.options.config); }
    catch { return { kind: "rejected", code: "invalid_config" }; }
    if (config.mode !== "demo") return { kind: "rejected", code: "live_unavailable" };
    if (config.revisitTtlMs !== REVISIT_TTL_MS || config.baseVisitIntervalMs !== 12 * 3_600_000 ||
        config.maxVisitIntervalMs !== 48 * 3_600_000) return { kind: "rejected", code: "invalid_config" };
    config = createValidatedConfigSnapshot({
      ...config, maxNewRoots: Math.min(20, config.maxNewRoots), maxRevisitRoots: Math.min(30, config.maxRevisitRoots),
      maxPagesPerStream: Math.min(5, config.maxPagesPerStream), maxLookupIdsPerRoot: Math.min(20, config.maxLookupIdsPerRoot),
    });
    const gate = this.options.gate ?? {
      context: { ...DEMO_SCOPE, authenticated: false, subject: null, tokenAvailable: false, sendEnabled: false },
      evidence: DEMO_EVIDENCE,
    };
    const decision = evaluateActivityGate("demo", { ...gate.context, now: now() }, gate.evidence);
    if (!decision.allowed) return { kind: "rejected", code: decision.code };
    if (gate.context.targetId !== targetId || !store.snapshot().targets.some((row) => row.id === targetId)) {
      return { kind: "rejected", code: "invalid_input" };
    }
    if (input.signal?.aborted) return { kind: "rejected", code: "request_cancelled" };
    // Include lock acquisition in the monotonic elapsed budget.
    const startedMonotonicMs = this.clocks.monotonicNow();
    const start = await lease.beginJob(config, "demo");
    if (start.kind === "busy") return start;
    const token = start.token;
    const startedAt = iso(Date.parse(token.expiresAt) - config.maxRuntimeMs - config.leaseGraceMs);
    const workDeadline = iso(Date.parse(startedAt) + config.maxRuntimeMs - config.finalizeReserveMs);
    const errors: SanitizedError[] = [];
    const runs: Partial<Record<StreamKey, StreamRun>> = {};
    const newRootIds: string[] = [], revisitRootIds: string[] = [];
    const counts: Record<string, number> = { httpAttempts: 0, analysisAttempts: 0, analysesPersisted: 0 };
    let originalDueRootCount = 0;
    let budget: SyncBudget | undefined;
    let lost: "lease_lost" | "deadline_exceeded" | null = null;
    const report = (reason: string, stream?: StreamKey, rootExternalId?: string, detail?: SanitizedProblem) => {
      const code = safeCode(reason);
      if (code === "lease_lost") lost = "lease_lost";
      if (!errors.some((row) => row.code === code && row.stream === stream && row.rootExternalId === rootExternalId)) {
        errors.push({
          code, occurredAt: now(), ...sanitizedErrorFields(detail),
          ...(stream ? { stream } : {}), ...(rootExternalId ? { rootExternalId } : {}),
        });
      }
    };
    const state = () => ({ targetId, originalDueRootCount, newRootIds: [...newRootIds], revisitRootIds: [...revisitRootIds], streams: { ...runs } });
    const persist = async (deadline: string) => {
      const saved = await lease.withLease(token, deadline, async ({ repositories: tx }) => {
        const job = tx.metadataGet<DemoJobRecord>("jobs", token.jobId)!;
        tx.metadataSet("jobs", token.jobId, {
          ...job, counts: { ...job.counts, ...counts, newRootAttempts: newRootIds.length, revisitRootAttempts: revisitRootIds.length },
          errors: [...errors], orchestration: state(),
        });
      });
      if (saved.kind !== "committed") report(saved.kind);
      return saved.kind === "committed";
    };
    try {
      const initial = await lease.withLease(token, workDeadline, async (tx) => {
        expireDemoRoots(tx, now());
        const snapshot = tx.repositories.snapshot();
        return {
          roots: memberships(snapshot, targetId),
          due: orderDueRoots(memberships(snapshot, targetId), now()).length,
          backlog: describeBacklog(analysisRows(snapshot, targetId, config.analyzerVersion), [], now()),
        };
      });
      if (initial.kind !== "committed") {
        report(initial.kind);
      } else {
        originalDueRootCount = initial.value.due;
        counts.originalDueRootCount = originalDueRootCount;
        counts.initialAnalysisBacklog = initial.value.backlog.count;
        budget = new SyncBudget({
          config, token, startedAt, startedMonotonicMs, clocks: this.clocks,
          dueRootCount: originalDueRootCount, hasAnalysisBacklog: initial.value.backlog.count > 0,
          verifiedHostDeadline: null, signal: input.signal,
          verifyLease: (owner, deadline) => lease.checkLease(owner, deadline),
        });
        await persist(workDeadline);
        const analysisOptions: CatchUpOptions = {
          store: new DemoAnalysisStore(lease, () => this.clocks.wallNow()), budget, token, targetId,
          clocks: this.clocks, analyze: this.options.analyze,
        };
        const recordAnalysis = (outcome: Awaited<ReturnType<typeof runInitialAnalysis>>) => {
          counts.analysisAttempts += outcome.attempted;
          counts.analysesPersisted += outcome.persisted;
          errors.push(...outcome.errors.filter((error) => error.code !== "analysis_backlog"));
          if (outcome.reason === "lease_lost") lost = "lease_lost";
        };
        const analysis = await runInitialAnalysis(analysisOptions);
        recordAnalysis(analysis);
        if (analysis.collectionReady && !budget.isCancelled() && !lost) {
          const options = { store, lease, config, adapter, budget, token, clocks: this.clocks, verifiedHostDeadline: null };
          const collector = new DemoStreamCollector(options);
          const ancestors = new DemoAncestorCollector(options);
          const revisits = new DemoRevisitStore(lease, this.clocks);
          const activeBudget = budget;
          const canAttempt = async (lane: "discovery" | "revisit") => {
            const phase = (await activeBudget.snapshot(token))[lane];
            return !lost && !activeBudget.isCancelled() && phase.remainingHttpAttempts > 0 &&
              Date.parse(phase.deadline) - this.clocks.wallNow() > config.t11.commitGuardMs;
          };
          const collect = async (stream: StreamKey, lane: "discovery" | "revisit", consumer = collector) => {
            if (lost || activeBudget.isCancelled()) return false;
            const result = await consumer.collect({
              targetId, stream, lane, manualRecovery: true,
              initialBoundary: { kind: stream.startsWith("replies:") ? "time" : "snowflake", value: null },
            });
            counts.httpAttempts += result.attempts;
            const complete = result.reason === null && result.checkpoint?.status === "complete";
            runs[stream] = { reason: result.reason, attempts: result.attempts, completed: complete, at: now() };
            const rootId = stream.includes(":") ? stream.split(":")[1] : undefined;
            if (result.reason) report(result.reason, stream, rootId, result.detail);
            for (const warning of result.warnings ?? []) report("partial_response", stream, rootId, warning);
            await persist((await activeBudget.snapshot(token))[lane].deadline);
            return complete;
          };
          const visit = async (rootExternalId: string, lane: "discovery" | "revisit") => {
            if (!await canAttempt(lane)) return false;
            const deadline = (await activeBudget.snapshot(token))[lane].deadline;
            let attempt: RootAttempt | null = null;
            const admit = async (cutoff: string, guard?: () => void) => {
              if (attempt) return;
              const admission = await revisits.attempt(token, cutoff, { targetId, rootExternalId }, guard);
              if (admission.kind !== "committed") throw new BudgetFailure(admission.kind);
              if (!admission.value) throw new BudgetFailure("invalid_input");
              attempt = admission.value;
              (lane === "discovery" ? newRootIds : revisitRootIds).push(rootExternalId);
            };
            const consumer = new DemoStreamCollector({
              ...options, beforeRequest: (context, guard) => admit(context.deadline, guard),
            });
            // Missing conversation is an actual local root failure, even without HTTP.
            if (!store.snapshot().posts.find((post) => post.externalId === rootExternalId)?.conversationId) {
              try { await admit(deadline); }
              catch (error) { report(exceptionCode(error)); return false; }
            }
            const before = retained(store.snapshot(), targetId, rootExternalId);
            let complete = await collect(`replies:${rootExternalId}`, lane, consumer);
            const quotes = await collect(`quotes:${rootExternalId}`, lane, consumer);
            complete = complete && quotes;
            if (!attempt) return false;
            if (lane === "revisit" && !lost && !activeBudget.isCancelled()) {
              const lookup = await ancestors.visit(targetId, rootExternalId);
              counts.httpAttempts += lookup.attempts;
              if (lookup.reason !== null && lookup.reason !== "unresolved") {
                report(lookup.reason, undefined, rootExternalId);
              }
              if (lookup.reason !== null) complete = false;
            }
            const after = retained(store.snapshot(), targetId, rootExternalId);
            const engagement = [...after].some((id) => !before.has(id));
            const deferredLookup = lane === "discovery" && store.snapshot().metadata.ancestorLookups.some(([, value]) => {
              const row = value as unknown as AncestorLookupRow;
              return row.targetId === targetId && row.rootExternalId === rootExternalId && row.state === "open";
            });
            complete = complete && !activeBudget.isCancelled() && !lost;
            const settled = await revisits.settle(token, deadline, attempt,
              complete && !deferredLookup ? engagement ? "engagement" : "empty" : "incomplete",
              () => activeBudget.assertLaneActive(lane));
            if (settled.kind !== "committed") report(settled.kind);
            await persist(deadline);
            return complete;
          };
          let resolved = true;
          const target = store.snapshot().targets.find((row) => row.id === targetId)!;
          if (target.externalId === null) {
            resolved = false;
            for (let attempt = 0; attempt < 2; attempt++) {
              const grant = await budget.reserveRequest(token, "discovery", "resolveTarget", now(), null);
              if (grant.kind !== "permitted") { report(grant.kind); break; }
              const response = await budget.runRequest(grant.permit, (context) => {
                counts.httpAttempts++;
                return adapter.resolveTarget(target.handle, context);
              });
              if (!response.ok) {
                if (attempt === 0 && response.error.code === "transient_upstream" &&
                    (response.error.httpStatus ?? 0) >= 500 && (response.error.httpStatus ?? 0) <= 599) continue;
                report(response.error.code);
                break;
              }
              const saved = await lease.withLease(token, budget.assertCanCommit(grant.permit), async (tx) => {
                tx.repositories.freezeTargetIdentity(targetId, response.value.externalId, response.value.handle);
                activeBudget.assertResponseActive(grant.permit);
              });
              if (saved.kind !== "committed") report(saved.kind);
              resolved = saved.kind === "committed";
              break;
            }
          }
          let discoveryComplete = resolved;
          if (resolved) {
            const authored = await collect("authored_timeline", "discovery");
            const mentions = await collect("mentions", "discovery");
            discoveryComplete = authored && mentions;
            const prior = new Map(initial.value.roots.map((root) => [root.rootExternalId, root]));
            const discovered = orderDueRoots(memberships(store.snapshot(), targetId), now()).filter((row) => {
              const old = prior.get(row.rootExternalId);
              return !old || old.status === "expired" || old.expiresAt !== row.expiresAt;
            });
            for (const root of discovered.slice(0, Math.min(20, config.maxNewRoots))) {
              if (!await canAttempt("discovery")) { report("no_time"); discoveryComplete = false; break; }
              if (!await visit(root.rootExternalId, "discovery")) discoveryComplete = false;
            }
          }
          if (!lost && !budget.isCancelled()) {
            if (discoveryComplete) budget.finishDiscovery();
            else budget.abandonDiscovery();
            if (originalDueRootCount > 0) {
              const selected = await revisits.select(token, (await budget.snapshot(token)).revisit.deadline, targetId,
                Math.min(30, config.maxRevisitRoots), newRootIds);
              if (selected.kind !== "committed") report(selected.kind);
              else for (const root of selected.value) {
                if (!await canAttempt("revisit")) { report("no_time"); break; }
                await visit(root.rootExternalId, "revisit");
              }
            }
            budget.finishCollection();
            recordAnalysis(await runTailAnalysis(analysisOptions));
          }
        }
        if (budget.isCancelled()) report("request_cancelled");
      }
    } catch (error) { report(exceptionCode(error)); }
    if (lost) return { kind: lost, jobId: token.jobId };
    // Content writes may be out of time; finish alone can use its reserved interval.
    if (this.clocks.wallNow() < Date.parse(workDeadline) && !budget?.isCancelled()) {
      try { await persist(budget ? (await budget.snapshot(token)).workDeadline : workDeadline); }
      catch { report("transaction_failed"); }
    }
    if (lost) return { kind: lost, jobId: token.jobId };
    const snapshot = store.snapshot();
    const saved = snapshot.metadata.jobs.find(([id]) => id === token.jobId)![1] as unknown as DemoJobRecord;
    const job = { ...saved, orchestration: state() };
    let coverage = demoCoverage(snapshot, targetId, config, now(), job, runs, errors);
    if (coverage.analysisBacklogCount) report("analysis_backlog");
    const successful = Object.values(runs).filter((row) => row?.completed).length;
    const status: JobStatus = errors.some((row) => row.code === "identity_conflict" || row.code === "identity_anomaly") ||
      successful === 0 ? "failed" :
      errors.length || Object.values(runs).some((row) => !row?.completed) || coverage.analysisBacklogCount ? "partial" : "succeeded";
    coverage = { ...coverage, jobStatus: status, errors: [...errors] };
    const finished = await lease.finishJob(token, status, coverage, {
      counts: { ...counts, newRootAttempts: newRootIds.length, revisitRootAttempts: revisitRootIds.length },
      extensions: { orchestration: state() },
    });
    if (finished.kind !== "committed") return { kind: finished.kind, jobId: token.jobId };
    return { kind: "finished", job: store.snapshot().metadata.jobs.find(([id]) => id === token.jobId)![1] as unknown as DemoJobRecord };
  }
}
