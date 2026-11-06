import type { EdgeTargetScope } from "../domain";
import type { PendingScopeRemoval } from "../storage";

export const outOfFocalPendingScopeRemoval: PendingScopeRemoval = {
  targetId: "target-1",
  rootExternalId: "root-1",
  fromExternalId: "reply-1",
  toExternalId: "parent-1",
  type: "replied_to",
  attribution: "pending_ancestor",
  reason: "out_of_focal",
};

export const pendingScopeRemovalScopes: readonly EdgeTargetScope[] = [
  {
    fromExternalId: "reply-1",
    toExternalId: "parent-1",
    type: "replied_to",
    targetId: "target-1",
    rootExternalId: "root-1",
    attribution: "pending_ancestor",
    depth: null,
  },
  {
    fromExternalId: "reply-1",
    toExternalId: "parent-1",
    type: "replied_to",
    targetId: "target-1",
    rootExternalId: "root-2",
    attribution: "pending_ancestor",
    depth: null,
  },
  {
    fromExternalId: "reply-2",
    toExternalId: "parent-2",
    type: "replied_to",
    targetId: "target-1",
    rootExternalId: "root-1",
    attribution: "pending_ancestor",
    depth: null,
  },
];
