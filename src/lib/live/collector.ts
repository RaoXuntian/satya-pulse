import "server-only";
import type {
  LeaseToken, PlatformAdapter, SanitizedProblem, StreamCheckpoint, StreamKey, ValidatedConfigSnapshot,
} from "../contracts";
import type { SqlPool } from "../db/repositories";
import { PostgresLeaseStore } from "../sync/lease";
import { BudgetFailure, SyncBudget } from "../sync/budget";
import { buildPagePlan, commitPostgresPage, emptyPagePlan, readPostgresCheckpoint, type AncestorLookupRow } from "../collection/page-commit";
import { invalidTokenCheckpoint, pageCheckpoint } from "../collection/streams";
import { applyPostgresLookupContinuation, orderOpenLookups, stampPostgresLookupAttempt } from "../collection/ancestors";
import { liveRead, readLiveSnapshot } from "./database";
import type { LiveSettings } from "./config";
import { collectionRefreshFrom, planLiveCollectionWindow } from "./window";
import { errorDetail, retryDelayMs, wait } from "../platforms/x/reliability";

export interface LiveCollectorOptions {
  readonly pool: SqlPool;
  readonly lease: PostgresLeaseStore;
  readonly settings: LiveSettings;
  readonly config: ValidatedConfigSnapshot;
  readonly token: LeaseToken;
  readonly budget: SyncBudget;
  readonly adapter: PlatformAdapter;
  readonly hostDeadline: string;
  readonly targetId: string;
}

export class LiveCollector {
  constructor(private readonly options: LiveCollectorOptions) {}
  snapshot() {
    const { pool, settings, targetId } = this.options;
    return liveRead(pool, settings, client => readLiveSnapshot(client, targetId, settings.retentionDays));
  }
  async collect(stream: StreamKey, lane: "discovery" | "revisit") {
    const { lease, token, budget, config, adapter, settings, targetId, hostDeadline } = this.options;
    const rootId = stream.includes(":") ? stream.split(":")[1] : null;
    let attempts = 0;
    let checkpoint: StreamCheckpoint | null = null;
    let detail: SanitizedProblem | undefined;
    const warnings: SanitizedProblem[] = [];
    const result = (reason: string | null) => ({
      reason, attempts, checkpoint, detail, warnings: [...warnings] as readonly SanitizedProblem[],
    });
    const now = () => new Date().toISOString();
    const phase = (await budget.snapshot(token))[lane];
    const save = async (previous: StreamCheckpoint | null, next: StreamCheckpoint, deadline = phase.deadline) => {
      const saved = await lease.withLease(token, deadline, tx =>
        commitPostgresPage(tx, emptyPagePlan(targetId, stream, previous, next), previous, now()));
      if (saved.kind !== "committed") throw new BudgetFailure(saved.kind);
      if (saved.value !== "committed") throw new Error("invalid_checkpoint");
      checkpoint = next;
    };
    const snapshot = await this.snapshot();
    const target = snapshot.targets[0];
    if (!target?.externalId) return result("invalid_input");
    const root = snapshot.posts.find(post => post.externalId === rootId);
    if (stream.startsWith("replies:") && !root?.conversationId) return result("missing_conversation_id");
    if (rootId && !snapshot.links.some(link => link.targetId === targetId && link.postExternalId === rootId && link.relations.length)) {
      return result("invalid_input");
    }
    const read = await lease.withLease(token, phase.deadline, tx => readPostgresCheckpoint(tx, targetId, stream));
    if (read.kind !== "committed") return result(read.kind);
    checkpoint = read.value;
    if (root && rootId && (root.availability === "deleted" || root.availability === "unavailable") &&
        (stream.startsWith("quotes:") || stream.startsWith("replies:"))) {
      if (!checkpoint || checkpoint.openWindow || checkpoint.status !== "complete") {
        await save(checkpoint, {
          cursorKind: checkpoint?.cursorKind ?? (stream.startsWith("replies:") ? "time" : "snowflake"),
          completedThrough: checkpoint?.completedThrough ?? (stream.startsWith("replies:")
            ? { kind: "time", value: null } : { kind: "snowflake", value: null }),
          status: "complete", reason: null, openWindow: null, updatedAt: now(),
        });
      }
      return result(null);
    }
    const sampledAt = Date.now();
    const refreshFrom = collectionRefreshFrom(
      sampledAt, settings.collectionLookbackHours * 3_600_000, settings.initialReplyFrom);
    const planned = planLiveCollectionWindow({
      checkpoint, stream, now: new Date(sampledAt).toISOString(), overlapMs: config.searchOverlapMs, refreshFrom,
    });
    if (planned === "invalid_checkpoint") return result("invalid_checkpoint");
    await save(checkpoint, planned.checkpoint);
    let failures = 0;
    while (checkpoint?.openWindow) {
      const previous = checkpoint;
      if (attempts >= config.maxPagesPerStream) {
        await save(previous, { ...previous, status: "truncated", reason: "page_or_request_cap", updatedAt: now() });
        return result("truncated");
      }
      const permit = await budget.reserveRequest(token, lane, "fetchPage", now(), hostDeadline);
      if (permit.kind !== "permitted") return result(permit.kind === "exhausted" ? "no_time" : permit.kind);
      const admitted = await lease.withLease(token, permit.permit.deadline, async tx => {
        await tx.query(
          `UPDATE sync_jobs SET collection_streams=jsonb_set(collection_streams,ARRAY[$2],
            jsonb_build_object('attempts',$3::int,'lastAttemptAt',$4::text)) WHERE id=$1`,
          [token.jobId, JSON.stringify([targetId, stream]), attempts + 1, now()],
        );
      });
      if (admitted.kind !== "committed") return result(admitted.kind);
      const response = await budget.runRequest(permit.permit, context => {
        attempts++;
        return adapter.fetchPage({
          targetExternalId: target.externalId!, stream, rootExternalId: rootId,
          conversationId: root?.conversationId ?? null, lowerBound: previous.openWindow!.lowerBound,
          pageToken: previous.openWindow!.pageToken, requestedPageSize: config.requestedPageSize,
          startTime: previous.openWindow!.queryStartTime,
        }, context);
      });
      if (response.ok && response.value.partialErrors?.length) warnings.push(...response.value.partialErrors);
      if (!response.ok) {
        detail = errorDetail(response.error);
        const delay = retryDelayMs({
          code: response.error.code, nowMs: Date.now(), attempt: failures + 1,
          deadlineMs: Date.parse(phase.deadline),
          retryAfter: response.error.retryAfter, rateLimitReset: response.error.rateLimitReset,
        });
        if (delay !== null) { failures += 1; await wait(delay); continue; }
        if (response.error.code === "page_token_invalid") {
          const next = invalidTokenCheckpoint(previous, now());
          await save(previous, next, budget.assertCanCommit(permit.permit));
          if (next.status === "recovery_required") return result("recovery_required");
          failures = 0;
          detail = undefined;
          continue;
        }
        await save(previous, { ...previous, status: "failed", reason: response.error.code, updatedAt: now() },
          budget.assertCanCommit(permit.permit));
        return result(response.error.code);
      }
      const next = pageCheckpoint(previous, response.value, now());
      const saved = await lease.withLease(token, budget.assertCanCommit(permit.permit), async tx => {
        const fresh = await readLiveSnapshot(tx, targetId, settings.retentionDays);
        const built = buildPagePlan({
          target: fresh.targets[0], stream, rootExternalId: rootId, page: response.value,
          snapshot: fresh, previous, next, limits: config,
        });
        const plan = response.value.unavailableResource && rootId && root
          ? {
              ...built,
              lifecycleObservations: [
                ...(built.lifecycleObservations ?? []),
                { externalId: rootId, availability: response.value.unavailableResource },
              ],
            }
          : built;
        const outcome = await commitPostgresPage(tx, plan, previous, now());
        budget.assertResponseActive(permit.permit);
        return outcome;
      });
      if (saved.kind !== "committed") return result(saved.kind);
      if (saved.value !== "committed") return result("invalid_checkpoint");
      checkpoint = next;
      failures = 0;
      detail = undefined;
    }
    return result(null);
  }

  async ancestors(rootId: string) {
    const { targetId, lease, token, budget, adapter, config, hostDeadline } = this.options;
    const attempted = new Set<string>();
    let attempts = 0;
    const now = () => new Date().toISOString();
    while (attempted.size < config.maxLookupIdsPerRoot) {
      const snapshot = await this.snapshot();
      const open = orderOpenLookups(snapshot.metadata.ancestorLookups.map(([, row]) => row as AncestorLookupRow)
        .filter(row => row.rootExternalId === rootId && row.state === "open" && !attempted.has(row.missingExternalId)));
      const ids = open.slice(0, config.maxLookupIdsPerRoot - attempted.size).map(row => row.missingExternalId);
      if (!ids.length) return { attempts, reason: null };
      for (const id of ids) attempted.add(id);
      const permit = await budget.reserveRequest(token, "revisit", "lookupPosts", now(), hostDeadline);
      if (permit.kind !== "permitted") return { attempts, reason: permit.kind === "exhausted" ? "no_time" : permit.kind };
      const stamp = await lease.withLease(token, permit.permit.deadline,
        tx => stampPostgresLookupAttempt(tx, targetId, rootId, ids, now()));
      if (stamp.kind !== "committed") return { attempts, reason: stamp.kind };
      let current = permit.permit;
      let response = await budget.runRequest(current, context => {
        attempts++;
        return adapter.lookupPosts(ids, context);
      });
      let failures = 0;
      while (!response.ok) {
        const delay = retryDelayMs({
          code: response.error.code, nowMs: Date.now(), attempt: failures + 1,
          deadlineMs: Date.parse((await budget.snapshot(token)).revisit.deadline),
          retryAfter: response.error.retryAfter, rateLimitReset: response.error.rateLimitReset,
        });
        if (delay === null) return { attempts, reason: response.error.code };
        failures += 1;
        await wait(delay);
        const next = await budget.reserveRequest(token, "revisit", "lookupPosts", now(), hostDeadline);
        if (next.kind !== "permitted") return { attempts, reason: next.kind === "exhausted" ? "no_time" : next.kind };
        current = next.permit;
        response = await budget.runRequest(current, context => {
          attempts++;
          return adapter.lookupPosts(ids, context);
        });
      }
      const saved = await lease.withLease(token, budget.assertCanCommit(current), async tx => {
        const value = await applyPostgresLookupContinuation(tx, targetId, rootId, ids, response.value, now(), config);
        budget.assertResponseActive(current);
        return value;
      });
      if (saved.kind !== "committed") return { attempts, reason: saved.kind };
      if (saved.value !== "continued") return { attempts, reason: "pending_ancestor" };
    }
    const snapshot = await this.snapshot();
    const remains = snapshot.metadata.ancestorLookups.some(([, value]) => {
      const row = value as AncestorLookupRow;
      return row.rootExternalId === rootId && row.state === "open";
    });
    return { attempts, reason: remains ? "ancestor_lookup_capped" : null };
  }
}
