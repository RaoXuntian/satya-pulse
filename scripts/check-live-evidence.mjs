import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const statuses = {
  E1: "blocked", E2: "blocked", E3: "not_applicable", E4: "blocked",
  E5: "blocked", E6: "not_performed", Q2: "blocked",
  LIVE_ACCEPTANCE: "blocked", PUBLICATION: "blocked",
};
const scopeKeys = ["environmentId", "accountId", "databaseIdentity", "acceptedRunId", "dataSnapshotId", "applicationVersion"];
const policyKeys = ["bodies", "derivedAnalyses", "tombstonesAndAudit", "sourceAndBackups",
  "deletionDiscovery", "deletionDeadline", "displayAndAnalyticalUse"];
const invalid = (field) => { throw new Error(`invalid_offline_evidence_index:${field}`); };
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function exact(value, keys, field) {
  if (!object(value) || Object.keys(value).length !== keys.length ||
      keys.some((key) => !Object.hasOwn(value, key))) invalid(field);
}
function referenceExists(reference) {
  try { return statSync(path.join(root, reference)).isFile(); }
  catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

// This validates the current gap index, not future approvals or runtime permissions.
export function checkOfflineEvidence(index, exists = referenceExists) {
  exact(index, ["schemaVersion", "inputRevision", "kind", "scope", "runtimePermissions",
    "sessionObservations", "records", "retentionPolicy"], "shape");
  if (index.schemaVersion !== 1 || index.kind !== "offline_gap_index" || typeof index.inputRevision !== "string" ||
      !/^[a-f0-9]{40}$/.test(index.inputRevision)) invalid("provenance");
  exact(index.scope, scopeKeys, "scope");
  if (scopeKeys.some((key) => index.scope[key] !== null)) invalid("unverified_scope");
  if (!Array.isArray(index.runtimePermissions) || index.runtimePermissions.length) invalid("permissions");
  exact(index.sessionObservations, ["realXHttpAttempts", "realBodiesStored", "deployed", "published"], "observations");
  const observations = index.sessionObservations;
  if (observations.realXHttpAttempts !== 0 || observations.realBodiesStored !== 0 ||
      observations.deployed !== false || observations.published !== false) invalid("external_activity");
  exact(index.retentionPolicy, policyKeys, "retention");
  if (policyKeys.some((key) => index.retentionPolicy[key] !== null)) invalid("invented_policy");
  if (!Array.isArray(index.records) || index.records.length !== Object.keys(statuses).length) invalid("records");
  const seen = new Set();
  for (const record of index.records) {
    exact(record, ["id", "status", "approval", "missing", "references"], "record_shape");
    if (typeof record.id !== "string" || !Object.hasOwn(statuses, record.id) || seen.has(record.id) ||
        record.status !== statuses[record.id] || record.approval !== null) invalid("record_status");
    seen.add(record.id);
    if (typeof record.missing !== "string" || !record.missing.trim() ||
        !Array.isArray(record.references) || !record.references.length) invalid("record_evidence");
    for (const reference of record.references) {
      if (typeof reference !== "string" || reference.includes("..") ||
          !/^(?:Design\.md|Plan\.md|(?:src|docs|tests|scripts|db)\/[a-zA-Z0-9_./-]+)$/.test(reference) ||
          !exists(reference)) invalid("reference");
    }
  }
  return {
    indexValid: true, grantsAuthorization: false,
    live: "blocked", publication: "blocked",
    blockedRecords: index.records.filter((row) => row.status === "blocked").map((row) => row.id),
    notApplicable: ["E3"], notPerformed: ["E6"],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const index = JSON.parse(readFileSync(path.join(root, "docs/live-evidence.json"), "utf8"));
    console.log(JSON.stringify(checkOfflineEvidence(index), null, 2));
  } catch (error) {
    console.error(error instanceof Error && error.message.startsWith("invalid_offline_evidence_index:")
      ? error.message : "offline_evidence_index_unreadable");
    process.exitCode = 1;
  }
}
