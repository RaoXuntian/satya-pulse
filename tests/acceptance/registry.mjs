import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { matrix } from "./matrix.mjs";
import { stages } from "./commands.mjs";

export const requiredIds = Array.from({ length: 63 }, (_, i) => `A${String(i + 1).padStart(2, "0")}`);
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function testDeclarations(file) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const names = [];
  function visit(node) {
    if (ts.isCallExpression(node) && (ts.isIdentifier(node.expression) && node.expression.text === "test" ||
      ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "test")) {
      const name = node.arguments[0];
      if (name && ts.isStringLiteralLike(name)) names.push(new RegExp(`^${escape(name.text)}$`, "u"));
      // Templates are declarations, not execution proof. Exact expanded names must also pass in this run.
      if (name && ts.isTemplateExpression(name)) names.push(new RegExp(
        `^${escape(name.head.text)}${name.templateSpans.map((s) => `[\\s\\S]*${escape(s.literal.text)}`).join("")}$`, "u"));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return names;
}
export function validateRegistry(entries = matrix, root = process.cwd()) {
  assert.deepEqual(entries.map((r) => r.id).sort(), requiredIds, "registry requires exactly A01–A63 once each");
  const designIds = [...readFileSync(path.join(root, "Design.md"), "utf8")
    .matchAll(/^\| (A\d{2}) \|/gm)].map((m) => m[1]);
  assert.deepEqual(designIds, requiredIds, "Design matrix changed; explicitly reconcile obligations");
  const cache = new Map();
  for (const row of entries) {
    assert.ok(typeof row.asserts === "string" && row.asserts.trim().length > 20, `${row.id}: assertion description required`);
    assert.ok(Array.isArray(row.evidence) && row.evidence.length > 0, `${row.id}: unresolved evidence`);
    for (const item of row.evidence) {
      const stage = stages.find((s) => s.id === item.stage);
      assert.ok(stage && stage.kind !== "command", `${row.id}: unknown execution stage`);
      assert.ok(typeof item.file === "string" && !path.isAbsolute(item.file) &&
        path.normalize(item.file) === item.file && !item.file.startsWith(".."), `${row.id}: invalid evidence path`);
      assert.ok(stage.kind === "node" ? stage.files.includes(item.file) : item.file.startsWith(stage.directory),
        `${row.id}: test is outside its required command`);
      const file = path.join(root, item.file);
      assert.ok(existsSync(file), `${row.id}: missing test file ${item.file}`);
      if (!cache.has(file)) cache.set(file, testDeclarations(file));
      assert.ok(typeof item.test === "string" && cache.get(file).some((pattern) => pattern.test(item.test)),
        `${row.id}: test declaration missing: ${item.file} :: ${item.test}`);
    }
  }
  return entries;
}
export function verifyEvidence(entries, results, sourceTreeHash) {
  for (const stage of stages) {
    const result = results.find((r) => r.id === stage.id);
    assert.ok(result && result.exitCode === 0, `required command did not exit zero: ${stage.id}`);
    assert.equal(result.sourceTreeHash, sourceTreeHash, `${stage.id}: source tree changed`);
    if (stage.kind !== "command") {
      assert.ok(result.counts.tests >= stage.minimumTests, `${stage.id}: missing regression tests`);
      for (const key of ["failed", "cancelled", "skipped", "todo", "flaky"]) {
        assert.equal(result.counts[key] ?? 0, 0, `${stage.id}: ${key} is not acceptance`);
      }
      assert.equal(result.counts.passed, result.counts.tests, `${stage.id}: not every test passed`);
    }
  }
  return entries.map((row) => ({
    id: row.id, disposition: "passed", asserts: row.asserts,
    evidence: row.evidence.map((item) => {
      const result = results.find((r) => r.id === item.stage);
      const matches = result.tests.filter((t) => t.file === item.file && t.name === item.test && t.status === "passed");
      assert.equal(matches.length, 1, `${row.id}: exact assertion was not executed once and passed: ${item.file} :: ${item.test}`);
      return { ...item, command: stages.find((s) => s.id === item.stage).command, status: "passed" };
    }),
  }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  validateRegistry();
  console.log("63/63 registry entries and declarations valid. This alone is NOT execution evidence; run npm run verify:demo.");
}
