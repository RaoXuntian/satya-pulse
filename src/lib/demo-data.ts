import type { Analysis, Post, PostEdge, PostTargetLink, WatchTarget } from "./contracts";

export const demoTarget: WatchTarget = {
  id: "target-satya",
  handle: "satyanadella",
  externalUserId: "user-satya",
};

export const demoPosts: Post[] = [
  {
    id: "post-root-1",
    externalId: "100000000000000001",
    authorExternalId: "user-satya",
    authorHandle: "satyanadella",
    text: "Building helpful AI experiences means listening closely to the people who use them.",
    postedAt: "2026-11-05T16:30:00Z",
    conversationId: "100000000000000001",
  },
  {
    id: "post-reply-mention",
    externalId: "100000000000000002",
    authorExternalId: "user-customer",
    authorHandle: "cloudbuilder",
    text: "@satyanadella Copilot saved our team hours this week.",
    postedAt: "2026-11-05T17:05:00Z",
    conversationId: "conversation-mention-reply",
  },
  {
    id: "post-reply",
    externalId: "100000000000000003",
    authorExternalId: "user-customer",
    authorHandle: "cloudbuilder",
    text: "The workflow is much smoother now.",
    postedAt: "2026-11-05T17:18:00Z",
    conversationId: "conversation-mention-reply",
  },
  {
    id: "post-multi-relation",
    externalId: "100000000000000004",
    authorExternalId: "user-analyst",
    authorHandle: "productnotes",
    text: "A thoughtful direction for responsible AI. Quoting the update for context.",
    postedAt: "2026-11-04T13:42:00Z",
    conversationId: "100000000000000004",
  },
  {
    id: "post-quote",
    externalId: "100000000000000005",
    authorExternalId: "user-builder",
    authorHandle: "buildwithai",
    text: "Interesting perspective on AI in the workplace.",
    postedAt: "2026-11-03T09:10:00Z",
    conversationId: "100000000000000005",
  },
];

export const demoLinks: PostTargetLink[] = [
  { postId: "post-root-1", watchTargetId: demoTarget.id, relations: ["authored"] },
  { postId: "post-reply-mention", watchTargetId: demoTarget.id, relations: ["mention"] },
  {
    postId: "post-multi-relation",
    watchTargetId: demoTarget.id,
    relations: ["mention"],
  },
];

export const demoEdges: PostEdge[] = [
  {
    fromPostId: "post-reply-mention",
    toExternalId: "focal-mention-root",
    watchTargetId: demoTarget.id,
    edgeType: "replied_to",
  },
  {
    fromPostId: "post-reply",
    toPostId: "post-reply-mention",
    toExternalId: demoPosts[1].externalId,
    watchTargetId: demoTarget.id,
    edgeType: "replied_to",
  },
  {
    fromPostId: "post-multi-relation",
    toExternalId: demoPosts[0].externalId,
    watchTargetId: demoTarget.id,
    edgeType: "quoted",
  },
  {
    fromPostId: "post-quote",
    toExternalId: demoPosts[0].externalId,
    watchTargetId: demoTarget.id,
    edgeType: "quoted",
  },
];

export const demoAnalyses: Analysis[] = [
  {
    postId: "post-reply-mention",
    analyzerVersion: "heuristic-v1",
    sentiment: "positive",
    themes: ["ai/copilot"],
  },
  {
    postId: "post-multi-relation",
    analyzerVersion: "heuristic-v1",
    sentiment: "positive",
    themes: ["ai/copilot"],
  },
];
