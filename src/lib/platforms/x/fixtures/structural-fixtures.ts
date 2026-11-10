import type { EdgeTargetScope, PostEdge } from "../../../contracts/domain";

/**
 * Normalized graph evidence for later collection tasks.
 * Attribution labels are fixture expectations, not a focal classifier.
 */
export const sharedReplyEdge: PostEdge = {
  fromExternalId: "1201",
  toExternalId: "1100",
  type: "replied_to",
};

export const sharedReplyScopes: readonly EdgeTargetScope[] = [
  {
    fromExternalId: "1201",
    toExternalId: "1100",
    type: "replied_to",
    targetId: "fixture-target-a",
    rootExternalId: "1100",
    attribution: "in_focal",
    depth: 1,
  },
  {
    fromExternalId: "1201",
    toExternalId: "1100",
    type: "replied_to",
    targetId: "fixture-target-b",
    rootExternalId: "1100",
    attribution: "in_focal",
    depth: 1,
  },
];

export const conversationBranchNotes = {
  focalRoot: "1100",
  directReply: { id: "1201", parent: "1100" },
  depthTwo: { id: "1202", parent: "1201" },
  depthThree: { id: "1203", parent: "1202" },
  depthFour: { id: "1204", parent: "1203" },
  sibling: { id: "1300", parent: "1000" },
  missingAncestor: { id: "1400", parent: "1399" },
  cycle: [
    { id: "1501", parent: "1502" },
    { id: "1502", parent: "1501" },
  ],
} as const;
