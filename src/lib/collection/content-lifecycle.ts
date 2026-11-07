import type { NormalizedPost } from "../contracts";
import type { DemoLeaseTransaction, PostgresLeaseTransaction } from "../sync/lease";
import { metadataKey } from "../store";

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
