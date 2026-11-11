import type { EdgeTargetScope, NormalizedPost, PageMutationPlan, ValidatedConfigSnapshot } from "../contracts";
import { metadataKey } from "../store";
import { validateExternalId } from "../store/validation";
import { BudgetFailure } from "../sync/budget";
import { systemClocks } from "../sync/clocks";
import type { DemoLeaseTransaction, PostgresLeaseTransaction } from "../sync/lease";
import { classifyFocal, replyParent } from "./classify-focal";
import { isPureRepost } from "./identity";
import { applyDemoContent, applyPostgresContent } from "./content-lifecycle";
import { retryDelayMs, wait } from "../platforms/x/reliability";
import { ensureDemoOpenLookup, ensurePostgresOpenLookup, knownEdges, type AncestorLookupRow } from "./page-commit";
import type { DemoStreamOptions } from "./streams";

type Limits = Pick<ValidatedConfigSnapshot, "maxReplyDepth" | "parentSafetyHops">;
type Relationships = Pick<PageMutationPlan, "edges" | "scopes" | "pendingScopeRemovals">;
type Continuation = "continued" | "unresolved" | "stale";

export function orderOpenLookups(rows: readonly AncestorLookupRow[]): AncestorLookupRow[] {
  return rows.filter((row) => row.state === "open").sort((a, b) => {
    if (a.lastAttemptAt === null && b.lastAttemptAt !== null) return -1;
    if (a.lastAttemptAt !== null && b.lastAttemptAt === null) return 1;
    const time = (a.lastAttemptAt === null ? 0 : Date.parse(a.lastAttemptAt)) -
      (b.lastAttemptAt === null ? 0 : Date.parse(b.lastAttemptAt));
    const created = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    return time || created || (BigInt(a.missingExternalId) < BigInt(b.missingExternalId) ? -1 :
      a.missingExternalId === b.missingExternalId ? 0 : 1);
  });
}

function requestedIds(ids: readonly string[]): Set<string> {
  if (!ids.length || ids.length > 20 || new Set(ids).size !== ids.length) throw new Error("invalid_input");
  ids.forEach(validateExternalId);
  return new Set(ids);
}

function matchedResponse(ids: Set<string>, posts: readonly NormalizedPost[]): boolean {
  const seen = new Set<string>();
  return posts.every((post) => {
    if (!ids.has(post.externalId) || seen.has(post.externalId) || isPureRepost(post)) return false;
    seen.add(post.externalId);
    return true;
  });
}

function reclassify(
  targetId: string, rootExternalId: string, posts: readonly NormalizedPost[],
  scopes: readonly EdgeTargetScope[], parents: readonly NormalizedPost[], limits: Limits,
): Relationships & { readonly nextIds: readonly string[] } {
  const ancestry = new Map(posts.map((post) => [post.externalId, post]));
  const root = ancestry.get(rootExternalId);
  if (!root) throw new Error("invalid_input");
  const pending = scopes.filter((scope) => scope.targetId === targetId &&
    scope.rootExternalId === rootExternalId && scope.attribution === "pending_ancestor" && scope.type === "replied_to");
  const candidates = new Set([...pending.map((scope) => scope.fromExternalId), ...parents.map((post) => post.externalId)]);
  const edges = parents.flatMap(knownEdges);
  const updated: EdgeTargetScope[] = [];
  const removals: PageMutationPlan["pendingScopeRemovals"][number][] = [];
  const nextIds = new Set<string>();
  for (const id of candidates) {
    const candidate = ancestry.get(id);
    if (!candidate) continue;
    const focal = classifyFocal(candidate, root, ancestry, limits);
    if (focal.classification === "out_of_focal" || focal.classification === "different_conversation") {
      for (const scope of pending.filter((scope) => scope.fromExternalId === id)) {
        removals.push({ ...scope, attribution: "pending_ancestor", reason: "out_of_focal" });
      }
    } else if (focal.classification !== "is_focal") {
      if (focal.immediateEdge) {
        edges.push(focal.immediateEdge);
        updated.push({
          ...focal.immediateEdge, targetId, rootExternalId, attribution: focal.classification, depth: focal.depth,
        });
      }
      focal.missingExternalIds.forEach((missing) => nextIds.add(missing));
    }
  }
  return { edges, scopes: updated, pendingScopeRemovals: removals, nextIds: [...nextIds] };
}

function ancestryKnown(post: NormalizedPost): boolean {
  return replyParent(post) !== null || post.availability === "available";
}

function lookupSettled(post: NormalizedPost): boolean {
  return ancestryKnown(post) || post.availability === "deleted" || post.availability === "unavailable";
}

export function applyDemoLookupContinuation(
  tx: DemoLeaseTransaction, targetId: string, rootExternalId: string,
  requested: readonly string[], response: readonly NormalizedPost[], now: string, limits: Limits,
): Continuation {
  const ids = requestedIds(requested);
  const repo = tx.repositories;
  const open = requested.flatMap((id) => {
    const row = repo.metadataGet<AncestorLookupRow>("ancestorLookups", metadataKey(targetId, rootExternalId, id));
    return row?.state === "open" ? [row] : [];
  });
  if (!open.length) return "stale";
  const matches = matchedResponse(ids, response);
  const returned = new Map((matches ? response : []).map((post) => [post.externalId, post]));
  const accepted = open.flatMap((row) => returned.has(row.missingExternalId) ? [returned.get(row.missingExternalId)!] : []);
  if (!accepted.length) {
    for (const row of open) repo.metadataSet("ancestorLookups", metadataKey(targetId, rootExternalId, row.missingExternalId),
      { ...row, lastErrorCode: "invalid_payload" });
    return "unresolved";
  }
  applyDemoContent(tx, accepted, now);
  const snapshot = repo.snapshot();
  const storedParents = accepted.map((post) => snapshot.posts.find((saved) => saved.externalId === post.externalId)!);
  const relationships = reclassify(targetId, rootExternalId, snapshot.posts, snapshot.scopes, storedParents, limits);
  for (const edge of relationships.edges) repo.upsertEdge(edge);
  for (const scope of relationships.scopes) repo.upsertScope(scope);
  for (const removal of relationships.pendingScopeRemovals) repo.removePendingScope(removal);
  for (const missingExternalId of relationships.nextIds) {
    ensureDemoOpenLookup(tx, { targetId, rootExternalId, missingExternalId }, now);
  }
  let continued = false;
  for (const row of open) {
    const parent = storedParents.find((post) => post.externalId === row.missingExternalId);
    const resolved = parent !== undefined && lookupSettled(parent);
    repo.metadataSet("ancestorLookups", metadataKey(targetId, rootExternalId, row.missingExternalId), {
      ...row, state: resolved ? "resolved" : "open",
      lastErrorCode: returned.has(row.missingExternalId) ? null : "invalid_payload",
    });
    continued ||= resolved;
  }
  return continued ? "continued" : "unresolved";
}

export function stampDemoLookupAttempt(
  tx: DemoLeaseTransaction, targetId: string, rootExternalId: string, ids: readonly string[], now: string,
): void {
  requestedIds(ids);
  for (const id of ids) {
    const key = metadataKey(targetId, rootExternalId, id);
    const row = tx.repositories.metadataGet<AncestorLookupRow>("ancestorLookups", key);
    if (row?.state === "open") tx.repositories.metadataSet("ancestorLookups", key, {
      ...row, lastAttemptAt: now, attemptCount: row.attemptCount + 1, lastErrorCode: null,
    });
  }
}

async function postgresScopes(tx: PostgresLeaseTransaction, targetId: string, rootId: string): Promise<readonly EdgeTargetScope[]> {
  return (await tx.query<EdgeTargetScope>(
    `SELECT e.from_external_id AS "fromExternalId",e.to_external_id AS "toExternalId",e.edge_type AS type,
       s.watch_target_id AS "targetId",s.root_external_id AS "rootExternalId",s.attribution,s.depth
     FROM edge_target_scopes s JOIN post_edges e ON s.edge_id=e.id
     WHERE s.watch_target_id=$1 AND s.root_external_id=$2`, [targetId, rootId],
  )).rows;
}

async function postgresAncestry(
  tx: PostgresLeaseTransaction, seeds: readonly string[], hops: number,
): Promise<NormalizedPost[]> {
  // Read only the bounded parent closure of this root's affected sources, never a global table scan.
  return (await tx.query<{ post: NormalizedPost }>(
    `WITH RECURSIVE walk(id,depth,path) AS (
       SELECT id,0,ARRAY[id] FROM unnest($1::text[]) id
       UNION ALL
       SELECT ref->>'externalId',w.depth+1,w.path || (ref->>'externalId')
       FROM walk w JOIN posts p ON p.platform='x' AND p.external_id=w.id
       CROSS JOIN LATERAL jsonb_array_elements(p.post_references) ref
       WHERE ref->>'type'='replied_to' AND w.depth<$2 AND NOT (ref->>'externalId'=ANY(w.path))
     )
     SELECT jsonb_build_object(
       'externalId',p.external_id,'authorExternalId',p.author_external_id,'authorHandle',p.author_handle,
       'authorName',p.author_name,'text',p.text_body,'lang',p.lang,'url',p.url,'postedAt',p.posted_at,
       'conversationId',p.conversation_id,'availability',p.availability,'references',p.post_references,
       'metrics',jsonb_build_object('likeCount',p.like_count,'repostCount',p.repost_count,
         'replyCount',p.reply_count,'quoteCount',p.quote_count)) AS post
     FROM posts p WHERE p.platform='x' AND p.external_id IN (SELECT id FROM walk)`, [seeds, hops],
  )).rows.map((row) => row.post);
}

export async function stampPostgresLookupAttempt(
  tx: PostgresLeaseTransaction, targetId: string, rootExternalId: string, ids: readonly string[], now: string,
): Promise<void> {
  requestedIds(ids);
  await tx.query("SELECT pg_advisory_xact_lock(0, hashtext('satya-pulse:endpoint-repair'))");
  await tx.query(
    `UPDATE ancestor_lookups SET last_attempt_at=$4,attempt_count=attempt_count+1,last_error_code=NULL
     WHERE watch_target_id=$1 AND root_external_id=$2 AND missing_external_id=ANY($3::text[]) AND state='open'`,
    [targetId, rootExternalId, ids, now],
  );
}

export async function applyPostgresLookupContinuation(
  tx: PostgresLeaseTransaction, targetId: string, rootExternalId: string,
  requested: readonly string[], response: readonly NormalizedPost[], now: string, limits: Limits,
): Promise<Continuation> {
  const ids = requestedIds(requested);
  await tx.query("SELECT pg_advisory_xact_lock(0, hashtext('satya-pulse:endpoint-repair'))");
  const open = (await tx.query<{ missing_external_id: string }>(
    `SELECT missing_external_id FROM ancestor_lookups
     WHERE watch_target_id=$1 AND root_external_id=$2 AND missing_external_id=ANY($3::text[]) AND state='open'
     FOR UPDATE`, [targetId, rootExternalId, requested],
  )).rows.map((row) => row.missing_external_id);
  if (!open.length) return "stale";
  const returned = new Map((matchedResponse(ids, response) ? response : []).map((post) => [post.externalId, post]));
  const accepted = open.flatMap((id) => returned.has(id) ? [returned.get(id)!] : []);
  if (!accepted.length) {
    await tx.query(
      `UPDATE ancestor_lookups SET last_error_code='invalid_payload'
       WHERE watch_target_id=$1 AND root_external_id=$2 AND missing_external_id=ANY($3::text[]) AND state='open'`,
      [targetId, rootExternalId, open],
    );
    return "unresolved";
  }
  await applyPostgresContent(tx, accepted, now);
  const scopes = await postgresScopes(tx, targetId, rootExternalId);
  const posts = await postgresAncestry(tx,
    [...new Set([rootExternalId, ...scopes.map((scope) => scope.fromExternalId), ...open])], limits.parentSafetyHops);
  const storedParents = accepted.map((post) => posts.find((saved) => saved.externalId === post.externalId)!);
  const relationships = reclassify(targetId, rootExternalId, posts, scopes, storedParents, limits);
  await tx.repositories.applyRelationships(relationships);
  for (const missingExternalId of relationships.nextIds) {
    await ensurePostgresOpenLookup(tx, { targetId, rootExternalId, missingExternalId }, now);
  }
  let continued = false;
  for (const id of open) {
    const parent = storedParents.find((post) => post.externalId === id);
    const resolved = parent !== undefined && lookupSettled(parent);
    await tx.query(
      `UPDATE ancestor_lookups SET state=$4,last_error_code=$5
       WHERE watch_target_id=$1 AND root_external_id=$2 AND missing_external_id=$3`,
      [targetId, rootExternalId, id, resolved ? "resolved" : "open", returned.has(id) ? null : "invalid_payload"],
    );
    continued ||= resolved;
  }
  return continued ? "continued" : "unresolved";
}

type AncestorJob = Record<string, unknown> & { readonly ancestorVisits?: Record<string, readonly string[]> };

export class DemoAncestorCollector {
  private running = false;
  constructor(private readonly options: DemoStreamOptions) {
    if (options.config.mode !== "demo") throw new Error("live_unavailable");
  }

  async visit(targetId: string, rootExternalId: string) {
    if (this.running) throw new Error("collection_must_be_serial");
    this.running = true;
    const { store, lease, budget, token, adapter, config, verifiedHostDeadline } = this.options;
    const clocks = this.options.clocks ?? systemClocks;
    const now = () => new Date(clocks.wallNow()).toISOString();
    const key = metadataKey(targetId, rootExternalId);
    let attempts = 0;
    const requested: string[] = [];
    const open = () => orderOpenLookups(store.snapshot().metadata.ancestorLookups
      .map(([, row]) => row as AncestorLookupRow).filter((row) => row.targetId === targetId && row.rootExternalId === rootExternalId));
    const outcome = (reason: string | null) => ({ reason, attempts, requestedIds: requested, openCount: open().length });
    try {
      validateExternalId(rootExternalId);
      while (true) {
        const job = store.snapshot().metadata.jobs.find(([id]) => id === token.jobId)?.[1] as AncestorJob;
        const used = job.ancestorVisits?.[key] ?? [];
        const candidates = open().filter((row) => !used.includes(row.missingExternalId));
        if (!candidates.length) return outcome(open().length ? "unresolved" : null);
        const remaining = Math.min(20, config.maxLookupIdsPerRoot) - used.length;
        if (remaining <= 0) return outcome("ancestor_lookup_capped");
        const ids = candidates.slice(0, remaining).map((row) => row.missingExternalId);
        const grant = await budget.reserveRequest(token, "revisit", "lookupPosts", now(), verifiedHostDeadline);
        if (grant.kind !== "permitted") return outcome(grant.kind === "exhausted" ? "no_time" : grant.kind);
        const admitted = await lease.withLease(token, grant.permit.deadline, async (tx) => {
          const current = tx.repositories.metadataGet<AncestorJob>("jobs", token.jobId)!;
          const visited = current.ancestorVisits?.[key] ?? [];
          const fresh = ids.filter((id) => !visited.includes(id) &&
            tx.repositories.metadataGet<AncestorLookupRow>("ancestorLookups", metadataKey(targetId, rootExternalId, id))?.state === "open")
            .slice(0, Math.max(0, Math.min(20, config.maxLookupIdsPerRoot) - visited.length));
          if (!fresh.length) return fresh;
          tx.repositories.metadataSet("jobs", token.jobId, {
            ...current, ancestorVisits: { ...current.ancestorVisits, [key]: [...visited, ...fresh] },
          });
          stampDemoLookupAttempt(tx, targetId, rootExternalId, fresh, now());
          return fresh;
        });
        if (admitted.kind !== "committed") return outcome(admitted.kind);
        if (!admitted.value.length) return outcome("stale");
        let permit = grant.permit;
        let response = await budget.runRequest(permit, (context) => {
          attempts++;
          requested.push(...admitted.value);
          return adapter.lookupPosts(admitted.value, context);
        });
        let failures = 0;
        while (!response.ok) {
          const delay = retryDelayMs({
            code: response.error.code, nowMs: clocks.wallNow(), attempt: failures + 1,
            deadlineMs: Date.parse((await budget.snapshot(token)).revisit.deadline),
            retryAfter: response.error.retryAfter, rateLimitReset: response.error.rateLimitReset,
          });
          if (delay === null) break;
          failures += 1;
          await wait(delay);
          const next = await budget.reserveRequest(token, "revisit", "lookupPosts", now(), verifiedHostDeadline);
          if (next.kind !== "permitted") break;
          permit = next.permit;
          response = await budget.runRequest(permit, (context) => {
            attempts++;
            return adapter.lookupPosts(admitted.value, context);
          });
        }
        const committed = await lease.withLease(token, budget.assertCanCommit(permit), async (tx) => {
          let result: Continuation = "unresolved";
          if (response.ok) result = applyDemoLookupContinuation(
            tx, targetId, rootExternalId, admitted.value, response.value, now(), config,
          );
          else for (const id of admitted.value) {
            const lookupKey = metadataKey(targetId, rootExternalId, id);
            const row = tx.repositories.metadataGet<AncestorLookupRow>("ancestorLookups", lookupKey);
            if (row?.state === "open") tx.repositories.metadataSet("ancestorLookups", lookupKey, { ...row, lastErrorCode: response.error.code });
          }
          budget.assertResponseActive(permit);
          return result;
        });
        if (committed.kind !== "committed") return outcome(committed.kind);
        if (committed.value === "stale") return outcome("stale");
        if (!response.ok) return outcome(response.error.code);
      }
    } catch (error) {
      return outcome(error instanceof BudgetFailure ? error.code :
        error instanceof Error && error.message === "invalid_input" ? "invalid_input" : "transaction_failed");
    } finally { this.running = false; }
  }
}
