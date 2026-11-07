import { randomUUID, createHash } from "node:crypto";
import {
  classifyAuthorIdentity,
  type EdgeTargetScope,
  type NormalizedPost,
  type PageMutationPlan,
  type PostEdge,
  type PostTargetLink,
} from "../contracts";
import { validateCheckpoint, validateExternalId } from "./validation";

export interface DemoTarget {
  readonly id: string;
  readonly externalId: string | null;
  readonly handle: string;
}

interface StoredPost {
  readonly id: string;
  readonly value: NormalizedPost;
  readonly textHash: string | null;
}

interface StoredLink {
  readonly postExternalId: string;
  readonly targetId: string;
  readonly relations: Set<"authored" | "mention">;
  discoveredVia: PostTargetLink["discoveredVia"];
}

interface StoredEdge {
  readonly key: string;
  readonly value: PostEdge;
  readonly fromPostId: string | null;
  toPostId: string | null;
}

interface DemoState {
  targets: Map<string, DemoTarget>;
  posts: Map<string, StoredPost>;
  links: Map<string, StoredLink>;
  edges: Map<string, StoredEdge>;
  scopes: Map<string, EdgeTargetScope>;
  roots: Set<string>;
  lookups: Set<string>;
  checkpoints: Map<string, PageMutationPlan["nextCheckpoint"]>;
}

export interface DemoTransaction {
  addTarget(target: DemoTarget): void;
  upsertPost(post: NormalizedPost): string;
  upsertTargetLink(link: PostTargetLink): void;
  upsertEdge(edge: PostEdge): void;
  upsertScope(scope: EdgeTargetScope): void;
  hasCheckpoint(targetId: string, stream: string): boolean;
  requireTarget(targetId: string): void;
  getCheckpoint(
    targetId: string,
    stream: string,
  ): PageMutationPlan["nextCheckpoint"] | undefined;
  setCheckpoint(targetId: string, stream: string, checkpoint: PageMutationPlan["nextCheckpoint"]): void;
  removePendingScope(
    scope: Pick<
      EdgeTargetScope,
      "fromExternalId" | "toExternalId" | "type" | "targetId" | "rootExternalId" | "attribution"
    >,
  ): void;
  enrollRoot(targetId: string, rootExternalId: string): void;
  addLookup(targetId: string, rootExternalId: string, missingExternalId: string): void;
}

interface ActiveDemoTransaction extends DemoTransaction {
  assertUsable(): void;
  close(): void;
}

export interface DemoStoreSnapshot {
  readonly posts: readonly NormalizedPost[];
  readonly links: readonly {
    readonly postExternalId: string;
    readonly targetId: string;
    readonly relations: readonly ("authored" | "mention")[];
  }[];
  readonly edges: readonly {
    readonly edge: PostEdge;
    readonly fromPostId: string | null;
    readonly toPostId: string | null;
  }[];
  readonly scopes: readonly EdgeTargetScope[];
}

function emptyState(): DemoState {
  return {
    targets: new Map(),
    posts: new Map(),
    links: new Map(),
    edges: new Map(),
    scopes: new Map(),
    roots: new Set(),
    lookups: new Set(),
    checkpoints: new Map(),
  };
}

function cloneState(state: DemoState): DemoState {
  return {
    targets: new Map(state.targets),
    posts: new Map(state.posts),
    links: new Map(
      [...state.links].map(([key, link]) => [key, { ...link, relations: new Set(link.relations) }]),
    ),
    edges: new Map([...state.edges].map(([key, edge]) => [key, { ...edge }])),
    scopes: new Map(state.scopes),
    roots: new Set(state.roots),
    lookups: new Set(state.lookups),
    checkpoints: new Map(state.checkpoints),
  };
}

function edgeKey(edge: Pick<PostEdge, "fromExternalId" | "toExternalId" | "type">): string {
  return JSON.stringify([edge.fromExternalId, edge.toExternalId, edge.type]);
}

function linkKey(targetId: string, postExternalId: string): string {
  return JSON.stringify([targetId, postExternalId]);
}

function scopeKey(
  scope: Pick<
    EdgeTargetScope,
    "fromExternalId" | "toExternalId" | "type" | "targetId" | "rootExternalId"
  >,
): string {
  return JSON.stringify([edgeKey(scope), scope.targetId, scope.rootExternalId]);
}

function bodyHash(post: NormalizedPost): string | null {
  if (post.availability !== "available" || post.text === null) return null;
  return createHash("sha256").update(post.text, "utf8").digest("hex");
}

function validateMetrics(metrics: NormalizedPost["metrics"]): void {
  for (const count of Object.values(metrics)) {
    if (count !== null && (!Number.isInteger(count) || count < 0 || count >= 2 ** 63)) {
      throw new Error("invalid_metric_count");
    }
  }
}

function freezePost(post: NormalizedPost): NormalizedPost {
  return Object.freeze({
    ...post,
    references: Object.freeze(post.references.map((reference) => Object.freeze({ ...reference }))),
    metrics: Object.freeze({ ...post.metrics }),
  });
}

function freezeCheckpoint(
  checkpoint: PageMutationPlan["nextCheckpoint"],
): PageMutationPlan["nextCheckpoint"] {
  return Object.freeze({
    ...checkpoint,
    completedThrough: Object.freeze({ ...checkpoint.completedThrough }),
    openWindow: checkpoint.openWindow
      ? Object.freeze({
          ...checkpoint.openWindow,
          lowerBound: Object.freeze({ ...checkpoint.openWindow.lowerBound }),
          candidateHighWater: checkpoint.openWindow.candidateHighWater
            ? Object.freeze({ ...checkpoint.openWindow.candidateHighWater })
            : null,
        })
      : null,
  });
}

function mergedPost(previous: StoredPost | undefined, incoming: NormalizedPost): StoredPost {
  if (
    previous?.value.authorExternalId !== null &&
    previous?.value.authorExternalId !== undefined &&
    incoming.authorExternalId !== null &&
    previous.value.authorExternalId !== incoming.authorExternalId
  ) {
    throw new Error("identity_conflict");
  }
  const prior = previous?.value;
  const priorUnavailable =
    prior?.availability === "unavailable" || prior?.availability === "deleted";
  const availability =
    prior?.availability === "deleted"
      ? "deleted"
      : incoming.availability === "unknown"
        ? prior?.availability ?? "unknown"
        : priorUnavailable && incoming.availability === "available"
          ? prior.availability
          : incoming.availability;
  const text =
    availability !== "available"
      ? null
      : incoming.availability === "available" && incoming.text !== null
        ? incoming.text
        : prior?.availability === "available"
          ? prior.text
          : null;
  const value = freezePost({
    ...incoming,
    authorExternalId: prior?.authorExternalId ?? incoming.authorExternalId,
    authorHandle: incoming.authorHandle?.trim() || prior?.authorHandle?.trim() || null,
    authorName:
      prior?.authorName?.trim() ? prior.authorName : incoming.authorName?.trim() ? incoming.authorName : null,
    availability,
    text,
    references:
      incoming.references.length > 0 ? incoming.references : prior?.references ?? incoming.references,
    lang: incoming.lang ?? prior?.lang ?? null,
    url: incoming.url ?? prior?.url ?? null,
    postedAt: incoming.postedAt ?? prior?.postedAt ?? null,
    conversationId: incoming.conversationId ?? prior?.conversationId ?? null,
    metrics: {
      likeCount: incoming.metrics.likeCount ?? prior?.metrics.likeCount ?? null,
      repostCount: incoming.metrics.repostCount ?? prior?.metrics.repostCount ?? null,
      replyCount: incoming.metrics.replyCount ?? prior?.metrics.replyCount ?? null,
      quoteCount: incoming.metrics.quoteCount ?? prior?.metrics.quoteCount ?? null,
    },
  });
  return {
    id: previous?.id ?? randomUUID(),
    value,
    textHash: bodyHash(value),
  };
}

function targetIdentity(state: DemoState, targetId: string) {
  const target = state.targets.get(targetId);
  if (!target) throw new Error(`Unknown target: ${targetId}`);
  return target;
}

function normalizedHandle(handle: string): string {
  return handle.trim().toLowerCase();
}

function reconcileAuthored(state: DemoState, externalId: string): void {
  const post = state.posts.get(externalId);
  if (!post) return;
  const scopedTargets = new Set(
    [...state.scopes.values()]
      .filter((scope) => scope.fromExternalId === externalId)
      .map((scope) => scope.targetId),
  );
  const targets = new Set([
    ...[...state.links.values()]
      .filter((link) => link.postExternalId === externalId)
      .map((link) => link.targetId),
    ...scopedTargets,
  ]);
  for (const targetId of targets) {
    const key = linkKey(targetId, externalId);
    const link = state.links.get(key);
    if (
      link?.discoveredVia === "lookup" &&
      !link.relations.has("mention") &&
      !scopedTargets.has(targetId)
    ) {
      state.links.delete(key);
      continue;
    }
    const target = targetIdentity(state, targetId);
    const identity = classifyAuthorIdentity(
      {
        authorExternalId: post.value.authorExternalId,
        authorHandle: post.value.authorHandle,
      },
      { externalId: target.externalId, handle: target.handle },
    );
    if (identity === "target") {
      if (link) link.relations.add("authored");
      else {
        state.links.set(key, {
          postExternalId: externalId,
          targetId,
          relations: new Set(["authored"]),
          discoveredVia: "lookup",
        });
      }
    } else if (link) {
      link.relations.delete("authored");
      if (link.relations.size === 0) state.links.delete(key);
    }
  }
}

function makeTransaction(state: DemoState): ActiveDemoTransaction {
  let active = true;
  let failed = false;
  let failure: unknown;
  const ensureActive = () => {
    if (!active) throw new Error("Transaction is closed");
    if (failed) throw failure;
  };
  const transaction: ActiveDemoTransaction = {
    addTarget(target) {
      ensureActive();
      if (target.externalId !== null) validateExternalId(target.externalId);
      if (state.targets.has(target.id)) throw new Error("duplicate_target");
      if (!target.handle.trim()) throw new Error("duplicate_target_identity");
      for (const existing of state.targets.values()) {
        if (
          normalizedHandle(existing.handle) === normalizedHandle(target.handle) ||
          (target.externalId !== null && existing.externalId === target.externalId)
        ) {
          throw new Error("duplicate_target_identity");
        }
      }
      state.targets.set(target.id, Object.freeze({ ...target }));
    },
    upsertPost(post) {
      ensureActive();
      validateExternalId(post.externalId);
      if (post.authorExternalId !== null) validateExternalId(post.authorExternalId);
      if (post.conversationId !== null) validateExternalId(post.conversationId);
      validateMetrics(post.metrics);
      const saved = mergedPost(state.posts.get(post.externalId), post);
      state.posts.set(post.externalId, saved);
      reconcileAuthored(state, post.externalId);
      for (const edge of state.edges.values()) {
        const fromPostId =
          edge.value.fromExternalId === post.externalId ? edge.fromPostId ?? saved.id : edge.fromPostId;
        const toPostId =
          edge.value.toExternalId === post.externalId ? edge.toPostId ?? saved.id : edge.toPostId;
        if (fromPostId !== edge.fromPostId || toPostId !== edge.toPostId) {
          state.edges.set(edge.key, { ...edge, fromPostId, toPostId });
        }
      }
      return saved.id;
    },
    upsertTargetLink(link) {
      ensureActive();
      validateExternalId(link.postExternalId);
      if (!state.posts.has(link.postExternalId)) throw new Error("Missing linked post");
      targetIdentity(state, link.targetId);
      const key = linkKey(link.targetId, link.postExternalId);
      const existing = state.links.get(key);
      const relations = existing?.relations ?? new Set<"authored" | "mention">();
      for (const relation of link.relations) {
        if (relation === "mention") relations.add(relation);
      }
      if (existing) {
        if (!(existing.discoveredVia !== "lookup" && link.discoveredVia === "lookup")) {
          existing.discoveredVia = link.discoveredVia;
        }
      } else {
        state.links.set(key, {
          postExternalId: link.postExternalId,
          targetId: link.targetId,
          relations,
          discoveredVia: link.discoveredVia,
        });
      }
      reconcileAuthored(state, link.postExternalId);
    },
    upsertEdge(edge) {
      ensureActive();
      validateExternalId(edge.fromExternalId);
      validateExternalId(edge.toExternalId);
      const key = edgeKey(edge);
      const existing = state.edges.get(key);
      const source = state.posts.get(edge.fromExternalId);
      const destination = state.posts.get(edge.toExternalId);
      state.edges.set(key, {
        key,
        value: Object.freeze({ ...edge }),
        fromPostId: existing?.fromPostId ?? source?.id ?? null,
        toPostId: existing?.toPostId ?? destination?.id ?? null,
      });
    },
    upsertScope(scope) {
      ensureActive();
      validateExternalId(scope.fromExternalId);
      validateExternalId(scope.toExternalId);
      validateExternalId(scope.rootExternalId);
      if (
        scope.depth !== null &&
        (!Number.isInteger(scope.depth) || scope.depth < 0 || scope.depth > 2_147_483_647)
      ) {
        throw new Error("invalid_scope_depth");
      }
      const key = edgeKey(scope);
      const edge = state.edges.get(key);
      if (!edge) {
        transaction.upsertEdge({
          fromExternalId: scope.fromExternalId,
          toExternalId: scope.toExternalId,
          type: scope.type,
        });
      }
      targetIdentity(state, scope.targetId);
      state.scopes.set(scopeKey(scope), Object.freeze({ ...scope }));
      reconcileAuthored(state, scope.fromExternalId);
    },
    hasCheckpoint(targetId, stream) {
      ensureActive();
      return state.checkpoints.has(JSON.stringify([targetId, stream]));
    },
    getCheckpoint(targetId, stream) {
      ensureActive();
      return state.checkpoints.get(JSON.stringify([targetId, stream]));
    },
    setCheckpoint(targetId, stream, checkpoint) {
      ensureActive();
      targetIdentity(state, targetId);
      validateCheckpoint(checkpoint);
      state.checkpoints.set(JSON.stringify([targetId, stream]), freezeCheckpoint(checkpoint));
    },
    requireTarget(targetId) {
      ensureActive();
      targetIdentity(state, targetId);
    },
    removePendingScope(scope) {
      ensureActive();
      validateExternalId(scope.fromExternalId);
      validateExternalId(scope.toExternalId);
      validateExternalId(scope.rootExternalId);
      const key = scopeKey(scope);
      if (state.scopes.get(key)?.attribution === scope.attribution) {
        state.scopes.delete(key);
        reconcileAuthored(state, scope.fromExternalId);
      }
    },
    enrollRoot(targetId, rootExternalId) {
      ensureActive();
      validateExternalId(rootExternalId);
      targetIdentity(state, targetId);
      state.roots.add(JSON.stringify([targetId, rootExternalId]));
    },
    addLookup(targetId, rootExternalId, missingExternalId) {
      ensureActive();
      validateExternalId(rootExternalId);
      validateExternalId(missingExternalId);
      targetIdentity(state, targetId);
      state.lookups.add(JSON.stringify([targetId, rootExternalId, missingExternalId]));
    },
    assertUsable() {
      ensureActive();
    },
    close() {
      active = false;
    },
  };
  return new Proxy(transaction, {
    get(target, key, receiver) {
      const method = Reflect.get(target, key, receiver);
      if (typeof method !== "function" || key === "close") return method;
      return (...args: unknown[]) => {
        try {
          return Reflect.apply(method, target, args);
        } catch (error) {
          if (!failed) {
            failed = true;
            failure = error;
          }
          throw error;
        }
      };
    },
  });
}

export class DemoStore {
  private state = emptyState();
  private queue: Promise<void> = Promise.resolve();

  get posts(): readonly NormalizedPost[] {
    return Object.freeze([...this.state.posts.values()].map(({ value }) => value));
  }

  textHash(externalId: string): string | null {
    return this.state.posts.get(externalId)?.textHash ?? null;
  }

  async addTarget(target: DemoTarget): Promise<void> {
    await this.transaction((transaction) => transaction.addTarget(target));
  }

  async transaction<T>(operation: (transaction: DemoTransaction) => Promise<T> | T): Promise<T> {
    const prior = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prior;
    const draft = cloneState(this.state);
    const transaction = makeTransaction(draft);
    try {
      const result = await operation(transaction);
      transaction.assertUsable();
      transaction.close();
      this.state = draft;
      return result;
    } finally {
      transaction.close();
      release();
    }
  }

  async commitPage(
    plan: PageMutationPlan,
    expectedCheckpoint = plan.expectedCheckpoint,
  ): Promise<"committed" | "stale"> {
    return this.transaction((transaction) => {
      if (
        expectedCheckpoint.targetId !== plan.expectedCheckpoint.targetId ||
        expectedCheckpoint.stream !== plan.expectedCheckpoint.stream ||
        expectedCheckpoint.windowId !== plan.expectedCheckpoint.windowId ||
        expectedCheckpoint.recoveryGeneration !== plan.expectedCheckpoint.recoveryGeneration
      ) {
        return "stale";
      }
      transaction.requireTarget(expectedCheckpoint.targetId);
      const current = transaction.getCheckpoint(
        expectedCheckpoint.targetId,
        expectedCheckpoint.stream,
      );
      if (
        (current?.openWindow?.windowId ?? null) !== expectedCheckpoint.windowId ||
        (current?.openWindow?.recoveryGeneration ?? null) !== expectedCheckpoint.recoveryGeneration
      ) {
        return "stale";
      }
      for (const post of plan.posts) transaction.upsertPost(post);
      for (const link of plan.targetLinks) transaction.upsertTargetLink(link);
      for (const edge of plan.edges) transaction.upsertEdge(edge);
      for (const scope of plan.scopes) transaction.upsertScope(scope);
      for (const removal of plan.pendingScopeRemovals) {
        transaction.removePendingScope(removal);
      }
      for (const enrollment of plan.rootEnrollments) {
        transaction.enrollRoot(enrollment.targetId, enrollment.rootExternalId);
      }
      for (const lookup of plan.ancestorLookups) {
        transaction.addLookup(lookup.targetId, lookup.rootExternalId, lookup.missingExternalId);
      }
      transaction.setCheckpoint(
        expectedCheckpoint.targetId,
        expectedCheckpoint.stream,
        plan.nextCheckpoint,
      );
      return "committed";
    });
  }

  async enrichPost(post: NormalizedPost): Promise<void> {
    await this.transaction((transaction) => transaction.upsertPost(post));
  }

  async resolveMissingParent(parent: NormalizedPost): Promise<void> {
    await this.transaction((transaction) => transaction.upsertPost(parent));
  }

  snapshot(): DemoStoreSnapshot {
    return Object.freeze({
      posts: this.posts,
      links: Object.freeze(
        [...this.state.links.values()].map((link) =>
          Object.freeze({
            postExternalId: link.postExternalId,
            targetId: link.targetId,
            relations: Object.freeze([...link.relations]),
          }),
        ),
      ),
      edges: Object.freeze(
        [...this.state.edges.values()].map((edge) =>
          Object.freeze({
            edge: edge.value,
            fromPostId: edge.fromPostId,
            toPostId: edge.toPostId,
          }),
        ),
      ),
      scopes: Object.freeze([...this.state.scopes.values()]),
    });
  }

  counts(): Readonly<{ posts: number; links: number; edges: number; scopes: number }> {
    return Object.freeze({
      posts: this.state.posts.size,
      links: this.state.links.size,
      edges: this.state.edges.size,
      scopes: this.state.scopes.size,
    });
  }
}

export function createDemoStore(): DemoStore {
  return new DemoStore();
}
