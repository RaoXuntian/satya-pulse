import type { Attribution, FocalClassification, NormalizedPost, PostEdge, PostTargetLink } from "../contracts";

export interface FocalResult {
  readonly classification: Attribution | FocalClassification;
  readonly depth: number | null;
  readonly immediateEdge: PostEdge | null;
  readonly missingExternalIds: readonly string[];
  readonly reason: "missing_parent" | "cycle" | "safety_limit" | "unknown_ancestry" | null;
}

export function replyParent(post: NormalizedPost): string | null {
  const parents = new Set(post.references.filter((reference) => reference.type === "replied_to").map((reference) => reference.externalId));
  if (parents.size > 1) throw new Error("invalid_payload: contradictory reply parents");
  return parents.values().next().value ?? null;
}

export function classifyFocal(
  candidate: NormalizedPost,
  root: NormalizedPost,
  ancestry: ReadonlyMap<string, NormalizedPost>,
  limits: { readonly maxReplyDepth: number; readonly parentSafetyHops: number },
): FocalResult {
  if (!Number.isSafeInteger(limits.maxReplyDepth) || limits.maxReplyDepth <= 0 ||
      !Number.isSafeInteger(limits.parentSafetyHops) || limits.parentSafetyHops <= 0) {
    throw new Error("invalid_config: focal limits");
  }
  const parent = replyParent(candidate);
  const immediateEdge: PostEdge | null = parent === null ? null : {
    fromExternalId: candidate.externalId, toExternalId: parent, type: "replied_to",
  };
  const result = (
    classification: FocalResult["classification"],
    depth: number | null = null,
    reason: FocalResult["reason"] = null,
    missingExternalIds: readonly string[] = [],
  ): FocalResult => ({ classification, depth, immediateEdge, reason, missingExternalIds });
  if (candidate.externalId === root.externalId) return result("is_focal", 0);
  if (root.conversationId !== null && candidate.conversationId !== null &&
      root.conversationId !== candidate.conversationId) return result("different_conversation");

  const visited = new Set<string>();
  let current = candidate;
  for (let depth = 0; depth <= limits.parentSafetyHops; depth++) {
    if (visited.has(current.externalId)) return result("pending_ancestor", null, "cycle");
    visited.add(current.externalId);
    const parentId = replyParent(current);
    if (parentId === null) {
      return current.availability === "available"
        ? result("out_of_focal")
        : result("pending_ancestor", null, "unknown_ancestry", [current.externalId]);
    }
    if (depth === limits.parentSafetyHops) return result("pending_ancestor", null, "safety_limit");
    if (parentId === root.externalId) {
      const actualDepth = depth + 1;
      return result(actualDepth <= limits.maxReplyDepth ? "in_focal" : "beyond_depth", actualDepth);
    }
    if (visited.has(parentId)) return result("pending_ancestor", null, "cycle");
    const next = ancestry.get(parentId);
    if (!next) return result("pending_ancestor", null, "missing_parent", [parentId]);
    current = next;
  }
  return result("pending_ancestor", null, "safety_limit");
}

export function classifyRootQuote(
  candidate: NormalizedPost,
  targetId: string,
  rootExternalId: string,
  links: readonly PostTargetLink[],
): PostEdge | null {
  const eligible = links.some((link) => link.targetId === targetId &&
    link.postExternalId === rootExternalId &&
    link.relations.some((relation) => relation === "authored" || relation === "mention"));
  return eligible && candidate.externalId !== rootExternalId &&
    candidate.references.some((reference) => reference.type === "quoted" && reference.externalId === rootExternalId)
    ? { fromExternalId: candidate.externalId, toExternalId: rootExternalId, type: "quoted" }
    : null;
}
