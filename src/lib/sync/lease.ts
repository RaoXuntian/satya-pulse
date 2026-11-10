import { randomUUID } from "node:crypto";
import {
  createValidatedConfigSnapshot,
  type CoverageDto, type FencedWriteResult, type JobStatus, type LeaseStartResult,
  type LeaseToken, type LeaseTransaction, type Mode, type SanitizedError,
  type ValidatedConfigSnapshot,
} from "../contracts";
import {
  inTransaction, limitTransactionTime, withPostgresRepositories,
  type PostgresTransaction, type SqlClient, type SqlPool, type TransactionLimits,
} from "../db/repositories";
import { DemoStore, type DemoTransaction } from "../store";
import { instantMs, iso, systemClocks, type SyncClocks } from "./clocks";

export interface SyncJobRecord {
  readonly id: string;
  readonly mode: Mode;
  readonly status: JobStatus;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly config: ValidatedConfigSnapshot;
  readonly counts: Readonly<Record<string, number>>;
  readonly errors: readonly SanitizedError[];
  readonly coverage: CoverageDto | null;
  readonly orchestration?: Readonly<Record<string, unknown>>;
}

interface LeaseRow {
  readonly ownerJobId: string | null;
  readonly epoch: string;
  readonly expiresAt: string | null;
  readonly revisitAttemptSequence: string;
}

export interface PostgresLeaseTransaction extends LeaseTransaction {
  readonly repositories: PostgresTransaction;
  /** Same transaction connection, scoped to this callback; never issue transaction-control SQL. */
  readonly query: SqlClient["query"];
}

export interface DemoLeaseTransaction extends LeaseTransaction {
  readonly repositories: DemoTransaction;
}

export type LeaseTransactionLimits = TransactionLimits & { readonly transactionTimeoutMs: number };

interface Session<T extends LeaseTransaction> {
  bound(deadline: number): Promise<void>;
  lease(): Promise<LeaseRow>;
  now(): Promise<number>;
  job(id: string): Promise<SyncJobRecord | undefined>;
  saveJob(job: SyncJobRecord): Promise<void>;
  saveLease(lease: LeaseRow): Promise<void>;
  invoke<R>(
    token: LeaseToken, writeDeadline: string, operation: (transaction: T) => Promise<R>,
  ): Promise<R>;
}

class FenceFailure extends Error {
  constructor(readonly kind: "lease_lost" | "deadline_exceeded") { super(kind); }
}

function deadlines(job: SyncJobRecord) {
  const start = instantMs(job.startedAt);
  return {
    work: start + job.config.maxRuntimeMs - job.config.finalizeReserveMs,
    finish: start + job.config.maxRuntimeMs,
    expiry: start + job.config.maxRuntimeMs + job.config.leaseGraceMs,
  };
}

async function assertClock<T extends LeaseTransaction>(
  session: Session<T>, lease: LeaseRow, deadline: number,
): Promise<void> {
  const now = await session.now();
  if (lease.expiresAt === null || instantMs(lease.expiresAt) <= now) {
    throw new FenceFailure("lease_lost");
  }
  if (now >= deadline) throw new FenceFailure("deadline_exceeded");
}

async function assertOwner<T extends LeaseTransaction>(
  session: Session<T>, token: LeaseToken,
): Promise<{ lease: LeaseRow; job: SyncJobRecord }> {
  const lease = await session.lease();
  const job = lease.ownerJobId === token.jobId ? await session.job(token.jobId) : undefined;
  if (lease.ownerJobId !== token.jobId || lease.epoch !== token.epoch || job?.status !== "running") {
    throw new FenceFailure("lease_lost");
  }
  await assertClock(session, lease, deadlines(job).expiry);
  return { lease, job };
}

abstract class LeaseStore<T extends LeaseTransaction> {
  protected abstract transaction<R>(
    operation: (session: Session<T>) => Promise<R>, writeDeadline?: string,
  ): Promise<R>;
  protected abstract accepts(mode: Mode): boolean;

  async beginJob(config: ValidatedConfigSnapshot, mode: Mode): Promise<LeaseStartResult> {
    config = createValidatedConfigSnapshot(config);
    if (config.mode !== mode || !this.accepts(mode)) throw new Error("invalid_store_mode");
    return this.transaction(async (session) => {
      const lease = await session.lease();
      const now = await session.now();
      if (lease.ownerJobId && lease.expiresAt && instantMs(lease.expiresAt) > now) {
        return { kind: "busy", jobId: lease.ownerJobId, expiresAt: lease.expiresAt };
      }
      if (lease.ownerJobId) {
        const old = await session.job(lease.ownerJobId);
        if (!old) throw new Error("missing_lease_job");
        await session.saveJob({
          ...old, status: "interrupted", finishedAt: iso(now),
          errors: [...old.errors, { code: "lease_expired", occurredAt: iso(now) }],
        });
      }
      const job: SyncJobRecord = {
        id: randomUUID(), mode, status: "running", startedAt: iso(now), finishedAt: null,
        config, counts: {}, errors: [], coverage: null,
      };
      await session.saveJob(job);
      const next: LeaseRow = {
        ...lease, ownerJobId: job.id, epoch: (BigInt(lease.epoch) + 1n).toString(),
        expiresAt: iso(deadlines(job).expiry),
      };
      await session.saveLease(next);
      await assertClock(session, next, deadlines(job).work);
      await session.bound(deadlines(job).work);
      return { kind: "started", token: Object.freeze({
        jobId: job.id, epoch: next.epoch, expiresAt: next.expiresAt!,
      }) };
    });
  }

  private async fenced<R>(
    operation: (session: Session<T>) => Promise<R>,
    writeDeadline?: string,
  ): Promise<FencedWriteResult<R>> {
    try { return { kind: "committed", value: await this.transaction(operation, writeDeadline) }; }
    catch (error) {
      if (error instanceof FenceFailure) return { kind: error.kind };
      if (error instanceof Error && (error.message === "transaction_timeout" ||
        ["57014", "55P03", "25P03"].includes((error as Error & { code?: string }).code ?? ""))) {
        return { kind: "deadline_exceeded" };
      }
      throw error;
    }
  }

  withLease<R>(
    token: LeaseToken,
    writeDeadline: string,
    operation: (transaction: T) => Promise<R>,
  ): Promise<FencedWriteResult<R>> {
    const requested = instantMs(writeDeadline);
    return this.fenced(async (session) => {
      const { lease, job } = await assertOwner(session, token);
      const effective = Math.min(requested, deadlines(job).work);
      await assertClock(session, lease, effective);
      await session.bound(effective);
      const result = await session.invoke(token, iso(effective), operation);
      const current = await assertOwner(session, token);
      await assertClock(session, current.lease, effective);
      return result;
    }, writeDeadline);
  }

  // Admission for HTTP only. Shared writes must still use withLease, never this detached check.
  checkLease(token: LeaseToken, writeDeadline: string): Promise<FencedWriteResult<void>> {
    return this.withLease(token, writeDeadline, async () => {});
  }

  heartbeat(token: LeaseToken): Promise<FencedWriteResult<LeaseToken>> {
    return this.fenced(async (session) => {
      const { lease, job } = await assertOwner(session, token);
      await assertClock(session, lease, deadlines(job).finish);
      await session.bound(deadlines(job).finish);
      const next = { ...lease, expiresAt: iso(deadlines(job).expiry) };
      await session.saveLease(next);
      await assertClock(session, next, deadlines(job).finish);
      return Object.freeze({ jobId: token.jobId, epoch: token.epoch, expiresAt: next.expiresAt });
    });
  }

  finishJob(
    token: LeaseToken, finalStatus: Exclude<JobStatus, "running">, coverage: CoverageDto,
  ): Promise<FencedWriteResult<void>> {
    return this.finishWithMetadata(token, finalStatus, coverage);
  }

  protected finishWithMetadata(
    token: LeaseToken, finalStatus: Exclude<JobStatus, "running">, coverage: CoverageDto,
    prepare?: (job: SyncJobRecord) => SyncJobRecord,
  ): Promise<FencedWriteResult<void>> {
    if (!["succeeded", "partial", "failed", "interrupted"].includes(finalStatus)) {
      throw new Error("invalid_job_status");
    }
    return this.fenced(async (session) => {
      const { lease, job } = await assertOwner(session, token);
      const deadline = deadlines(job).finish;
      await assertClock(session, lease, deadline);
      await session.bound(deadline);
      await session.saveJob({
        ...(prepare ? prepare(job) : job), status: finalStatus, finishedAt: iso(await session.now()), coverage,
        errors: coverage.errors ?? job.errors,
      });
      await session.saveLease({ ...lease, ownerJobId: null, expiresAt: null });
      await assertClock(session, lease, deadline);
    });
  }
}

export interface DemoFinishMetadata {
  readonly counts?: Readonly<Record<string, number>>;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

export class DemoLeaseStore extends LeaseStore<DemoLeaseTransaction> {
  private readonly clocks: SyncClocks;
  constructor(
    readonly store: DemoStore,
    private readonly options: { readonly transactionTimeoutMs: number; readonly clocks?: SyncClocks },
  ) {
    super();
    if (!Number.isInteger(options.transactionTimeoutMs) || options.transactionTimeoutMs <= 0 ||
      options.transactionTimeoutMs > 2_147_483_647) throw new Error("invalid_transaction_limits");
    this.clocks = options.clocks ?? systemClocks;
  }
  protected accepts(mode: Mode) { return mode === "demo"; }
  override finishJob(
    token: LeaseToken, finalStatus: Exclude<JobStatus, "running">, coverage: CoverageDto,
    metadata?: DemoFinishMetadata,
  ): Promise<FencedWriteResult<void>> {
    const details = structuredClone(metadata ?? {});
    const owned = new Set(["id", "mode", "status", "startedAt", "finishedAt", "config", "counts", "errors", "coverage"]);
    if (Object.keys(details.extensions ?? {}).some((key) => owned.has(key))) throw new Error("invalid_job_metadata");
    // Metadata only: finalization cannot reopen a content-write transaction.
    return this.finishWithMetadata(token, finalStatus, coverage, (job) => ({
      ...job, ...details.extensions, counts: { ...job.counts, ...details.counts },
    }));
  }
  protected transaction<R>(operation: (session: Session<DemoLeaseTransaction>) => Promise<R>, writeDeadline?: string) {
    const remaining = writeDeadline === undefined ? this.options.transactionTimeoutMs
      : Math.min(this.options.transactionTimeoutMs, instantMs(writeDeadline) - this.clocks.wallNow());
    if (remaining <= 0) throw new FenceFailure("deadline_exceeded");
    return this.store.transaction(async (repositories) => operation({
      bound: async (deadline) => {
        const remaining = deadline - this.clocks.wallNow();
        if (remaining <= 0) throw new FenceFailure("deadline_exceeded");
        repositories.limitTime(Math.min(remaining, this.options.transactionTimeoutMs));
      },
      lease: async () => repositories.metadataGet<LeaseRow>("lease", "singleton") ?? {
        ownerJobId: null, epoch: "0", expiresAt: null, revisitAttemptSequence: "0",
      },
      now: async () => this.clocks.wallNow(),
      job: async (id) => repositories.metadataGet<SyncJobRecord>("jobs", id),
      saveJob: async (job) => repositories.metadataSet("jobs", job.id, job),
      saveLease: async (lease) => repositories.metadataSet("lease", "singleton", lease),
      invoke: async (token, writeDeadline, callback) =>
        callback(Object.freeze({ token, writeDeadline, repositories })),
    }), Math.max(1, Math.floor(remaining)));
  }
}

type SqlLeaseRow = {
  owner_job_id: string | null; epoch: string; expires_at: Date | null; revisit_attempt_sequence: string;
};
type SqlJobRow = {
  id: string; mode: Mode; status: JobStatus; started_at: Date; finished_at: Date | null;
  config_snapshot: ValidatedConfigSnapshot; counts: Record<string, number>;
  sanitized_errors: SanitizedError[]; coverage: CoverageDto | null;
  orchestration?: Readonly<Record<string, unknown>>;
};

export class PostgresLeaseStore extends LeaseStore<PostgresLeaseTransaction> {
  constructor(private readonly pool: SqlPool, private readonly limits: LeaseTransactionLimits) {
    super();
    if (!limits || [limits.lockTimeoutMs, limits.statementTimeoutMs,
      limits.idleInTransactionTimeoutMs, limits.transactionTimeoutMs].some((value) =>
      !Number.isInteger(value) || value <= 0 || value > 2_147_483_647)) {
      throw new Error("invalid_transaction_limits");
    }
    this.limits = Object.freeze({ ...limits });
  }
  protected accepts(mode: Mode) { return mode === "demo" || mode === "live"; }
  override finishJob(
    token: LeaseToken, finalStatus: Exclude<JobStatus, "running">, coverage: CoverageDto,
    metadata: { counts?: Readonly<Record<string, number>>; orchestration?: Readonly<Record<string, unknown>> } = {},
  ): Promise<FencedWriteResult<void>> {
    return this.finishWithMetadata(token, finalStatus, coverage, job => ({
      ...job, counts: metadata.counts ?? job.counts,
      ...(metadata.orchestration ? { orchestration: metadata.orchestration } : {}),
    }));
  }
  protected transaction<R>(operation: (session: Session<PostgresLeaseTransaction>) => Promise<R>, writeDeadline?: string) {
    const remaining = writeDeadline === undefined ? this.limits.transactionTimeoutMs
      : Math.min(this.limits.transactionTimeoutMs, instantMs(writeDeadline) - Date.now());
    if (remaining <= 0) throw new FenceFailure("deadline_exceeded");
    const limits = Object.fromEntries(Object.entries(this.limits).map(([key, value]) =>
      [key, Math.max(1, Math.floor(Math.min(value, remaining)))],
    )) as unknown as LeaseTransactionLimits;
    return inTransaction(this.pool, async (client) => {
      // Clock is deliberately read only AFTER this singleton row lock has been acquired.
      const readLease = async () => {
        const { rows } = await client.query<SqlLeaseRow>(
          "SELECT * FROM sync_lease WHERE singleton FOR UPDATE",
        );
        const row = rows[0];
        if (!row) throw new Error("missing_lease_singleton");
        return {
          ownerJobId: row.owner_job_id, epoch: row.epoch.toString(),
          expiresAt: row.expires_at?.toISOString() ?? null,
          revisitAttemptSequence: row.revisit_attempt_sequence.toString(),
        };
      };
      await readLease();
      return operation({
        bound: async (deadline) => {
          const now = (await client.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now.getTime();
          const remaining = Math.min(deadline - now, this.limits.transactionTimeoutMs);
          if (remaining <= 0) throw new FenceFailure("deadline_exceeded");
          limitTransactionTime(client, remaining);
          await client.query(
            `SELECT set_config('lock_timeout',$1,true), set_config('statement_timeout',$2,true),
                    set_config('idle_in_transaction_session_timeout',$3,true)`,
            [this.limits.lockTimeoutMs, this.limits.statementTimeoutMs, this.limits.idleInTransactionTimeoutMs]
              .map((limit) => `${Math.max(1, Math.ceil(Math.min(limit, remaining)))}ms`),
          );
        },
        lease: readLease,
        now: async () => (await client.query<{ now: Date }>(
          "SELECT clock_timestamp() AS now",
        )).rows[0].now.getTime(),
        job: async (id) => {
          const row = (await client.query<SqlJobRow>("SELECT * FROM sync_jobs WHERE id = $1", [id])).rows[0];
          return row && {
            id: row.id, mode: row.mode, status: row.status,
            startedAt: row.started_at.toISOString(), finishedAt: row.finished_at?.toISOString() ?? null,
            config: row.config_snapshot, counts: row.counts, errors: row.sanitized_errors,
            coverage: row.coverage,
            ...(row.orchestration ? { orchestration: row.orchestration } : {}),
          };
        },
        saveJob: async (job) => {
          await client.query(
            `INSERT INTO sync_jobs
              (id, mode, status, manual_trigger, started_at, finished_at, config_snapshot,
               counts, sanitized_errors, coverage, orchestration)
             VALUES ($1,$2,$3,true,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, finished_at=EXCLUDED.finished_at,
               counts=EXCLUDED.counts, sanitized_errors=EXCLUDED.sanitized_errors, coverage=EXCLUDED.coverage,
               orchestration=COALESCE(EXCLUDED.orchestration,sync_jobs.orchestration)`,
            [job.id, job.mode, job.status, job.startedAt, job.finishedAt, JSON.stringify(job.config),
              JSON.stringify(job.counts), JSON.stringify(job.errors), JSON.stringify(job.coverage),
              job.orchestration ? JSON.stringify(job.orchestration) : null],
          );
        },
        saveLease: async (lease) => {
          await client.query(
            `UPDATE sync_lease SET owner_job_id=$1, epoch=$2, expires_at=$3,
              revisit_attempt_sequence=$4 WHERE singleton`,
            [lease.ownerJobId, lease.epoch, lease.expiresAt, lease.revisitAttemptSequence],
          );
        },
        invoke: async (token, writeDeadline, callback) => withPostgresRepositories(client,
          (repositories) => callback(Object.freeze({
            token, writeDeadline, repositories, query: client.query.bind(client),
          }))),
      });
    }, limits);
  }
}
