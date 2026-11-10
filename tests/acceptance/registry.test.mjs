import assert from "node:assert/strict";
import test from "node:test";
import { matrix } from "./matrix.mjs";
import { stages } from "./commands.mjs";
import { validateRegistry, verifyEvidence } from "./registry.mjs";

function executedFixture() {
  return stages.map((stage) => ({
    id: stage.id, exitCode: 0, sourceTreeHash: "validator-test-only",
    counts: { tests: stage.minimumTests, passed: stage.minimumTests, failed: 0 },
    tests: [...new Map(matrix.flatMap((row) => row.evidence).filter((e) => e.stage === stage.id)
      .map((e) => [`${e.file}:${e.test}`, { file: e.file, name: e.test, status: "passed" }])).values()],
  }));
}
test("ST17 registry contains exactly 63 obligations with existing test declarations in required commands", () => {
  assert.equal(validateRegistry().length, 63);
});
test("ST17 registry rejects missing duplicate unknown and unresolved IDs", () => {
  for (const changed of [matrix.slice(1), [...matrix, matrix[0]], [...matrix.slice(1), { ...matrix[0], id: "A64" }],
    [{ ...matrix[0], evidence: [] }, ...matrix.slice(1)]]) assert.throws(() => validateRegistry(changed));
});
test("ST17 registry rejects nonexistent tests and wrong command association", () => {
  for (const changes of [{ test: "invented pass title" }, { file: "tests/acceptance/missing.test.mjs" }, { stage: "http" }]) {
    const changed = structuredClone(matrix); Object.assign(changed[0].evidence[0], changes);
    assert.throws(() => validateRegistry(changed));
  }
});
test("ST17 evidence requires every command and exact executed passing assertion, not a matching title alone", () => {
  assert.equal(verifyEvidence(matrix, executedFixture(), "validator-test-only").length, 63);
  const missing = executedFixture(); missing.find((r) => r.id === "unit").tests.pop();
  assert.throws(() => verifyEvidence(matrix, missing, "validator-test-only"), /exact assertion/);
  assert.throws(() => verifyEvidence(matrix, [], "validator-test-only"), /required command/);
});
test("ST17 evidence rejects skipped failed flaky stale-tree and reduced-suite results", () => {
  for (const changes of [{ exitCode: 1 }, { sourceTreeHash: "stale" }, { counts: { tests: 1, passed: 1 } },
    { counts: { tests: 373, passed: 373, skipped: 1 } }, { counts: { tests: 373, passed: 373, flaky: 1 } }]) {
    const changed = executedFixture(); Object.assign(changed.find((r) => r.id === "unit"), changes);
    assert.throws(() => verifyEvidence(matrix, changed, "validator-test-only"));
  }
});
