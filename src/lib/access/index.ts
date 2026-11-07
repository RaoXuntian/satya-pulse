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
  readonly acceptedRunId: string | null;
  readonly dataSnapshotId: string | null;
  readonly applicationVersion: string | null;
}

export interface HttpAuthorization {
  readonly taskId: string;
  readonly kind: "probe" | "sync";
  readonly operator: string;
  readonly endpoints: readonly string[];
  readonly fields: readonly string[];
  readonly requestTypes: readonly string[];
  readonly maxRequests: number;
}

export interface HttpOperation {
  readonly taskId: string;
  readonly kind: "probe" | "sync";
  readonly endpoint: string;
  readonly fields: readonly string[];
  readonly requestType: string;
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
  readonly http?: HttpAuthorization;
}

export interface GateContext extends ActivityScope {
  readonly now: string;
  readonly authenticated: boolean;
  readonly subject: string | null;
  readonly tokenAvailable: boolean;
  readonly sendEnabled: boolean;
  readonly http?: HttpOperation;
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
const sameScope = (record: ActivityScope, context: ActivityScope) =>
  record.designRevision === context.designRevision && record.environmentId === context.environmentId &&
  record.targetId === context.targetId && record.databaseIdentity === context.databaseIdentity &&
  record.accountId === context.accountId && record.acceptedRunId === context.acceptedRunId &&
  record.dataSnapshotId === context.dataSnapshotId && record.applicationVersion === context.applicationVersion;
const strings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length > 0 && value.every(present);
function allowsHttp(record: EvidenceRecord, context: GateContext): boolean {
  const bounds = record.http;
  const operation = context.http;
  return !!bounds && !!operation && present(bounds.taskId) && bounds.taskId === operation.taskId &&
    ["probe", "sync"].includes(bounds.kind) && bounds.kind === operation.kind &&
    present(bounds.operator) && bounds.operator === context.subject &&
    strings(bounds.endpoints) && bounds.endpoints.includes(operation.endpoint) &&
    strings(bounds.fields) && strings(operation.fields) && operation.fields.every((field) => bounds.fields.includes(field)) &&
    strings(bounds.requestTypes) && bounds.requestTypes.includes(operation.requestType) &&
    Number.isSafeInteger(bounds.maxRequests) && bounds.maxRequests > 0;
}
const applicable = (record: EvidenceRecord, context: GateContext, permission: Permission) =>
  record.permission === permission && sameScope(record, context) &&
  (permission !== "http_authorization" || record.http?.taskId === context.http?.taskId);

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
    const records = evidence.filter((record) => applicable(record, context, permission));
    return records.length === 0 || records.some((record) =>
      record.approved !== true || record.revoked !== false || !present(record.approver) ||
      !validTime(record.approvedAt) || Date.parse(record.approvedAt) > Date.parse(context.now) ||
      !present(record.reviewCondition) || !Array.isArray(record.references) ||
      record.references.length === 0 || !record.references.every(present) ||
      (permission === "http_authorization" && !allowsHttp(record, context)) ||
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
  if ((activity === "live_acceptance" || activity === "publication") &&
      (!present(context.acceptedRunId) || !present(context.dataSnapshotId) || !present(context.applicationVersion))) {
    return { allowed: false, code: "live_unavailable", missing: ["live_acceptance"] };
  }
  if (activity === "live_sync" && context.http?.kind !== "sync") {
    return { allowed: false, code: "live_unavailable", missing: ["http_authorization"] };
  }
  return { allowed: true };
}

export interface AuthorizationLedger {
  /** Atomic durable increment per immutable scoped task; null means cap exhausted. */
  reserve(scopeKey: string, maximum: number): Promise<number | null>;
}

export async function reserveAuthorizedHttpAttempt(
  activity: "x_http" | "live_sync", context: GateContext, evidence: readonly EvidenceRecord[],
  ledger: AuthorizationLedger | null,
): Promise<GateDecision & { readonly attempt?: number }> {
  const decision = evaluateActivityGate(activity, context, evidence);
  if (!decision.allowed) return decision;
  if (!ledger || !context.http) return { allowed: false, code: "live_unavailable", missing: ["http_authorization"] };
  const caps = evidence.filter((record) => applicable(record, context, "http_authorization"))
    .map((record) => record.http?.maxRequests ?? 0);
  const cap = Math.min(...caps);
  const scopeKey = JSON.stringify([context.designRevision, context.environmentId, context.accountId, context.targetId,
    context.databaseIdentity, context.acceptedRunId, context.dataSnapshotId, context.applicationVersion, context.http.taskId]);
  const attempt = await ledger.reserve(scopeKey, cap);
  return attempt !== null && Number.isSafeInteger(attempt) && attempt > 0 && attempt <= cap
    ? { allowed: true, attempt }
    : { allowed: false, code: "unauthorized", missing: ["http_authorization"] };
}

export const DEMO_SCOPE: ActivityScope = Object.freeze({
  designRevision: "dc708c74e3eaa5a254e8528efcbef2144942c491",
  environmentId: "isolated-local-synthetic",
  targetId: "11111111-1111-4111-8111-111111111111",
  databaseIdentity: null,
  accountId: null,
  acceptedRunId: null,
  dataSnapshotId: null,
  applicationVersion: null,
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

export interface LocalIsolation {
  readonly boundAddress: "127.0.0.1";
  readonly proxy: "none";
  readonly source: "repository-launcher";
}

export function readLocalIsolation(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): LocalIsolation | null {
  return environment.SATYA_PULSE_LOCAL_ISOLATION === "loopback-no-proxy-v1"
    ? { boundAddress: "127.0.0.1", proxy: "none", source: "repository-launcher" } : null;
}

/** The launcher attestation is server configuration, never inferred from request headers. */
export function authorizeLocalDemoRequest(
  request: Request, mutation: boolean, isolation: LocalIsolation | null = null,
): GateDecision {
  if (isolation?.boundAddress !== "127.0.0.1" || isolation.proxy !== "none" || isolation.source !== "repository-launcher") {
    return { allowed: false, code: "unauthorized", missing: ["synthetic_isolation"] };
  }
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      (host !== null && host !== url.host) ||
      request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.has("forwarded") ||
      (request.headers.has("x-forwarded-for") &&
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.headers.get("x-forwarded-for") ?? "")) ||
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
