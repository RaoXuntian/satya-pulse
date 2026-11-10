import "server-only";
import type {
  Boundary, LeaseToken, PlatformAdapter, StreamCheckpoint, StreamKey, ValidatedConfigSnapshot,
} from "../contracts";
import type { SqlPool } from "../db/repositories";
import { PostgresLeaseStore } from "../sync/lease";
import { BudgetFailure, SyncBudget } from "../sync/budget";
import { buildPagePlan, commitPostgresPage, emptyPagePlan, readPostgresCheckpoint, type AncestorLookupRow } from "../collection/page-commit";
import { invalidTokenCheckpoint, openStreamWindow, pageCheckpoint } from "../collection/streams";
import { applyPostgresLookupContinuation, orderOpenLookups, stampPostgresLookupAttempt } from "../collection/ancestors";
import { liveRead, readLiveSnapshot } from "./database";
import type { LiveSettings } from "./config";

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
    const result = (reason: string | null) => ({ reason, attempts, checkpoint });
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
    const refreshFrom = new Date(Math.max(Date.now() - 86400_000, Date.parse(settings.initialReplyFrom))).toISOString();
    const initial: Boundary = stream.startsWith("replies:")
      ? { kind: "time", value: refreshFrom } : { kind: "snowflake", value: null };
    checkpoint = read.value;
    if (checkpoint?.openWindow && !checkpoint.openWindow.queryStartTime) return result("invalid_checkpoint");
    const opened = openStreamWindow(checkpoint, initial, now(), config.searchOverlapMs, true);
    if (opened.openWindow) {
      const startTime = checkpoint?.openWindow?.queryStartTime ?? refreshFrom;
      await save(checkpoint, { ...opened, openWindow: {
        ...opened.openWindow, queryStartTime: startTime,
        lowerBound: opened.cursorKind === "time"
          ? { kind: "time", value: new Date(Math.max(Date.parse(opened.openWindow.lowerBound.value ?? startTime), Date.parse(startTime))).toISOString() }
          : opened.openWindow.lowerBound,
      } });
    }
    let retried = false;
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
      if (!response.ok) {
        if (response.error.code === "transient_upstream" && !retried) { retried = true; continue; }
        if (response.error.code === "page_token_invalid") {
          const next = invalidTokenCheckpoint(previous, now());
          await save(previous, next, budget.assertCanCommit(permit.permit));
          if (next.status === "recovery_required") return result("recovery_required");
          retried = false;
          continue;
        }
        await save(previous, { ...previous, status: "failed", reason: response.error.code, updatedAt: now() },
          budget.assertCanCommit(permit.permit));
        return result(response.error.code);
      }
      const next = pageCheckpoint(previous, response.value, now());
      const saved = await lease.withLease(token, budget.assertCanCommit(permit.permit), async tx => {
        const fresh = await readLiveSnapshot(tx, targetId, settings.retentionDays);
        const plan = buildPagePlan({
          target: fresh.targets[0], stream, rootExternalId: rootId, page: response.value,
          snapshot: fresh, previous, next, limits: config,
        });
        const outcome = await commitPostgresPage(tx, plan, previous, now());
        budget.assertResponseActive(permit.permit);
        return outcome;
      });
      if (saved.kind !== "committed") return result(saved.kind);
      if (saved.value !== "committed") return result("invalid_checkpoint");
      checkpoint = next;
      retried = false;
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
      let completed = false;
      for (let retry = 0; retry < 2; retry++) {
        const permit = await budget.reserveRequest(token, "revisit", "lookupPosts", now(), hostDeadline);
        if (permit.kind !== "permitted") return { attempts, reason: permit.kind === "exhausted" ? "no_time" : permit.kind };
        const stamp = await lease.withLease(token, permit.permit.deadline,
          tx => stampPostgresLookupAttempt(tx, targetId, rootId, ids, now()));
        if (stamp.kind !== "committed") return { attempts, reason: stamp.kind };
        const response = await budget.runRequest(permit.permit, context => {
          attempts++;
          return adapter.lookupPosts(ids, context);
        });
        if (!response.ok) {
          if (retry === 0 && response.error.code === "transient_upstream") continue;
          return { attempts, reason: response.error.code };
        }
        const saved = await lease.withLease(token, budget.assertCanCommit(permit.permit), async tx => {
          const value = await applyPostgresLookupContinuation(tx, targetId, rootId, ids, response.value, now(), config);
          budget.assertResponseActive(permit.permit);
          return value;
        });
        if (saved.kind !== "committed") return { attempts, reason: saved.kind };
        if (saved.value !== "continued") return { attempts, reason: "pending_ancestor" };
        completed = true;
        break;
      }
      if (!completed) return { attempts, reason: "transient_upstream" };
    }
    const snapshot = await this.snapshot();
    const remains = snapshot.metadata.ancestorLookups.some(([, value]) => {
      const row = value as AncestorLookupRow;
      return row.rootExternalId === rootId && row.state === "open";
    });
    return { attempts, reason: remains ? "ancestor_lookup_capped" : null };
  }
}
