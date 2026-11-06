import type {
  Attribution,
  AuthorIdentity,
  EdgeType,
  ExternalId,
} from "./domain";

export type AuthorEvidencePost = Pick<
  import("./domain").NormalizedPost,
  "authorExternalId" | "authorHandle"
>;

export interface TargetIdentity {
  readonly externalId: ExternalId | null;
  readonly handle: string | null;
}

export interface AuthorIdentityVectorEvidence {
  readonly post: AuthorEvidencePost;
  readonly target: TargetIdentity;
}

function normalizedHandle(handle: string | null): string | null {
  const normalized = handle?.trim().toLowerCase() ?? "";
  return normalized.length > 0 ? normalized : null;
}

export function classifyAuthorIdentity(
  post: AuthorEvidencePost,
  target: TargetIdentity,
): AuthorIdentity {
  const { externalId: targetExternalId } = target;
  const { authorExternalId } = post;

  if (targetExternalId !== null && authorExternalId !== null) {
    return targetExternalId === authorExternalId ? "target" : "other";
  }

  const targetHandle = normalizedHandle(target.handle);
  const authorHandle = normalizedHandle(post.authorHandle);
  if (targetHandle !== null && authorHandle !== null) {
    return targetHandle === authorHandle ? "target" : "other";
  }

  return "unknown";
}

export interface MembershipEvidence {
  readonly identity: AuthorIdentity;
  readonly hasTargetLink: boolean;
  readonly hasTargetMentionLink: boolean;
  readonly scopedEdges: readonly {
    readonly type: EdgeType;
    readonly attribution: Attribution;
  }[];
}

export function isConfirmedFeedbackMember(
  evidence: MembershipEvidence,
): boolean {
  return (
    evidence.identity === "other" &&
    (evidence.hasTargetMentionLink ||
      evidence.scopedEdges.some(
        ({ type, attribution }) =>
          attribution === "in_focal" &&
          (type === "replied_to" || type === "quoted"),
      ))
  );
}

export function isUnknownIdentityMember(
  evidence: MembershipEvidence,
): boolean {
  return (
    evidence.identity === "unknown" &&
    (evidence.hasTargetLink || evidence.scopedEdges.length > 0)
  );
}
