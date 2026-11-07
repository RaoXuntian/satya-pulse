import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
mkdirSync(path.join(root, ".test-build"), { recursive: true });
const out = mkdtempSync(path.join(root, ".test-build/analyzer-"));
after(() => rmSync(out, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"),
  "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node",
  "--strict", "--skipLibCheck", "--outDir", out, "--rootDir", path.join(root, "src"),
  path.join(root, "src/lib/analyze/analyzer.ts"),
], { stdio: "inherit" });
const { analyze, ANALYZER_VERSION, MAX_ANALYSIS_CHARACTERS } =
  createRequire(import.meta.url)(path.join(out, "lib/analyze/analyzer.js"));
const run = (text) => analyze(text, { now: () => 0, deadline: 20 });

for (const [text, validity, sentiment] of [
  ["", "empty", "uncertain"],
  [" \t\n", "empty", "uncertain"],
  ["Synthetic Azure release announced today.", "ok", "neutral"],
  ["Copilot is excellent", "ok", "positive"],
  ["Windows is broken", "ok", "negative"],
  ["not good", "ok", "negative"],
  ["not very good", "ok", "negative"],
  ["never bad", "ok", "positive"],
  ["not. good", "ok", "positive"],
  ["not one two three good", "ok", "positive"],
  ["\u4e0d\u597d", "ok", "negative"],
  ["\u5f88\u597d", "ok", "positive"],
  ["great, still waiting after the failure", "low_confidence", "uncertain"],
  ["great layoffs", "low_confidence", "uncertain"],
  ['She said "excellent Copilot"', "low_confidence", "uncertain"],
  ["excellent \u5dee", "low_confidence", "uncertain"],
  ["\u{1f44d}", "ok", "positive"],
  ["\u{1f622}", "ok", "negative"],
  ["\u041f\u0440\u0438\u0432\u0435\u0442", "unsupported_lang", "uncertain"],
  ["isn\u2019t good", "ok", "negative"],
  ["isn't good", "ok", "negative"],
  ["good2", "ok", "neutral"],
  ["2bad", "ok", "neutral"],
  ["not2 good", "ok", "positive"],
  ["not good\u3002great", "low_confidence", "uncertain"],
  ["not good\u2014great", "low_confidence", "uncertain"],
  ["not good\uff1bgreat", "low_confidence", "uncertain"],
  ["\u041f\u0440\u0438\u0432\u0435\u0442 Copilot", "unsupported_lang", "uncertain"],
  ["\u041f\u0440\u0438\u0432\u0435\u0442 \u{1f44d}", "ok", "positive"],
  ["good\u00e9", "unsupported_lang", "uncertain"],
  ["good\u0301", "unsupported_lang", "uncertain"],
  ["not\u00e9 good", "ok", "positive"],
  ["'excellent Copilot'", "low_confidence", "uncertain"],
  ["\u2018excellent Copilot\u2019", "low_confidence", "uncertain"],
  ["'isn't good'", "low_confidence", "uncertain"],
  ["developer's excellent Copilot", "ok", "positive"],
  ["developers' excellent Copilot", "ok", "positive"],
  ["sa id good", "ok", "positive"],
  ["said\u00e9 good", "ok", "positive"],
  ["said\u0301 good", "ok", "positive"],
  ["Copilot:\u2018excellent\u2019", "low_confidence", "uncertain"],
  ["\u2018excellent Copilot\u2019\u{1f44d}", "low_confidence", "uncertain"],
  ["\u2018excellent Copilot\u2019\u5f88\u597d", "low_confidence", "uncertain"],
  ["\u2018excellent\u2019Copilot", "low_confidence", "uncertain"],
  ["'excellent'Copilot", "low_confidence", "uncertain"],
  ["'it's good'Copilot", "low_confidence", "uncertain"],
]) {
  test(`A32 analyzer trap: ${JSON.stringify(text)}`, () => {
    const analysis = run(text);
    assert.equal(analysis.validity, validity);
    assert.equal(analysis.sentiment, sentiment);
    assert.equal(analysis.analyzerVersion, ANALYZER_VERSION);
    assert.equal(analysis.score, null);
  });
}

test("A34 themes are deterministic, deduplicated and independent of sentiment confidence", () => {
  const result = run("great Copilot AI copilot Azure cloud, still waiting");
  assert.deepEqual(result.themes, ["ai/copilot", "azure/cloud"]);
  assert.equal(result.validity, "low_confidence");
  assert.deepEqual(run("   ").themes, []);
  assert.deepEqual(run("\u041f\u0440\u0438\u0432\u0435\u0442 Copilot").themes, ["ai/copilot"]);
  assert.deepEqual(run("\u041f\u0440\u0438\u0432\u0435\u0442").themes, ["other"]);
  assert.deepEqual(run("Copilot\u00e9 is excellent").themes, ["other"]);
  assert.deepEqual(run("cloud\u0301 is excellent").themes, ["other"]);
  assert.deepEqual(run("\u2018excellent\u2019Copilot").themes, ["ai/copilot"]);
  assert.deepEqual(run("'excellent'Copilot").themes, ["ai/copilot"]);
  assert.deepEqual(run("A synthetic factual update").themes, ["other"]);
  assert.deepEqual(run("great Copilot AI copilot Azure cloud, still waiting"), result);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.themes));
});

test("A24 changed inputs are analyzed independently without cached previous sentiment", () => {
  assert.equal(run("good").sentiment, "positive");
  assert.equal(run("bad").sentiment, "negative");
  assert.equal(run("good").sentiment, "positive");
});

test("CPU scanner checks the injected deadline during work, never returns truncated success", () => {
  let time = 0;
  assert.throws(() => analyze("good ".repeat(1000), { deadline: 10, now: () => time++ }),
    { code: "deadline_exceeded" });
  assert.ok(time <= 11);
  assert.throws(() => analyze("good", { deadline: 0, now: () => 0 }),
    { code: "deadline_exceeded" });
  assert.throws(() => run("a".repeat(MAX_ANALYSIS_CHARACTERS + 1)), { code: "invalid_analysis" });
});
