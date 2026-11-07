import { randomUUID } from "node:crypto";
import type { EffectiveAnalysisDto, ErrorCode, FencedWriteResult, LeaseToken, NormalizedPost } from "../contracts";
import { metadataKey, type DemoAnalysisRow, type DemoStoreSnapshot } from "../store";
import { validateAnalysisRow } from "../store/metadata";
import { DemoLeaseStore, PostgresLeaseStore, type PostgresLeaseTransaction, type SyncJobRecord } from "../sync/lease";
import {
  analysisRows, compareCursor, describeBacklog, validCursor, RECENT_ANALYSIS_ERRORS,
  type AnalysisAttempt, type AnalysisBacklog, type AnalysisCursor, type ScheduledAnalysis,
} from "./analysis-state";

export type AnalysisGuard = () => void;
export interface AnalysisSelection {
  readonly candidate: ScheduledAnalysis | null;
  readonly backlog: AnalysisBacklog;
  readonly cursorRecovered: boolean;
}
export interface AnalysisSettlement {
  readonly outcome: "persisted" | "failed" | "stale" | "already_settled";
  readonly backlog: AnalysisBacklog;
}

interface Session {
  now(): Promise<string>;
  job(): Promise<Pick<SyncJobRecord, "id" | "config">>;
  snapshot(targetId: string): Promise<DemoStoreSnapshot>;
  cursor(targetId: string): Promise<unknown>;
  setCursor(targetId: string, cursor: AnalysisCursor | null): Promise<void>;
  recentErrors(targetId: string, version: string): Promise<readonly AnalysisAttempt[]>;
  attempt(id: string): Promise<AnalysisAttempt | undefined>;
  insertAttempt(attempt: AnalysisAttempt): Promise<void>;
  settleAttempt(id: string, error: ErrorCode | null): Promise<void>;
  saveAnalysis(postId: string, row: DemoAnalysisRow): Promise<void>;
  recoverCursor(now: string): Promise<void>;
}

export abstract class AnalysisStore {
  protected abstract fenced<T>(
    token: LeaseToken, deadline: string, operation: (session: Session) => Promise<T>,
  ): Promise<FencedWriteResult<T>>;

  private async context(session: Session, targetId: string) {
    const job = await session.job();
    const snapshot = await session.snapshot(targetId);
    const rows = analysisRows(snapshot, targetId, job.config.analyzerVersion);
    const backlog = describeBacklog(rows,
      await session.recentErrors(targetId, job.config.analyzerVersion), await session.now());
    return { job, snapshot, rows, backlog };
  }

  inspect(token: LeaseToken, deadline: string, targetId: string): Promise<FencedWriteResult<AnalysisBacklog>> {
    return this.fenced(token, deadline, async (session) => (await this.context(session, targetId)).backlog);
  }

  advance(
    token: LeaseToken, deadline: string, targetId: string, guard: AnalysisGuard = () => {},
  ): Promise<FencedWriteResult<AnalysisSelection>> {
    return this.fenced(token, deadline, async (session) => {
      guard();
      const { job, rows, backlog } = await this.context(session, targetId);
      const cursor = await session.cursor(targetId);
      const recovered = cursor !== undefined && !validCursor(cursor);
      const ordered = [...rows].sort(compareCursor);
      const selected = validCursor(cursor)
        ? ordered.find((row) => compareCursor(row, cursor) > 0) ?? ordered[0]
        : recovered ? ordered[0] : [...rows].sort((a, b) => a.priority - b.priority || compareCursor(a, b))[0];
      if (recovered) {
        await session.setCursor(targetId, null);
        await session.recoverCursor(await session.now());
      }
      if (!selected) {
        guard();
        return { candidate: null, backlog, cursorRecovered: recovered };
      }
      const candidate: ScheduledAnalysis = Object.freeze({
        attemptId: randomUUID(), postId: selected.saved.id,
        targetId, jobId: job.id, postedAt: selected.postedAt,
        postExternalId: selected.externalId, text: selected.saved.value.text!,
        textHash: selected.saved.textHash!, analyzerVersion: job.config.analyzerVersion,
      });
      await session.setCursor(targetId, { postedAt: candidate.postedAt, externalId: candidate.postExternalId });
      await session.insertAttempt({
        id: candidate.attemptId, postId: candidate.postId, postExternalId: candidate.postExternalId,
        inputHash: candidate.textHash, analyzerVersion: candidate.analyzerVersion,
        jobId: candidate.jobId, attemptedAt: await session.now(), errorCode: "analysis_not_run",
      });
      guard();
      return { candidate, backlog, cursorRecovered: recovered };
    });
  }

  complete(
    token: LeaseToken, deadline: string, candidate: ScheduledAnalysis, result: EffectiveAnalysisDto,
    guard: AnalysisGuard = () => {},
  ): Promise<FencedWriteResult<AnalysisSettlement>> {
    // Whitelist the DTO: never persist an injected analyzer's extra fields or exceptions.
    const row: DemoAnalysisRow = {
      postExternalId: candidate.postExternalId, textHash: candidate.textHash,
      analyzerVersion: result.analyzerVersion, sentiment: result.sentiment, score: result.score,
      themes: result.themes, language: result.language, validity: result.validity,
    };
    validateAnalysisRow(row, metadataKey(row.postExternalId, row.analyzerVersion));
    if (row.analyzerVersion !== candidate.analyzerVersion) throw new Error("invalid_analysis");
    return this.settle(token, deadline, candidate, { ...row, themes: Object.freeze([...row.themes]) }, null, guard);
  }

  fail(
    token: LeaseToken, deadline: string, candidate: ScheduledAnalysis,
    error: "invalid_analysis" | "deadline_exceeded" | "request_cancelled" | "transaction_failed",
    guard: AnalysisGuard = () => {},
  ): Promise<FencedWriteResult<AnalysisSettlement>> {
    if (!["invalid_analysis", "deadline_exceeded", "request_cancelled", "transaction_failed"].includes(error)) {
      throw new Error("invalid_analysis_error");
    }
    return this.settle(token, deadline, candidate, null, error, guard);
  }

  private settle(
    token: LeaseToken, deadline: string, candidate: ScheduledAnalysis, row: DemoAnalysisRow | null,
    error: ErrorCode | null, guard: AnalysisGuard,
  ): Promise<FencedWriteResult<AnalysisSettlement>> {
    return this.fenced(token, deadline, async (session) => {
      guard();
      const attempt = await session.attempt(candidate.attemptId);
      if (!attempt || attempt.jobId !== token.jobId || candidate.jobId !== token.jobId ||
        attempt.postId !== candidate.postId || attempt.postExternalId !== candidate.postExternalId ||
        attempt.inputHash !== candidate.textHash || attempt.analyzerVersion !== candidate.analyzerVersion) {
        throw new Error("invalid_analysis_attempt");
      }
      const { snapshot, job, rows } = await this.context(session, candidate.targetId);
      const current = snapshot.storedPosts.find((post) => post.id === candidate.postId);
      let outcome: AnalysisSettlement["outcome"] = "already_settled";
      if (attempt.errorCode === "analysis_not_run") {
        const matches = job.config.analyzerVersion === candidate.analyzerVersion &&
          current?.value.availability === "available" && current.textHash === candidate.textHash &&
          rows.some((item) => item.saved.id === candidate.postId);
        if (row && matches) {
          await session.saveAnalysis(candidate.postId, row);
          await session.settleAttempt(attempt.id, null);
          outcome = "persisted";
        } else {
          // A stale candidate is audited against its ORIGINAL input, never a new body.
          await session.settleAttempt(attempt.id, matches ? error : "invalid_analysis");
          outcome = matches ? "failed" : "stale";
        }
      }
      const backlog = (await this.context(session, candidate.targetId)).backlog;
      guard();
      return { outcome, backlog };
    });
  }
}

export class DemoAnalysisStore extends AnalysisStore {
  constructor(readonly lease: DemoLeaseStore, private readonly wallNow: () => number = Date.now) { super(); }
  protected fenced<T>(token: LeaseToken, deadline: string, operation: (session: Session) => Promise<T>) {
    return this.lease.withLease(token, deadline, async ({ repositories: tx }) => operation({
      now: async () => new Date(this.wallNow()).toISOString(),
      job: async () => tx.metadataGet<SyncJobRecord>("jobs", token.jobId)!,
      snapshot: async () => tx.snapshot(),
      cursor: async (target) => tx.metadataGet("analysisCursors", target),
      setCursor: async (target, cursor) => cursor === null
        ? tx.metadataDelete("analysisCursors", target) : tx.metadataSet("analysisCursors", target, cursor),
      recentErrors: async (target, version) => {
        const snapshot = tx.snapshot();
        const ids = new Set([
          ...snapshot.links.filter((row) => row.targetId === target).map((row) => row.postExternalId),
          ...snapshot.scopes.filter((row) => row.targetId === target).map((row) => row.fromExternalId),
        ]);
        return tx.metadataEntries<AnalysisAttempt>("analysisAttempts").map(([, row]) => row)
          .filter((row) => row.analyzerVersion === version && ids.has(row.postExternalId) && row.errorCode !== null);
      },
      attempt: async (id) => tx.metadataGet<AnalysisAttempt>("analysisAttempts", id),
      insertAttempt: async (attempt) => {
        if (tx.metadataGet("analysisAttempts", attempt.id)) throw new Error("duplicate_analysis_attempt");
        tx.metadataSet("analysisAttempts", attempt.id, attempt);
      },
      settleAttempt: async (id, errorCode) => {
        const attempt = tx.metadataGet<AnalysisAttempt>("analysisAttempts", id)!;
        tx.metadataSet("analysisAttempts", id, { ...attempt, errorCode });
      },
      saveAnalysis: async (_id, row) => tx.metadataSet("analyses", metadataKey(row.postExternalId, row.analyzerVersion), row),
      recoverCursor: async (occurredAt) => {
        const job = tx.metadataGet<SyncJobRecord>("jobs", token.jobId)!;
        tx.metadataSet("jobs", job.id, { ...job, errors: [...job.errors, { code: "cursor_recovery", occurredAt }] });
      },
    }));
  }
}

// Only working-set projection lives here; all identity/feedback semantics remain in classify().
const workingSet = `(
  EXISTS (SELECT 1 FROM post_target_links l WHERE l.post_id=p.id AND l.watch_target_id=$1)
  OR EXISTS (SELECT 1 FROM post_edges e JOIN edge_target_scopes s ON s.edge_id=e.id
    WHERE e.platform=p.platform AND e.from_external_id=p.external_id AND s.watch_target_id=$1)
)`;
type PgPost = {
  id: string; external_id: string; author_external_id: string | null; author_handle: string | null;
  author_name: string | null; text_body: string | null; text_hash: string | null; lang: string | null;
  url: string | null; posted_at: Date | null; conversation_id: string | null;
  availability: NormalizedPost["availability"];
};

async function pgSnapshot(tx: PostgresLeaseTransaction, targetId: string): Promise<DemoStoreSnapshot> {
  const targets = (await tx.query<DemoStoreSnapshot["targets"][number]>(
    `SELECT id, external_user_id AS "externalId", handle FROM watch_targets WHERE id=$1`, [targetId],
  )).rows;
  const posts = (await tx.query<PgPost>(`SELECT p.* FROM posts p WHERE ${workingSet}`, [targetId])).rows;
  const storedPosts = posts.map((row) => ({
    id: row.id, textHash: row.text_hash,
    value: {
      externalId: row.external_id, authorExternalId: row.author_external_id, authorHandle: row.author_handle,
      authorName: row.author_name, text: row.text_body, lang: row.lang, url: row.url,
      postedAt: row.posted_at?.toISOString() ?? null, conversationId: row.conversation_id,
      availability: row.availability, references: [],
      metrics: { likeCount: null, repostCount: null, replyCount: null, quoteCount: null },
    } satisfies NormalizedPost,
  }));
  const links = (await tx.query<DemoStoreSnapshot["links"][number]>(
    `SELECT p.external_id AS "postExternalId", l.watch_target_id AS "targetId", l.relations
     FROM post_target_links l JOIN posts p ON p.id=l.post_id WHERE l.watch_target_id=$1`, [targetId],
  )).rows;
  const scopes = (await tx.query<DemoStoreSnapshot["scopes"][number]>(
    `SELECT e.from_external_id AS "fromExternalId", e.to_external_id AS "toExternalId", e.edge_type AS type,
       s.watch_target_id AS "targetId", s.root_external_id AS "rootExternalId", s.attribution, s.depth
     FROM edge_target_scopes s JOIN post_edges e ON e.id=s.edge_id WHERE s.watch_target_id=$1`, [targetId],
  )).rows;
  const analyses = (await tx.query<DemoAnalysisRow>(
    `SELECT p.external_id AS "postExternalId", a.text_hash AS "textHash", a.analyzer_version AS "analyzerVersion",
       a.sentiment, a.score, a.themes, a.language, a.validity
     FROM analyses a JOIN posts p ON p.id=a.post_id WHERE ${workingSet}`, [targetId],
  )).rows;
  return {
    targets, storedPosts, posts: storedPosts.map((row) => row.value), links, scopes, analyses,
    edges: [], checkpoints: [],
    metadata: { lease: [], jobs: [], revisitRoots: [], ancestorLookups: [], analyses: [], analysisCursors: [], analysisAttempts: [] },
  };
}

const attemptColumns = `a.id, a.post_id AS "postId", p.external_id AS "postExternalId",
  a.input_hash AS "inputHash", a.analyzer_version AS "analyzerVersion", a.job_id AS "jobId",
  a.attempted_at AS "attemptedAt", a.error_code AS "errorCode"`;
type PgAttempt = Omit<AnalysisAttempt, "attemptedAt"> & { attemptedAt: Date };
const fromPgAttempt = (row: PgAttempt): AnalysisAttempt => ({ ...row, attemptedAt: row.attemptedAt.toISOString() });

export class PostgresAnalysisStore extends AnalysisStore {
  constructor(readonly lease: PostgresLeaseStore) { super(); }
  protected fenced<T>(token: LeaseToken, deadline: string, operation: (session: Session) => Promise<T>) {
    return this.lease.withLease(token, deadline, async (tx) => operation({
      now: async () => (await tx.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now.toISOString(),
      job: async () => (await tx.query<Pick<SyncJobRecord, "id" | "config">>(
        `SELECT id, config_snapshot AS config FROM sync_jobs WHERE id=$1`, [token.jobId],
      )).rows[0],
      snapshot: (target) => pgSnapshot(tx, target),
      cursor: async (target) => {
        const row = (await tx.query<{ postedAt: unknown; externalId: string | null }>(
          `SELECT last_posted_at AS "postedAt", last_external_id AS "externalId"
           FROM analysis_cursor WHERE watch_target_id=$1`, [target],
        )).rows[0];
        return row && {
          postedAt: row.postedAt === null ? null :
            row.postedAt instanceof Date && Number.isFinite(row.postedAt.getTime())
              ? row.postedAt.toISOString() : undefined,
          externalId: row.externalId,
        };
      },
      setCursor: async (target, cursor) => {
        if (cursor === null) await tx.query("DELETE FROM analysis_cursor WHERE watch_target_id=$1", [target]);
        else await tx.query(
          `INSERT INTO analysis_cursor (watch_target_id,last_posted_at,last_external_id) VALUES ($1,$2,$3)
           ON CONFLICT (watch_target_id) DO UPDATE SET last_posted_at=$2,last_external_id=$3`,
          [target, cursor.postedAt, cursor.externalId],
        );
      },
      recentErrors: async (target, version) => (await tx.query<PgAttempt>(
        `SELECT ${attemptColumns} FROM analysis_attempts a JOIN posts p ON p.id=a.post_id
         WHERE ${workingSet} AND a.analyzer_version=$2 AND a.error_code IS NOT NULL
         ORDER BY a.attempted_at DESC,a.id LIMIT $3`, [target, version, RECENT_ANALYSIS_ERRORS],
      )).rows.map(fromPgAttempt),
      attempt: async (id) => {
        const row = (await tx.query<PgAttempt>(
          `SELECT ${attemptColumns} FROM analysis_attempts a JOIN posts p ON p.id=a.post_id WHERE a.id=$1`, [id],
        )).rows[0];
        return row && fromPgAttempt(row);
      },
      insertAttempt: async (attempt) => {
        await tx.query(
          `INSERT INTO analysis_attempts (id,post_id,input_hash,analyzer_version,job_id,attempted_at,error_code)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [attempt.id, attempt.postId, attempt.inputHash, attempt.analyzerVersion, attempt.jobId,
            attempt.attemptedAt, attempt.errorCode],
        );
      },
      settleAttempt: async (id, error) => { await tx.query("UPDATE analysis_attempts SET error_code=$2 WHERE id=$1", [id, error]); },
      saveAnalysis: async (id, row) => {
        await tx.query(
          `INSERT INTO analyses (post_id,analyzer_version,text_hash,sentiment,score,themes,language,validity)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (post_id,analyzer_version)
           DO UPDATE SET text_hash=$3,sentiment=$4,score=$5,themes=$6,language=$7,validity=$8,updated_at=clock_timestamp()`,
          [id, row.analyzerVersion, row.textHash, row.sentiment, row.score, row.themes, row.language, row.validity],
        );
      },
      recoverCursor: async (occurredAt) => {
        await tx.query(`UPDATE sync_jobs SET sanitized_errors=sanitized_errors || $2::jsonb WHERE id=$1`,
          [token.jobId, JSON.stringify([{ code: "cursor_recovery", occurredAt }])]);
      },
    }));
  }
}
