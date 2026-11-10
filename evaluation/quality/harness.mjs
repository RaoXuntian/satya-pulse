import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_SENTIMENTS, VALIDITIES, summarize } from "./metrics.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BASE_SHA = "6b9348317afb616cb0d3096de899594af6bfdf12";
export const PLAN = Object.freeze({
  clear_polarity: 8, negation: 8, sarcasm_praise_failure: 6,
  reported_speech: 6, mixed: 6, empty_unsupported: 6,
});
const LANGUAGES = ["en", "zh", "en-zh", "other", "none"];
const LENGTHS = ["empty", "short", "medium", "long"];
const THRESHOLDS = ["minJointAgreement", "minJointKappa", "minValidityMacroF1",
  "minSentimentMacroF1", "minOkCoverage", "maxAbstentionRate"];
const LIMITATIONS = [
  "40 purpose-written synthetic examples; not a random sample of X or product traffic.",
  "Strata and overlaps have small n; no population-quality, calibration, or multilingual coverage claim.",
  "Overlapping features are descriptive subsets, never additional observations.",
  "No human identity, independence, blinding, authorization, or preregistration is independently verified by this CLI.",
  "No PASS path exists; unit fixtures and self-attested approvals cannot authorize quality acceptance.",
  "Do not tune on this set; use a new set or a separate holdout after observing results.",
];
export const sha = (value) => createHash("sha256").update(value).digest("hex");
export const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
export const writeJson = (file, value) => writeFileSync(file, json(value), { flag: "wx" });
const check = (condition, message) => { if (!condition) throw new Error(message); };
const exact = (object, keys, description) => {
  check(object !== null && typeof object === "object" && !Array.isArray(object), `Invalid ${description}`);
  check(Object.keys(object).sort().join("|") === [...keys].sort().join("|"), `Unexpected or missing ${description} fields`);
};

export function features(row) {
  const length = [...row.text].length;
  return {
    ...row, length: !length ? "empty" : length <= 40 ? "short" : length < 160 ? "medium" : "long",
    emoji: /\p{Extended_Pictographic}/u.test(row.text) ? "present" : "absent",
  };
}

export function validateDataset(dataset) {
  exact(dataset, ["schemaVersion", "origin", "seed", "rows"], "dataset");
  check(dataset.schemaVersion === 1 && dataset.origin === "original-synthetic", "Only original synthetic v1 data is permitted");
  check(typeof dataset.seed === "string" && dataset.seed.length > 0, "Missing sample seed");
  check(Array.isArray(dataset.rows) && dataset.rows.length === 40, "Exactly 40 distinct samples required");
  const ids = new Set();
  const texts = new Set();
  dataset.rows.forEach((row) => {
    exact(row, ["id", "text", "primary", "overlaps", "language"], "sample");
    check(typeof row.id === "string" && /^q\d{2}$/.test(row.id) && !ids.has(row.id), "Duplicate or malformed sample ID");
    check(typeof row.text === "string" && row.text.length <= 100_000, "Invalid sample text");
    const normalized = row.text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
    check(!texts.has(normalized), "Duplicate normalized sample text");
    check(Object.hasOwn(PLAN, row.primary) && LANGUAGES.includes(row.language), "Unknown sample stratum");
    check(Array.isArray(row.overlaps) && new Set(row.overlaps).size === row.overlaps.length &&
      row.overlaps.every((s) => Object.hasOwn(PLAN, s) && s !== row.primary), "Invalid overlap strata");
    check((!row.text.trim()) === (row.language === "none"), "Contradictory empty-language metadata");
    ids.add(row.id); texts.add(normalized);
  });
  const frame = sampleFrame(dataset.rows);
  check(Object.values(frame.primary).every((s) => s.actual === s.planned), "Incorrect planned primary strata");
  return frame;
}

export function sampleFrame(samples) {
  const rows = samples.map(features);
  const counts = (field, keys) => Object.fromEntries(keys.map((k) => [k, rows.filter((r) => r[field] === k).length]));
  const language = counts("language", LANGUAGES);
  const length = counts("length", LENGTHS);
  const emoji = counts("emoji", ["present", "absent"]);
  return {
    distinct: rows.length,
    primary: Object.fromEntries(Object.entries(PLAN).map(([k, planned]) => {
      const actual = rows.filter((r) => r.primary === k).length;
      return [k, { planned, actual, shortage: Math.max(0, planned - actual) }];
    })),
    language, length, emoji,
    secondaryOverlaps: Object.fromEntries(Object.keys(PLAN).map((k) => [k, rows.filter((r) => r.overlaps.includes(k)).length])),
    featureShortages: Object.entries({ language, length, emoji })
      .flatMap(([feature, buckets]) => Object.entries(buckets).filter(([, n]) => n === 0).map(([bucket]) => `${feature}:${bucket}`)),
    featureShortageMeaning: "Absent declared feature buckets, not invented sampling quotas or quality thresholds.",
    lengthDefinition: "Unicode code points: empty=0, short=1..40, medium=41..159, long>=160; emoji=Extended_Pictographic.",
  };
}

export function validateThresholds(policy) {
  exact(policy, ["schemaVersion", "approval", "thresholds", "dataUse", "failureResponse"], "threshold manifest");
  check(policy.schemaVersion === 1 && ["unapproved", "claimed-approved"].includes(policy.approval), "Invalid threshold approval");
  exact(policy.thresholds, THRESHOLDS, "threshold");
  for (const [key, value] of Object.entries(policy.thresholds)) {
    check(value === null || (typeof value === "number" && Number.isFinite(value) &&
      value >= (key === "minJointKappa" ? -1 : 0) && value <= 1), "Invalid numeric threshold");
  }
  check(policy.approval !== "unapproved" || Object.values(policy.thresholds).every((v) => v === null),
    "Unapproved manifest must not invent thresholds");
  check(policy.approval !== "claimed-approved" || Object.values(policy.thresholds).every((v) => v !== null),
    "Claimed approval requires complete preregistered thresholds");
  exact(policy.dataUse, ["approval", "scope"], "data-use");
  check(["unapproved", "claimed-approved"].includes(policy.dataUse.approval) &&
    policy.dataUse.scope === "original-synthetic-only", "Invalid data-use provenance");
  check(typeof policy.failureResponse === "string" && policy.failureResponse.length > 0, "Missing failure response");
  return policy;
}

export function freeze(root = ROOT) {
  const dataset = readJson(path.join(root, "evaluation/quality/samples.json"));
  const frame = validateDataset(dataset);
  const policy = validateThresholds(readJson(path.join(root, "evaluation/quality/thresholds.json")));
  const files = [
    "src/lib/analyze/analyzer.ts",
    ...readdirSync(path.join(root, "src/lib/contracts")).filter((f) => f.endsWith(".ts")).map((f) => `src/lib/contracts/${f}`),
    "evaluation/quality/samples.json", "evaluation/quality/guide.md", "evaluation/quality/thresholds.json",
    "evaluation/quality/metrics.mjs", "evaluation/quality/harness.mjs", "scripts/quality.mjs",
    "package.json", "package-lock.json", "node_modules/typescript/package.json",
    "node_modules/typescript/bin/tsc", "node_modules/typescript/lib/tsc.js", "node_modules/typescript/lib/_tsc.js",
  ].sort();
  const sourceHashes = Object.fromEntries(files.map((file) => [file, sha(readFileSync(path.join(root, file)))]));
  const source = readFileSync(path.join(root, "src/lib/analyze/analyzer.ts"), "utf8");
  const version = source.match(/export const ANALYZER_VERSION = "([^"]+)";/u)?.[1];
  check(version, "Cannot freeze analyzer version");
  const content = {
    schemaVersion: 1, baseInputSHA: BASE_SHA, status: "BLOCKED",
    seed: dataset.seed, analyzerVersion: version,
    lexiconHash: sourceHashes["src/lib/analyze/analyzer.ts"],
    lexiconHashMeaning: "Lexicons and rules are inline: hash the complete analyzer source, not a parallel lexicon.",
    nodeVersion: process.version, sourceHashes, frame, policy,
    authorizationVerified: false, limitations: LIMITATIONS,
  };
  return { ...content, digest: sha(json(content)) };
}

export function verifyFreeze(saved, current) {
  exact(saved, Object.keys(current), "freeze");
  const { digest, ...content } = saved;
  check(digest === sha(json(content)), "Corrupted freeze digest");
  check(json(saved) === json(current), "Stale freeze: analyzer, data, guide, thresholds, harness, or toolchain changed");
}

export function blindedRows(dataset, role) {
  return dataset.rows.map((row) => ({
    id: sha(`${dataset.seed}:item:${row.id}`).slice(0, 20), text: row.text,
  })).sort((a, b) => sha(`${dataset.seed}:${role}:${a.id}`).localeCompare(sha(`${dataset.seed}:${role}:${b.id}`)));
}

function packet(dataset, role, frozen) {
  return { schemaVersion: 1, runDigest: frozen.digest, annotator: role, rows: blindedRows(dataset, role) };
}

export function prepare(out, root = ROOT) {
  const frozen = freeze(root);
  check(!existsSync(out) || readdirSync(out).length === 0, "Output directory must be empty; never overwrite a prior freeze or labels");
  mkdirSync(out, { recursive: true });
  const dataset = readJson(path.join(root, "evaluation/quality/samples.json"));
  writeJson(path.join(out, "freeze.json"), frozen);
  writeFileSync(path.join(out, "guide.md"), readFileSync(path.join(root, "evaluation/quality/guide.md")), { flag: "wx" });
  for (const role of ["A", "B"]) {
    const rows = blindedRows(dataset, role);
    writeJson(path.join(out, `packet-${role}.json`), packet(dataset, role, frozen));
    writeJson(path.join(out, `labels-${role}.json`), {
      schemaVersion: 1, kind: "human", runDigest: frozen.digest, annotator: role, independent: false,
      rows: rows.map(({ id }) => ({ id, validity: null, sentiment: null })),
    });
  }
  writeJson(path.join(out, "adjudication.json"), {
    schemaVersion: 1, kind: "human-adjudication", runDigest: frozen.digest,
    labelDigests: { A: null, B: null }, rows: [],
  });
  return { status: "BLOCKED", qualityGate: "BLOCKED", prepared: true, runDigest: frozen.digest, frame: frozen.frame,
    reasons: ["independent_human_labels_missing", "approved_preregistered_thresholds_missing", "data_use_approval_missing",
      "external_authorization_not_verified"], authorizationVerified: false };
}

function validatePair(row, blankAllowed = false) {
  if (blankAllowed && row.validity === null && row.sentiment === null) return false;
  check(VALIDITIES.includes(row.validity) && ALL_SENTIMENTS.includes(row.sentiment), "Malformed label enum or partial blank label");
  check((row.validity === "ok") === (row.sentiment !== "uncertain"), "Inconsistent validity/sentiment pair");
  return true;
}

export function validateLabels(document, role, frozen, ids) {
  exact(document, ["schemaVersion", "kind", "runDigest", "annotator", "independent", "rows"], "human labels");
  check(document.schemaVersion === 1 && document.kind === "human", "Only human label provenance accepted; UNIT fixtures are not evaluation inputs");
  check(document.runDigest === frozen.digest && document.annotator === role, "Stale provenance or nonindependent annotator pseudonym");
  check(typeof document.independent === "boolean", "Missing independence attestation");
  check(Array.isArray(document.rows) && document.rows.length === ids.length, "Missing or extra label IDs");
  const seen = new Set();
  let blank = 0;
  document.rows.forEach((row) => {
    exact(row, ["id", "validity", "sentiment"], "label row");
    check(ids.includes(row.id) && !seen.has(row.id), "Unknown or duplicate label ID");
    seen.add(row.id);
    if (!validatePair(row, true)) blank++;
  });
  return { complete: blank === 0 && document.independent, blank,
    rows: ids.map((id) => document.rows.find((row) => row.id === id)) };
}

export function resolveGold(a, b, adjudication, frozen, labelDigests) {
  const disagreements = a.filter((row, i) => row.validity !== b[i].validity || row.sentiment !== b[i].sentiment).map((r) => r.id);
  if (adjudication === null) return { disagreements, missing: disagreements, gold: disagreements.length ? null : a };
  exact(adjudication, ["schemaVersion", "kind", "runDigest", "labelDigests", "rows"], "adjudication");
  check(adjudication.schemaVersion === 1 && adjudication.kind === "human-adjudication" &&
    adjudication.runDigest === frozen.digest, "Invalid adjudication provenance");
  exact(adjudication.labelDigests, ["A", "B"], "adjudication label digests");
  check(Array.isArray(adjudication.rows), "Invalid adjudication rows");
  const emptyTemplate = adjudication.rows.length === 0 && Object.values(adjudication.labelDigests).every((d) => d === null);
  if (emptyTemplate) return { disagreements, missing: disagreements, gold: disagreements.length ? null : a };
  check(adjudication.labelDigests.A === labelDigests.A && adjudication.labelDigests.B === labelDigests.B,
    "Adjudication references stale independent labels");
  const resolved = new Map();
  adjudication.rows.forEach((row) => {
    exact(row, ["id", "validity", "sentiment", "basis"], "adjudication row");
    check(disagreements.includes(row.id) && !resolved.has(row.id), "Unknown, agreed, or duplicate adjudication ID");
    check(row.basis === "human-adjudication", "Adjudication must be human");
    validatePair(row);
    resolved.set(row.id, { id: row.id, validity: row.validity, sentiment: row.sentiment });
  });
  const missing = disagreements.filter((id) => !resolved.has(id));
  return { disagreements, missing, gold: missing.length ? null : a.map((row) => resolved.get(row.id) ?? row) };
}

export function compileAnalyzer(root = ROOT) {
  const build = path.join(root, ".test-build/quality", `compiled-${randomUUID()}`);
  mkdirSync(build, { recursive: true });
  try {
    execFileSync(process.execPath, [
      path.join(root, "node_modules/typescript/bin/tsc"), "--target", "ES2022", "--module", "commonjs",
      "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", path.join(root, "src"),
      "--outDir", build, path.join(root, "src/lib/analyze/analyzer.ts"),
    ], { stdio: "inherit", cwd: root });
    const module = createRequire(import.meta.url)(path.join(build, "lib/analyze/analyzer.js"));
    return {
      version: module.ANALYZER_VERSION,
      analyze: (text) => module.analyze(text, { now: () => 0, deadline: 20 }),
      close: () => rmSync(build, { recursive: true, force: true }),
    };
  } catch (error) {
    rmSync(build, { recursive: true, force: true });
    throw error;
  }
}

export function evaluate({ run, labelsA, labelsB, adjudication }, root = ROOT) {
  const frozen = readJson(path.join(run, "freeze.json"));
  verifyFreeze(frozen, freeze(root));
  const report = {
    schemaVersion: 1, status: "BLOCKED", qualityGate: "BLOCKED", qualityPassed: false, authorizationVerified: false,
    runDigest: frozen.digest, frame: frozen.frame, policy: frozen.policy,
    reasons: ["external_authorization_not_verified"], limitations: LIMITATIONS, metrics: null,
  };
  if (frozen.policy.approval === "unapproved") report.reasons.push("approved_preregistered_thresholds_missing");
  if (frozen.policy.dataUse.approval === "unapproved") report.reasons.push("data_use_approval_missing");
  const dataset = readJson(path.join(root, "evaluation/quality/samples.json"));
  for (const role of ["A", "B"]) {
    check(json(readJson(path.join(run, `packet-${role}.json`))) === json(packet(dataset, role, frozen)),
      "Blinded packet changed since preparation");
  }
  check(sha(readFileSync(path.join(run, "guide.md"))) === frozen.sourceHashes["evaluation/quality/guide.md"],
    "Distributed guideline changed since preparation");
  const ids = blindedRows(dataset, "canonical").map((row) => row.id);
  const files = { A: labelsA ?? path.join(run, "labels-A.json"), B: labelsB ?? path.join(run, "labels-B.json") };
  const documents = {};
  report.labelDigests = {};
  for (const role of ["A", "B"]) {
    if (!existsSync(files[role])) { report.reasons.push(`human_labels_${role}_missing`); continue; }
    const bytes = readFileSync(files[role]);
    report.labelDigests[role] = sha(bytes);
    documents[role] = validateLabels(JSON.parse(bytes), role, frozen, ids);
    if (!documents[role].complete) report.reasons.push(`independent_human_labels_${role}_incomplete`);
  }
  if (!documents.A?.complete || !documents.B?.complete) return report;
  const adjudicationFile = adjudication ?? path.join(run, "adjudication.json");
  const adjudicationBytes = existsSync(adjudicationFile) ? readFileSync(adjudicationFile) : null;
  report.adjudicationDigest = adjudicationBytes === null ? null : sha(adjudicationBytes);
  const resolved = resolveGold(documents.A.rows, documents.B.rows,
    adjudicationBytes === null ? null : JSON.parse(adjudicationBytes), frozen, report.labelDigests);
  report.disagreementIDs = resolved.disagreements;
  if (resolved.gold === null) {
    report.reasons.push("human_adjudication_missing");
    report.unresolvedIDs = resolved.missing;
    return report;
  }
  // Compile only after complete labels/adjudication; preparation never reveals predictions.
  const analyzer = compileAnalyzer(root);
  try {
    verifyFreeze(frozen, freeze(root));
    check(analyzer.version === frozen.analyzerVersion, "Compiled analyzer version mismatch");
    const samples = new Map(dataset.rows.map((row) => [sha(`${dataset.seed}:item:${row.id}`).slice(0, 20), features(row)]));
    const rows = resolved.gold.map(({ id, validity, sentiment }) => {
      const sample = samples.get(id);
      const result = analyzer.analyze(sample.text);
      const predicted = { validity: result.validity, sentiment: result.sentiment };
      validatePair(predicted);
      return { ...sample, id, gold: { validity, sentiment }, predicted };
    });
    verifyFreeze(frozen, freeze(root));
    report.metrics = summarize(rows, documents.A.rows, documents.B.rows);
    report.status = "EXPLORATORY";
    return report;
  } finally { analyzer.close(); }
}
