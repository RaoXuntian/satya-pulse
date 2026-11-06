import type { AuthorIdentity } from "../domain";
import type {
  AuthorIdentityVectorEvidence,
  MembershipEvidence,
} from "../identity";

export interface AuthorIdentityVector {
  readonly name: string;
  readonly evidence: AuthorIdentityVectorEvidence;
  readonly expected: AuthorIdentity;
}

export const authorIdentityVectors: readonly AuthorIdentityVector[] = [
  {
    name: "matching known IDs override conflicting handles",
    evidence: {
      target: { externalId: "100", handle: "target" },
      post: { authorExternalId: "100", authorHandle: "different" },
    },
    expected: "target",
  },
  {
    name: "different known IDs override matching handles",
    evidence: {
      target: { externalId: "100", handle: "same" },
      post: { authorExternalId: "200", authorHandle: "same" },
    },
    expected: "other",
  },
  {
    name: "matching handles classify target when an ID is absent",
    evidence: {
      target: { externalId: "100", handle: " Target " },
      post: { authorExternalId: null, authorHandle: "target" },
    },
    expected: "target",
  },
  {
    name: "different handles classify other when an ID is absent",
    evidence: {
      target: { externalId: null, handle: "target" },
      post: { authorExternalId: "200", authorHandle: "other" },
    },
    expected: "other",
  },
  {
    name: "one incomparable ID and a blank handle remain unknown",
    evidence: {
      target: { externalId: "100", handle: "target" },
      post: { authorExternalId: null, authorHandle: "   " },
    },
    expected: "unknown",
  },
  {
    name: "both author identity fields absent remain unknown",
    evidence: {
      target: { externalId: "100", handle: "target" },
      post: { authorExternalId: null, authorHandle: null },
    },
    expected: "unknown",
  },
] as const;

export interface MembershipVector {
  readonly name: string;
  readonly evidence: MembershipEvidence;
  readonly inFeedbackC: boolean;
  readonly inUnknownIdentityU: boolean;
}

export const membershipVectors: readonly MembershipVector[] = [
  {
    name: "other author with mention belongs to C",
    evidence: {
      identity: "other",
      hasTargetLink: true,
      hasTargetMentionLink: true,
      scopedEdges: [],
    },
    inFeedbackC: true,
    inUnknownIdentityU: false,
  },
  {
    name: "other author with in-focal reply belongs to C",
    evidence: {
      identity: "other",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [{ type: "replied_to", attribution: "in_focal" }],
    },
    inFeedbackC: true,
    inUnknownIdentityU: false,
  },
  {
    name: "other author with in-focal quote belongs to C",
    evidence: {
      identity: "other",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [{ type: "quoted", attribution: "in_focal" }],
    },
    inFeedbackC: true,
    inUnknownIdentityU: false,
  },
  {
    name: "unknown author with multiple in-focal edges belongs to U only",
    evidence: {
      identity: "unknown",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [
        { type: "replied_to", attribution: "in_focal" },
        { type: "quoted", attribution: "in_focal" },
      ],
    },
    inFeedbackC: false,
    inUnknownIdentityU: true,
  },
  {
    name: "unknown author with a mention belongs to U only",
    evidence: {
      identity: "unknown",
      hasTargetLink: true,
      hasTargetMentionLink: true,
      scopedEdges: [],
    },
    inFeedbackC: false,
    inUnknownIdentityU: true,
  },
  {
    name: "unknown author with an in-focal reply belongs to U only",
    evidence: {
      identity: "unknown",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [{ type: "replied_to", attribution: "in_focal" }],
    },
    inFeedbackC: false,
    inUnknownIdentityU: true,
  },
  {
    name: "unknown author with an in-focal quote belongs to U only",
    evidence: {
      identity: "unknown",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [{ type: "quoted", attribution: "in_focal" }],
    },
    inFeedbackC: false,
    inUnknownIdentityU: true,
  },
  {
    name: "pending other reply is not confirmed feedback",
    evidence: {
      identity: "other",
      hasTargetLink: false,
      hasTargetMentionLink: false,
      scopedEdges: [{ type: "replied_to", attribution: "pending_ancestor" }],
    },
    inFeedbackC: false,
    inUnknownIdentityU: false,
  },
  {
    name: "other author with authored-only link is not feedback",
    evidence: {
      identity: "other",
      hasTargetLink: true,
      hasTargetMentionLink: false,
      scopedEdges: [],
    },
    inFeedbackC: false,
    inUnknownIdentityU: false,
  },
  {
    name: "target author is not feedback",
    evidence: {
      identity: "target",
      hasTargetLink: true,
      hasTargetMentionLink: true,
      scopedEdges: [],
    },
    inFeedbackC: false,
    inUnknownIdentityU: false,
  },
] as const;
