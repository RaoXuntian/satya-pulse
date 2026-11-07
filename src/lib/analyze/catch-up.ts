import type { CoverageDto, LeaseToken, SanitizedError } from "../contracts";
import { SyncBudget, BudgetFailure, type AnalysisPermit } from "../sync/budget";
import { systemClocks, type SyncClocks } from "../sync/clocks";
import { analyze, AnalysisError } from "./analyzer";
import { analysisCoverage, type AnalysisBacklog } from "./analysis-state";
import { AnalysisStore } from "./catch-up-store";

export { needsAnalysis, analysisCoverage, RECENT_ANALYSIS_ERRORS } from "./analysis-state";
export type { AnalysisAttempt, AnalysisBacklog, AnalysisCursor, ScheduledAnalysis } from "./analysis-state";
export { AnalysisStore, DemoAnalysisStore, PostgresAnalysisStore } from "./catch-up-store";
export type { AnalysisSelection, AnalysisSettlement } from "./catch-up-store";

export interface CatchUpOptions {
  readonly store: AnalysisStore;
  readonly budget: SyncBudget;
  readonly token: LeaseToken;
  readonly targetId: string;
  /** Must be the SAME clock domain supplied to SyncBudget. */
  readonly clocks?: SyncClocks;
  /** Synchronous, cooperatively bounded; no Promise/race can interrupt CPU work. */
  readonly analyze?: typeof analyze;
}

export interface CatchUpOutcome {
  readonly phase: "initial" | "tail";
  readonly reason: "drained" | "budget_exhausted" | "no_time" | "lease_lost" |
    "deadline_exceeded" | "cancelled" | "storage_error";
  readonly scheduled: number;
  readonly attempted: number;
  readonly computed: number;
  readonly persisted: number;
  readonly failed: number;
  readonly stale: number;
  readonly cursorRecoveries: number;
  /** Last committed observation, never a fabricated zero when storage is unavailable. */
  readonly backlog: AnalysisBacklog | null;
  readonly coverage: Pick<CoverageDto, "analysisBacklogCount" | "oldestAnalysisBacklogAt"> | null;
  readonly errors: readonly SanitizedError[];
  /** Only true after initial phase transition; otherwise ST12 must not start HTTP. */
  readonly collectionReady: boolean;
}

function analysisError(error: unknown): "invalid_analysis" | "deadline_exceeded" | "request_cancelled" {
  if (error instanceof AnalysisError || error instanceof BudgetFailure) {
    if (error.code === "deadline_exceeded" || error.code === "request_cancelled") return error.code;
  }
  return "invalid_analysis";
}

/** Call before target resolution/discovery HTTP, even when the initial snapshot had no backlog. */
export function runInitialAnalysis(options: CatchUpOptions): Promise<CatchUpOutcome> {
  return runSlice(options, "initial");
}

/** ST12 must finishDiscovery(), finish revisits, then finishCollection() before this call. */
export function runTailAnalysis(options: CatchUpOptions): Promise<CatchUpOutcome> {
  return runSlice(options, "tail");
}

async function runSlice(options: CatchUpOptions, phase: "initial" | "tail"): Promise<CatchUpOutcome> {
  const { store, budget, token, targetId } = options;
  const clocks = options.clocks ?? systemClocks;
  const compute = options.analyze ?? analyze;
  let scheduled = 0, attempted = 0, computed = 0, persisted = 0, failed = 0, stale = 0, cursorRecoveries = 0;
  let backlog: AnalysisBacklog | null = null;
  let reason: CatchUpOutcome["reason"] = "budget_exhausted";
  const errors: SanitizedError[] = [];
  const report = (code: SanitizedError["code"]) => {
    if (!errors.some((row) => row.code === code)) errors.push({ code, occurredAt: new Date(clocks.wallNow()).toISOString() });
  };
  const checkCancellation = () => {
    if (!budget.isCancelled()) return false;
    reason = "cancelled";
    report("request_cancelled");
    return true;
  };
  while (true) {
    if (checkCancellation()) break;
    const observedWall = clocks.wallNow();
    const observedMono = clocks.monotonicNow();
    const snapshot = await budget.snapshot(token);
    if (checkCancellation()) break;
    const sliceMs = snapshot.remainingAnalysisTimeMs;
    const wallEnd = Math.min(Date.parse(snapshot.workDeadline), observedWall + sliceMs);
    const monoEnd = observedMono + sliceMs;
    const deadline = new Date(wallEnd).toISOString();
    const guard = () => {
      if (clocks.monotonicNow() >= monoEnd || clocks.wallNow() >= wallEnd) throw new BudgetFailure("deadline_exceeded");
    };
    const admission = budget.reserveAnalysis();
    if (!admission) {
      if (backlog === null) {
        try {
          const observed = await store.inspect(token, deadline, targetId);
          if (observed.kind !== "committed") {
            if (!checkCancellation()) { reason = observed.kind; report(observed.kind); }
            break;
          }
          backlog = observed.value;
          if (checkCancellation()) break;
        } catch {
          if (!checkCancellation()) { reason = "storage_error"; report("transaction_failed"); }
          break;
        }
      }
      reason = backlog.count === 0 ? "drained" :
        snapshot.remainingAnalysisCount === 0 || attempted > 0 ? "budget_exhausted" : "no_time";
      if (reason === "no_time") { report("analysis_not_run"); report("no_time"); }
      break;
    }
    // Admission probes whether a bounded unit fits. Storage is charged to the slice,
    // not to the CPU unit: acquire its real permit only AFTER cursor COMMIT.
    admission.finish(false);
    let permit: AnalysisPermit | null = null;
    let finished = false;
    try {
      const selected = await store.advance(token, deadline, targetId, () => {
        guard();
        if (admission.signal.aborted) throw new BudgetFailure("request_cancelled");
      });
      if (selected.kind !== "committed") { reason = selected.kind; report(selected.kind); break; }
      backlog = selected.value.backlog;
      if (selected.value.cursorRecovered) { cursorRecoveries++; report("cursor_recovery"); }
      const candidate = selected.value.candidate;
      if (!candidate) { reason = "drained"; break; }
      scheduled++;
      if (admission.signal.aborted) throw new BudgetFailure("request_cancelled");
      permit = budget.reserveAnalysis();
      if (!permit) {
        reason = attempted === 0 ? "no_time" : "budget_exhausted";
        if (attempted === 0) { report("analysis_not_run"); report("no_time"); }
        break;
      }
      const computePermit = permit;
      attempted++;
      let result: ReturnType<typeof analyze> | undefined;
      let failure: ReturnType<typeof analysisError> | null = null;
      try {
        permit.assertActive();
        result = compute(candidate.text, {
          now: () => { computePermit.assertActive(); return clocks.monotonicNow(); },
          deadline: permit.deadlineMonotonicMs,
        });
        permit.assertActive();
      } catch (error) { failure = analysisError(error); }
      // finish(true) charges successful COMPUTE even if the subsequent fenced write fails.
      finished = true;
      try { permit.finish(failure === null); }
      catch (error) { failure = analysisError(error); }
      if (failure === null) computed++;
      else { failed++; report(failure); }
      const commitGuard = () => {
        guard();
        if (computePermit.signal.aborted) throw new BudgetFailure("request_cancelled");
      };
      let settled;
      try {
        settled = failure === null
          ? await store.complete(token, deadline, candidate, result!, commitGuard)
          : await store.fail(token, deadline, candidate, failure, guard);
      } catch (error) {
        if (error instanceof BudgetFailure) throw error;
        // Includes malformed analyzer outputs and failed/ambiguous writes; intent remains durable.
        const code = error instanceof Error && error.message === "invalid_analysis"
          ? "invalid_analysis" : "transaction_failed";
        if (failure === null) { failed++; report(code); }
        settled = await store.fail(token, deadline, candidate, code, guard);
      }
      if (settled.kind !== "committed") { reason = settled.kind; report(settled.kind); break; }
      backlog = settled.value.backlog;
      if (settled.value.outcome === "persisted") persisted++;
      if (settled.value.outcome === "stale") stale++;
      if (permit.signal.aborted) { reason = "cancelled"; report("request_cancelled"); break; }
      if (backlog.count === 0) { reason = "drained"; break; }
    } catch (error) {
      if (error instanceof BudgetFailure) {
        reason = error.code === "request_cancelled" ? "cancelled" : "deadline_exceeded";
        report(error.code);
      } else { reason = "storage_error"; report("transaction_failed"); }
      break;
    } finally {
      if (permit && !finished) permit.finish(false);
    }
  }
  let collectionReady = false;
  if (!checkCancellation() && phase === "initial" && ["drained", "budget_exhausted", "no_time"].includes(reason)) {
    budget.finishInitialAnalysis((backlog?.count ?? 1) > 0);
    collectionReady = true;
  }
  if (backlog && backlog.count > 0) report("analysis_backlog");
  return {
    phase, reason, scheduled, attempted, computed, persisted, failed, stale, cursorRecoveries, backlog,
    coverage: backlog === null ? null : analysisCoverage(backlog), errors, collectionReady,
  };
}
