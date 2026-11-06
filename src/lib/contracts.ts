export type Relation = "authored" | "mention";
export type EdgeType = "replied_to" | "quoted";

export interface WatchTarget {
  id: string;
  handle: string;
  externalUserId?: string;
}

export interface Post {
  id: string;
  externalId: string;
  authorExternalId: string;
  authorHandle: string;
  text: string;
  postedAt: string;
  conversationId?: string;
}

export interface PostTargetLink {
  postId: string;
  watchTargetId: string;
  relations: Relation[];
}

export interface PostEdge {
  fromPostId: string;
  toPostId?: string;
  toExternalId: string;
  watchTargetId: string;
  edgeType: EdgeType;
}

export interface Analysis {
  postId: string;
  analyzerVersion: string;
  sentiment: "positive" | "neutral" | "negative" | "uncertain";
  themes: string[];
}

export function getFeedbackPostIds(
  posts: Post[],
  links: PostTargetLink[],
  edges: PostEdge[],
  target: WatchTarget,
): string[] {
  const postById = new Map(posts.map((post) => [post.id, post]));
  const feedback = new Set<string>();

  for (const link of links) {
    if (link.watchTargetId === target.id && link.relations.includes("mention")) {
      feedback.add(link.postId);
    }
  }

  for (const edge of edges) {
    if (
      edge.watchTargetId === target.id &&
      (edge.edgeType === "replied_to" || edge.edgeType === "quoted")
    ) {
      feedback.add(edge.fromPostId);
    }
  }

  return [...feedback].filter((postId) => {
    const post = postById.get(postId);
    if (!post) return false;
    return (
      (!target.externalUserId || post.authorExternalId !== target.externalUserId) &&
      post.authorHandle.replace(/^@/, "").toLowerCase() !==
        target.handle.replace(/^@/, "").toLowerCase()
    );
  });
}

export interface Checkpoint {
  completedHighWater: string | null;
  range: {
    id: string;
    lowerBound: string | null;
    upperBound: string;
    candidateHighWater: string | null;
  } | null;
  nextPageToken: string | null;
}

export interface CommittedPage {
  rangeId: string;
  nextPageToken: string | null;
  highestSeenId: string | null;
}

export function commitCheckpointPage(
  checkpoint: Checkpoint,
  page: CommittedPage,
): Checkpoint {
  if (!checkpoint.range || checkpoint.range.id !== page.rangeId) {
    throw new Error("Page does not belong to the active checkpoint range");
  }

  const candidateHighWater = [checkpoint.range.candidateHighWater, page.highestSeenId]
    .filter((id): id is string => id !== null)
    .sort((a, b) => (BigInt(a) > BigInt(b) ? -1 : BigInt(a) < BigInt(b) ? 1 : 0))[0] ?? null;

  if (page.nextPageToken !== null) {
    return {
      ...checkpoint,
      range: { ...checkpoint.range, candidateHighWater },
      nextPageToken: page.nextPageToken,
    };
  }

  return {
    completedHighWater: candidateHighWater ?? checkpoint.completedHighWater,
    range: null,
    nextPageToken: null,
  };
}

export function restartCheckpointRange(checkpoint: Checkpoint): Checkpoint {
  if (!checkpoint.range) return checkpoint;
  return { ...checkpoint, nextPageToken: null };
}

export function selectAnalysisCatchUp(
  posts: Post[],
  analyses: Analysis[],
  analyzerVersion: string,
): Post[] {
  const currentByPostId = new Map(
    analyses
      .filter((analysis) => analysis.analyzerVersion === analyzerVersion)
      .map((analysis) => [analysis.postId, analysis]),
  );
  return posts.filter((post) => !currentByPostId.has(post.id));
}
