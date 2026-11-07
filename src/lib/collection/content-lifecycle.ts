import type { NormalizedPost, PageMutationPlan } from "../contracts";
import type { DemoLeaseTransaction, PostgresLeaseTransaction } from "../sync/lease";
import { metadataKey } from "../store";
import { validateExternalId } from "../store/validation";

export interface ContentEvent {
  readonly postExternalId: string;
  readonly availability: "unavailable" | "deleted";
  readonly observedAt: string;
  readonly jobId: string;
  readonly leaseEpoch: string;
}

function event(tx: DemoLeaseTransaction | PostgresLeaseTransaction, post: NormalizedPost, now: string): ContentEvent | null {
  if (post.availability !== "unavailable" && post.availability !== "deleted") return null;
  return {
    postExternalId: post.externalId, availability: post.availability, observedAt: now,
    jobId: tx.token.jobId, leaseEpoch: tx.token.epoch,
  };
}

export function auditDemoContent(
  tx: DemoLeaseTransaction, posts: readonly NormalizedPost[], now: string,
): void {
  for (const post of posts) {
    const row = event(tx, post, now);
    if (!row) continue;
    const key = metadataKey(row.postExternalId, row.availability);
    if (!tx.repositories.metadataGet("contentEvents", key)) tx.repositories.metadataSet("contentEvents", key, row);
  }
}

export async function auditPostgresContent(
  tx: PostgresLeaseTransaction, posts: readonly NormalizedPost[], now: string,
): Promise<void> {
  for (const post of posts) {
    const row = event(tx, post, now);
    if (row) await tx.query(
      `INSERT INTO content_events(post_external_id,availability,observed_at,job_id,lease_epoch)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [row.postExternalId, row.availability, row.observedAt, row.jobId, row.leaseEpoch],
    );
  }
}

export function applyDemoContent(tx: DemoLeaseTransaction, posts: readonly NormalizedPost[], now: string): void {
  for (const post of posts) tx.repositories.upsertPost(post);
  auditDemoContent(tx, posts, now);
}

export async function applyPostgresContent(tx: PostgresLeaseTransaction, posts: readonly NormalizedPost[], now: string): Promise<void> {
  for (const post of posts) await tx.repositories.resolveMissingParent(post.externalId, post);
  await auditPostgresContent(tx, posts, now);
}

function lifecycleCandidate(
  observation: NonNullable<PageMutationPlan["lifecycleObservations"]>[number],
): NormalizedPost {
  validateExternalId(observation.externalId);
  if (observation.availability !== "unavailable" && observation.availability !== "deleted") {
    throw new Error("invalid_lifecycle_observation");
  }
  return {
    externalId: observation.externalId, availability: observation.availability,
    text: null, authorExternalId: null, authorHandle: null, authorName: null,
    lang: null, url: null, postedAt: null, conversationId: null, references: [],
    metrics: { likeCount: null, repostCount: null, replyCount: null, quoteCount: null },
  };
}

export function applyDemoLifecycleObservations(
  tx: DemoLeaseTransaction, observations: NonNullable<PageMutationPlan["lifecycleObservations"]>, now: string,
): void {
  if (!observations.length) return;
  const existing = new Set(tx.repositories.snapshot().posts.map((post) => post.externalId));
  applyDemoContent(tx, observations.map(lifecycleCandidate).filter((post) => existing.has(post.externalId)), now);
}

export async function applyPostgresLifecycleObservations(
  tx: PostgresLeaseTransaction, observations: NonNullable<PageMutationPlan["lifecycleObservations"]>, now: string,
): Promise<void> {
  if (!observations.length) return;
  const candidates = observations.map(lifecycleCandidate);
  await tx.query("SELECT pg_advisory_xact_lock(0, hashtext('satya-pulse:endpoint-repair'))");
  const rows = await tx.query<{ external_id: string }>(
    "SELECT external_id FROM posts WHERE platform='x' AND external_id=ANY($1::text[]) FOR UPDATE",
    [candidates.map((post) => post.externalId)],
  );
  const existing = new Set(rows.rows.map((row) => row.external_id));
  await applyPostgresContent(tx, candidates.filter((post) => existing.has(post.externalId)), now);
}
