import "server-only";
import { randomUUID } from "node:crypto";
import { inTransaction, type SqlClient, type SqlPool } from "../db/repositories";
import type { LiveSettings } from "./config";
import { liveLimits } from "./database";

export async function collectionLock(client: Pick<SqlClient, "query">) {
  return (await client.query<{ owner_id: string | null; kind: string | null; expires_at: Date | null; active: boolean }>(
    `SELECT *,expires_at>clock_timestamp() AS active FROM collection_job_lock WHERE singleton FOR UPDATE`,
  )).rows[0];
}

export async function acquireIncrementalLock(pool: SqlPool, settings: LiveSettings) {
  return inTransaction(pool, async client => {
    const lock = await collectionLock(client);
    const cold = (await client.query<{ id: string }>("SELECT id FROM cold_start_jobs WHERE status='running' LIMIT 1")).rows[0];
    if (cold) return { kind: "rejected" as const, code: "active_lease" as const };
    const active = (await client.query<{ jobId: string; expiresAt: Date; targetId: string | null }>(
      `SELECT l.owner_job_id AS "jobId",l.expires_at AS "expiresAt",j.orchestration->>'targetId' AS "targetId"
       FROM sync_lease l JOIN sync_jobs j ON j.id=l.owner_job_id
       WHERE l.singleton AND l.expires_at>clock_timestamp()`,
    )).rows[0];
    if (active) {
      return active.targetId === settings.scope.targetId
        ? { kind: "busy" as const, jobId: active.jobId, expiresAt: active.expiresAt.toISOString() }
        : { kind: "rejected" as const, code: "active_lease" as const };
    }
    if (lock.owner_id && lock.active) return { kind: "rejected" as const, code: "active_lease" as const };
    const id = randomUUID();
    await client.query(`UPDATE collection_job_lock SET owner_id=$1,kind='incremental',
      expires_at=clock_timestamp()+$2::int*interval '1 millisecond' WHERE singleton`,
    [id, settings.config.maxRuntimeMs + settings.config.leaseGraceMs]);
    return { kind: "acquired" as const, id };
  }, liveLimits(settings));
}

export function releaseCollectionLock(pool: SqlPool, settings: LiveSettings, id: string) {
  return inTransaction(pool, client => client.query(
    "UPDATE collection_job_lock SET owner_id=NULL,kind=NULL,expires_at=NULL WHERE singleton AND owner_id=$1", [id],
  ), liveLimits(settings));
}
