import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, copyFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import {
  ROOT, PLAN, sha, readJson, validateDataset, sampleFrame, validateThresholds, freeze, verifyFreeze,
  blindedRows, prepare, validateLabels, resolveGold, compileAnalyzer, evaluate,
} from "./harness.mjs";
import { agreement, classification, scoreRows, summarize, VALIDITIES, SENTIMENTS, ALL_SENTIMENTS } from "./metrics.mjs";

// Every label below is a synthetic UNIT fixture, never a real human judgment.
// Human-shaped documents exercise parsing only; artifacts are isolated and removed.
const unitRoot = path.join(ROOT, ".test-build/quality", `UNIT-fixtures-${randomUUID()}`);
mkdirSync(unitRoot, { recursive: true });
after(() => rmSync(unitRoot, { recursive: true, force: true }));
const dataset = readJson(path.join(ROOT, "evaluation/quality/samples.json"));
const policy = readJson(path.join(ROOT, "evaluation/quality/thresholds.json"));
const frozen = freeze();
const ids = blindedRows(dataset, "canonical").map((r) => r.id);
const pair = (validity = "ok", sentiment = "neutral") => ({ validity, sentiment });
const copy = (value) => structuredClone(value);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);
const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const unitDocument = (annotator = "A") => ({
  schemaVersion: 1, kind: "human", runDigest: frozen.digest, annotator, independent: true,
  rows: ids.map((id) => ({ id, ...pair() })),
});
const unitAdjudication = (rows = []) => ({
  schemaVersion: 1, kind: "human-adjudication", runDigest: frozen.digest,
  labelDigests: { A: "UNIT-A", B: "UNIT-B" }, rows,
});
const unitRows = (gold, predicted) => gold.map((g, i) => ({
  id: `UNIT-${i}`, primary: "UNIT", overlaps: [], language: "en", length: "short", emoji: "absent",
  gold: g, predicted: predicted[i],
}));
const unitRun = (name) => {
  const run = path.join(unitRoot, name);
  prepare(run);
  return run;
};
const cli = (...args) => spawnSync(process.execPath, ["scripts/quality.mjs", ...args], { cwd: ROOT, encoding: "utf8" });

test("exact 40 original synthetic distinct examples meet all planned primary strata", () => {
  const frame = validateDataset(dataset);
  assert.equal(frame.distinct, 40);
  for (const [stratum, planned] of Object.entries(PLAN)) assert.deepEqual(frame.primary[stratum], { planned, actual: planned, shortage: 0 });
  assert.equal(new Set(dataset.rows.map((r) => r.id)).size, 40);
  assert.deepEqual(frame.featureShortages, []);
  assert.equal(Object.values(frame.language).reduce((a, b) => a + b), 40);
  assert.equal(Object.values(frame.length).reduce((a, b) => a + b), 40);
  assert.equal(frame.emoji.present + frame.emoji.absent, 40);
  assert.ok(Object.values(frame.secondaryOverlaps).some((n) => n > 0));
});

test("sample frame records actual shortages without counting overlaps as additional samples", () => {
  const frame = sampleFrame(dataset.rows.slice(1));
  assert.equal(frame.distinct, 39);
  assert.equal(frame.primary.clear_polarity.shortage, 1);
  assert.equal(frame.primary.clear_polarity.actual, 7);
  assert.equal(sampleFrame([]).featureShortages.length, 11);
});

for (const [name, mutate] of [
  ["wrong size", (d) => d.rows.pop()],
  ["duplicate ID", (d) => d.rows[1].id = d.rows[0].id],
  ["duplicate text normalized", (d) => d.rows[1].text = ` ${d.rows[0].text.toUpperCase()} `],
  ["incorrect strata", (d) => d.rows[0].primary = "negation"],
  ["unknown stratum", (d) => d.rows[0].primary = "unknown"],
  ["unknown language", (d) => d.rows[0].language = "xx"],
  ["duplicate overlap", (d) => d.rows[0].overlaps = ["mixed", "mixed"]],
  ["self overlap", (d) => d.rows[0].overlaps = ["clear_polarity"]],
  ["bad text type", (d) => d.rows[0].text = null],
  ["oversized text", (d) => d.rows[0].text = "a".repeat(100_001)],
  ["contradictory origin", (d) => d.origin = "real-X"],
  ["unexpected output", (d) => d.rows[0].expectedSentiment = "positive"],
  ["missing seed", (d) => d.seed = ""],
  ["contradictory empty", (d) => d.rows[34].language = "en"],
]) test(`invalid dataset rejected: ${name}`, () => {
  const invalid = copy(dataset); mutate(invalid);
  assert.throws(() => validateDataset(invalid));
});

test("deterministic preparation yields blinded packets and completely blank human templates", () => {
  const one = unitRun("deterministic-1");
  const two = unitRun("deterministic-2");
  for (const file of ["freeze.json", "guide.md", "packet-A.json", "packet-B.json", "labels-A.json", "labels-B.json", "adjudication.json"]) {
    assert.deepEqual(readFileSync(path.join(one, file)), readFileSync(path.join(two, file)));
  }
  for (const role of ["A", "B"]) {
    const packet = readJson(path.join(one, `packet-${role}.json`));
    assert.deepEqual(Object.keys(packet), ["schemaVersion", "runDigest", "annotator", "rows"]);
    assert.equal(packet.rows.length, 40);
    for (const row of packet.rows) assert.deepEqual(Object.keys(row), ["id", "text"]);
    assert.doesNotMatch(JSON.stringify(packet), /"(?:(?:expected|predicted|analyzer)\w*|sentiment|validity|primary|overlaps|language|score|themes)"\s*:/iu);
    const labels = readJson(path.join(one, `labels-${role}.json`));
    assert.equal(labels.independent, false);
    assert.ok(labels.rows.every((r) => r.validity === null && r.sentiment === null));
  }
  const a = readJson(path.join(one, "packet-A.json")).rows;
  const b = readJson(path.join(one, "packet-B.json")).rows;
  assert.notDeepEqual(a.map((r) => r.id), b.map((r) => r.id));
  assert.deepEqual([...a].sort((a, b) => a.id.localeCompare(b.id)), [...b].sort((a, b) => a.id.localeCompare(b.id)));
  assert.throws(() => prepare(one), /must be empty/);
});

test("agreement hand-computed vector: observed 0.75 expected 0.5 kappa 0.5", () => {
  const result = agreement(["p", "p", "n", "n"], ["p", "n", "n", "n"]);
  assert.equal(result.rawAgreement, 0.75);
  assert.equal(result.expectedAgreement, 0.5);
  assert.equal(result.kappa, 0.5);
});
test("fully disagreeing balanced vector yields kappa -1, not a pass", () => {
  const result = agreement(["p", "n"], ["n", "p"]);
  assert.equal(result.rawAgreement, 0);
  assert.equal(result.kappa, -1);
});
test("unbalanced vector has 0.8 agreement, 0.66 expected, and 7/17 kappa", () => {
  const result = agreement(["p", "p", "p", "p", "p", "p", "p", "p", "p", "n"],
    ["p", "p", "p", "p", "p", "p", "p", "n", "n", "n"]);
  near(result.rawAgreement, 0.8); near(result.expectedAgreement, 0.66); near(result.kappa, 7 / 17);
});
test("constant identical, constant disagreeing, and empty agreements are explicit", () => {
  assert.equal(agreement(["p", "p"], ["p", "p"]).kappa, null);
  assert.match(agreement(["p"], ["p"]).reason, /expected_agreement_one/);
  assert.equal(agreement(["p", "p"], ["n", "n"]).kappa, 0);
  assert.deepEqual(agreement([], []), { n: 0, matches: 0, rawAgreement: null, kappa: null, reason: "no_pairs" });
  assert.throws(() => agreement(["p"], []));
});

test("hand-computed confusion, per-class scores, macro-F1 and abstention false negatives", () => {
  const result = classification(["positive", "positive", "negative", "neutral"],
    ["positive", "negative", "negative", "uncertain"], SENTIMENTS, ALL_SENTIMENTS);
  assert.deepEqual(result.matrix, {
    positive: { positive: 1, neutral: 0, negative: 1, uncertain: 0 },
    neutral: { positive: 0, neutral: 0, negative: 0, uncertain: 1 },
    negative: { positive: 0, neutral: 0, negative: 1, uncertain: 0 },
  });
  assert.equal(result.perClass.positive.precision, 1);
  assert.equal(result.perClass.positive.recall, 0.5);
  near(result.perClass.positive.f1, 2 / 3);
  assert.equal(result.perClass.negative.precision, 0.5);
  assert.equal(result.perClass.negative.recall, 1);
  near(result.perClass.negative.f1, 2 / 3);
  assert.equal(result.perClass.neutral.fn, 1);
  assert.equal(result.perClass.neutral.f1, 0);
  assert.deepEqual(result.perClass.neutral.zeroDenominators, ["precision"]);
  near(result.macroF1, 4 / 9);
});
test("fixed absent classes contribute zero, empty evaluation macro-F1 is null", () => {
  const result = classification(["positive"], ["positive"], SENTIMENTS, ALL_SENTIMENTS);
  near(result.macroF1, 1 / 3);
  assert.deepEqual(result.perClass.neutral.zeroDenominators, ["precision", "recall", "f1"]);
  const empty = classification([], [], VALIDITIES);
  assert.equal(empty.macroF1, null);
  assert.equal(empty.reason, "no_eligible_rows");
  assert.throws(() => classification(["positive"], [], SENTIMENTS));
  assert.throws(() => classification(["invalid"], ["negative"], SENTIMENTS));
  assert.throws(() => classification(["positive"], ["invalid"], SENTIMENTS));
});
test("coverage, abstention, validity exclusions and selective scores use explicit denominators", () => {
  const gold = [pair("ok", "positive"), pair("ok", "negative"), pair(), pair("low_confidence", "uncertain"),
    pair("empty", "uncertain"), pair("unsupported_lang", "uncertain")];
  const predicted = [pair("low_confidence", "uncertain"), pair("ok", "negative"), pair(), pair("ok", "positive"),
    pair("empty", "uncertain"), pair("unsupported_lang", "uncertain")];
  const result = scoreRows(unitRows(gold, predicted));
  assert.equal(result.validity.n, 6);
  assert.equal(result.validity.matrix.ok.low_confidence, 1);
  assert.equal(result.sentiment.n, 3);
  assert.equal(result.sentimentOnOkOutput.n, 2);
  assert.deepEqual(result.sentimentExclusions, {
    total: 3, byGoldValidity: { low_confidence: 1, unsupported_lang: 1, empty: 1 }, analyzerAbstentionsOnEligible: 1,
  });
  assert.deepEqual(result.okCoverage, { numerator: 3, denominator: 6, value: 0.5 });
  assert.deepEqual(result.abstentionRate, { numerator: 3, denominator: 6, value: 0.5 });
  for (const metric of ["lowConfidenceRate", "emptyRate", "unsupportedRate"]) {
    assert.deepEqual(result[metric], { numerator: 1, denominator: 6, value: 1 / 6 });
  }
  assert.equal(result.errors.length, 2);
  assert.equal(scoreRows([]).okCoverage.value, null);
});
test("all abstentions count as sentiment errors on gold-ok rows, never neutral or excluded", () => {
  const result = scoreRows(unitRows(SENTIMENTS.map((s) => pair("ok", s)),
    SENTIMENTS.map(() => pair("low_confidence", "uncertain"))));
  assert.equal(result.sentiment.macroF1, 0);
  assert.equal(result.sentiment.n, 3);
  assert.equal(result.sentimentOnOkOutput.macroF1, null);
  assert.equal(result.abstentionRate.value, 1);
  assert.equal(result.okCoverage.value, 0);
});
test("gold non-ok rows never enter sentiment matrix, including erroneous ok predictions", () => {
  const result = scoreRows(unitRows([pair("empty", "uncertain")], [pair("ok", "positive")]));
  assert.equal(result.sentiment.n, 0);
  assert.equal(result.sentiment.macroF1, null);
  assert.equal(result.validity.matrix.empty.ok, 1);
  assert.equal(result.sentimentExclusions.total, 1);
});
test("stratum errors and agreement use independent pre-adjudication rows", () => {
  const a = [pair("ok", "positive"), pair("ok", "negative")];
  const b = [pair("ok", "negative"), pair("ok", "positive")];
  const rows = unitRows(a, b); rows[0].overlaps = ["negation"];
  const result = summarize(rows, a, b);
  assert.equal(result.agreement.joint.kappa, -1);
  assert.equal(result.strata.primary.UNIT.errors.length, 2);
  assert.equal(result.strata.secondaryOverlaps.negation.n, 1);
  assert.equal(result.overall.n, 2);
});

test("repository threshold manifest remains unapproved and entirely null", () => {
  validateThresholds(policy);
  assert.equal(policy.approval, "unapproved");
  assert.equal(policy.dataUse.approval, "unapproved");
  assert.ok(Object.values(policy.thresholds).every((v) => v === null));
});
for (const [name, mutate] of [
  ["numeric inventions", (p) => p.thresholds.minOkCoverage = 0.8],
  ["string values", (p) => p.thresholds.minOkCoverage = "0.8"],
  ["out-of-range", (p) => p.thresholds.minOkCoverage = 2],
  ["missing metric", (p) => delete p.thresholds.minOkCoverage],
  ["claimed approval with null", (p) => p.approval = "claimed-approved"],
  ["fabricated verification", (p) => p.approval = "verified"],
  ["real-data claim", (p) => p.dataUse.scope = "X"],
  ["missing failure response", (p) => p.failureResponse = ""],
]) test(`invalid thresholds rejected: ${name}`, () => {
  const invalid = copy(policy); mutate(invalid);
  assert.throws(() => validateThresholds(invalid));
});
test("filled approval fields remain merely claims, not verified authorization", () => {
  const claimed = copy(policy);
  claimed.approval = claimed.dataUse.approval = "claimed-approved";
  for (const key of Object.keys(claimed.thresholds)) claimed.thresholds[key] = 0.5;
  assert.equal(validateThresholds(claimed).approval, "claimed-approved");
  assert.equal(frozen.authorizationVerified, false);
});

test("freeze binds real analyzer inline lexicon, code, seed, frame, guidelines, policy and compiler", () => {
  verifyFreeze(frozen, freeze());
  assert.equal(frozen.lexiconHash, sha(readFileSync(path.join(ROOT, "src/lib/analyze/analyzer.ts"))));
  assert.equal(frozen.analyzerVersion, "heuristic-lexicon-1");
  assert.equal(frozen.seed, dataset.seed);
  assert.ok(Object.hasOwn(frozen.sourceHashes, "node_modules/typescript/lib/_tsc.js"));
});
for (const file of ["src/lib/analyze/analyzer.ts", "evaluation/quality/samples.json", "evaluation/quality/guide.md",
  "evaluation/quality/thresholds.json", "evaluation/quality/metrics.mjs", "scripts/quality.mjs"]) {
  test(`changed preregistered input blocked: ${file}`, () => {
    const changed = copy(frozen); changed.sourceHashes[file] = sha("UNIT changed input");
    const { digest: _, ...content } = changed;
    changed.digest = sha(`${JSON.stringify(content, null, 2)}\n`);
    assert.throws(() => verifyFreeze(frozen, changed), /Stale freeze/);
  });
}
test("tampered manifest and stale runtime or seed are rejected", () => {
  const tampered = copy(frozen); tampered.seed = "changed";
  assert.throws(() => verifyFreeze(tampered, frozen), /Corrupted/);
  const changed = copy(frozen); changed.nodeVersion = "v0.0.0";
  assert.throws(() => verifyFreeze(frozen, changed), /Stale/);
});

test("human-shaped UNIT documents align IDs independently of row order", () => {
  const document = unitDocument(); document.rows.reverse();
  assert.equal(validateLabels(document, "A", frozen, ids).complete, true);
  assert.deepEqual(validateLabels(document, "A", frozen, ids).rows.map((r) => r.id), ids);
});
for (const [name, mutate] of [
  ["missing ID", (d) => d.rows.pop()],
  ["duplicate ID", (d) => d.rows[1].id = d.rows[0].id],
  ["unknown ID", (d) => d.rows[0].id = "unknown"],
  ["malformed validity", (d) => d.rows[0].validity = "fine"],
  ["malformed sentiment", (d) => d.rows[0].sentiment = "happy"],
  ["partial blank", (d) => d.rows[0].sentiment = null],
  ["absent label", (d) => delete d.rows[0].validity],
  ["non-ok neutral", (d) => d.rows[0].validity = "empty"],
  ["ok uncertain", (d) => d.rows[0].sentiment = "uncertain"],
  ["stale provenance", (d) => d.runDigest = "stale"],
  ["agent provenance", (d) => d.kind = "agent"],
  ["explicit UNIT provenance", (d) => d.kind = "synthetic-UNIT-fixture"],
  ["same A pseudonym as B", (d) => d.annotator = "B"],
  ["personal identity", (d) => d.email = "UNIT-identity-not-permitted"],
  ["extra row data", (d) => d.rows[0].rationale = "not accepted"],
  ["missing attestation", (d) => delete d.independent],
]) test(`invalid human input rejected: ${name}`, () => {
  const invalid = unitDocument(); mutate(invalid);
  assert.throws(() => validateLabels(invalid, "A", frozen, ids));
});
test("blank templates and unattested independence block; no missing-to-neutral default", () => {
  const document = unitDocument();
  document.rows[0] = { id: ids[0], validity: null, sentiment: null };
  const result = validateLabels(document, "A", frozen, ids);
  assert.equal(result.complete, false);
  assert.equal(result.blank, 1);
  assert.equal(result.rows[0].sentiment, null);
  const unattested = unitDocument(); unattested.independent = false;
  assert.equal(validateLabels(unattested, "A", frozen, ids).complete, false);
});

test("adjudication required only for disagreements; locks original label digests", () => {
  const a = unitDocument().rows, b = copy(a);
  b[0].sentiment = "positive";
  const pending = resolveGold(a, b, null, frozen, { A: "UNIT-A", B: "UNIT-B" });
  assert.deepEqual(pending.missing, [ids[0]]);
  assert.equal(pending.gold, null);
  const adjudication = unitAdjudication([{ id: ids[0], ...pair("ok", "negative"), basis: "human-adjudication" }]);
  const result = resolveGold(a, b, adjudication, frozen, { A: "UNIT-A", B: "UNIT-B" });
  assert.equal(result.gold[0].sentiment, "negative");
  assert.equal(a[0].sentiment, "neutral");
  assert.equal(b[0].sentiment, "positive");
  assert.equal(resolveGold(a, a, null, frozen, {}).gold, a);
  assert.throws(() => resolveGold(a, b, adjudication, frozen, { A: "changed", B: "UNIT-B" }), /stale/);
});
for (const [name, mutate] of [
  ["agreed row", (d) => d.rows[0].id = ids[1]],
  ["unknown row", (d) => d.rows[0].id = "unknown"],
  ["duplicate row", (d) => d.rows.push(copy(d.rows[0]))],
  ["malformed pair", (d) => d.rows[0].sentiment = "uncertain"],
  ["agent provenance", (d) => d.rows[0].basis = "agent"],
  ["stale run", (d) => d.runDigest = "stale"],
  ["no original-label hashes", (d) => d.labelDigests = { A: null, B: null }],
]) test(`invalid adjudication rejected: ${name}`, () => {
  const a = unitDocument().rows, b = copy(a); b[0].sentiment = "positive";
  const invalid = unitAdjudication([{ id: ids[0], ...pair(), basis: "human-adjudication" }]);
  mutate(invalid);
  assert.throws(() => resolveGold(a, b, invalid, frozen, { A: "UNIT-A", B: "UNIT-B" }));
});

test("real analyzer is compiled, not a parallel classifier", () => {
  const analyzer = compileAnalyzer();
  try {
    assert.equal(analyzer.version, frozen.analyzerVersion);
    assert.equal(analyzer.analyze("The UNIT-only paper utility is excellent.").sentiment, "positive");
    assert.equal(analyzer.analyze("").validity, "empty");
    assert.equal(analyzer.analyze("Вымышленный UNIT").validity, "unsupported_lang");
  } finally { analyzer.close(); }
});
test("default evaluation remains BLOCKED with null metrics and no human labels fabricated", () => {
  const run = unitRun("blocked");
  const result = evaluate({ run });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.qualityPassed, false);
  assert.equal(result.metrics, null);
  for (const reason of ["external_authorization_not_verified", "approved_preregistered_thresholds_missing", "data_use_approval_missing",
    "independent_human_labels_A_incomplete", "independent_human_labels_B_incomplete"]) assert.ok(result.reasons.includes(reason));
  rmSync(path.join(run, "labels-A.json"));
  assert.ok(evaluate({ run }).reasons.includes("human_labels_A_missing"));
});
test("changed distributed text or guideline blocks evaluation", () => {
  for (const file of ["packet-A.json", "guide.md"]) {
    const run = unitRun(`tampered-${file}`);
    if (file.endsWith(".json")) {
      const packet = readJson(path.join(run, file)); packet.rows[0].text = "Changed UNIT text"; write(path.join(run, file), packet);
    } else writeFileSync(path.join(run, file), "Changed UNIT guide");
    assert.throws(() => evaluate({ run }), /changed since preparation/);
  }
});
test("UNIT human-shaped complete inputs produce only EXPLORATORY metrics, never quality acceptance", () => {
  const run = unitRun("UNIT-exploratory");
  write(path.join(run, "labels-A.json"), unitDocument("A"));
  write(path.join(run, "labels-B.json"), unitDocument("B"));
  const result = evaluate({ run });
  assert.equal(result.status, "EXPLORATORY");
  assert.equal(result.qualityGate, "BLOCKED");
  assert.equal(result.authorizationVerified, false);
  assert.equal(result.qualityPassed, false);
  assert.equal(result.metrics.overall.n, 40);
  assert.equal(result.metrics.agreement.joint.kappa, null);
  assert.ok(result.reasons.includes("approved_preregistered_thresholds_missing"));
  assert.doesNotMatch(JSON.stringify(result), /NaN|Infinity|"PASSED"/u);
});
test("UNIT self-attested threshold and data-use claims cannot unlock the quality gate", () => {
  const fixtureRoot = path.join(unitRoot, "UNIT-claimed-approvals");
  for (const file of Object.keys(frozen.sourceHashes).filter((file) => !file.startsWith("node_modules/"))) {
    mkdirSync(path.dirname(path.join(fixtureRoot, file)), { recursive: true });
    copyFileSync(path.join(ROOT, file), path.join(fixtureRoot, file));
  }
  symlinkSync(path.join(ROOT, "node_modules"), path.join(fixtureRoot, "node_modules"), "dir");
  const claimed = copy(policy);
  claimed.approval = claimed.dataUse.approval = "claimed-approved";
  for (const key of Object.keys(claimed.thresholds)) claimed.thresholds[key] = 0.5;
  write(path.join(fixtureRoot, "evaluation/quality/thresholds.json"), claimed);
  const run = path.join(fixtureRoot, "run");
  const { runDigest } = prepare(run, fixtureRoot);
  for (const role of ["A", "B"]) {
    const document = unitDocument(role); document.runDigest = runDigest;
    write(path.join(run, `labels-${role}.json`), document);
  }
  const result = evaluate({ run }, fixtureRoot);
  assert.equal(result.status, "EXPLORATORY");
  assert.equal(result.qualityGate, "BLOCKED");
  assert.equal(result.authorizationVerified, false);
  assert.equal(result.qualityPassed, false);
  assert.deepEqual(result.reasons, ["external_authorization_not_verified"]);
});
test("UNIT missing adjudication blocks before predictions; corrected adjudication remains exploratory", () => {
  const run = unitRun("UNIT-disagreement");
  write(path.join(run, "labels-A.json"), unitDocument("A"));
  const b = unitDocument("B"); b.rows[0].sentiment = "positive";
  write(path.join(run, "labels-B.json"), b);
  const pending = evaluate({ run });
  assert.equal(pending.status, "BLOCKED");
  assert.equal(pending.metrics, null);
  assert.deepEqual(pending.unresolvedIDs, [ids[0]]);
  const adjudication = unitAdjudication([{ id: ids[0], ...pair(), basis: "human-adjudication" }]);
  adjudication.labelDigests = pending.labelDigests;
  write(path.join(run, "adjudication.json"), adjudication);
  assert.equal(evaluate({ run }).status, "EXPLORATORY");
});
test("actual CLI prepares blinded blanks and exits 2 with a persisted BLOCKED report", () => {
  const run = path.join(unitRoot, "CLI");
  const preparation = cli("prepare", "--out", run);
  assert.equal(preparation.status, 0, preparation.stderr);
  assert.equal(JSON.parse(preparation.stdout).status, "BLOCKED");
  const evaluation = cli("evaluate", "--run", run);
  assert.equal(evaluation.status, 2, evaluation.stderr);
  const result = readJson(path.join(run, "report.json"));
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.metrics, null);
  assert.equal(result.qualityPassed, false);
  assert.equal(cli("evaluate", "--run", run).status, 1);
  assert.equal(cli("prepare", "--out", run).status, 1);
});
test("actual CLI rejects malformed flags and stale provenance with nonzero blocked status", () => {
  assert.equal(cli("unknown").status, 1);
  assert.equal(cli("prepare", "--unknown", "UNIT").status, 1);
  assert.equal(cli("prepare", "--out").status, 1);
  const run = unitRun("CLI-stale");
  const manifest = readJson(path.join(run, "freeze.json")); manifest.seed = "UNIT-stale"; write(path.join(run, "freeze.json"), manifest);
  const result = cli("evaluate", "--run", run);
  assert.equal(result.status, 1);
  assert.equal(readJson(path.join(run, "report.json")).status, "BLOCKED");
  assert.ok(existsSync(path.join(run, "report.json")));
});
