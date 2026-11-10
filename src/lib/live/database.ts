import "server-only";
import { createRequire } from "node:module";
import { inTransaction, type SqlClient, type SqlPool } from "../db/repositories";
import { metadataKey, type DemoAnalysisRow, type DemoStoreSnapshot } from "../store";
import { emptyMetadata, snapshotMetadata } from "../store/metadata";
import type { EdgeTargetScope, StreamCheckpoint } from "../contracts";
import type { DemoJobRecord } from "../sync/job";
import type { AncestorLookupRow, RevisitRootRow } from "../collection/page-commit";
import type { LiveSettings } from "./config";
import { LiveConfigurationError } from "./config";

type ManagedPool = SqlPool & { end(): Promise<void>; on(event: "error", listener: () => void): void };
const { Pool }: { Pool: new (options: {
  connectionString: string; max: number; connectionTimeoutMillis: number; idleTimeoutMillis: number;
}) => ManagedPool } = createRequire(`${process.cwd()}/package.json`)("pg");

export function createLivePool(connectionString: string): ManagedPool {
  const pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 });
  pool.on("error", () => console.error(JSON.stringify({ code: "database_unavailable" })));
  return pool;
}

export const liveLimits = (settings: LiveSettings) => ({
  lockTimeoutMs: settings.transactionTimeoutMs,
  statementTimeoutMs: settings.transactionTimeoutMs,
  idleInTransactionTimeoutMs: settings.transactionTimeoutMs,
  transactionTimeoutMs: settings.transactionTimeoutMs,
});
export async function databaseIdentity(client: Pick<SqlClient, "query">): Promise<string> {
  const row = (await client.query<{ identity: string }>(
    "SELECT current_database() || ':' || id::text AS identity FROM deployment_identity WHERE singleton",
  )).rows[0];
  if (!row) throw new LiveConfigurationError("database_unavailable");
  return row.identity;
}

export async function readLiveSnapshot(client: Pick<SqlClient, "query">, targetId: string, retentionDays: number): Promise<DemoStoreSnapshot> {
  const targets = (await client.query<DemoStoreSnapshot["targets"][number]>(
    `SELECT id,external_user_id AS "externalId",handle FROM watch_targets WHERE id=$1 AND enabled`, [targetId],
  )).rows;
  type Stored = DemoStoreSnapshot["storedPosts"][number];
  const postRows = (await client.query<Stored>(
    `SELECT p.id, CASE WHEN p.collected_at > clock_timestamp()-$2::int*interval '1 day' THEN p.text_hash ELSE NULL END AS "textHash",
     jsonb_build_object('externalId',p.external_id,'authorExternalId',p.author_external_id,
       'authorHandle',p.author_handle,'authorName',p.author_name,
       'text',CASE WHEN p.collected_at > clock_timestamp()-$2::int*interval '1 day' THEN p.text_body ELSE NULL END,
       'lang',p.lang,'url',p.url,'postedAt',p.posted_at,'conversationId',p.conversation_id,
       'availability',CASE WHEN p.collected_at <= clock_timestamp()-$2::int*interval '1 day' AND p.availability='available' THEN 'unknown' ELSE p.availability END,
       'references',p.post_references,
       'metrics',jsonb_build_object('likeCount',p.like_count,'repostCount',p.repost_count,'replyCount',p.reply_count,'quoteCount',p.quote_count)) AS value
     FROM posts p WHERE p.platform='x' AND (
       EXISTS(SELECT 1 FROM post_target_links l WHERE l.post_id=p.id AND l.watch_target_id=$1)
       OR EXISTS(SELECT 1 FROM post_edges e JOIN edge_target_scopes s ON s.edge_id=e.id
         WHERE (e.from_external_id=p.external_id OR e.to_external_id=p.external_id) AND s.watch_target_id=$1)
       OR EXISTS(SELECT 1 FROM ancestor_lookups l WHERE l.missing_external_id=p.external_id AND l.watch_target_id=$1)
     ) ORDER BY p.id LIMIT 10001`, [targetId, retentionDays],
  )).rows;
  const storedPosts = postRows.map(row => ({
    ...row, value: { ...row.value, postedAt: row.value.postedAt === null ? null : new Date(row.value.postedAt).toISOString() },
  }));
  // Fail explicitly instead of presenting a silently truncated "complete" snapshot.
  if (storedPosts.length > 10000) throw new LiveConfigurationError("database_unavailable");
  const links = (await client.query<DemoStoreSnapshot["links"][number]>(
    `SELECT p.external_id AS "postExternalId",l.watch_target_id AS "targetId",l.relations
     FROM post_target_links l JOIN posts p ON p.id=l.post_id WHERE l.watch_target_id=$1`, [targetId],
  )).rows;
  const scopes = (await client.query<EdgeTargetScope>(
    `SELECT e.from_external_id AS "fromExternalId",e.to_external_id AS "toExternalId",e.edge_type AS type,
       s.watch_target_id AS "targetId",s.root_external_id AS "rootExternalId",s.attribution,s.depth
     FROM edge_target_scopes s JOIN post_edges e ON e.id=s.edge_id WHERE s.watch_target_id=$1`, [targetId],
  )).rows;
  const analyses = (await client.query<DemoAnalysisRow>(
    `SELECT p.external_id AS "postExternalId",a.text_hash AS "textHash",a.analyzer_version AS "analyzerVersion",
       a.sentiment,a.score,a.themes,a.language,a.validity FROM analyses a JOIN posts p ON p.id=a.post_id
     WHERE p.id=ANY($1::uuid[]) AND p.collected_at > clock_timestamp()-$2::int*interval '1 day'`,
    [storedPosts.map(p => p.id), retentionDays],
  )).rows;
  const checkpointRows = (await client.query<{ stream: string; checkpoint: StreamCheckpoint }>(
    `SELECT stream_key AS stream,jsonb_build_object('cursorKind',cursor_kind,
       'completedThrough',completed_through,'openWindow',open_window,'status',stream_status,
       'reason',reason,'updatedAt',updated_at) AS checkpoint FROM sync_checkpoints WHERE watch_target_id=$1`, [targetId],
  )).rows;
  const roots = (await client.query<{ value: RevisitRootRow }>(
    `SELECT jsonb_build_object('targetId',watch_target_id,'rootExternalId',root_external_id,'status',status,
       'enrolledAt',enrolled_at,'expiresAt',expires_at,'dueAt',due_at,'emptyStreak',empty_streak,
       'lastVisitAt',last_visit_at,'lastEngagementAt',last_engagement_at,'lastAttemptAt',last_attempt_at,
       'lastAttemptSequence',last_attempt_seq::text,'gapWarning',gap_warning) AS value
     FROM revisit_roots WHERE watch_target_id=$1`, [targetId],
  )).rows.map(row => row.value);
  const lookups = (await client.query<{ value: AncestorLookupRow }>(
    `SELECT jsonb_build_object('targetId',watch_target_id,'rootExternalId',root_external_id,
       'missingExternalId',missing_external_id,'state',state,'createdAt',created_at,'lastAttemptAt',last_attempt_at,
       'attemptCount',attempt_count,'lastErrorCode',last_error_code) AS value FROM ancestor_lookups WHERE watch_target_id=$1`, [targetId],
  )).rows.map(row => row.value);
  const jobs = (await client.query<{ value: DemoJobRecord }>(
    `SELECT jsonb_build_object('id',id,'mode',mode,'status',status,'startedAt',started_at,
       'finishedAt',finished_at,'config',config_snapshot,'counts',counts,'errors',sanitized_errors,
       'coverage',coverage,'orchestration',orchestration,'collectionStreams',collection_streams) AS value
     FROM sync_jobs WHERE mode='live' AND orchestration->>'targetId'=$1 ORDER BY started_at DESC LIMIT 20`, [targetId],
  )).rows.map(row => row.value).reverse();
  const metadata = emptyMetadata();
  for (const root of roots) metadata.revisitRoots.set(metadataKey(targetId, root.rootExternalId), root);
  for (const lookup of lookups) metadata.ancestorLookups.set(metadataKey(targetId, lookup.rootExternalId, lookup.missingExternalId), lookup);
  for (const job of jobs) metadata.jobs.set(job.id, job);
  return {
    targets, storedPosts, posts: storedPosts.map(row => row.value), links, scopes, analyses,
    checkpoints: checkpointRows.map(row => [metadataKey(targetId, row.stream), row.checkpoint] as const),
    edges: [], metadata: snapshotMetadata(metadata),
  };
}

/** Consistent target snapshot across the existing shared query and coverage implementations. */
export function liveRead<T>(pool: SqlPool, settings: LiveSettings, operation: (client: SqlClient) => Promise<T>) {
  return inTransaction(pool, async client => {
    if (await databaseIdentity(client) !== settings.scope.databaseIdentity) throw new LiveConfigurationError("database_unavailable");
    return operation(client);
  }, liveLimits(settings), { readOnlySnapshot: true });
}

export async function initializeLiveTarget(pool: SqlPool, settings: LiveSettings) {
  await inTransaction(pool, async client => {
    if (await databaseIdentity(client) !== settings.scope.databaseIdentity) throw new LiveConfigurationError("database_unavailable");
    const existing = (await client.query<{ id: string; handle: string }>(
      "SELECT id,handle FROM watch_targets WHERE id=$1 OR (platform='x' AND lower(handle)='satyanadella')", [settings.scope.targetId],
    )).rows;
    if (existing.some(row => row.id !== settings.scope.targetId || row.handle.toLowerCase() !== "satyanadella")) {
      throw new LiveConfigurationError("invalid_config");
    }
    await client.query(
      `INSERT INTO watch_targets(id,platform,handle,display_name,enabled)
       VALUES($1,'x','satyanadella','Satya Nadella',true) ON CONFLICT(id) DO NOTHING`, [settings.scope.targetId],
    );
  }, liveLimits(settings));
}
