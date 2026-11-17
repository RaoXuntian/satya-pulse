import type { AuthorIdentity, LinkRelation, NormalizedPost } from "../contracts";
import { classifyAuthorIdentity, type TargetIdentity } from "../contracts/identity";

export { classifyAuthorIdentity } from "../contracts/identity";

export function isPureRepost(post: NormalizedPost): boolean {
  return post.references.some((reference) => reference.type === "retweeted") &&
    !post.references.some((reference) => reference.type === "quoted");
}

export function classifyDiscoveryPost(
  post: NormalizedPost,
  target: TargetIdentity,
  stream: "authored_timeline" | "mentions" | "mentions_search",
): {
  readonly identity: AuthorIdentity;
  readonly relations: readonly LinkRelation[];
  readonly reason: "identity_anomaly" | null;
} {
  const identity = classifyAuthorIdentity(post, target);
  if (isPureRepost(post)) return { identity, relations: [], reason: null };
  if (stream === "authored_timeline" && target.externalId !== null &&
      post.authorExternalId !== null && target.externalId !== post.authorExternalId) {
    return { identity, relations: [], reason: "identity_anomaly" };
  }
  const relations: LinkRelation[] = stream === "mentions" || stream === "mentions_search" ? ["mention"] : [];
  if (identity === "target") relations.push("authored");
  return { identity, relations, reason: null };
}

export function validateResolvedIdentity(
  target: TargetIdentity,
  externalId: string,
): "identity_conflict" | null {
  return target.externalId !== null && target.externalId !== externalId ? "identity_conflict" : null;
}
