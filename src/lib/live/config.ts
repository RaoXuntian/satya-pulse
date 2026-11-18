import "server-only";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { createValidatedConfigSnapshot, type RuntimeConfigInput, type ValidatedConfigSnapshot } from "../contracts";
import {
  evaluateActivityGate, type ActivityScope, type EvidenceRecord, type GateContext, type HttpAuthorization,
} from "../access";
import type { RuntimeEnvironment } from "../runtime/environment";
import type { ReadCredits } from "./credits";

export class LiveConfigurationError extends Error {
  constructor(readonly code: "invalid_config" | "live_unavailable" | "database_unavailable" = "live_unavailable") {
    super(code);
  }
}

export interface LiveSettings {
  readonly scope: ActivityScope;
  readonly operator: string;
  readonly http: HttpAuthorization;
  readonly evidence: readonly EvidenceRecord[];
  readonly config: ValidatedConfigSnapshot;
  readonly publicReadApproved: boolean;
  readonly publicReadReference: string;
  readonly hostRequestLimitMs: number;
  readonly retentionDays: number;
  readonly initialReplyFrom: string;
  /** Hours of history a new collection window may request. Omitted settings use 24. */
  readonly collectionLookbackHours: number;
  readonly transactionTimeoutMs: number;
  readonly credits: ReadCredits;
  readonly coldStart?: ColdStartSettings;
}

export interface ColdStartSettings {
  readonly maxPagesPerStream: number;
  readonly maxRequestsPerBatch: number;
  readonly maxBatchRuntimeMs: number;
}
export const DEFAULT_COLD_START_SETTINGS: ColdStartSettings = Object.freeze({
  maxPagesPerStream: 20, maxRequestsPerBatch: 60, maxBatchRuntimeMs: 25_000,
});
export function coldStartSettings(value: unknown): ColdStartSettings {
  if (value === undefined) return DEFAULT_COLD_START_SETTINGS;
  if (!record(value) || Object.keys(value).some(key => key !== "budgetUsd" && !Object.hasOwn(DEFAULT_COLD_START_SETTINGS, key))) {
    throw new LiveConfigurationError("invalid_config");
  }
  // Ignore the retired monetary cap without modifying historical configuration snapshots.
  const { budgetUsd: _legacyBudget, ...limits } = value;
  const result = { ...DEFAULT_COLD_START_SETTINGS, ...limits };
  if (!positive(result.maxPagesPerStream) || result.maxPagesPerStream > 100 ||
      !positive(result.maxRequestsPerBatch) || result.maxRequestsPerBatch > 60 ||
      !positive(result.maxBatchRuntimeMs) || result.maxBatchRuntimeMs < 3000 || result.maxBatchRuntimeMs > 25_000) {
    throw new LiveConfigurationError("invalid_config");
  }
  return Object.freeze(result);
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const stringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every(nonempty);
const nullableString = (value: unknown): value is string | null => value === null || nonempty(value);
export const DEFAULT_COLLECTION_LOOKBACK_HOURS = 24;
export const MAX_COLLECTION_LOOKBACK_HOURS = 168;
function collectionLookbackHours(value: unknown): number | null {
  if (value === undefined) return DEFAULT_COLLECTION_LOOKBACK_HOURS;
  return positive(value) && value <= MAX_COLLECTION_LOOKBACK_HOURS ? value : null;
}
function scope(value: unknown): value is ActivityScope {
  return record(value) && ["designRevision", "environmentId", "targetId"].every(key => nonempty(value[key])) &&
    ["databaseIdentity", "accountId", "acceptedRunId", "dataSnapshotId", "applicationVersion"].every(key => nullableString(value[key]));
}
/** Legacy `maxRequests` is accepted and discarded. It is not an admission ceiling. */
function httpAuthorization(value: unknown): HttpAuthorization | null {
  if (!record(value)) return null;
  const { maxRequests: _retiredRequestCap, ...authorization } = value;
  if (!(nonempty(authorization.taskId) && (authorization.kind === "probe" || authorization.kind === "sync") &&
      nonempty(authorization.operator) && stringArray(authorization.endpoints) &&
      stringArray(authorization.fields) && stringArray(authorization.requestTypes))) return null;
  return {
    taskId: authorization.taskId, kind: authorization.kind, operator: authorization.operator,
    endpoints: authorization.endpoints, fields: authorization.fields, requestTypes: authorization.requestTypes,
  };
}
function http(value: unknown): value is HttpAuthorization {
  return httpAuthorization(value) !== null;
}
function evidence(value: unknown): value is EvidenceRecord {
  return scope(value) && record(value) && typeof value.permission === "string" &&
    ["implementation_assignment", "synthetic_isolation", "read_approval", "database_identity", "http_authorization",
      "endpoint_capabilities", "window_scope", "host_capabilities", "content_policy", "quality_evaluation",
      "live_acceptance", "publication_approval"].includes(value.permission) &&
    typeof value.approved === "boolean" && typeof value.revoked === "boolean" &&
    nonempty(value.approver) && nonempty(value.approvedAt) && nullableString(value.expiresAt) &&
    nonempty(value.reviewCondition) && stringArray(value.references) && (value.http === undefined || http(value.http));
}
function configInput(value: unknown): value is RuntimeConfigInput {
  return record(value) && value.mode === "live" && value.expandQuoteReplies === false &&
    value.initialAnalysisShare === 0.2 && nonempty(value.analyzerVersion) &&
    ["maxReplyDepth", "maxNewRoots", "maxRevisitRoots", "maxPagesPerStream", "revisitTtlMs",
      "baseVisitIntervalMs", "maxVisitIntervalMs", "searchOverlapMs", "maxRuntimeMs", "finalizeReserveMs",
      "leaseGraceMs", "maxHttpAttempts", "maxAnalyses", "maxLookupIdsPerRoot", "parentSafetyHops",
      "requestedPageSize", "feedPageSize", "threadPageSize"].every(key => positive(value[key])) &&
    record(value.t11) && positive(value.t11.perAnalysisBudgetMs) && positive(value.t11.commitGuardMs) &&
    record(value.t11.requestCapMs) && ["resolveTarget", "fetchPage", "lookupPosts"].every(
      key => record(value.t11) && record(value.t11.requestCapMs) && positive(value.t11.requestCapMs[key]));
}
export function readLiveSettings(environment: RuntimeEnvironment = process.env): LiveSettings {
  try {
    let raw = environment.SATYA_PULSE_LIVE_SETTINGS ?? "";
    const file = environment.SATYA_PULSE_LIVE_SETTINGS_FILE;
    if (file) {
      if (raw.trim() || !isAbsolute(file) || statSync(file).size > 65536) throw new LiveConfigurationError("invalid_config");
      raw = readFileSync(file, "utf8");
    }
    if (Buffer.byteLength(raw, "utf8") > 65536) throw new LiveConfigurationError("invalid_config");
    const input: unknown = JSON.parse(raw);
    const lookbackHours = record(input) ? collectionLookbackHours(input.collectionLookbackHours) : null;
    if (!record(input) || lookbackHours === null || !scope(input.scope) || !http(input.http) || !configInput(input.config) ||
        !record(input.credits) || !nonempty(input.credits.id) ||
        !positive(input.credits.totalUnits) || input.credits.totalUnits > 2000 ||
        !positive(input.credits.dailyUnits) || input.credits.dailyUnits > input.credits.totalUnits ||
        !nonempty(input.operator) || !Array.isArray(input.evidence) || !input.evidence.every(evidence) ||
        !nonempty(input.scope.databaseIdentity) || !nonempty(input.scope.accountId) || !nonempty(input.scope.applicationVersion) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(input.scope.targetId)) ||
        !positive(input.hostRequestLimitMs) || !positive(input.transactionTimeoutMs) ||
        !positive(input.retentionDays) || input.retentionDays > 365 ||
        typeof input.publicReadApproved !== "boolean" || !nonempty(input.publicReadReference) ||
        !nonempty(input.initialReplyFrom) || !Number.isFinite(Date.parse(input.initialReplyFrom)) ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(input.initialReplyFrom)) {
      throw new LiveConfigurationError("invalid_config");
    }
    const config = createValidatedConfigSnapshot(input.config);
    const coldStart = coldStartSettings(input.coldStart);
    createValidatedConfigSnapshot({
      ...config, maxRuntimeMs: Math.min(config.maxRuntimeMs, coldStart.maxBatchRuntimeMs),
      maxHttpAttempts: coldStart.maxRequestsPerBatch, requestedPageSize: 100,
    });
    let deployedVersion = environment.SATYA_PULSE_APPLICATION_VERSION ?? environment.RENDER_GIT_COMMIT;
    const manifest = resolve("release.json");
    if (existsSync(manifest)) {
      if (statSync(manifest).size > 65536) throw new LiveConfigurationError("invalid_config");
      const release: unknown = JSON.parse(readFileSync(manifest, "utf8"));
      if (!record(release) || !nonempty(release.sourceRevision)) throw new LiveConfigurationError("invalid_config");
      if (deployedVersion && deployedVersion !== release.sourceRevision) throw new LiveConfigurationError("invalid_config");
      deployedVersion = release.sourceRevision;
    }
    if (deployedVersion && input.scope.applicationVersion !== deployedVersion) throw new LiveConfigurationError("invalid_config");
    if (config.mode !== "live" || config.maxRuntimeMs > 25_000 || config.maxHttpAttempts > 80 ||
        config.maxNewRoots > 20 || config.maxRevisitRoots > 30 || config.maxPagesPerStream > 5 ||
        config.maxAnalyses > 200 || config.maxLookupIdsPerRoot > 20 || config.requestedPageSize > 100 ||
        input.hostRequestLimitMs < config.maxRuntimeMs + config.leaseGraceMs ||
        input.transactionTimeoutMs > config.t11.commitGuardMs || input.http.operator !== input.operator || input.http.kind !== "sync" ||
        config.revisitTtlMs !== 14 * 86400_000 || config.baseVisitIntervalMs !== 12 * 3600_000 ||
        config.maxVisitIntervalMs !== 48 * 3600_000 || config.maxReplyDepth !== 3 ||
        Date.parse(input.initialReplyFrom) > Date.now()) throw new LiveConfigurationError("invalid_config");
    if (!nonempty(environment.DATABASE_URL)) throw new LiveConfigurationError("database_unavailable");
    // The full gate validator checks approval, scope, validity and revocation before every activity.
    const normalizedHttp = httpAuthorization(input.http);
    if (!normalizedHttp) throw new LiveConfigurationError("invalid_config");
    const evidenceRecords = input.evidence.map(item => {
      if (!record(item) || item.http === undefined) return item;
      const normalized = httpAuthorization(item.http);
      if (!normalized) throw new LiveConfigurationError("invalid_config");
      return { ...item, http: normalized };
    });
    return Object.freeze({
      scope: input.scope, operator: input.operator, http: normalizedHttp, evidence: evidenceRecords, config,
      publicReadApproved: input.publicReadApproved, publicReadReference: input.publicReadReference,
      hostRequestLimitMs: input.hostRequestLimitMs, retentionDays: input.retentionDays,
      initialReplyFrom: input.initialReplyFrom, collectionLookbackHours: lookbackHours,
      transactionTimeoutMs: input.transactionTimeoutMs,
      credits: { id: input.credits.id, totalUnits: input.credits.totalUnits, dailyUnits: input.credits.dailyUnits },
      coldStart,
    });
  } catch (error) {
    if (error instanceof LiveConfigurationError) throw error;
    throw new LiveConfigurationError("invalid_config");
  }
}

export function liveContext(settings: LiveSettings, environment: RuntimeEnvironment, databaseIdentity: string): GateContext {
  if (databaseIdentity !== settings.scope.databaseIdentity) throw new LiveConfigurationError("database_unavailable");
  return {
    ...settings.scope, now: new Date().toISOString(), authenticated: true, subject: settings.operator,
    tokenAvailable: nonempty(environment.X_BEARER_TOKEN),
    sendEnabled: environment.SATYA_PULSE_X_SEND_ENABLED === "true",
  };
}

export function assertLiveRead(settings: LiveSettings, environment: RuntimeEnvironment, identity: string) {
  if (!settings.publicReadApproved) throw new LiveConfigurationError();
  // This is the server operator's scoped publication/read approval, not a forged visitor identity.
  const decision = evaluateActivityGate("live_read", liveContext(settings, environment, identity), settings.evidence);
  if (!decision.allowed) throw new LiveConfigurationError();
}
