import {
  createValidatedConfigSnapshot,
  type EndpointKey, type ErrorCode, type FencedWriteResult, type JobBudgetSnapshot,
  type LeaseToken, type PositiveNumber, type RequestBudget, type RequestContext,
  type RequestPermit, type RequestPermitResult, type ValidatedConfigSnapshot,
} from "../contracts";
import { instantMs, iso, systemClocks, type SyncClocks } from "./clocks";

type Lane = RequestContext["lane"];
type Deadline = { mono: number; wall: number };
type PermitState = {
  state: "reserved" | "running" | "ready" | "failed";
  end: Deadline;
  host: Deadline;
  signal?: AbortSignal;
};

export class BudgetFailure extends Error {
  constructor(readonly code: ErrorCode) { super(code); }
}

export interface SyncBudgetOptions {
  readonly config: ValidatedConfigSnapshot;
  readonly token: LeaseToken;
  readonly startedAt: string;
  /** Capture before beginJob, not after a slow begin or retry. */
  readonly startedMonotonicMs: number;
  readonly clocks?: SyncClocks;
  readonly dueRootCount: number;
  readonly hasAnalysisBacklog: boolean;
  readonly verifiedHostDeadline: string | null;
  readonly signal?: AbortSignal;
  readonly verifyLease: (token: LeaseToken, deadline: string) => Promise<FencedWriteResult<void>>;
}

export interface AnalysisPermit {
  readonly deadline: string;
  readonly deadlineMonotonicMs: number;
  readonly signal: AbortSignal;
  assertActive(): void;
  finish(succeeded: boolean): void;
}

export class SyncBudget implements RequestBudget {
  private readonly config: ValidatedConfigSnapshot;
  private readonly clocks: SyncClocks;
  private readonly work: Deadline;
  private readonly initial: Deadline;
  private readonly host: Deadline;
  private phase: "initial" | "discovery" | "revisit" | "tail" = "initial";
  private discovery: Deadline;
  private revisit: Deadline;
  private reservedRevisitTimeMs = 0;
  private allowances: Record<Lane, number> = { discovery: 0, revisit: 0 };
  private httpAttempts = 0;
  private analysisSuccesses = 0;
  private analysisActive = false;
  private readonly permits = new WeakMap<RequestPermit, PermitState>();
  private readonly cancellation = new AbortController();
  private readonly analysisSignal: AbortSignal;
  private initialAttempted = false;
  readonly initialAnalysisNotRunReason: "no_time" | null;

  constructor(private readonly options: SyncBudgetOptions) {
    this.config = createValidatedConfigSnapshot(options.config);
    this.clocks = options.clocks ?? systemClocks;
    this.analysisSignal = options.signal
      ? AbortSignal.any([options.signal, this.cancellation.signal]) : this.cancellation.signal;
    if (!Number.isSafeInteger(options.dueRootCount) || options.dueRootCount < 0 ||
      !Number.isFinite(options.startedMonotonicMs) ||
      options.startedMonotonicMs > this.clocks.monotonicNow()) {
      throw new BudgetFailure("invalid_config");
    }
    if (this.config.mode === "live" && options.verifiedHostDeadline === null) {
      throw new BudgetFailure("live_unavailable");
    }
    const start = instantMs(options.startedAt);
    const usable = this.config.maxRuntimeMs - this.config.finalizeReserveMs;
    this.host = options.verifiedHostDeadline === null
      ? { mono: Infinity, wall: Infinity }
      : this.fromWall(options.verifiedHostDeadline);
    this.work = {
      mono: Math.min(options.startedMonotonicMs + usable, this.host.mono - this.config.finalizeReserveMs),
      wall: Math.min(start + usable, this.host.wall - this.config.finalizeReserveMs),
    };
    this.initial = {
      mono: Math.min(this.work.mono, options.startedMonotonicMs + usable * this.config.initialAnalysisShare),
      wall: Math.min(this.work.wall, start + usable * this.config.initialAnalysisShare),
    };
    this.discovery = { ...this.work };
    this.revisit = { ...this.work };
    this.initialAnalysisNotRunReason = options.hasAnalysisBacklog && !this.analysisFits()
      ? "no_time" : null;
  }

  private fromWall(value: string): Deadline {
    const wall = instantMs(value);
    return { wall, mono: this.clocks.monotonicNow() + wall - this.clocks.wallNow() };
  }
  private remaining(deadline: Deadline): number {
    return Math.min(deadline.mono - this.clocks.monotonicNow(), deadline.wall - this.clocks.wallNow());
  }
  private wallDeadline(deadline: Deadline): string {
    return iso(Math.min(deadline.wall, this.clocks.wallNow() + deadline.mono - this.clocks.monotonicNow()));
  }
  isCancelled(): boolean {
    return this.cancellation.signal.aborted || this.options.signal?.aborted === true;
  }
  private requireToken(token: LeaseToken) {
    if (token.jobId !== this.options.token.jobId || token.epoch !== this.options.token.epoch) {
      throw new BudgetFailure("lease_lost");
    }
  }
  private laneDeadline(lane: Lane) { return lane === "discovery" ? this.discovery : this.revisit; }
  private analysisFits() {
    if (this.analysisSuccesses >= this.config.maxAnalyses || this.isCancelled()) return false;
    const deadline = this.phase === "initial" ? this.initial : this.work;
    return this.remaining(deadline) >= this.config.t11.perAnalysisBudgetMs + this.config.t11.commitGuardMs;
  }

  cancel(): void { this.cancellation.abort(); }

  finishInitialAnalysis(backlogRemaining: boolean): void {
    if (this.phase !== "initial" || this.analysisActive) throw new Error("invalid_budget_phase");
    if (backlogRemaining && this.options.hasAnalysisBacklog && this.analysisFits()) {
      throw new Error("initial_analysis_pending");
    }
    if (this.options.hasAnalysisBacklog && !this.initialAttempted && this.initialAnalysisNotRunReason === null &&
      this.analysisFits()) throw new Error("initial_analysis_pending");
    const remaining = Math.max(0, this.remaining(this.work));
    const http = this.config.maxHttpAttempts - this.httpAttempts;
    const discoveryTime = this.options.dueRootCount > 0 ? Math.floor(remaining / 2) : remaining;
    this.reservedRevisitTimeMs = remaining - discoveryTime;
    this.discovery = {
      mono: this.clocks.monotonicNow() + discoveryTime,
      wall: this.clocks.wallNow() + discoveryTime,
    };
    const discoveryHttp = this.options.dueRootCount > 0 ? Math.floor(http / 2) : http;
    this.allowances = { discovery: discoveryHttp, revisit: http - discoveryHttp };
    this.phase = "discovery";
  }

  /** Call only when discovery has legitimately finished, never to borrow revisit resources. */
  finishDiscovery(): void {
    if (this.phase !== "discovery") throw new Error("invalid_budget_phase");
    if (this.options.dueRootCount > 0) {
      this.allowances.revisit += this.allowances.discovery;
      this.phase = "revisit";
    } else {
      this.phase = "tail";
    }
    this.allowances.discovery = 0;
  }

  /** Stop incomplete discovery without transferring its unused time or permits. */
  abandonDiscovery(): void {
    if (this.phase !== "discovery") throw new Error("invalid_budget_phase");
    const remaining = Math.min(this.reservedRevisitTimeMs, Math.max(0, this.remaining(this.work)));
    this.revisit = {
      mono: this.clocks.monotonicNow() + remaining,
      wall: this.clocks.wallNow() + remaining,
    };
    this.allowances.discovery = 0;
    this.phase = this.options.dueRootCount > 0 ? "revisit" : "tail";
  }

  finishCollection(): void {
    if (this.phase !== "revisit" && this.phase !== "tail") throw new Error("invalid_budget_phase");
    this.phase = "tail";
    this.allowances.revisit = 0;
  }

  reserveAnalysis(): AnalysisPermit | null {
    if ((this.phase !== "initial" && this.phase !== "tail") || this.analysisActive || !this.analysisFits() ||
      (this.phase === "initial" && !this.options.hasAnalysisBacklog)) return null;
    this.analysisActive = true;
    if (this.phase === "initial") this.initialAttempted = true;
    const end = {
      mono: this.clocks.monotonicNow() + this.config.t11.perAnalysisBudgetMs,
      wall: this.clocks.wallNow() + this.config.t11.perAnalysisBudgetMs,
    };
    let active = true;
    const assertActive = () => {
      if (!active || this.isCancelled()) throw new BudgetFailure("request_cancelled");
      if (this.remaining(end) <= 0) throw new BudgetFailure("deadline_exceeded");
    };
    return Object.freeze({
      deadline: this.wallDeadline(end), deadlineMonotonicMs: end.mono,
      signal: this.analysisSignal, assertActive,
      finish: (succeeded: boolean) => {
        if (!active) throw new Error("analysis_permit_used");
        const valid = !this.isCancelled() && this.remaining(end) > 0;
        active = false;
        this.analysisActive = false;
        if (succeeded && valid) this.analysisSuccesses += 1;
        if (succeeded && !valid) throw new BudgetFailure("deadline_exceeded");
      },
    });
  }

  async snapshot(token: LeaseToken): Promise<JobBudgetSnapshot> {
    this.requireToken(token);
    return Object.freeze({
      workDeadline: this.wallDeadline(this.work),
      discovery: Object.freeze({
        lane: "discovery", deadline: this.wallDeadline(this.discovery),
        remainingHttpAttempts: this.allowances.discovery,
      }),
      revisit: Object.freeze({
        lane: "revisit", deadline: this.wallDeadline(this.revisit),
        remainingHttpAttempts: this.allowances.revisit,
      }),
      remainingAnalysisTimeMs: Math.max(0, this.phase === "initial" ? this.remaining(this.initial)
        : this.phase === "tail" ? this.remaining(this.work) : 0),
      remainingAnalysisCount: this.config.maxAnalyses - this.analysisSuccesses,
    });
  }

  async reserveRequest(
    token: LeaseToken, lane: Lane, endpoint: EndpointKey, now: string,
    verifiedHostDeadline: string | null,
  ): Promise<RequestPermitResult> {
    try { this.requireToken(token); }
    catch { return { kind: "lease_lost" }; }
    if (this.phase !== lane || this.allowances[lane] <= 0 ||
      this.httpAttempts >= this.config.maxHttpAttempts) return { kind: "exhausted" };
    if (this.isCancelled()) return { kind: "deadline_exceeded" };
    if (this.config.mode === "live" && verifiedHostDeadline === null) {
      throw new BudgetFailure("live_unavailable");
    }
    const host = verifiedHostDeadline === null ? this.host : this.fromWall(verifiedHostDeadline);
    host.mono = Math.min(host.mono, this.host.mono);
    host.wall = Math.min(host.wall, this.host.wall);
    const remaining = () => Math.min(
      this.config.t11.requestCapMs[endpoint],
      this.remaining(this.work) - this.config.t11.commitGuardMs,
      this.remaining(this.laneDeadline(lane)) - this.config.t11.commitGuardMs,
      this.remaining(host),
      this.laneDeadline(lane).wall - instantMs(now) - this.config.t11.commitGuardMs,
    );
    if (remaining() <= 0) return { kind: "deadline_exceeded" };
    const owner = await this.options.verifyLease(token, this.wallDeadline(this.laneDeadline(lane)));
    if (owner.kind !== "committed") return { kind: owner.kind };
    // Admission may wait on the DB; re-read clocks, phase and counts after that await.
    if (this.phase !== lane || this.allowances[lane] <= 0 ||
      this.httpAttempts >= this.config.maxHttpAttempts) return { kind: "exhausted" };
    const timeoutMs = remaining();
    if (timeoutMs <= 0 || this.isCancelled()) return { kind: "deadline_exceeded" };
    const end = { mono: this.clocks.monotonicNow() + timeoutMs, wall: this.clocks.wallNow() + timeoutMs };
    this.httpAttempts += 1;
    this.allowances[lane] -= 1;
    const permit: RequestPermit = Object.freeze({
      jobId: token.jobId, epoch: token.epoch, lane, endpoint, attempt: this.httpAttempts,
      timeoutMs: timeoutMs as PositiveNumber, deadline: this.wallDeadline(end),
    });
    this.permits.set(permit, { state: "reserved", end, host });
    return { kind: "permitted", permit };
  }

  /** One total cancellable attempt; the callback must include response-body consumption/decoding. */
  async runRequest<T>(
    permit: RequestPermit,
    operation: (context: RequestContext) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const state = this.permits.get(permit);
    if (!state || state.state !== "reserved") throw new Error("request_permit_used_or_foreign");
    state.state = "running";
    state.signal = signal;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const end = {
      mono: Math.min(state.end.mono, state.host.mono),
      wall: Math.min(state.end.wall, state.host.wall, instantMs(permit.deadline)),
    };
    const sources = [signal, this.options.signal, this.cancellation.signal].filter(
      (source): source is AbortSignal => source !== undefined,
    );
    const cancel = () => controller.abort(new BudgetFailure("request_cancelled"));
    try {
      if (sources.some((source) => source.aborted)) throw new BudgetFailure("request_cancelled");
      if (this.phase !== permit.lane || this.remaining(end) <= 0) {
        throw new BudgetFailure("deadline_exceeded");
      }
      const requestDeadline = this.wallDeadline(end);
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(controller.signal.reason);
        controller.signal.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(() => controller.abort(new BudgetFailure("request_timeout")),
          Math.max(1, Math.min(2_147_483_647, this.remaining(end))));
      });
      for (const source of sources) source.addEventListener("abort", cancel, { once: true });
      const result = await Promise.race([
        Promise.resolve().then(async () => {
          if (controller.signal.aborted) throw controller.signal.reason;
          const owner = await this.options.verifyLease(this.options.token, requestDeadline);
          if (controller.signal.aborted) throw controller.signal.reason;
          if (this.remaining(end) <= 0) throw new BudgetFailure("request_timeout");
          if (owner.kind !== "committed") throw new BudgetFailure(owner.kind);
          if (this.phase !== permit.lane) throw new BudgetFailure("deadline_exceeded");
          return operation(Object.freeze({
            jobId: permit.jobId, epoch: permit.epoch, lane: permit.lane,
            deadline: requestDeadline, signal: controller.signal,
          }));
        }),
        aborted,
      ]);
      if (controller.signal.aborted) throw controller.signal.reason;
      if (this.remaining(end) <= 0) {
        controller.abort();
        throw new BudgetFailure("request_timeout");
      }
      state.state = "ready";
      return result;
    } catch (error) {
      state.state = "failed";
      controller.abort();
      throw error;
    } finally {
      clearTimeout(timer);
      if (onAbort) controller.signal.removeEventListener("abort", onAbort);
      for (const source of sources) source.removeEventListener("abort", cancel);
    }
  }

  /** Synchronous fence guard for collection writes not tied to one response permit. */
  assertLaneActive(lane: Lane): void {
    if (this.isCancelled()) throw new BudgetFailure("request_cancelled");
    if (this.phase !== lane || Math.min(this.remaining(this.laneDeadline(lane)), this.remaining(this.work)) <= 0) {
      throw new BudgetFailure("deadline_exceeded");
    }
  }

  /** Recheck admission's original two-clock cutoff while a request is running. */
  assertRequestActive(permit: RequestPermit): void {
    const state = this.permits.get(permit);
    if (!state || state.state !== "running" || this.phase !== permit.lane) throw new BudgetFailure("deadline_exceeded");
    if (this.isCancelled() || state.signal?.aborted) throw new BudgetFailure("request_cancelled");
    if (Math.min(this.remaining(state.end), this.remaining(state.host), this.remaining(this.work),
      this.remaining(this.laneDeadline(permit.lane))) <= 0) throw new BudgetFailure("deadline_exceeded");
  }

  /** Recheck cancellation/time inside the fenced callback before it returns to COMMIT. */
  assertResponseActive(permit: RequestPermit): string {
    const state = this.permits.get(permit);
    if (!state || state.state !== "ready") throw new BudgetFailure("deadline_exceeded");
    if (this.isCancelled() || state.signal?.aborted) throw new BudgetFailure("request_cancelled");
    const deadline = this.laneDeadline(permit.lane);
    if (this.phase !== permit.lane || Math.min(this.remaining(deadline), this.remaining(this.work),
      this.remaining(state.host)) <= 0) {
      throw new BudgetFailure("deadline_exceeded");
    }
    return this.wallDeadline({
      mono: Math.min(deadline.mono, this.work.mono, state.host.mono),
      wall: Math.min(deadline.wall, this.work.wall, state.host.wall),
    });
  }

  /** Admission reserves commit time; use assertResponseActive after the writes, not another guard. */
  assertCanCommit(permit: RequestPermit): string {
    const deadline = this.assertResponseActive(permit);
    const state = this.permits.get(permit)!;
    if (Math.min(this.remaining(this.laneDeadline(permit.lane)), this.remaining(this.work),
      this.remaining(state.host)) < this.config.t11.commitGuardMs) {
      throw new BudgetFailure("deadline_exceeded");
    }
    return deadline;
  }
}
