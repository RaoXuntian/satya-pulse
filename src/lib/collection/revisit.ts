import type { LeaseToken } from "../contracts";
import { metadataKey } from "../store";
import { validateExternalId } from "../store/validation";
import { iso, systemClocks, type SyncClocks } from "../sync/clocks";
import type {
  DemoLeaseStore, DemoLeaseTransaction, PostgresLeaseStore, PostgresLeaseTransaction, SyncJobRecord,
} from "../sync/lease";
import type { RevisitRootRow } from "./page-commit";

const HOUR = 3_600_000;
export const REVISIT_TTL_MS = 14 * 24 * HOUR;
type RootIdentity = Pick<RevisitRootRow, "targetId" | "rootExternalId">;
export type RootAttempt = RootIdentity & { readonly lastAttemptSequence: string; readonly lastAttemptAt: string };
export type VisitOutcome = "engagement" | "empty" | "incomplete";

function eligible(row: RevisitRootRow, now: string): boolean {
  return row.status === "active" && Date.parse(row.expiresAt) > Date.parse(now) &&
    Date.parse(row.dueAt) <= Date.parse(now);
}

export function orderDueRoots(rows: readonly RevisitRootRow[], now: string, excluded: readonly string[] = []) {
  const omit = new Set(excluded);
  return rows.filter((row) => eligible(row, now) && !omit.has(row.rootExternalId)).sort((a, b) => {
    const seq = BigInt(a.lastAttemptSequence) - BigInt(b.lastAttemptSequence);
    const id = BigInt(a.rootExternalId) - BigInt(b.rootExternalId);
    return seq < 0n ? -1 : seq > 0n ? 1 : id < 0n ? -1 : id > 0n ? 1 : 0;
  });
}

function selectionCap(cap: number) {
  if (!Number.isSafeInteger(cap) || cap < 0) throw new Error("invalid_input");
  return cap;
}

function newMembership(root: RootIdentity, now: string, sequence: string): RevisitRootRow {
  validateExternalId(root.rootExternalId);
  return {
    ...root, status: "active", enrolledAt: now, expiresAt: iso(Date.parse(now) + REVISIT_TTL_MS),
    dueAt: now, emptyStreak: 0, lastVisitAt: null, lastEngagementAt: null,
    lastAttemptAt: null, lastAttemptSequence: sequence, gapWarning: false,
  };
}

function completed(row: RevisitRootRow, attempt: RootAttempt, outcome: VisitOutcome, now: string) {
  if (outcome === "incomplete" || row.lastAttemptAt === null || attempt.lastAttemptAt == null || !eligible(row, now) ||
      row.lastAttemptSequence !== attempt.lastAttemptSequence || row.lastAttemptAt !== attempt.lastAttemptAt ||
      (row.lastVisitAt !== null && Date.parse(row.lastVisitAt) >= Date.parse(row.lastAttemptAt))) return null;
  const emptyStreak = outcome === "engagement" ? 0 : row.emptyStreak + 1;
  return {
    ...row, emptyStreak, lastVisitAt: now,
    lastEngagementAt: outcome === "engagement" ? now : row.lastEngagementAt,
    dueAt: iso(Date.parse(now) + (outcome === "engagement" ? 12 : Math.min(48, 12 * 2 ** Math.min(2, emptyStreak - 1))) * HOUR),
  };
}

export function expireDemoRoots(tx: DemoLeaseTransaction, now: string): number {
  let count = 0;
  for (const [key, row] of tx.repositories.metadataEntries<RevisitRootRow>("revisitRoots")) {
    if (row.status === "active" && Date.parse(row.expiresAt) <= Date.parse(now)) {
      tx.repositories.metadataSet("revisitRoots", key, { ...row, status: "expired" });
      count++;
    }
  }
  return count;
}

/** Discovery only; schedulers and lookups must not renew a membership. */
export function enrollDemoRoots(tx: DemoLeaseTransaction, roots: readonly RootIdentity[], now: string): void {
  expireDemoRoots(tx, now);
  const sequence = tx.repositories.metadataGet<{ revisitAttemptSequence: string }>("lease", "singleton")!.revisitAttemptSequence;
  for (const root of roots) {
    const key = metadataKey(root.targetId, root.rootExternalId);
    const prior = tx.repositories.metadataGet<RevisitRootRow>("revisitRoots", key);
    if (!prior?.enrolledAt || prior.status === "expired") {
      tx.repositories.metadataSet("revisitRoots", key, newMembership(root, now, sequence));
    }
  }
}

export async function expirePostgresRoots(tx: PostgresLeaseTransaction, now: string): Promise<number> {
  const result = await tx.query(
    "UPDATE revisit_roots SET status='expired' WHERE status='active' AND expires_at <= $1 RETURNING root_external_id", [now],
  );
  return result.rows.length;
}

export async function enrollPostgresRoots(tx: PostgresLeaseTransaction, roots: readonly RootIdentity[], now: string): Promise<void> {
  await expirePostgresRoots(tx, now);
  for (const root of roots) {
    validateExternalId(root.rootExternalId);
    await tx.query(
      `INSERT INTO revisit_roots
       (watch_target_id,root_external_id,enrolled_at,expires_at,due_at,status,last_attempt_seq)
       VALUES ($1,$2,$3::timestamptz,$3::timestamptz+interval '336 hours',$3,'active',
         (SELECT revisit_attempt_sequence FROM sync_lease WHERE singleton))
       ON CONFLICT (watch_target_id,root_external_id) DO UPDATE SET
         enrolled_at=EXCLUDED.enrolled_at,expires_at=EXCLUDED.expires_at,due_at=EXCLUDED.due_at,
         status='active',empty_streak=0,last_visit_at=NULL,last_engagement_at=NULL,last_attempt_at=NULL,
         gap_warning=false,last_attempt_seq=EXCLUDED.last_attempt_seq
       WHERE revisit_roots.status='expired'`,
      [root.targetId, root.rootExternalId, now],
    );
  }
}

export class DemoRevisitStore {
  constructor(readonly lease: DemoLeaseStore, private readonly clocks: SyncClocks = systemClocks) {}

  select(token: LeaseToken, deadline: string, targetId: string, cap: number, excluded: readonly string[] = []) {
    selectionCap(cap);
    return this.lease.withLease(token, deadline, async (tx) => {
      const now = iso(this.clocks.wallNow());
      expireDemoRoots(tx, now);
      return orderDueRoots(tx.repositories.metadataEntries<RevisitRootRow>("revisitRoots")
        .map(([, row]) => row).filter((row) => row.targetId === targetId), now, excluded).slice(0, cap);
    });
  }

  attempt(token: LeaseToken, deadline: string, root: RootIdentity, guard?: () => void) {
    return this.lease.withLease(token, deadline, async (tx): Promise<RootAttempt | null> => {
      guard?.();
      const now = iso(this.clocks.wallNow());
      expireDemoRoots(tx, now);
      const key = metadataKey(root.targetId, root.rootExternalId);
      const row = tx.repositories.metadataGet<RevisitRootRow>("revisitRoots", key);
      if (!row || !eligible(row, now)) return null;
      const lease = tx.repositories.metadataGet<Record<string, unknown> & { revisitAttemptSequence: string }>("lease", "singleton")!;
      const sequence = (BigInt(lease.revisitAttemptSequence) + 1n).toString();
      const attempt = { targetId: root.targetId, rootExternalId: root.rootExternalId,
        lastAttemptSequence: sequence, lastAttemptAt: now };
      tx.repositories.metadataSet("lease", "singleton", { ...lease, revisitAttemptSequence: sequence });
      tx.repositories.metadataSet("revisitRoots", key, { ...row, ...attempt });
      const job = tx.repositories.metadataGet<SyncJobRecord & {
        readonly rootAdmissions?: Readonly<Record<string, RootAttempt>>;
      }>("jobs", token.jobId)!;
      tx.repositories.metadataSet("jobs", token.jobId, {
        ...job, rootAdmissions: { ...job.rootAdmissions, [key]: attempt },
      });
      guard?.();
      return attempt;
    });
  }

  settle(token: LeaseToken, deadline: string, attempt: RootAttempt, outcome: VisitOutcome, guard?: () => void) {
    return this.lease.withLease(token, deadline, async (tx) => {
      guard?.();
      const now = iso(this.clocks.wallNow());
      expireDemoRoots(tx, now);
      const key = metadataKey(attempt.targetId, attempt.rootExternalId);
      const row = tx.repositories.metadataGet<RevisitRootRow>("revisitRoots", key);
      const next = row && completed(row, attempt, outcome, now);
      if (next) tx.repositories.metadataSet("revisitRoots", key, next);
      guard?.();
      return !!next;
    });
  }
}

const columns = `watch_target_id AS "targetId",root_external_id AS "rootExternalId",status,
  enrolled_at AS "enrolledAt",expires_at AS "expiresAt",due_at AS "dueAt",empty_streak AS "emptyStreak",
  last_visit_at AS "lastVisitAt",last_engagement_at AS "lastEngagementAt",last_attempt_at AS "lastAttemptAt",
  last_attempt_seq::text AS "lastAttemptSequence",gap_warning AS "gapWarning"`;
type PgRoot = Omit<RevisitRootRow, "enrolledAt" | "expiresAt" | "dueAt" | "lastVisitAt" | "lastEngagementAt" | "lastAttemptAt"> & {
  enrolledAt: Date; expiresAt: Date; dueAt: Date; lastVisitAt: Date | null;
  lastEngagementAt: Date | null; lastAttemptAt: Date | null;
};
const fromPg = (row: PgRoot): RevisitRootRow => ({
  ...row, enrolledAt: row.enrolledAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
  dueAt: row.dueAt.toISOString(), lastVisitAt: row.lastVisitAt?.toISOString() ?? null,
  lastEngagementAt: row.lastEngagementAt?.toISOString() ?? null, lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
});
async function databaseNow(tx: PostgresLeaseTransaction) {
  return (await tx.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now.toISOString();
}

export class PostgresRevisitStore {
  constructor(readonly lease: PostgresLeaseStore) {}

  select(token: LeaseToken, deadline: string, targetId: string, cap: number, excluded: readonly string[] = []) {
    selectionCap(cap);
    return this.lease.withLease(token, deadline, async (tx) => {
      const now = await databaseNow(tx);
      await expirePostgresRoots(tx, now);
      const result = await tx.query<PgRoot>(
        `SELECT ${columns} FROM revisit_roots WHERE watch_target_id=$1 AND status='active'
         AND expires_at>$2 AND due_at<=$2 AND NOT(root_external_id=ANY($3::text[]))
         ORDER BY last_attempt_seq,length(root_external_id),root_external_id COLLATE "C" LIMIT $4`,
        [targetId, now, excluded, cap],
      );
      return result.rows.map(fromPg);
    });
  }

  attempt(token: LeaseToken, deadline: string, root: RootIdentity, guard?: () => void) {
    return this.lease.withLease(token, deadline, async (tx): Promise<RootAttempt | null> => {
      guard?.();
      const now = await databaseNow(tx);
      await expirePostgresRoots(tx, now);
      const found = await tx.query(
        `SELECT 1 FROM revisit_roots WHERE watch_target_id=$1 AND root_external_id=$2
         AND status='active' AND expires_at>$3 AND due_at<=$3`, [root.targetId, root.rootExternalId, now],
      );
      if (!found.rows.length) return null;
      const sequence = (await tx.query<{ seq: string }>(
        "UPDATE sync_lease SET revisit_attempt_sequence=revisit_attempt_sequence+1 WHERE singleton RETURNING revisit_attempt_sequence::text AS seq",
      )).rows[0].seq;
      await tx.query(`UPDATE revisit_roots SET last_attempt_seq=$3,last_attempt_at=$4
        WHERE watch_target_id=$1 AND root_external_id=$2`, [root.targetId, root.rootExternalId, sequence, now]);
      guard?.();
      return { targetId: root.targetId, rootExternalId: root.rootExternalId,
        lastAttemptSequence: sequence, lastAttemptAt: now };
    });
  }

  settle(token: LeaseToken, deadline: string, attempt: RootAttempt, outcome: VisitOutcome, guard?: () => void) {
    return this.lease.withLease(token, deadline, async (tx) => {
      guard?.();
      const now = await databaseNow(tx);
      await expirePostgresRoots(tx, now);
      const row = (await tx.query<PgRoot>(`SELECT ${columns} FROM revisit_roots
        WHERE watch_target_id=$1 AND root_external_id=$2`, [attempt.targetId, attempt.rootExternalId])).rows[0];
      const next = row && completed(fromPg(row), attempt, outcome, now);
      if (!next) return false;
      await tx.query(`UPDATE revisit_roots SET due_at=$3,empty_streak=$4,last_visit_at=$5,last_engagement_at=$6
        WHERE watch_target_id=$1 AND root_external_id=$2`,
      [attempt.targetId, attempt.rootExternalId, next.dueAt, next.emptyStreak, next.lastVisitAt, next.lastEngagementAt]);
      guard?.();
      return true;
    });
  }
}
