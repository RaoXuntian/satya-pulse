import "server-only";
import type { ErrorCode } from "../contracts";

export type Activity = "demo" | "live_read" | "x_http" | "live_sync" | "live_acceptance" | "publication";
export type Permission =
  | "implementation_assignment" | "synthetic_isolation" | "read_approval"
  | "database_identity" | "http_authorization" | "endpoint_capabilities"
  | "window_scope" | "host_capabilities" | "content_policy"
  | "quality_evaluation" | "live_acceptance" | "publication_approval";

export interface ActivityScope {
  readonly designRevision: string;
  readonly environmentId: string;
  readonly targetId: string;
  readonly databaseIdentity: string | null;
  readonly accountId: string | null;
}

export interface EvidenceRecord extends ActivityScope {
  readonly permission: Permission;
  readonly approved: boolean;
  readonly approver: string;
  readonly approvedAt: string;
  readonly expiresAt: string | null;
  readonly reviewCondition: string;
  readonly revoked: boolean;
  readonly references: readonly string[];
}

export interface GateContext extends ActivityScope {
  readonly now: string;
  readonly authenticated: boolean;
  readonly subject: string | null;
  readonly tokenAvailable: boolean;
  readonly sendEnabled: boolean;
}

export type GateDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: ErrorCode; readonly missing: readonly Permission[] };

const required: Readonly<Record<Activity, readonly Permission[]>> = {
  demo: ["implementation_assignment", "synthetic_isolation"],
  live_read: ["read_approval", "database_identity", "content_policy"],
  x_http: ["http_authorization"],
  live_sync: ["implementation_assignment", "database_identity", "http_authorization",
    "endpoint_capabilities", "window_scope", "host_capabilities", "content_policy"],
  live_acceptance: ["database_identity", "endpoint_capabilities", "window_scope",
    "host_capabilities", "content_policy", "quality_evaluation", "live_acceptance"],
  publication: ["live_acceptance", "publication_approval", "content_policy"],
};

const present = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const validTime = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19);

/** Evidence is supplied by a trusted server registry, never request JSON or token presence. */
export function evaluateActivityGate(
  activity: Activity, context: GateContext, evidence: readonly EvidenceRecord[],
): GateDecision {
  if (!context || !Array.isArray(evidence) || evidence.some((record) => !record || typeof record !== "object") ||
      !Object.hasOwn(required, activity) || !validTime(context.now) ||
      !present(context.designRevision) || !present(context.environmentId) || !present(context.targetId)) {
    return { allowed: false, code: "invalid_config", missing: [] };
  }
  if (activity !== "demo" && (context.authenticated !== true || !present(context.subject))) {
    return { allowed: false, code: "unauthenticated", missing: [] };
  }
  const permissions = required[activity];
  const missing = permissions.filter((permission) => {
    const records = evidence.filter((record) => record.permission === permission &&
      record.designRevision === context.designRevision && record.environmentId === context.environmentId &&
      record.targetId === context.targetId && record.databaseIdentity === context.databaseIdentity &&
      record.accountId === context.accountId);
    return records.length === 0 || records.some((record) =>
      record.approved !== true || record.revoked !== false || !present(record.approver) ||
      !validTime(record.approvedAt) || Date.parse(record.approvedAt) > Date.parse(context.now) ||
      !present(record.reviewCondition) || !Array.isArray(record.references) ||
      record.references.length === 0 || !record.references.every(present) ||
      (record.expiresAt !== null && (!validTime(record.expiresAt) || Date.parse(record.expiresAt) <= Date.parse(context.now))));
  });
  if (missing.length) return { allowed: false, code: activity === "demo" ? "unauthorized" : "live_unavailable", missing };
  if (activity !== "demo" && activity !== "x_http" && !present(context.databaseIdentity)) {
    return { allowed: false, code: "live_unavailable", missing: ["database_identity"] };
  }
  if ((activity === "x_http" || activity === "live_sync") &&
      (!present(context.accountId) || context.tokenAvailable !== true || context.sendEnabled !== true)) {
    return { allowed: false, code: "live_unavailable", missing: ["http_authorization"] };
  }
  return { allowed: true };
}

export const DEMO_SCOPE: ActivityScope = Object.freeze({
  designRevision: "dc708c74e3eaa5a254e8528efcbef2144942c491",
  environmentId: "isolated-local-synthetic",
  targetId: "11111111-1111-4111-8111-111111111111",
  databaseIdentity: null,
  accountId: null,
});

export const DEMO_EVIDENCE: readonly EvidenceRecord[] = Object.freeze(
  (["implementation_assignment", "synthetic_isolation"] as const).map((permission) => Object.freeze({
    ...DEMO_SCOPE, permission, approved: true, revoked: false,
    approver: "repository-owner implementation request",
    approvedAt: "2026-11-07T12:57:38.529Z", expiresAt: null,
    reviewCondition: "Invalidate on design, environment, data scope or authorization change.",
    references: Object.freeze(["Owner synthetic-only implementation assignment, 2026-11-07", "Design.md sections 3 and 17"]),
  })),
);

/** Local synthetic access only; no guessed proxy authentication or deployed-host trust. */
export function authorizeLocalDemoRequest(request: Request, mutation: boolean): GateDecision {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      (host !== null && host !== url.host) ||
      request.headers.get("sec-fetch-site") === "cross-site" ||
      (request.headers.has("x-forwarded-host") && request.headers.get("x-forwarded-host") !== url.host)) {
    return { allowed: false, code: "unauthorized", missing: [] };
  }
  const origin = request.headers.get("origin");
  if ((mutation && origin === null) || (origin !== null && origin !== url.origin)) {
    return { allowed: false, code: "unauthorized", missing: [] };
  }
  return evaluateActivityGate("demo", {
    ...DEMO_SCOPE, now: new Date().toISOString(), authenticated: false,
    subject: null, tokenAvailable: false, sendEnabled: false,
  }, DEMO_EVIDENCE);
}
