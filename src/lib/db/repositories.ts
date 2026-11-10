import { createHash } from "node:crypto";
import type {
  EdgeTargetScope,
  NormalizedPost,
  PageMutationPlan,
  PostEdge,
  PostTargetLink,
} from "../contracts";
import { classifyAuthorIdentity } from "../contracts";
import { validateCheckpoint } from "../store/validation";

export interface SqlResult<Row> {
  readonly rows: readonly Row[];
  readonly command?: string;
}

export interface SqlClient {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<SqlResult<Row>>;
  release(destroy?: boolean): void;
}

export interface SqlPool {
  connect(): Promise<SqlClient>;
}

export interface TransactionLimits {
  readonly lockTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly idleInTransactionTimeoutMs: number;
  readonly transactionTimeoutMs?: number;
}

type TransactionState = {
  failed: boolean;
  failure?: unknown;
  repositoryFailure?: boolean;
  limitTime(ms: number): void;
};
const activeTransactions = new WeakMap<SqlClient, TransactionState>();

export function limitTransactionTime(client: SqlClient, milliseconds: number): void {
  const state = activeTransactions.get(client);
  if (!state) throw new Error("Transaction is closed");
  state.limitTime(milliseconds);
}

export function sha256Text(text: string | null, availability: NormalizedPost["availability"]): string | null {
  if (availability !== "available" || text === null) return null;
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export async function inTransaction<T>(
  pool: SqlPool,
  operation: (client: SqlClient) => Promise<T>,
  limits?: TransactionLimits,
  options: { readonly readOnlySnapshot?: boolean } = {},
): Promise<T> {
  if (limits && Object.values(limits).some((value) =>
    !Number.isInteger(value) || value <= 0 || value > 2_147_483_647
  )) throw new Error("invalid_transaction_limits");
  let timedOut = false;
  let released = false;
  let client: SqlClient | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expires = Infinity;
  let rejectTimeout!: (error: Error) => void;
  const timeout = new Promise<never>((_, reject) => {
    rejectTimeout = reject;
  });
  const limitTime = (ms: number) => {
    if (!Number.isFinite(ms) || ms <= 0 || ms > 2_147_483_647) {
      throw new Error("invalid_transaction_limits");
    }
    expires = Math.min(expires, performance.now() + ms);
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      if (client && !released) {
        released = true;
        client.release(true);
      }
      rejectTimeout(new Error("transaction_timeout"));
    }, Math.max(1, expires - performance.now()));
  };
  if (limits?.transactionTimeoutMs !== undefined) limitTime(limits.transactionTimeoutMs);
  const connecting = Promise.resolve().then(() => pool.connect()).then((connected) => {
    if (timedOut) {
      connected.release(true);
      throw new Error("transaction_timeout");
    }
    client = connected;
    return connected;
  });
  try { await Promise.race([connecting, timeout]); }
  catch (error) { clearTimeout(timer); throw error; }
  const connection = client!;
  const state: TransactionState = { failed: false, limitTime };
  let active = true;
  const scoped: SqlClient = {
    async query<Row>(text: string, values?: readonly unknown[]) {
      if (!active || timedOut) throw new Error("Transaction is closed");
      if (state.failed) throw state.failure;
      try { return await connection.query<Row>(text, values); }
      catch (error) { state.failed = true; state.failure = error; throw error; }
    },
    release() { throw new Error("Transaction owns its connection"); },
  };
  let began = false;
  let destroy = false;
  try {
    await Promise.race([connection.query(options.readOnlySnapshot === true
      ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED"), timeout]);
    began = true;
    activeTransactions.set(scoped, state);
    if (limits) {
      await Promise.race([connection.query(
        `SELECT set_config('lock_timeout', $1, true),
                set_config('statement_timeout', $2, true),
                set_config('idle_in_transaction_session_timeout', $3, true)`,
        [limits.lockTimeoutMs, limits.statementTimeoutMs, limits.idleInTransactionTimeoutMs]
          .map((value) => `${value}ms`),
      ), timeout]);
    }
    const result = await Promise.race([operation(scoped), timeout]);
    if (state.failed) {
      if (state.repositoryFailure) throw state.failure;
      throw new Error("transaction_aborted", { cause: state.failure });
    }
    if (performance.now() >= expires) throw new Error("transaction_timeout");
    active = false;
    const committed = await Promise.race([connection.query("COMMIT"), timeout]);
    if (committed.command === "ROLLBACK") throw new Error("transaction_aborted");
    return result;
  } catch (error) {
    active = false;
    if (began && !timedOut) {
      try {
        await Promise.race([connection.query("ROLLBACK"), timeout]);
      } catch {
        destroy = true;
      }
    }
    throw error;
  } finally {
    active = false;
    clearTimeout(timer);
    activeTransactions.delete(scoped);
    if (!released) { released = true; connection.release(destroy); }
  }
}

type PostRow = {
  id: string;
  external_id: string;
  author_external_id: string | null;
  author_handle: string | null;
};
type TargetRow = { external_user_id: string | null; handle: string };
type EdgeRow = { id: string };
type CheckpointRow = { window_id: string | null; recovery_generation: number | null };

export interface PostgresTransaction {
  applyRelationships(plan: Pick<PageMutationPlan, "edges" | "scopes" | "pendingScopeRemovals">): Promise<void>;
  commitPage(
    plan: PageMutationPlan,
    expectedCheckpoint?: PageMutationPlan["expectedCheckpoint"],
  ): Promise<"committed" | "stale">;
  enrichPost(post: NormalizedPost): Promise<void>;
  resolveMissingParent(externalId: string, parent: NormalizedPost): Promise<void>;
}

// Reuse inTransaction's connection after acquiring the lease; never start a second transaction.
export async function withPostgresRepositories<T>(
  client: SqlClient,
  operation: (repositories: PostgresTransaction) => Promise<T>,
): Promise<T> {
  const state = activeTransactions.get(client);
  if (!state) throw new Error("Repository writes require inTransaction");
  const repositories = new TransactionRepositories(client);
  try {
    const result = await operation(repositories);
    if (state.failed) throw state.failure;
    return result;
  } catch (error) {
    state.repositoryFailure = true;
    if (!state.failed) {
      state.failed = true;
      state.failure = error;
    }
    throw error;
  } finally {
    repositories.close();
  }
}

export class PostgresRepositories implements PostgresTransaction {
  constructor(private readonly pool: SqlPool, private readonly limits?: TransactionLimits) {}

  transaction<T>(operation: (repositories: PostgresTransaction) => Promise<T>): Promise<T> {
    return inTransaction(this.pool, (client) => withPostgresRepositories(client, operation), this.limits);
  }

  applyRelationships(plan: Pick<PageMutationPlan, "edges" | "scopes" | "pendingScopeRemovals">): Promise<void> {
    return this.transaction((repositories) => repositories.applyRelationships(plan));
  }

  commitPage(plan: PageMutationPlan, expectedCheckpoint = plan.expectedCheckpoint) {
    return this.transaction((repositories) => repositories.commitPage(plan, expectedCheckpoint));
  }

  enrichPost(post: NormalizedPost): Promise<void> {
    return this.transaction((repositories) => repositories.enrichPost(post));
  }

  resolveMissingParent(externalId: string, parent: NormalizedPost): Promise<void> {
    return this.transaction((repositories) => repositories.resolveMissingParent(externalId, parent));
  }
}

class TransactionRepositories implements PostgresTransaction {
  private active = true;
  constructor(private readonly client: SqlClient) {}

  close(): void { this.active = false; }

  private requireActive(): SqlClient {
    if (!this.active) throw new Error("Transaction is closed");
    return this.client;
  }

  private async run<T>(operation: (client: SqlClient) => Promise<T>): Promise<T> {
    const client = this.requireActive();
    const state = activeTransactions.get(client);
    if (!state) throw new Error("Transaction is closed");
    if (state.failed) throw state.failure;
    try {
      return await operation(client);
    } catch (error) {
      state.failed = true;
      state.failure = error;
      throw error;
    }
  }

  async applyRelationships(plan: Pick<PageMutationPlan, "edges" | "scopes" | "pendingScopeRemovals">): Promise<void> {
    return this.run(async (client) => {
      await lockEndpointRepairs(client);
      for (const edge of plan.edges) await upsertEdge(client, edge, new Map());
      for (const scope of plan.scopes) await upsertScope(client, scope);
      for (const scope of plan.pendingScopeRemovals) {
        await client.query(
          `DELETE FROM edge_target_scopes s USING post_edges e
           WHERE s.edge_id=e.id AND s.watch_target_id=$1 AND s.root_external_id=$2
             AND e.from_external_id=$3 AND e.to_external_id=$4 AND e.edge_type=$5 AND s.attribution=$6`,
          [scope.targetId, scope.rootExternalId, scope.fromExternalId, scope.toExternalId, scope.type, scope.attribution],
        );
      }
      const affected = new Set([...plan.edges, ...plan.scopes, ...plan.pendingScopeRemovals].map((edge) => edge.fromExternalId));
      for (const id of affected) {
        const row = await client.query<PostRow>(
          "SELECT id,external_id,author_external_id,author_handle FROM posts WHERE platform='x' AND external_id=$1", [id],
        );
        if (row.rows[0]) await reconcilePostLinks(client, row.rows[0]);
      }
    });
  }

  async commitPage(
    plan: PageMutationPlan,
    expectedCheckpoint = plan.expectedCheckpoint,
  ): Promise<"committed" | "stale"> {
    return this.run(async (client) => {
      if (plan.lifecycleObservations?.length) throw new Error("lifecycle_requires_fenced_page_commit");
      if (
        expectedCheckpoint.targetId !== plan.expectedCheckpoint.targetId ||
        expectedCheckpoint.stream !== plan.expectedCheckpoint.stream ||
        expectedCheckpoint.windowId !== plan.expectedCheckpoint.windowId ||
        expectedCheckpoint.recoveryGeneration !== plan.expectedCheckpoint.recoveryGeneration
      ) {
        return "stale";
      }

      // One transaction-wide repair lock precedes every stream/identity lock.
      await lockEndpointRepairs(client);
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
        [expectedCheckpoint.targetId, expectedCheckpoint.stream],
      );
      const current = await client.query<CheckpointRow>(
        `SELECT window_id, recovery_generation
           FROM sync_checkpoints
          WHERE watch_target_id = $1 AND stream_key = $2
          FOR UPDATE`,
        [expectedCheckpoint.targetId, expectedCheckpoint.stream],
      );
      const checkpoint = current.rows[0];
      if (
        (checkpoint?.window_id ?? null) !== expectedCheckpoint.windowId ||
        (checkpoint?.recovery_generation ?? null) !== expectedCheckpoint.recoveryGeneration
      ) {
        return "stale";
      }
      await lockExternalIds(client, [
        ...plan.posts.map((post) => post.externalId),
        ...plan.targetLinks.map((link) => link.postExternalId),
        ...plan.edges.flatMap((edge) => [edge.fromExternalId, edge.toExternalId]),
        ...plan.scopes.flatMap((scope) => [scope.fromExternalId, scope.toExternalId]),
        ...plan.pendingScopeRemovals.flatMap((scope) => [
          scope.fromExternalId,
          scope.toExternalId,
        ]),
      ]);

      const postIds = new Map<string, string>();
      for (const post of plan.posts) {
        const row = await upsertPost(client, post);
        postIds.set(post.externalId, row.id);
        await reconcilePostLinks(client, row);
      }
      for (const link of plan.targetLinks) {
        const postId = await findPostId(client, link.postExternalId, postIds);
        await mergeTargetLink(client, postId, link);
      }
      for (const edge of plan.edges) {
        await upsertEdge(client, edge, postIds);
      }
      for (const scope of plan.scopes) {
        await upsertScope(client, scope);
      }
      for (const removal of plan.pendingScopeRemovals) {
        await client.query(
          `DELETE FROM edge_target_scopes s
            USING post_edges e
           WHERE s.edge_id = e.id AND s.watch_target_id = $1
             AND s.root_external_id = $2 AND e.from_external_id = $3
             AND e.to_external_id = $4 AND e.edge_type = $5
             AND s.attribution = $6`,
          [
            removal.targetId,
            removal.rootExternalId,
            removal.fromExternalId,
            removal.toExternalId,
            removal.type,
            removal.attribution,
          ],
        );
        const source = await client.query<PostRow>(
          `SELECT id, external_id, author_external_id, author_handle
             FROM posts WHERE platform = 'x' AND external_id = $1`,
          [removal.fromExternalId],
        );
        if (source.rows[0]) await reconcilePostLinks(client, source.rows[0]);
      }
      for (const enrollment of plan.rootEnrollments) {
        await client.query(
          `INSERT INTO revisit_roots
             (watch_target_id, root_external_id, enrolled_at, expires_at, due_at, status)
           VALUES ($1, $2, now(), now() + interval '14 days', now(), 'active')
           ON CONFLICT (watch_target_id, root_external_id) DO NOTHING`,
          [enrollment.targetId, enrollment.rootExternalId],
        );
      }
      for (const lookup of plan.ancestorLookups) {
        await client.query(
          `INSERT INTO ancestor_lookups
             (watch_target_id, root_external_id, missing_external_id, state)
           VALUES ($1, $2, $3, 'open')
           ON CONFLICT (watch_target_id, root_external_id, missing_external_id) DO NOTHING`,
          [lookup.targetId, lookup.rootExternalId, lookup.missingExternalId],
        );
      }
      validateCheckpoint(plan.nextCheckpoint);
      await client.query(
        `INSERT INTO sync_checkpoints
           (watch_target_id, stream_key, cursor_kind, completed_through, open_window,
            window_id, recovery_generation, stream_status, reason)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9)
         ON CONFLICT (watch_target_id, stream_key) DO UPDATE SET
           cursor_kind = EXCLUDED.cursor_kind,
           completed_through = EXCLUDED.completed_through,
           open_window = EXCLUDED.open_window,
           window_id = EXCLUDED.window_id,
           recovery_generation = EXCLUDED.recovery_generation,
           stream_status = EXCLUDED.stream_status,
           reason = EXCLUDED.reason,
           updated_at = now()`,
        [
          plan.expectedCheckpoint.targetId,
          plan.expectedCheckpoint.stream,
          plan.nextCheckpoint.cursorKind,
          JSON.stringify(plan.nextCheckpoint.completedThrough),
          plan.nextCheckpoint.openWindow === null ? null : JSON.stringify(plan.nextCheckpoint.openWindow),
          plan.nextCheckpoint.openWindow?.windowId ?? null,
          plan.nextCheckpoint.openWindow?.recoveryGeneration ?? null,
          plan.nextCheckpoint.status,
          plan.nextCheckpoint.reason,
        ],
      );
      return "committed";
    });
  }

  async resolveMissingParent(externalId: string, parent: NormalizedPost): Promise<void> {
    return this.run(async (client) => {
      if (externalId !== parent.externalId) throw new Error("Parent external ID mismatch");
      await lockEndpointRepairs(client);
      const parentRow = await upsertPost(client, parent);
      await reconcilePostLinks(client, parentRow);
    });
  }

  async enrichPost(post: NormalizedPost): Promise<void> {
    return this.run(async (client) => {
      await lockEndpointRepairs(client);
      const saved = await upsertPost(client, post);
      await reconcilePostLinks(client, saved);
    });
  }
}

async function upsertPost(client: SqlClient, post: NormalizedPost): Promise<PostRow> {
  await lockExternalIds(client, [post.externalId]);
  const result = await client.query<PostRow>(
    `INSERT INTO posts
       (platform, external_id, author_external_id, author_handle, author_name,
        text_body, text_hash, lang, url, posted_at, conversation_id, availability,
        like_count, repost_count, reply_count, quote_count, post_references)
     VALUES ('x', $1, $2, $3, $4,
             $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb)
     ON CONFLICT (platform, external_id) DO UPDATE SET
       author_external_id = COALESCE(posts.author_external_id, EXCLUDED.author_external_id),
       author_handle = COALESCE(EXCLUDED.author_handle, posts.author_handle),
       author_name = CASE
         WHEN btrim(COALESCE(posts.author_name, ''),
           U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') = ''
           THEN EXCLUDED.author_name
         ELSE posts.author_name
       END,
       text_body = CASE
         WHEN EXCLUDED.availability = 'available'
              AND posts.availability NOT IN ('unavailable', 'deleted')
           THEN COALESCE(EXCLUDED.text_body, posts.text_body)
         WHEN EXCLUDED.availability = 'unknown' THEN posts.text_body
         ELSE NULL
       END,
       text_hash = CASE
         WHEN EXCLUDED.availability = 'available'
              AND posts.availability NOT IN ('unavailable', 'deleted')
           THEN COALESCE(EXCLUDED.text_hash, posts.text_hash)
         WHEN EXCLUDED.availability = 'unknown' THEN posts.text_hash
         ELSE NULL
       END,
       lang = COALESCE(EXCLUDED.lang, posts.lang),
       url = COALESCE(EXCLUDED.url, posts.url),
       posted_at = COALESCE(EXCLUDED.posted_at, posts.posted_at),
       conversation_id = COALESCE(EXCLUDED.conversation_id, posts.conversation_id),
       post_references = CASE WHEN EXCLUDED.post_references = '[]'::jsonb
         THEN posts.post_references ELSE EXCLUDED.post_references END,
       availability = CASE
         WHEN posts.availability = 'deleted' THEN 'deleted'
         WHEN EXCLUDED.availability = 'unknown' THEN posts.availability
         WHEN EXCLUDED.availability = 'available'
              AND posts.availability IN ('unavailable', 'deleted')
           THEN posts.availability
         ELSE EXCLUDED.availability
       END,
       like_count = COALESCE(EXCLUDED.like_count, posts.like_count),
       repost_count = COALESCE(EXCLUDED.repost_count, posts.repost_count),
       reply_count = COALESCE(EXCLUDED.reply_count, posts.reply_count),
       quote_count = COALESCE(EXCLUDED.quote_count, posts.quote_count),
       updated_at = now()
     RETURNING id, external_id, author_external_id, author_handle`,
    [
      post.externalId,
      post.authorExternalId,
      post.authorHandle?.trim() || null,
      post.authorName?.trim() ? post.authorName : null,
      post.availability === "available" ? post.text : null,
      sha256Text(post.text, post.availability),
      post.lang,
      post.url,
      post.postedAt,
      post.conversationId,
      post.availability,
      post.metrics.likeCount,
      post.metrics.repostCount,
      post.metrics.replyCount,
      post.metrics.quoteCount,
      JSON.stringify(post.references),
    ],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Post upsert returned no row");
  if (
    post.authorExternalId !== null &&
    row.author_external_id !== null &&
    post.authorExternalId !== row.author_external_id
  ) {
    throw new Error("identity_conflict");
  }
  await client.query(
    `UPDATE post_edges SET from_post_id = $1
      WHERE platform = 'x' AND from_external_id = $2 AND from_post_id IS NULL`,
    [row.id, post.externalId],
  );
  await client.query(
    `UPDATE post_edges SET to_post_id = $1
      WHERE platform = 'x' AND to_external_id = $2 AND to_post_id IS NULL`,
    [row.id, post.externalId],
  );
  return row;
}

async function reconcilePostLinks(client: SqlClient, post: PostRow): Promise<void> {
  const links = await client.query<{
    watch_target_id: string;
    relations: string[] | null;
    discovered_via: string | null;
    has_scope: boolean;
  }>(
    `SELECT associations.watch_target_id, link.relations, link.discovered_via,
            EXISTS (
              SELECT 1 FROM edge_target_scopes scope
              JOIN post_edges edge ON edge.id = scope.edge_id
              WHERE edge.from_post_id = $1
                AND scope.watch_target_id = associations.watch_target_id
            ) AS has_scope
       FROM (
         SELECT watch_target_id FROM post_target_links WHERE post_id = $1
         UNION
         SELECT scope.watch_target_id
           FROM edge_target_scopes scope
           JOIN post_edges edge ON edge.id = scope.edge_id
          WHERE edge.from_post_id = $1
       ) associations
       LEFT JOIN post_target_links link
         ON link.post_id = $1 AND link.watch_target_id = associations.watch_target_id`,
    [post.id],
  );
  for (const link of links.rows) {
    const target = await client.query<TargetRow>(
      `SELECT external_user_id, handle FROM watch_targets WHERE id = $1`,
      [link.watch_target_id],
    );
    if (!target.rows[0]) continue;
    const identity = classifyAuthorIdentity(
      { authorExternalId: post.author_external_id, authorHandle: post.author_handle },
      { externalId: target.rows[0].external_user_id, handle: target.rows[0].handle },
    );
    if (
      link.discovered_via === "lookup" &&
      !link.has_scope &&
      !(link.relations ?? []).includes("mention")
    ) {
      await client.query(
        `DELETE FROM post_target_links WHERE post_id = $1 AND watch_target_id = $2`,
        [post.id, link.watch_target_id],
      );
      continue;
    }
    const relations = new Set<"authored" | "mention">(
      (link.relations ?? []).filter((relation) => relation === "mention"),
    );
    if (identity === "target") relations.add("authored");
    if (relations.size === 0) {
      await client.query(
        `DELETE FROM post_target_links WHERE post_id = $1 AND watch_target_id = $2`,
        [post.id, link.watch_target_id],
      );
    } else if (link.relations === null) {
      await client.query(
        `INSERT INTO post_target_links (post_id, watch_target_id, relations, discovered_via)
         VALUES ($1, $2, $3, 'lookup')
         ON CONFLICT (post_id, watch_target_id) DO UPDATE SET
           relations = ARRAY(
             SELECT DISTINCT relation
               FROM unnest(post_target_links.relations || EXCLUDED.relations) relation
              ORDER BY relation
           ),
           updated_at = now()`,
        [post.id, link.watch_target_id, [...relations]],
      );
    } else if (
      relations.size !== link.relations.length ||
      [...relations].some((relation) => !link.relations!.includes(relation))
    ) {
      await client.query(
        `UPDATE post_target_links SET relations = $3, updated_at = now()
          WHERE post_id = $1 AND watch_target_id = $2`,
        [post.id, link.watch_target_id, [...relations]],
      );
    }
  }
}

async function findPostId(
  client: SqlClient,
  externalId: string,
  known: ReadonlyMap<string, string>,
): Promise<string> {
  const knownId = known.get(externalId);
  if (knownId) return knownId;
  const result = await client.query<{ id: string }>(
    `SELECT id FROM posts WHERE platform = 'x' AND external_id = $1`,
    [externalId],
  );
  if (!result.rows[0]) throw new Error(`Missing post for target link: ${externalId}`);
  return result.rows[0].id;
}

async function mergeTargetLink(
  client: SqlClient,
  postId: string,
  link: PostTargetLink,
): Promise<void> {
  const post = await client.query<PostRow>(
    `SELECT id, external_id, author_external_id, author_handle FROM posts WHERE id = $1`,
    [postId],
  );
  const target = await client.query<TargetRow>(
    `SELECT external_user_id, handle FROM watch_targets WHERE id = $1`,
    [link.targetId],
  );
  if (!post.rows[0] || !target.rows[0]) throw new Error("Missing post or target for link");
  const identity = classifyAuthorIdentity(
    {
      authorExternalId: post.rows[0].author_external_id,
      authorHandle: post.rows[0].author_handle,
    },
    {
      externalId: target.rows[0].external_user_id,
      handle: target.rows[0].handle,
    },
  );
  const relations = new Set<"authored" | "mention">(
    link.relations.filter((relation) => relation === "mention"),
  );
  if (identity === "target") relations.add("authored");
  const existing = await client.query<{ relations: string[] }>(
    `SELECT relations FROM post_target_links WHERE post_id = $1 AND watch_target_id = $2`,
    [postId, link.targetId],
  );
  for (const relation of existing.rows[0]?.relations ?? []) {
    if (relation === "mention") relations.add("mention");
  }
  if (relations.size === 0) {
    await client.query(
      `DELETE FROM post_target_links WHERE post_id = $1 AND watch_target_id = $2`,
      [postId, link.targetId],
    );
    return;
  }
  await client.query(
    `INSERT INTO post_target_links (post_id, watch_target_id, relations, discovered_via)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (post_id, watch_target_id) DO UPDATE SET
       relations = EXCLUDED.relations,
       discovered_via = CASE
         WHEN post_target_links.discovered_via <> 'lookup'
              AND EXCLUDED.discovered_via = 'lookup'
           THEN post_target_links.discovered_via
         ELSE EXCLUDED.discovered_via
       END,
       updated_at = now()`,
    [postId, link.targetId, [...relations], link.discoveredVia],
  );
  await reconcilePostLinks(client, post.rows[0]);
}

async function upsertEdge(
  client: SqlClient,
  edge: PostEdge,
  knownPosts: ReadonlyMap<string, string>,
): Promise<string> {
  await lockExternalIds(client, [edge.fromExternalId, edge.toExternalId]);
  const fromPostId = knownPosts.get(edge.fromExternalId) ??
    (await findOptionalPostId(client, edge.fromExternalId));
  const toPostId = knownPosts.get(edge.toExternalId) ??
    (await findOptionalPostId(client, edge.toExternalId));
  const result = await client.query<EdgeRow>(
    `INSERT INTO post_edges
       (platform, from_external_id, to_external_id, edge_type, from_post_id, to_post_id)
     VALUES ('x', $1, $2, $3, $4, $5)
     ON CONFLICT (platform, from_external_id, to_external_id, edge_type) DO UPDATE SET
       from_post_id = COALESCE(post_edges.from_post_id, EXCLUDED.from_post_id),
       to_post_id = COALESCE(post_edges.to_post_id, EXCLUDED.to_post_id)
     RETURNING id`,
    [edge.fromExternalId, edge.toExternalId, edge.type, fromPostId, toPostId],
  );
  if (!result.rows[0]) throw new Error("Edge upsert returned no row");
  return result.rows[0].id;
}

async function lockExternalIds(client: SqlClient, externalIds: readonly string[]): Promise<void> {
  for (const externalId of [...new Set(externalIds)].sort()) {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
      [externalId],
    );
  }
}

async function lockEndpointRepairs(client: SqlClient): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(0, hashtext('satya-pulse:endpoint-repair'))`,
  );
}

async function findOptionalPostId(client: SqlClient, externalId: string): Promise<string | null> {
  const result = await client.query<{ id: string }>(
    `SELECT id FROM posts WHERE platform = 'x' AND external_id = $1`,
    [externalId],
  );
  return result.rows[0]?.id ?? null;
}

async function upsertScope(client: SqlClient, scope: EdgeTargetScope): Promise<void> {
  const edgeId = await upsertEdge(
    client,
    {
      fromExternalId: scope.fromExternalId,
      toExternalId: scope.toExternalId,
      type: scope.type,
    },
    new Map(),
  );
  await client.query(
    `INSERT INTO edge_target_scopes
       (edge_id, watch_target_id, root_external_id, attribution, depth)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (edge_id, watch_target_id, root_external_id) DO UPDATE SET
       attribution = EXCLUDED.attribution, depth = EXCLUDED.depth, updated_at = now()`,
    [edgeId, scope.targetId, scope.rootExternalId, scope.attribution, scope.depth],
  );
  const source = await client.query<PostRow>(
    `SELECT id, external_id, author_external_id, author_handle
       FROM posts WHERE platform = 'x' AND external_id = $1`,
    [scope.fromExternalId],
  );
  if (source.rows[0]) await reconcilePostLinks(client, source.rows[0]);
}
