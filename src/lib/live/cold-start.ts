import "server-only";
import { randomUUID } from "node:crypto";
import type {
  NormalizedPage, PlatformAdapter, RequestContext, SanitizedProblem, StreamCheckpoint, StreamKey, LeaseToken,
} from "../contracts";
import { createValidatedConfigSnapshot } from "../contracts";
import { evaluateActivityGate, reserveAuthorizedHttpAttempt, type HttpOperation } from "../access";
import { inTransaction, type SqlClient, type SqlPool } from "../db/repositories";
import type { RuntimeEnvironment } from "../runtime/environment";
import { PostgresLeaseStore, type PostgresLeaseTransaction } from "../sync/lease";
import { createLiveXAdapter } from "../platforms/x/live";
import { recentSearchFloorIso } from "../platforms/x/reliability";
import type { CandidateRequest } from "../platforms/x/client";
import { buildPagePlan, commitPostgresPage, readPostgresCheckpoint, type AncestorLookupRow } from "../collection/page-commit";
import { applyPostgresLookupContinuation } from "../collection/ancestors";
import { databaseIdentity, liveLimits, readLiveSnapshot } from "./database";
import { liveContext, coldStartSettings, type LiveSettings, type ColdStartSettings } from "./config";
import { collectionLock } from "./collection-lock";
import { reserveColdStartSpend, settleColdStartSpend, AUTHOR_MICROUSD } from "./cold-start-budget";

export type ColdStartStreamStatus = "pending" | "in_progress" | "exhausted" | "outside_7d_window" | "truncated_by_limit" | "stopped";
export interface ColdStartStream {
  key: string;
  rootExternalId: string | null;
  conversationId: string | null;
  status: ColdStartStreamStatus;
  nextToken: string | null;
  pages: number;
  resultCount: number;
  storedCount: number;
  lastResultCount: number;
  stopReason: string | null;
  partialErrors: readonly SanitizedProblem[];
  authorErrors?: readonly { externalId: string; problem: SanitizedProblem }[];
  tokenResets: number;
}
export interface ColdStartLedgerDay {
  day: string;
  posts: number;
  authors: number;
  chargedUsd: number;
  reservedUsd: number;
}
export interface ColdStartJob {
  id: string;
  targetId: string;
  windowDays: 3 | 5 | 7;
  windowStart: string;
  windowEnd: string;
  status: "running" | "paused" | "completed" | "incomplete";
  stopReason: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  httpAttempts: number;
  streams: readonly ColdStartStream[];
  spendUsd: number;
  reservedUsd: number;
  budgetUsd: number;
  remainingUsd: number;
  config: ColdStartSettings;
  batchActive: boolean;
  batchLeaseExpiresAt: string | null;
  resumable: boolean;
  storedPosts: number;
  ledger: readonly ColdStartLedgerDay[];
}
export type ColdStartResult =
  | { kind: "ready"; job: ColdStartJob }
  | { kind: "busy"; jobId: string; expiresAt: string }
  | { kind: "rejected"; code: string };
const terminal = (status: string) => ["exhausted", "outside_7d_window", "truncated_by_limit"].includes(status);
const usableAuthorHandle = (handle: string | null) => handle !== null && /^[A-Za-z0-9_]{1,15}$/.test(handle);
const iso = () => new Date().toISOString();
const uuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
const progress = (job: ColdStartJob) => JSON.stringify([job.httpAttempts, job.streams.map(stream => [
  stream.key, stream.status, stream.nextToken, stream.pages, stream.resultCount, stream.storedCount,
  stream.partialErrors, stream.authorErrors, stream.tokenResets,
])]);

async function activeBatch(client: Pick<SqlClient, "query">) {
  return (await client.query<{ jobId: string; expiresAt: Date }>(
    `SELECT owner_job_id AS "jobId",expires_at AS "expiresAt" FROM sync_lease
     WHERE singleton AND owner_job_id IS NOT NULL AND expires_at>clock_timestamp()`,
  )).rows[0];
}

export function coldStartWindow(windowDays: number, nowMs = Date.now()) {
  if (![3, 5, 7].includes(windowDays) || !Number.isFinite(nowMs)) throw new Error("invalid_input");
  return {
    windowStart: windowDays === 7 ? recentSearchFloorIso(nowMs) : new Date(nowMs - windowDays * 86400_000).toISOString(),
    windowEnd: new Date(nowMs).toISOString(),
  };
}

async function readJob(client: Pick<SqlClient, "query">, settings: LiveSettings, id?: string): Promise<ColdStartJob | null> {
  const job = (await client.query<Omit<ColdStartJob, "streams" | "spendUsd" | "reservedUsd" | "budgetUsd" | "remainingUsd" |
    "batchActive" | "batchLeaseExpiresAt" | "resumable" | "storedPosts" | "ledger">>(
    `SELECT id,watch_target_id AS "targetId",window_days AS "windowDays",window_start AS "windowStart",
     window_end AS "windowEnd",status,stop_reason AS "stopReason",created_at AS "createdAt",
     updated_at AS "updatedAt",completed_at AS "completedAt",http_attempts AS "httpAttempts",config_snapshot AS config
     FROM cold_start_jobs WHERE watch_target_id=$1 ${id ? "AND id=$2" : ""} ORDER BY created_at DESC LIMIT 1`,
    id ? [settings.scope.targetId, id] : [settings.scope.targetId],
  )).rows[0];
  if (!job) return null;
  const streams = (await client.query<ColdStartStream>(
    `SELECT stream_key AS key,root_external_id AS "rootExternalId",conversation_id AS "conversationId",
     status,next_token AS "nextToken",pages,result_count AS "resultCount",stored_count AS "storedCount",
     last_result_count AS "lastResultCount",stop_reason AS "stopReason",partial_errors AS "partialErrors",
     token_resets AS "tokenResets"
     FROM cold_start_streams WHERE job_id=$1 ORDER BY priority,root_external_id::numeric NULLS FIRST,stream_key`, [job.id],
  )).rows;
  const authorErrors = (await client.query<{ externalId: string; problem: SanitizedProblem }>(
    `SELECT external_id AS "externalId",last_error AS problem FROM cold_start_author_queue
     WHERE job_id=$1 AND NOT done AND last_error IS NOT NULL ORDER BY external_id::numeric`, [job.id],
  )).rows;
  const streamsWithAuthorErrors = streams.map(stream => stream.key === "author_lookup"
    ? { ...stream, authorErrors } : stream);
  const budget = (await client.query<{ spent: string; reserved: string }>(
    "SELECT spent_microusd::text AS spent,reserved_microusd::text AS reserved FROM cold_start_budget WHERE singleton",
  )).rows[0];
  const spendUsd = Number(budget.spent) / 1_000_000, reservedUsd = Number(budget.reserved) / 1_000_000;
  const budgetUsd = coldStartSettings(settings.coldStart).budgetUsd;
  const batch = await activeBatch(client);
  const storedPosts = (await client.query<{ count: number }>(
    "SELECT count(DISTINCT external_id)::int AS count FROM cold_start_stream_posts WHERE job_id=$1", [job.id],
  )).rows[0].count;
  const ledger = (await client.query<{ day: string; posts: number; authors: number; charged: string; reserved: string }>(
    `WITH resources AS (
       SELECT usage_day,count(*) FILTER(WHERE resource_kind='post')::int AS posts,
         count(*) FILTER(WHERE resource_kind='author')::int AS authors
       FROM cold_start_resources GROUP BY usage_day
     )
     SELECT r.usage_day::text AS day,COALESCE(p.posts,0) AS posts,COALESCE(p.authors,0) AS authors,
       COALESCE(sum(r.charged_microusd),0)::text AS charged,
       COALESCE(sum(r.reserved_microusd) FILTER(WHERE NOT r.settled),0)::text AS reserved
     FROM cold_start_requests r LEFT JOIN resources p ON p.usage_day=r.usage_day
     GROUP BY r.usage_day,p.posts,p.authors ORDER BY r.usage_day DESC`,
  )).rows.map(row => ({
    day: row.day, posts: row.posts, authors: row.authors,
    chargedUsd: Number(row.charged) / 1_000_000, reservedUsd: Number(row.reserved) / 1_000_000,
  }));
  return {
    ...job, windowStart: new Date(job.windowStart).toISOString(), windowEnd: new Date(job.windowEnd).toISOString(),
    createdAt: new Date(job.createdAt).toISOString(), updatedAt: new Date(job.updatedAt).toISOString(),
    completedAt: job.completedAt ? new Date(job.completedAt).toISOString() : null,
    streams: streamsWithAuthorErrors, spendUsd, reservedUsd, budgetUsd, remainingUsd: Math.max(0, budgetUsd - spendUsd - reservedUsd),
    batchActive: job.status === "running" && Boolean(batch),
    batchLeaseExpiresAt: batch?.expiresAt.toISOString() ?? null,
    resumable: ["running", "paused"].includes(job.status) && !batch,
    storedPosts, ledger,
  };
}
export function readColdStartJob(pool: SqlPool, settings: LiveSettings, id?: string) {
  if (id !== undefined && !uuid(id)) return Promise.resolve(null);
  return inTransaction(pool, client => readJob(client, settings, id), liveLimits(settings), { readOnlySnapshot: true });
}

async function permitted(pool: SqlPool, settings: LiveSettings, environment: RuntimeEnvironment) {
  const identity = await inTransaction(pool, databaseIdentity, liveLimits(settings));
  return evaluateActivityGate("live_sync", {
    ...liveContext(settings, environment, identity),
    http: { taskId: settings.http.taskId, kind: "sync", endpoint: "/2/users/by/username/:username",
      requestType: "GET", fields: ["id", "username"] },
  }, settings.evidence);
}
export async function startColdStart(
  pool: SqlPool, settings: LiveSettings, environment: RuntimeEnvironment, windowDays: number,
): Promise<ColdStartResult> {
  if (![3, 5, 7].includes(windowDays)) return { kind: "rejected", code: "invalid_input" };
  const gate = await permitted(pool, settings, environment);
  if (!gate.allowed) return { kind: "rejected", code: gate.code };
  return inTransaction(pool, async client => {
    const lock = await collectionLock(client);
    const active = (await client.query<{ id: string }>("SELECT id FROM cold_start_jobs WHERE status='running' LIMIT 1")).rows[0];
    if (active || (lock.owner_id && lock.active)) return {
      kind: "busy", jobId: active?.id ?? lock.owner_id!,
      expiresAt: lock.expires_at?.toISOString() ?? new Date(Date.now() + 30_000).toISOString(),
    };
    const batch = await activeBatch(client);
    if (batch) return { kind: "busy", jobId: batch.jobId, expiresAt: batch.expiresAt.toISOString() };
    const id = randomUUID(), window = coldStartWindow(windowDays);
    await client.query(
      `INSERT INTO cold_start_jobs(id,watch_target_id,window_days,window_start,window_end,status,config_snapshot)
       VALUES($1,$2,$3,$4,$5,'running',$6)`,
      [id, settings.scope.targetId, windowDays, window.windowStart, window.windowEnd, JSON.stringify(coldStartSettings(settings.coldStart))],
    );
    await client.query(`INSERT INTO cold_start_streams(job_id,stream_key,priority)
      VALUES($1,'authored_timeline',0),($1,'mentions',20),($1,'mentions_search',30),($1,'author_lookup',50)`, [id]);
    await client.query("UPDATE collection_job_lock SET owner_id=$1,kind='cold_start',expires_at=NULL WHERE singleton", [id]);
    return { kind: "ready", job: (await readJob(client, settings, id))! };
  }, liveLimits(settings));
}

export async function resumeColdStart(
  pool: SqlPool, settings: LiveSettings, environment: RuntimeEnvironment, id: string,
): Promise<ColdStartResult> {
  if (!uuid(id)) return { kind: "rejected", code: "invalid_input" };
  const gate = await permitted(pool, settings, environment);
  if (!gate.allowed) return { kind: "rejected", code: gate.code };
  return inTransaction(pool, async client => {
    const lock = await collectionLock(client);
    const job = await readJob(client, settings, id);
    if (!job) return { kind: "rejected", code: "not_found" };
    if (job.status === "completed" || job.status === "incomplete") return { kind: "ready", job };
    const other = (await client.query<{ id: string }>("SELECT id FROM cold_start_jobs WHERE status='running' AND id<>$1", [id])).rows[0];
    if (other || (lock.owner_id !== id && lock.owner_id && lock.active)) return {
      kind: "busy", jobId: other?.id ?? lock.owner_id!, expiresAt: lock.expires_at?.toISOString() ?? iso(),
    };
    const batch = await activeBatch(client);
    if (batch) return { kind: "busy", jobId: lock.kind === "cold_start" ? id : batch.jobId, expiresAt: batch.expiresAt.toISOString() };
    await client.query("UPDATE cold_start_jobs SET status='running',stop_reason=NULL,updated_at=clock_timestamp() WHERE id=$1", [id]);
    await client.query("UPDATE cold_start_streams SET status='pending',stop_reason=NULL WHERE job_id=$1 AND status='stopped'", [id]);
    await client.query("UPDATE collection_job_lock SET owner_id=$1,kind='cold_start',expires_at=NULL WHERE singleton", [id]);
    return { kind: "ready", job: (await readJob(client, settings, id))! };
  }, liveLimits(settings));
}

function operation(request: CandidateRequest, settings: LiveSettings): HttpOperation {
  return {
    taskId: settings.http.taskId, kind: "sync", requestType: "GET",
    endpoint: request.path.startsWith("/2/users/by/username/") ? "/2/users/by/username/:username"
      : request.path.replace(/\/users\/\d+\//, "/users/:id/").replace(/\/tweets\/\d+\//, "/tweets/:id/"),
    fields: [...new Set(["tweet.fields", "user.fields", "expansions"].flatMap(key => request.query[key]?.split(",") ?? []))],
  };
}

async function seedRootStreams(tx: PostgresLeaseTransaction, job: ColdStartJob, settings: LiveSettings) {
  const cached = new Map((await tx.query<{ externalId: string; handle: string; name: string | null }>(
    `SELECT a.external_id AS "externalId",a.handle,a.name FROM cold_start_author_queue q
     JOIN cold_start_authors a ON a.external_id=q.external_id
     WHERE q.job_id=$1 AND NOT q.done AND q.last_error IS NULL AND a.handle IS NOT NULL`, [job.id],
  )).rows.map(author => [author.externalId, author]));
  if (cached.size) {
    const snapshot = await readLiveSnapshot(tx, job.targetId, settings.retentionDays);
    for (const post of snapshot.posts) {
      const author = post.authorExternalId ? cached.get(post.authorExternalId) : undefined;
      if (author && (!post.authorHandle || !post.authorName)) {
        await tx.repositories.enrichPost({
          ...post, authorHandle: post.authorHandle ?? author.handle, authorName: post.authorName ?? author.name,
        });
      }
    }
  }
  await tx.query(
    `INSERT INTO cold_start_streams(job_id,stream_key,priority,root_external_id,conversation_id)
     SELECT $1,'replies:'||p.external_id,10,p.external_id,p.conversation_id
     FROM posts p JOIN post_target_links l ON l.post_id=p.id
     WHERE l.watch_target_id=$2 AND 'authored'=ANY(l.relations)
       AND p.posted_at >= $3 AND p.posted_at <= $4 ON CONFLICT DO NOTHING`,
    [job.id, job.targetId, job.windowStart, job.windowEnd],
  );
  await tx.query(
    `UPDATE cold_start_author_queue q SET done=true WHERE job_id=$1 AND q.last_error IS NULL
     AND EXISTS(SELECT 1 FROM cold_start_authors a WHERE a.external_id=q.external_id AND a.handle IS NOT NULL)`, [job.id],
  );
  await tx.query(
    `INSERT INTO cold_start_streams(job_id,stream_key,priority)
     VALUES($1,'author_lookup',50)
     ON CONFLICT DO NOTHING`, [job.id],
  );
  await tx.query(
    `INSERT INTO cold_start_streams(job_id,stream_key,priority,root_external_id,conversation_id)
     SELECT $1,'quotes:'||p.external_id,40,p.external_id,p.conversation_id
     FROM posts p JOIN post_target_links l ON l.post_id=p.id
     WHERE l.watch_target_id=$2 AND 'authored'=ANY(l.relations)
       AND p.posted_at >= $3 AND p.posted_at <= $4 ON CONFLICT DO NOTHING`,
    [job.id, job.targetId, job.windowStart, job.windowEnd],
  );
}

async function reconcilePageAncestors(
  tx: PostgresLeaseTransaction, settings: LiveSettings, job: ColdStartJob, stream: ColdStartStream, page: NormalizedPage,
) {
  const supplied = new Map(page.posts.map(post => [post.externalId, post]));
  const roots = new Set(stream.key.startsWith("replies:") && stream.rootExternalId ? [stream.rootExternalId] : []);
  const attempted = new Set<string>();
  for (let hop = 0; hop < settings.config.parentSafetyHops; hop++) {
    const snapshot = await readLiveSnapshot(tx, job.targetId, settings.retentionDays);
    const open = snapshot.metadata.ancestorLookups.map(([, value]) => value as AncestorLookupRow)
      .filter(row => row.state === "open");
    for (const row of open) if (supplied.has(row.missingExternalId)) roots.add(row.rootExternalId);
    const known = new Map([...supplied, ...snapshot.posts.map(post => [post.externalId, post] as const)]);
    const ready = open.filter(row => roots.has(row.rootExternalId) && known.has(row.missingExternalId) &&
      !attempted.has(`${row.rootExternalId}:${row.missingExternalId}`));
    if (!ready.length) return;
    for (const root of new Set(ready.map(row => row.rootExternalId))) {
      const ids = ready.filter(row => row.rootExternalId === root).map(row => row.missingExternalId);
      for (let offset = 0; offset < ids.length; offset += 20) {
        const batch = ids.slice(offset, offset + 20);
        for (const id of batch) attempted.add(`${root}:${id}`);
        await applyPostgresLookupContinuation(tx, job.targetId, root, batch, batch.map(id => known.get(id)!), iso(), settings.config);
      }
    }
  }
}

function checkpoint(job: ColdStartJob, stream: ColdStartStream): StreamCheckpoint {
  const kind = stream.key.startsWith("replies:") || stream.key === "mentions_search" ? "time" : "snowflake";
  const boundary = { kind, value: null } as const;
  return {
    cursorKind: kind, completedThrough: boundary, status: "in_progress", reason: null, updatedAt: iso(),
    openWindow: {
      windowId: job.id, recoveryGeneration: 0, lowerBound: boundary, pageToken: stream.nextToken,
      candidateHighWater: boundary, pagesCommitted: stream.pages, automaticRescanCount: 0, queryStartTime: job.windowStart,
    },
  };
}

async function storePage(tx: PostgresLeaseTransaction, settings: LiveSettings, job: ColdStartJob, stream: ColdStartStream, page: NormalizedPage) {
  const snapshot = await readLiveSnapshot(tx, job.targetId, settings.retentionDays);
  const key = stream.key as StreamKey;
  const prior = await readPostgresCheckpoint(tx, job.targetId, key);
  const cold = checkpoint(job, stream);
  const cachedAuthors = new Map((await tx.query<{ external_id: string; handle: string | null; name: string | null }>(
    "SELECT external_id,handle,name FROM cold_start_authors WHERE external_id=ANY($1::text[])",
    [page.posts.flatMap(post => post.authorExternalId ? [post.authorExternalId] : [])],
  )).rows.map(author => [author.external_id, author]));
  for (const post of snapshot.posts) if (post.authorExternalId && post.authorHandle && !cachedAuthors.has(post.authorExternalId)) {
    cachedAuthors.set(post.authorExternalId, { external_id: post.authorExternalId, handle: post.authorHandle, name: post.authorName });
  }
  const posts = page.posts.map(post => {
    const author = post.authorExternalId ? cachedAuthors.get(post.authorExternalId) : undefined;
    return author ? { ...post, authorHandle: post.authorHandle ?? author.handle, authorName: post.authorName ?? author.name } : post;
  });
  const plan = buildPagePlan({
    target: snapshot.targets[0], stream: key, rootExternalId: stream.rootExternalId,
    page: { ...page, posts: posts.filter(post => post.availability === "deleted" || post.availability === "unavailable" ||
      (post.postedAt !== null && Date.parse(post.postedAt) >= Date.parse(job.windowStart) &&
       Date.parse(post.postedAt) <= Date.parse(job.windowEnd))) },
    snapshot, previous: cold, next: cold, limits: settings.config,
  });
  // Cold-start cursors live in their own table. Existing incremental continuation is never replaced.
  const next = prior ?? { ...cold, openWindow: null, status: "not_run" as const };
  const result = await commitPostgresPage(tx, {
    ...plan,
    lifecycleObservations: [
      ...(plan.lifecycleObservations ?? []),
      ...(page.unavailableResource && stream.rootExternalId
        ? [{ externalId: stream.rootExternalId, availability: page.unavailableResource }] : []),
    ],
    targetLinks: stream.key === "mentions_search" ? plan.targetLinks.map(link => ({ ...link, discoveredVia: "search" as const })) : plan.targetLinks,
    expectedCheckpoint: { targetId: job.targetId, stream: key, windowId: prior?.openWindow?.windowId ?? null,
      recoveryGeneration: prior?.openWindow?.recoveryGeneration ?? null }, nextCheckpoint: next,
  }, prior, iso());
  if (result !== "committed") throw new Error("invalid_checkpoint");
  await reconcilePageAncestors(tx, settings, job, stream, page);
  for (const author of page.authors ?? []) {
    await tx.query(
      `INSERT INTO cold_start_authors(external_id,handle,name) VALUES($1,$2,$3)
       ON CONFLICT(external_id) DO UPDATE SET handle=COALESCE(EXCLUDED.handle,cold_start_authors.handle),
         name=COALESCE(EXCLUDED.name,cold_start_authors.name),updated_at=clock_timestamp()`,
      [author.externalId, author.handle, author.name],
    );
  }
  await tx.query(
    `INSERT INTO cold_start_author_queue(job_id,external_id)
     SELECT $1,id FROM unnest($2::text[]) AS id
     WHERE NOT EXISTS(SELECT 1 FROM cold_start_authors WHERE external_id=id AND handle IS NOT NULL)
     ON CONFLICT DO NOTHING`, [job.id, [...new Set(plan.posts.flatMap(post => post.authorExternalId && !post.authorHandle ? [post.authorExternalId] : []))]],
  );
  const inserted = await tx.query(
    `INSERT INTO cold_start_stream_posts(job_id,stream_key,external_id)
     SELECT $1,$2,id FROM unnest($3::text[]) AS id ON CONFLICT DO NOTHING RETURNING external_id`,
    [job.id, stream.key, [...new Set(plan.posts.map(post => post.externalId))]],
  );
  return inserted.rows.length;
}

export async function runColdStartBatch(
  pool: SqlPool, settings: LiveSettings, environment: RuntimeEnvironment, id: string,
): Promise<ColdStartResult> {
  if (!uuid(id)) return { kind: "rejected", code: "invalid_input" };
  const gate = await permitted(pool, settings, environment);
  if (!gate.allowed) return { kind: "rejected", code: gate.code };
  let job = await readColdStartJob(pool, settings, id);
  if (!job) return { kind: "rejected", code: "not_found" };
  if (job.status !== "running") return { kind: "ready", job };
  const initialProgress = progress(job);
  const limits = coldStartSettings(settings.coldStart);
  const config = createValidatedConfigSnapshot({
    ...settings.config, maxRuntimeMs: Math.min(limits.maxBatchRuntimeMs, settings.config.maxRuntimeMs),
    requestedPageSize: 100, maxHttpAttempts: limits.maxRequestsPerBatch,
  });
  const lease = new PostgresLeaseStore(pool, liveLimits(settings));
  const begun = await lease.beginJob(config, "live");
  if (begun.kind === "busy") return begun;
  const token: LeaseToken = begun.token;
  const start = Date.parse(token.expiresAt) - config.maxRuntimeMs - config.leaseGraceMs;
  const deadline = new Date(start + config.maxRuntimeMs - config.finalizeReserveMs).toISOString();
  const requestDeadline = new Date(Date.parse(deadline) - config.t11.commitGuardMs).toISOString();
  const startedMonotonic = performance.now();
  let activeRequest: string | null = null;
  let stream: ColdStartStream | undefined;
  let attempts = 0;
  const fenced = async <T>(callback: (tx: PostgresLeaseTransaction) => Promise<T>): Promise<T> => {
    const outcome = await lease.withLease(token, deadline, async tx => {
      const current = (await tx.query<{ status: string }>("SELECT status FROM cold_start_jobs WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (current?.status !== "running") throw new Error("lease_lost");
      return callback(tx);
    });
    if (outcome.kind !== "committed") throw new Error(outcome.kind);
    return outcome.value;
  };
  let snapshot = await inTransaction(pool, tx => readLiveSnapshot(tx, settings.scope.targetId, settings.retentionDays), liveLimits(settings));
  const adapter: PlatformAdapter = createLiveXAdapter({
    bearerToken: environment.X_BEARER_TOKEN!,
    requestCapMs: Math.max(...Object.values(config.t11.requestCapMs)),
    rootRelations: (_target, root) => snapshot.links.find(link => link.postExternalId === root)?.relations ?? [],
    frozenTargets: snapshot.targets.flatMap(target => target.externalId ? [{ handle: target.handle, externalId: target.externalId }] : []),
    async authorize(request, context) {
      if (attempts >= limits.maxRequestsPerBatch || Date.now() >= Date.parse(requestDeadline) ||
          performance.now() - startedMonotonic >= config.maxRuntimeMs - config.finalizeReserveMs - config.t11.commitGuardMs) return false;
      const op = operation(request, settings);
      if (!settings.http.endpoints.includes(op.endpoint) || !settings.http.requestTypes.includes(op.requestType) ||
          !op.fields.every(field => settings.http.fields.includes(field))) return false;
      return fenced(async tx => {
        if (context.jobId !== token.jobId || context.epoch !== token.epoch || context.signal.aborted ||
            Date.now() >= Date.parse(context.deadline)) return false;
        const identity = await databaseIdentity(tx);
        const decision = await reserveAuthorizedHttpAttempt("live_sync", {
          ...liveContext(settings, environment, identity), http: op,
        }, settings.evidence, {
          async reserve(key, maximum) {
            const row = (await tx.query<{ attempts: string }>(
              `INSERT INTO http_authorization_ledger(scope_key,attempts) VALUES($1,1)
               ON CONFLICT(scope_key) DO UPDATE SET attempts=http_authorization_ledger.attempts+1,updated_at=clock_timestamp()
               WHERE http_authorization_ledger.attempts<$2 RETURNING attempts::text`,
              [key, Math.min(maximum, settings.http.maxRequests)],
            )).rows[0];
            return row ? Number(row.attempts) : null;
          },
        });
        if (!decision.allowed) throw new Error("stopped_http_authorization");
        activeRequest = await reserveColdStartSpend(tx, id, limits.budgetUsd,
          request.path.startsWith("/2/users/by/username/") ? AUTHOR_MICROUSD :
            request.path === "/2/users" ? 100 * AUTHOR_MICROUSD : undefined);
        if (context.signal.aborted || Date.now() >= Date.parse(context.deadline)) throw new Error("request_timeout");
        attempts++;
        return true;
      });
    },
  });
  const context = (): RequestContext => ({
    jobId: token.jobId, epoch: token.epoch, lane: "discovery", deadline: requestDeadline,
    signal: AbortSignal.timeout(Math.max(1, Date.parse(requestDeadline) - Date.now())),
  });
  const pause = async (reason: string) => fenced(async tx => {
    if (stream) await tx.query("UPDATE cold_start_streams SET status='stopped',stop_reason=$3 WHERE job_id=$1 AND stream_key=$2",
      [id, stream.key, reason]);
    await tx.query("UPDATE cold_start_jobs SET status='paused',stop_reason=$2,updated_at=clock_timestamp() WHERE id=$1", [id, reason]);
    await tx.query("UPDATE collection_job_lock SET owner_id=NULL,kind=NULL,expires_at=NULL WHERE singleton AND owner_id=$1", [id]);
  });
  const settleFailure = async (httpStatus: number | null) => {
    if (activeRequest && httpStatus !== null && [400, 401, 402, 403, 404, 429].includes(httpStatus)) {
      await fenced(tx => settleColdStartSpend(tx, activeRequest!, [], []));
    }
  };
  try {
    const target = snapshot.targets[0];
    if (!target) throw new Error("invalid_input");
    if (!target.externalId) {
      activeRequest = null;
      const resolved = await adapter.resolveTarget(target.handle, context());
      if (!resolved.ok) {
        await settleFailure(resolved.error.httpStatus);
        throw new Error(resolved.error.code === "x_credits_exhausted" ? "stopped_x_credits_exhausted" : resolved.error.code);
      }
      await fenced(async tx => {
        const frozen = await tx.query("UPDATE watch_targets SET external_user_id=$2 WHERE id=$1 AND (external_user_id IS NULL OR external_user_id=$2) RETURNING id",
          [target.id, resolved.value.externalId]);
        if (!frozen.rows.length) throw new Error("identity_conflict");
        if (activeRequest) await settleColdStartSpend(tx, activeRequest, [], [resolved.value.externalId]);
      });
      snapshot = await inTransaction(pool, tx => readLiveSnapshot(tx, target.id, settings.retentionDays), liveLimits(settings));
    }
    while (attempts < limits.maxRequestsPerBatch &&
      Date.now() + config.t11.commitGuardMs + 50 < Date.parse(deadline) &&
      performance.now() - startedMonotonic < config.maxRuntimeMs - config.finalizeReserveMs - config.t11.commitGuardMs) {
      await fenced(tx => seedRootStreams(tx, job!, settings));
      job = (await readColdStartJob(pool, settings, id))!;
      stream = job.streams.find(row => !terminal(row.status));
      if (!stream) {
        const incomplete = job.streams.some(row => row.status !== "exhausted");
        await fenced(async tx => {
          await tx.query(
            "UPDATE cold_start_jobs SET status=$2,stop_reason=$3,completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1",
            [id, incomplete ? "incomplete" : "completed", incomplete ? "incomplete_coverage" : null],
          );
          await tx.query("UPDATE collection_job_lock SET owner_id=NULL,kind=NULL,expires_at=NULL WHERE singleton AND owner_id=$1", [id]);
        });
        break;
      }
      const selected = stream;
      const isSearch = selected.key === "mentions_search" || selected.key.startsWith("replies:");
      // The fixed start is never silently advanced to the moving floor. The five-minute
      // safety margin allows the initial 7-day batch to run before the actual API horizon.
      if (isSearch && Date.parse(job.windowStart) < Date.now() - 7 * 86400_000) {
        await fenced(tx => tx.query("UPDATE cold_start_streams SET status='outside_7d_window',stop_reason='outside_7d_window',next_token=NULL WHERE job_id=$1 AND stream_key=$2", [id, selected.key]));
        continue;
      }
      if (selected.pages >= job.config.maxPagesPerStream) {
        await fenced(tx => tx.query("UPDATE cold_start_streams SET status='truncated_by_limit',stop_reason='truncated_by_limit' WHERE job_id=$1 AND stream_key=$2", [id, selected.key]));
        continue;
      }
      if (selected.key === "author_lookup") {
        const ids = await fenced(async tx => (await tx.query<{ external_id: string }>(
          "SELECT external_id FROM cold_start_author_queue WHERE job_id=$1 AND NOT done ORDER BY external_id::numeric LIMIT 100", [id],
        )).rows.map(row => row.external_id));
        if (!ids.length) {
          await fenced(tx => tx.query("UPDATE cold_start_streams SET status='exhausted' WHERE job_id=$1 AND stream_key='author_lookup'", [id]));
          continue;
        }
        if (!adapter.lookupAuthors) throw new Error("author_lookup_unavailable");
        activeRequest = null;
        const response = await adapter.lookupAuthors(ids, context());
        if (!response.ok) {
          await settleFailure(response.error.httpStatus);
          throw new Error(response.error.code === "x_credits_exhausted" ? "stopped_x_credits_exhausted" : response.error.code);
        }
        await fenced(async tx => {
          const authors = response.value.authors;
          const errorsById = new Map<string, SanitizedProblem>();
          const globalErrors: SanitizedProblem[] = [];
          for (const error of response.value.errors) {
            if (error.externalId === null) globalErrors.push(error.problem);
            else errorsById.set(error.externalId, error.problem);
          }
          const profiles = new Map(authors.map(author => [author.externalId, author]));
          const resolvedIds = ids.filter(authorId => {
            const profile = profiles.get(authorId);
            return !globalErrors.length && !errorsById.has(authorId) && Boolean(profile && usableAuthorHandle(profile.handle));
          });
          const unresolvedIds = ids.filter(authorId => !resolvedIds.includes(authorId));
          const resolvedAuthors = authors.filter(author => resolvedIds.includes(author.externalId));
          if (activeRequest) await settleColdStartSpend(tx, activeRequest, [], resolvedAuthors.map(author => author.externalId));
          const fresh = await readLiveSnapshot(tx, job!.targetId, settings.retentionDays);
          for (const author of resolvedAuthors) {
            const handle = usableAuthorHandle(author.handle) ? author.handle : null;
            await tx.query(
              `INSERT INTO cold_start_authors(external_id,handle,name) VALUES($1,$2,$3)
               ON CONFLICT(external_id) DO UPDATE SET handle=COALESCE(EXCLUDED.handle,cold_start_authors.handle),
                 name=COALESCE(EXCLUDED.name,cold_start_authors.name),updated_at=clock_timestamp()`,
              [author.externalId, handle, author.name],
            );
            for (const post of fresh.posts.filter(post => post.authorExternalId === author.externalId)) {
              await tx.repositories.enrichPost({ ...post, authorHandle: handle, authorName: author.name });
            }
          }
          await tx.query(
            "UPDATE cold_start_author_queue SET done=true,last_error=NULL WHERE job_id=$1 AND external_id=ANY($2::text[])",
            [id, resolvedIds],
          );
          for (const authorId of unresolvedIds) {
            const problem = errorsById.get(authorId) ?? globalErrors[0] ?? { httpStatus: 200 };
            await tx.query(
              "UPDATE cold_start_author_queue SET last_error=$3::jsonb WHERE job_id=$1 AND external_id=$2 AND NOT done",
              [id, authorId, JSON.stringify(problem)],
            );
          }
          await tx.query(
            `UPDATE cold_start_streams SET pages=pages+1,result_count=result_count+$2,last_result_count=$2,
             stored_count=stored_count+$2,status=CASE WHEN NOT EXISTS(
               SELECT 1 FROM cold_start_author_queue WHERE job_id=$1 AND NOT done) THEN 'exhausted' ELSE 'in_progress' END
             WHERE job_id=$1 AND stream_key='author_lookup'`, [id, authors.length],
          );
        });
        continue;
      }
      if (selected.key.startsWith("replies:") && !selected.conversationId) throw new Error("missing_conversation_id");
      snapshot = await inTransaction(pool, tx => readLiveSnapshot(tx, job!.targetId, settings.retentionDays), liveLimits(settings));
      activeRequest = null;
      const response = await adapter.fetchPage({
        targetExternalId: snapshot.targets[0].externalId!, stream: selected.key as StreamKey,
        rootExternalId: selected.rootExternalId, conversationId: selected.conversationId,
        lowerBound: { kind: isSearch ? "time" : "snowflake", value: null },
        pageToken: selected.nextToken, requestedPageSize: 100, startTime: job.windowStart, endTime: job.windowEnd,
        targetHandle: snapshot.targets[0].handle, fixedWindow: true,
      }, context());
      if (!response.ok) {
        await settleFailure(response.error.httpStatus);
        if (response.error.code === "outside_7d_window") {
          await fenced(tx => tx.query("UPDATE cold_start_streams SET status='outside_7d_window',stop_reason='outside_7d_window',next_token=NULL WHERE job_id=$1 AND stream_key=$2", [id, selected.key]));
          continue;
        }
        if (response.error.code === "page_token_invalid" && selected.nextToken && selected.tokenResets < 1) {
          await fenced(tx => tx.query("UPDATE cold_start_streams SET next_token=NULL,token_resets=token_resets+1 WHERE job_id=$1 AND stream_key=$2", [id, selected.key]));
          continue;
        }
        throw new Error(response.error.httpStatus === 402 || response.error.code === "x_credits_exhausted"
          ? "stopped_x_credits_exhausted" : response.error.code);
      }
      const page = response.value;
      const partialPage = Boolean(page.partialErrors?.length);
      await fenced(async tx => {
        const count = await storePage(tx, settings, job!, selected, page);
        if (activeRequest) await settleColdStartSpend(tx, activeRequest,
          page.returnedPostIds ?? page.posts.map(post => post.externalId), (page.authors ?? []).map(author => author.externalId));
        const status = partialPage ? "stopped" :
          page.nextToken === null || (selected.key.startsWith("quotes:") && page.outsideWindow) ? "exhausted" :
          selected.pages + 1 >= job!.config.maxPagesPerStream ? "truncated_by_limit" : "in_progress";
        await tx.query(
          `UPDATE cold_start_streams SET status=$3,next_token=$4,pages=pages+1,result_count=result_count+$5,
           last_result_count=$5,stored_count=stored_count+$6,stop_reason=$7,partial_errors=$8::jsonb
           WHERE job_id=$1 AND stream_key=$2`,
          [id, selected.key, status, partialPage ? selected.nextToken : status === "exhausted" ? null : page.nextToken,
            page.resultCount ?? page.posts.length, count, partialPage ? "provider_partial_errors" :
              status === "truncated_by_limit" ? status : null, JSON.stringify(page.partialErrors ?? [])],
        );
        if (partialPage) {
          await tx.query(
            "UPDATE cold_start_jobs SET status='paused',stop_reason='provider_partial_errors',updated_at=clock_timestamp() WHERE id=$1",
            [id],
          );
          await tx.query("UPDATE collection_job_lock SET owner_id=NULL,kind=NULL,expires_at=NULL WHERE singleton AND owner_id=$1", [id]);
        } else {
          await tx.query("UPDATE cold_start_jobs SET updated_at=clock_timestamp() WHERE id=$1", [id]);
        }
      });
      if (partialPage) break;
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : "unexpected_internal";
    if (!["deadline_exceeded", "lease_lost", "request_timeout", "request_cancelled", "transaction_timeout"].includes(code)) {
      const safe = ["stopped_budget_cap", "stopped_x_credits_exhausted", "stopped_http_authorization",
        "permission_denied", "rate_limited", "page_token_invalid", "invalid_payload", "missing_conversation_id",
        "outside_7d_window", "live_unavailable", "transient_upstream", "transport_error", "invalid_input",
        "author_lookup_unavailable", "identity_conflict"].includes(code) ? code : "unexpected_internal";
      try { await pause(safe); } catch { /* An expired batch leaves the same durable job resumable. */ }
    }
  } finally {
    // The durable cold job outlives these short, independently fenced sync lease holders.
    await inTransaction(pool, async client => {
      const owner = (await client.query<{ owner_job_id: string | null; epoch: string }>(
        "SELECT owner_job_id,epoch::text FROM sync_lease WHERE singleton FOR UPDATE",
      )).rows[0];
      if (owner.owner_job_id === token.jobId && owner.epoch === token.epoch) {
        const current = await readJob(client, settings, id);
        if (current?.status === "running" && progress(current) === initialProgress) {
          await client.query(
            "UPDATE cold_start_jobs SET status='paused',stop_reason='stopped_no_progress',updated_at=clock_timestamp() WHERE id=$1", [id],
          );
          if (stream) await client.query(
            "UPDATE cold_start_streams SET status='stopped',stop_reason='stopped_no_progress' WHERE job_id=$1 AND stream_key=$2",
            [id, stream.key],
          );
          await client.query(
            "UPDATE collection_job_lock SET owner_id=NULL,kind=NULL,expires_at=NULL WHERE singleton AND owner_id=$1", [id],
          );
        }
      }
      await client.query(
        `UPDATE sync_jobs SET status='partial',finished_at=clock_timestamp() WHERE id=$1 AND status='running'
         AND EXISTS(SELECT 1 FROM sync_lease WHERE owner_job_id=$1 AND epoch=$2)`, [token.jobId, token.epoch],
      );
      await client.query("UPDATE sync_lease SET owner_job_id=NULL,expires_at=NULL WHERE singleton AND owner_job_id=$1 AND epoch=$2", [token.jobId, token.epoch]);
    }, liveLimits(settings));
  }
  return { kind: "ready", job: (await readColdStartJob(pool, settings, id))! };
}
