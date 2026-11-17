import "server-only";
import type { ErrorCode, SanitizedError, SanitizedProblem, StreamKey } from "../contracts";
import type { RuntimeEnvironment } from "../runtime/environment";
import { evaluateActivityGate, reserveAuthorizedHttpAttempt, type HttpOperation } from "../access";
import { inTransaction, type SqlPool } from "../db/repositories";
import { PostgresLeaseStore } from "../sync/lease";
import { BudgetFailure, SyncBudget } from "../sync/budget";
import { demoCoverage, type DemoJobRecord, type SyncRunResult } from "../sync/job";
import { sanitizedErrorFields } from "../platforms/x/reliability";
import { PostgresAnalysisStore, runInitialAnalysis, runTailAnalysis } from "../analyze/catch-up";
import { analysisRows } from "../analyze/analysis-state";
import { expirePostgresRoots, orderDueRoots, PostgresRevisitStore } from "../collection/revisit";
import type { AncestorLookupRow, RevisitRootRow } from "../collection/page-commit";
import { createLiveXAdapter } from "../platforms/x/live";
import type { CandidateRequest } from "../platforms/x/client";
import { databaseIdentity, liveLimits, readLiveSnapshot } from "./database";
import { liveContext, LiveConfigurationError, type LiveSettings } from "./config";
import { LiveCollector } from "./collector";
import { readUnits, reserveReadCredits } from "./credits";
import { acquireIncrementalLock, releaseCollectionLock } from "./collection-lock";

const now = () => new Date().toISOString();
const knownErrors = new Set<ErrorCode>([
  "permission_denied", "rate_limited", "transient_upstream", "page_token_invalid", "invalid_payload",
  "unavailable_resource", "request_timeout", "request_cancelled", "transport_error", "invalid_input", "invalid_config",
  "identity_conflict", "identity_anomaly", "missing_conversation_id", "recovery_required",
  "ancestor_lookup_capped", "analysis_backlog", "analysis_not_run", "partial_response", "no_time", "lease_lost",
  "lease_expired", "deadline_exceeded", "transaction_failed", "invalid_checkpoint",
  "invalid_analysis", "cursor_recovery", "live_unavailable", "database_unavailable", "unexpected_internal",
  "read_budget_exhausted", "x_credits_exhausted",
]);
function safeCode(reason: string): ErrorCode {
  for (const code of knownErrors) if (reason === code) return code;
  return ["truncated", "exhausted", "pending_ancestor"].includes(reason) ? "no_time" : "unexpected_internal";
}
function operation(request: CandidateRequest, settings: LiveSettings): HttpOperation {
  const endpoint = request.path.startsWith("/2/users/by/username/") ? "/2/users/by/username/:username"
    : request.path.replace(/\/users\/\d+\//, "/users/:id/").replace(/\/tweets\/\d+\//, "/tweets/:id/");
  return {
    taskId: settings.http.taskId, kind: "sync", endpoint, requestType: "GET",
    fields: [...new Set(["tweet.fields", "user.fields", "expansions"].flatMap(key => request.query[key]?.split(",") ?? []))],
  };
}

export async function runLiveSync(pool: SqlPool, settings: LiveSettings, environment: RuntimeEnvironment, signal?: AbortSignal): Promise<SyncRunResult> {
  const lock = await acquireIncrementalLock(pool, settings);
  if (lock.kind !== "acquired") return lock;
  try { return await runLiveSyncOwned(pool, settings, environment, signal); }
  finally { await releaseCollectionLock(pool, settings, lock.id); }
}

async function runLiveSyncOwned(pool: SqlPool, settings: LiveSettings, environment: RuntimeEnvironment, signal?: AbortSignal): Promise<SyncRunResult> {
  const { config } = settings;
  const targetId = settings.scope.targetId;
  const identity = await inTransaction(pool, databaseIdentity, liveLimits(settings));
  const initialContext = liveContext(settings, environment, identity);
  const preflight = evaluateActivityGate("live_sync", {
    ...initialContext, http: { taskId: settings.http.taskId, kind: "sync",
      endpoint: "/2/users/by/username/:username", requestType: "GET", fields: ["id", "username"] },
  }, settings.evidence);
  if (!preflight.allowed) return { kind: "rejected", code: preflight.code };
  if (signal?.aborted) return { kind: "rejected", code: "request_cancelled" };
  const admitted = await inTransaction(pool, async client => (await client.query(
    `INSERT INTO sync_rate_limit(singleton,not_before) VALUES(true,clock_timestamp()+interval '60 seconds')
     ON CONFLICT(singleton) DO UPDATE SET not_before=EXCLUDED.not_before
     WHERE sync_rate_limit.not_before<=clock_timestamp() RETURNING singleton`,
  )).rows.length > 0, liveLimits(settings));
  if (!admitted) return { kind: "rejected", code: "rate_limited" };
  const lease = new PostgresLeaseStore(pool, liveLimits(settings));
  const monotonic = performance.now();
  const start = await lease.beginJob(config, "live");
  if (start.kind === "busy") return start;
  const token = start.token;
  const startedAt = new Date(Date.parse(token.expiresAt) - config.maxRuntimeMs - config.leaseGraceMs).toISOString();
  const workDeadline = new Date(Date.parse(startedAt) + config.maxRuntimeMs - config.finalizeReserveMs).toISOString();
  const hostDeadline = new Date(Date.parse(startedAt) + settings.hostRequestLimitMs).toISOString();
  const errors: SanitizedError[] = [];
  const runs: Partial<Record<StreamKey, { completed: boolean; reason: string | null; attempts: number; at: string }>> = {};
  const newRootIds: string[] = [], revisitRootIds: string[] = [];
  const counts = { httpAttempts: 0, analysesPersisted: 0, analysisAttempts: 0 };
  let originalDueRootCount = 0;
  let lost: "lease_lost" | "deadline_exceeded" | null = null;
  let budget: SyncBudget | undefined;
  const report = (reason: string, stream?: StreamKey, rootExternalId?: string, detail?: SanitizedProblem) => {
    const code = safeCode(reason);
    if (code === "lease_lost") lost = "lease_lost";
    if (!errors.some(error => error.code === code && error.stream === stream && error.rootExternalId === rootExternalId)) {
      errors.push({
        code, occurredAt: now(), ...sanitizedErrorFields(detail),
        ...(stream ? { stream } : {}), ...(rootExternalId ? { rootExternalId } : {}),
      });
    }
  };
  const orchestration = () => ({ targetId, originalDueRootCount, newRootIds: [...newRootIds], revisitRootIds: [...revisitRootIds], streams: { ...runs } });
  const persist = async (deadline: string) => {
    const saved = await lease.withLease(token, deadline, async tx => {
      await tx.query("UPDATE sync_jobs SET orchestration=$2,counts=$3,sanitized_errors=$4 WHERE id=$1",
        [token.jobId, JSON.stringify(orchestration()), JSON.stringify(counts), JSON.stringify(errors)]);
    });
    if (saved.kind !== "committed") throw new BudgetFailure(saved.kind);
  };
  try {
    const initial = await lease.withLease(token, workDeadline, async tx => {
      await expirePostgresRoots(tx, now());
      await tx.query(
        `DELETE FROM analyses a USING posts p WHERE a.post_id=p.id AND p.collected_at < clock_timestamp()-$1::int*interval '1 day'`,
        [settings.retentionDays],
      );
      await tx.query(
        `UPDATE posts SET text_body=NULL,text_hash=NULL,
         availability=CASE WHEN availability='available' THEN 'unknown' ELSE availability END
         WHERE collected_at < clock_timestamp()-$1::int*interval '1 day' AND text_body IS NOT NULL`, [settings.retentionDays],
      );
      return readLiveSnapshot(tx, targetId, settings.retentionDays);
    });
    if (initial.kind !== "committed") throw new BudgetFailure(initial.kind);
    const roots = initial.value.metadata.revisitRoots.map(([, value]) => value as RevisitRootRow);
    originalDueRootCount = orderDueRoots(roots, now()).length;
    budget = new SyncBudget({
      config, token, startedAt, startedMonotonicMs: monotonic, dueRootCount: originalDueRootCount,
      hasAnalysisBacklog: analysisRows(initial.value, targetId, config.analyzerVersion).length > 0,
      verifiedHostDeadline: hostDeadline, signal, verifyLease: (owner, deadline) => lease.checkLease(owner, deadline),
    });
    await persist(workDeadline);
    let relationSnapshot = initial.value;
    const adapter = createLiveXAdapter({
      bearerToken: environment.X_BEARER_TOKEN!,
      requestCapMs: Math.max(...Object.values(config.t11.requestCapMs)),
      rootRelations: (_id, root) => relationSnapshot.links.find(link => link.targetId === targetId && link.postExternalId === root)?.relations ?? [],
      frozenTargets: initial.value.targets.flatMap(target => target.externalId ? [{ handle: target.handle, externalId: target.externalId }] : []),
      async authorize(request, context) {
        const requestOperation = operation(request, settings);
        if (!settings.http.endpoints.includes(requestOperation.endpoint) ||
            !settings.http.requestTypes.includes(requestOperation.requestType) ||
            !requestOperation.fields.every(field => settings.http.fields.includes(field))) return false;
        const allowed = await lease.withLease(token, context.deadline, async tx => {
          if (context.jobId !== token.jobId || context.epoch !== token.epoch || signal?.aborted) return false;
          if (await databaseIdentity(tx) !== identity) return false;
          const decision = await reserveAuthorizedHttpAttempt("live_sync", {
            ...liveContext(settings, environment, identity), http: requestOperation,
          }, settings.evidence, {
            async reserve(key, maximum) {
              maximum = Math.min(maximum, settings.http.maxRequests);
              const row = (await tx.query<{ attempts: string }>(
                `INSERT INTO http_authorization_ledger(scope_key,attempts) VALUES($1,1)
                 ON CONFLICT(scope_key) DO UPDATE SET attempts=http_authorization_ledger.attempts+1,updated_at=clock_timestamp()
                 WHERE http_authorization_ledger.attempts<$2 RETURNING attempts::text`, [key, maximum],
              )).rows[0];
              return row ? Number(row.attempts) : null;
            },
          });
          if (decision.allowed) await reserveReadCredits(tx, settings.credits, readUnits(request));
          return decision.allowed;
        });
        return allowed.kind === "committed" && allowed.value;
      },
    });
    const collector = new LiveCollector({ pool, lease, settings, config, token, budget, adapter, hostDeadline, targetId });
    const analysisOptions = { store: new PostgresAnalysisStore(lease), budget, token, targetId };
    const analysis = await runInitialAnalysis(analysisOptions);
    counts.analysesPersisted += analysis.persisted; counts.analysisAttempts += analysis.attempted;
    for (const error of analysis.errors) if (error.code !== "analysis_backlog") report(error.code);
    if (!analysis.collectionReady) throw new BudgetFailure("deadline_exceeded");
    const target = relationSnapshot.targets[0];
    if (!target) throw new Error("invalid_input");
    if (!target.externalId) {
      for (let retry = 0; retry < 2; retry++) {
        const permit = await budget.reserveRequest(token, "discovery", "resolveTarget", now(), hostDeadline);
        if (permit.kind !== "permitted") throw new Error(permit.kind);
        const response = await budget.runRequest(permit.permit, context => {
          counts.httpAttempts++;
          return adapter.resolveTarget(target.handle, context);
        });
        if (!response.ok) {
          if (retry === 0 && response.error.code === "transient_upstream") continue;
          throw new Error(response.error.code);
        }
        const freeze = await lease.withLease(token, budget.assertCanCommit(permit.permit), async tx => {
          const row = (await tx.query<{ external_user_id: string | null }>("SELECT external_user_id FROM watch_targets WHERE id=$1 FOR UPDATE", [targetId])).rows[0];
          if (!row || (row.external_user_id !== null && row.external_user_id !== response.value.externalId)) throw new Error("identity_conflict");
          await tx.query("UPDATE watch_targets SET external_user_id=$2 WHERE id=$1", [targetId, response.value.externalId]);
          budget!.assertResponseActive(permit.permit);
        });
        if (freeze.kind !== "committed") throw new BudgetFailure(freeze.kind);
        break;
      }
    }
    const collect = async (stream: StreamKey, lane: "discovery" | "revisit") => {
      relationSnapshot = await collector.snapshot();
      const outcome = await collector.collect(stream, lane);
      counts.httpAttempts += outcome.attempts;
      const complete = outcome.reason === null && outcome.checkpoint?.status === "complete";
      runs[stream] = { completed: complete, reason: outcome.reason, attempts: outcome.attempts, at: now() };
      if (outcome.reason) report(outcome.reason, stream, undefined, outcome.detail);
      for (const warning of outcome.warnings ?? []) report("partial_response", stream, undefined, warning);
      await persist((await budget!.snapshot(token))[lane].deadline);
      return complete;
    };
    const revisits = new PostgresRevisitStore(lease);
    const canAttempt = async (lane: "discovery" | "revisit") => {
      const phase = (await budget!.snapshot(token))[lane];
      return !lost && !budget!.isCancelled() && phase.remainingHttpAttempts > 0 &&
        Date.parse(phase.deadline) - Date.now() > config.t11.commitGuardMs;
    };
    const visit = async (root: string, lane: "discovery" | "revisit") => {
      if (!await canAttempt(lane)) return false;
      const deadline = (await budget!.snapshot(token))[lane].deadline;
      const admission = await revisits.attempt(token, deadline, { targetId, rootExternalId: root }, () => budget!.assertLaneActive(lane));
      if (admission.kind !== "committed") throw new BudgetFailure(admission.kind);
      if (!admission.value) return false;
      (lane === "discovery" ? newRootIds : revisitRootIds).push(root);
      await persist(deadline);
      const before = await collector.snapshot();
      const signatures = new Set(before.scopes.filter(scope => scope.rootExternalId === root)
        .map(scope => JSON.stringify([scope.fromExternalId, scope.toExternalId, scope.type, scope.attribution])));
      const replies = await collect(`replies:${root}`, lane);
      const quotes = await collect(`quotes:${root}`, lane);
      let complete = replies && quotes;
      if (lane === "revisit") {
        const result = await collector.ancestors(root);
        counts.httpAttempts += result.attempts;
        if (result.reason) { complete = false; report(result.reason, undefined, root); }
      }
      const after = await collector.snapshot();
      const newContent = after.scopes.filter(scope => scope.rootExternalId === root)
        .some(scope => !signatures.has(JSON.stringify([scope.fromExternalId, scope.toExternalId, scope.type, scope.attribution])));
      const deferred = after.metadata.ancestorLookups.some(([, value]) => {
        const lookup = value as AncestorLookupRow;
        return lookup.rootExternalId === root && lookup.state === "open";
      });
      const settled = await revisits.settle(token, deadline, admission.value,
        complete && !deferred ? newContent ? "engagement" : "empty" : "incomplete", () => budget!.assertLaneActive(lane));
      if (settled.kind !== "committed") throw new BudgetFailure(settled.kind);
      return complete;
    };
    const authored = await collect("authored_timeline", "discovery");
    const mentions = await collect("mentions", "discovery");
    let discoveryComplete = authored && mentions;
    const priorRoots = new Map(roots.map(root => [root.rootExternalId, root]));
    const afterDiscovery = await collector.snapshot();
    const discovered = orderDueRoots(afterDiscovery.metadata.revisitRoots.map(([, value]) => value as RevisitRootRow), now())
      .filter(root => !priorRoots.has(root.rootExternalId) || priorRoots.get(root.rootExternalId)?.expiresAt !== root.expiresAt);
    for (const root of discovered.slice(0, config.maxNewRoots)) {
      if (!await canAttempt("discovery")) { report("no_time"); discoveryComplete = false; break; }
      if (!await visit(root.rootExternalId, "discovery")) discoveryComplete = false;
    }
    if (discoveryComplete) budget.finishDiscovery(); else budget.abandonDiscovery();
    if (originalDueRootCount > 0) {
      const selected = await revisits.select(token, (await budget.snapshot(token)).revisit.deadline, targetId, config.maxRevisitRoots, newRootIds);
      if (selected.kind !== "committed") throw new BudgetFailure(selected.kind);
      for (const root of selected.value) {
        if (!await canAttempt("revisit")) { report("no_time"); break; }
        await visit(root.rootExternalId, "revisit");
      }
    }
    budget.finishCollection();
    const tail = await runTailAnalysis(analysisOptions);
    counts.analysesPersisted += tail.persisted; counts.analysisAttempts += tail.attempted;
    for (const error of tail.errors) report(error.code);
  } catch (error) {
    if (!(error instanceof Error) || safeCode(error.message) === "unexpected_internal") {
      console.error(JSON.stringify({ code: "unexpected_internal", surface: "live_sync", jobId: token.jobId }));
    }
    report(error instanceof Error ? error.message : "unexpected_internal");
  }
  if (lost) return { kind: lost, jobId: token.jobId };
  if (signal?.aborted) report("request_cancelled");
  if (Date.now() < Date.parse(workDeadline) && !budget?.isCancelled()) {
    try { await persist(workDeadline); } catch (error) { report(error instanceof Error ? error.message : "transaction_failed"); }
  }
  if (lost) return { kind: lost, jobId: token.jobId };
  // Reads and finalization must still fit the reserved finish interval.
  const snapshot = await inTransaction(pool, tx => readLiveSnapshot(tx, targetId, settings.retentionDays), liveLimits(settings));
  const saved = snapshot.metadata.jobs.find(([id]) => id === token.jobId)?.[1] as DemoJobRecord | undefined;
  if (!saved) throw new LiveConfigurationError("database_unavailable");
  let coverage = demoCoverage(snapshot, targetId, config, now(), { ...saved, orchestration: orchestration() }, runs, errors);
  if (coverage.analysisBacklogCount) report("analysis_backlog");
  const successes = Object.values(runs).filter(run => run?.completed).length;
  const status = errors.some(error => ["identity_conflict", "identity_anomaly"].includes(error.code)) || successes === 0 ? "failed"
    : errors.length || coverage.analysisBacklogCount || Object.values(runs).some(run => !run?.completed) ? "partial" : "succeeded";
  coverage = { ...coverage, jobStatus: status, errors: [...errors] };
  const finished = await lease.finishJob(token, status, coverage, { counts, orchestration: orchestration() });
  if (finished.kind !== "committed") return { kind: finished.kind, jobId: token.jobId };
  return { kind: "finished", job: { ...saved, status, finishedAt: now(), counts, errors, coverage, orchestration: orchestration() } };
}
