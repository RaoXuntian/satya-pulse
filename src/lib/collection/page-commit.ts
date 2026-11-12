import type {
  NormalizedPage, NormalizedPost, PageMutationPlan, PostEdge, StreamCheckpoint, StreamKey,
  ValidatedConfigSnapshot,
} from "../contracts";
import type { TargetIdentity } from "../contracts/identity";
import type { DemoLeaseTransaction, PostgresLeaseTransaction } from "../sync/lease";
import { metadataKey, type DemoStoreSnapshot } from "../store";
import { classifyDiscoveryPost, isPureRepost } from "./identity";
import { classifyFocal, classifyRootQuote } from "./classify-focal";
import {
  applyDemoLifecycleObservations, applyPostgresLifecycleObservations, auditDemoContent, auditPostgresContent,
} from "./content-lifecycle";
import { enrollDemoRoots, enrollPostgresRoots } from "./revisit";

export type CollectionSnapshot = Pick<DemoStoreSnapshot, "posts" | "links" | "scopes">;
export type CollectionTarget = TargetIdentity & { readonly id: string };

// Internal persisted scheduler rows, not parallel transport contracts.
export interface RevisitRootRow {
  readonly targetId: string;
  readonly rootExternalId: string;
  readonly status: "active" | "expired";
  readonly enrolledAt: string;
  readonly expiresAt: string;
  readonly dueAt: string;
  readonly emptyStreak: number;
  readonly lastVisitAt: string | null;
  readonly lastEngagementAt: string | null;
  readonly lastAttemptAt: string | null;
  readonly lastAttemptSequence: string;
  readonly gapWarning: boolean;
}

export interface AncestorLookupRow {
  readonly targetId: string;
  readonly rootExternalId: string;
  readonly missingExternalId: string;
  readonly state: "open" | "resolved";
  readonly createdAt: string;
  readonly lastAttemptAt: string | null;
  readonly attemptCount: number;
  readonly lastErrorCode: string | null;
}

export function knownEdges(post: NormalizedPost): PostEdge[] {
  return post.references.flatMap((reference) => reference.type === "retweeted" ? [] : [{
    fromExternalId: post.externalId, toExternalId: reference.externalId, type: reference.type,
  }]);
}

export function checkpointExpectation(targetId: string, stream: StreamKey, previous: StreamCheckpoint | null) {
  return {
    targetId, stream, windowId: previous?.openWindow?.windowId ?? null,
    recoveryGeneration: previous?.openWindow?.recoveryGeneration ?? null,
  };
}

export function emptyPagePlan(
  targetId: string, stream: StreamKey, previous: StreamCheckpoint | null, next: StreamCheckpoint,
): PageMutationPlan {
  return {
    posts: [], targetLinks: [], edges: [], scopes: [], pendingScopeRemovals: [],
    rootEnrollments: [], ancestorLookups: [],
    expectedCheckpoint: checkpointExpectation(targetId, stream, previous), nextCheckpoint: next,
  };
}

export function buildPagePlan(input: {
  readonly target: CollectionTarget;
  readonly stream: StreamKey;
  readonly rootExternalId: string | null;
  readonly page: NormalizedPage;
  readonly snapshot: CollectionSnapshot;
  readonly previous: StreamCheckpoint;
  readonly next: StreamCheckpoint;
  readonly limits: Pick<ValidatedConfigSnapshot, "maxReplyDepth" | "parentSafetyHops">;
}): PageMutationPlan {
  const { target, stream, page, snapshot, previous, next, limits } = input;
  const posts: NormalizedPost[] = [];
  const targetLinks: PageMutationPlan["targetLinks"][number][] = [];
  const edges: PostEdge[] = [];
  const scopes: PageMutationPlan["scopes"][number][] = [];
  const removals: PageMutationPlan["pendingScopeRemovals"][number][] = [];
  const rootEnrollments: PageMutationPlan["rootEnrollments"][number][] = [];
  const lookups: PageMutationPlan["ancestorLookups"][number][] = [];
  const ancestry = new Map(snapshot.posts.map((post) => [post.externalId, post]));
  for (const post of page.posts) {
    const stored = ancestry.get(post.externalId);
    // Sparse responses must not discard already verified structural evidence.
    ancestry.set(post.externalId, {
      ...post,
      authorExternalId: post.authorExternalId ?? stored?.authorExternalId ?? null,
      authorHandle: post.authorHandle?.trim() ? post.authorHandle : stored?.authorHandle ?? null,
      conversationId: post.conversationId ?? stored?.conversationId ?? null,
      references: post.references.length ? post.references : stored?.references ?? [],
      availability: stored?.availability === "deleted" || stored?.availability === "unavailable"
        ? stored.availability : post.availability === "unknown" ? stored?.availability ?? "unknown" : post.availability,
    });
  }
  const root = input.rootExternalId === null ? null : ancestry.get(input.rootExternalId);
  if (stream !== "authored_timeline" && stream !== "mentions" && stream !== "mentions_search" && !root) throw new Error("invalid_input");
  if (root && !snapshot.links.some((link) => link.targetId === target.id &&
      link.postExternalId === root.externalId && link.relations.length > 0)) throw new Error("invalid_input");
  for (const candidate of page.posts) {
    if (isPureRepost(candidate)) continue;
    if (stream === "authored_timeline" || stream === "mentions" || stream === "mentions_search") {
      const discovered = classifyDiscoveryPost(ancestry.get(candidate.externalId)!, target, stream);
      if (discovered.reason) throw new Error(discovered.reason);
      if (!discovered.relations.length) continue;
      posts.push(candidate);
      targetLinks.push({
        postExternalId: candidate.externalId, targetId: target.id,
        relations: discovered.relations as ["authored" | "mention", ...("authored" | "mention")[]],
        discoveredVia: stream === "mentions_search" ? "search" : stream === "mentions" ? "mentions" : "timeline",
      });
      rootEnrollments.push({ targetId: target.id, rootExternalId: candidate.externalId });
    } else if (stream.startsWith("quotes:")) {
      const edge = classifyRootQuote(ancestry.get(candidate.externalId)!, target.id, root!.externalId,
        snapshot.links.map((link) => ({
          ...link, relations: link.relations as ["authored" | "mention", ...("authored" | "mention")[]],
          discoveredVia: "lookup" as const,
        })));
      if (!edge) continue;
      posts.push(candidate);
      scopes.push({ ...edge, targetId: target.id, rootExternalId: root!.externalId, attribution: "in_focal", depth: 1 });
    } else {
      const focal = classifyFocal(ancestry.get(candidate.externalId)!, root!, ancestry, limits);
      if (focal.classification === "out_of_focal" || focal.classification === "different_conversation") {
        for (const scope of snapshot.scopes) {
          if (scope.targetId === target.id && scope.rootExternalId === root!.externalId &&
              scope.fromExternalId === candidate.externalId && scope.attribution === "pending_ancestor") {
            removals.push({ ...scope, attribution: "pending_ancestor", reason: "out_of_focal" });
          }
        }
        continue;
      }
      if (focal.classification === "is_focal") continue;
      posts.push(candidate);
      if (focal.immediateEdge) scopes.push({
        ...focal.immediateEdge, targetId: target.id, rootExternalId: root!.externalId,
        attribution: focal.classification, depth: focal.depth,
      });
      for (const missingExternalId of focal.missingExternalIds) lookups.push({
        targetId: target.id, rootExternalId: root!.externalId, missingExternalId,
      });
    }
    edges.push(...knownEdges(ancestry.get(candidate.externalId)!));
  }
  const retained = new Set(posts.map((post) => post.externalId));
  const stored = new Set(snapshot.posts.map((post) => post.externalId));
  const lifecycleObservations = page.posts.flatMap((post) =>
    !retained.has(post.externalId) && stored.has(post.externalId) &&
      (post.availability === "unavailable" || post.availability === "deleted")
      ? [{ externalId: post.externalId, availability: post.availability }] : []);
  return {
    posts, lifecycleObservations, targetLinks, edges, scopes, pendingScopeRemovals: removals, rootEnrollments,
    ancestorLookups: lookups, expectedCheckpoint: checkpointExpectation(target.id, stream, previous),
    nextCheckpoint: next,
  };
}

export function sameCheckpoint(a: StreamCheckpoint | null, b: StreamCheckpoint | null): boolean {
  if (a === null || b === null) return a === b;
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value !== null && typeof value === "object") return `{${Object.entries(value)
      .sort(([x], [y]) => x.localeCompare(y)).map(([key, item]) => `${key}:${canonical(item)}`).join(",")}}`;
    return JSON.stringify(value);
  };
  // PG owns updated_at; compare the entire semantic continuation, not only its window ID.
  return canonical({ ...a, updatedAt: null }) === canonical({ ...b, updatedAt: null });
}

export function newLookup(
  lookup: PageMutationPlan["ancestorLookups"][number], now: string,
): AncestorLookupRow {
  return { ...lookup, state: "open", createdAt: now, lastAttemptAt: null, attemptCount: 0, lastErrorCode: null };
}

export function ensureDemoOpenLookup(
  tx: DemoLeaseTransaction, lookup: PageMutationPlan["ancestorLookups"][number], now: string,
): void {
  const key = metadataKey(lookup.targetId, lookup.rootExternalId, lookup.missingExternalId);
  const prior = tx.repositories.metadataGet<AncestorLookupRow>("ancestorLookups", key);
  if (!prior?.createdAt) tx.repositories.metadataSet("ancestorLookups", key, newLookup(lookup, now));
  else if (prior.state === "resolved") tx.repositories.metadataSet("ancestorLookups", key, { ...prior, state: "open" });
}

export async function ensurePostgresOpenLookup(
  tx: PostgresLeaseTransaction, lookup: PageMutationPlan["ancestorLookups"][number], now: string,
): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(0, hashtext('satya-pulse:endpoint-repair'))");
  await tx.query(
    `INSERT INTO ancestor_lookups (watch_target_id,root_external_id,missing_external_id,state,created_at)
     VALUES ($1,$2,$3,'open',$4)
     ON CONFLICT (watch_target_id,root_external_id,missing_external_id)
     DO UPDATE SET state='open' WHERE ancestor_lookups.state='resolved'`,
    [lookup.targetId, lookup.rootExternalId, lookup.missingExternalId, now],
  );
}

export function commitDemoPage(
  tx: DemoLeaseTransaction, plan: PageMutationPlan, previous: StreamCheckpoint | null, now: string,
): "committed" | "stale" {
  const repo = tx.repositories;
  const { targetId, stream } = plan.expectedCheckpoint;
  if (!sameCheckpoint(repo.getCheckpoint(targetId, stream) ?? null, previous)) return "stale";
  enrollDemoRoots(tx, plan.rootEnrollments, now);
  for (const lookup of plan.ancestorLookups) ensureDemoOpenLookup(tx, lookup, now);
  // Checkpoint is the last repository mutation, on the same copy-on-write draft.
  applyDemoLifecycleObservations(tx, plan.lifecycleObservations ?? [], now);
  auditDemoContent(tx, plan.posts, now);
  if (repo.commitPage({ ...plan, lifecycleObservations: [] }) !== "committed") throw new Error("invalid_checkpoint");
  return "committed";
}

export async function readPostgresCheckpoint(
  tx: PostgresLeaseTransaction, targetId: string, stream: StreamKey,
): Promise<StreamCheckpoint | null> {
  await tx.query("SELECT pg_advisory_xact_lock(0, hashtext('satya-pulse:endpoint-repair'))");
  const result = await tx.query<{
    cursor_kind: StreamCheckpoint["cursorKind"]; completed_through: StreamCheckpoint["completedThrough"];
    open_window: StreamCheckpoint["openWindow"]; stream_status: StreamCheckpoint["status"];
    reason: string | null; updated_at: Date;
  }>("SELECT * FROM sync_checkpoints WHERE watch_target_id=$1 AND stream_key=$2 FOR UPDATE", [targetId, stream]);
  const row = result.rows[0];
  return row ? {
    cursorKind: row.cursor_kind, completedThrough: row.completed_through, openWindow: row.open_window,
    status: row.stream_status, reason: row.reason, updatedAt: row.updated_at.toISOString(),
  } : null;
}

export async function commitPostgresPage(
  tx: PostgresLeaseTransaction, plan: PageMutationPlan, previous: StreamCheckpoint | null, now: string,
): Promise<"committed" | "stale"> {
  const { targetId, stream } = plan.expectedCheckpoint;
  if (!sameCheckpoint(await readPostgresCheckpoint(tx, targetId, stream), previous)) return "stale";
  await enrollPostgresRoots(tx, plan.rootEnrollments, now);
  for (const lookup of plan.ancestorLookups) await ensurePostgresOpenLookup(tx, lookup, now);
  await applyPostgresLifecycleObservations(tx, plan.lifecycleObservations ?? [], now);
  await auditPostgresContent(tx, plan.posts, now);
  if (await tx.repositories.commitPage({ ...plan, lifecycleObservations: [] }) !== "committed") throw new Error("invalid_checkpoint");
  return "committed";
}
