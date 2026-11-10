import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fingerprintFiles } from "./source-tree.mjs";

test("ST20 evidence fingerprints bind JSON policy and Markdown labeling inputs as well as code", (t) => {
  mkdirSync(".test-build", { recursive: true });
  const root = mkdtempSync(path.resolve(".test-build/source-inputs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = ["code.mjs", "docs/evidence.json", "evaluation/guide.md"];
  mkdirSync(path.join(root, "docs")); mkdirSync(path.join(root, "evaluation"));
  for (const file of files) writeFileSync(path.join(root, file), "original");
  const expected = fingerprintFiles(root, files);
  for (const file of files) {
    writeFileSync(path.join(root, file), "changed");
    assert.notEqual(fingerprintFiles(root, files), expected, file);
    writeFileSync(path.join(root, file), "original");
    assert.equal(fingerprintFiles(root, files), expected);
  }
});

test("ST20 fingerprints are order-stable and detect added or deleted declared inputs", (t) => {
  mkdirSync(".test-build", { recursive: true });
  const root = mkdtempSync(path.resolve(".test-build/source-inputs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, "a"), "same");
  writeFileSync(path.join(root, "b"), "same");
  const expected = fingerprintFiles(root, ["a", "b"]);
  assert.equal(fingerprintFiles(root, ["b", "a", "a"]), expected);
  assert.notEqual(fingerprintFiles(root, ["a"]), expected);
  writeFileSync(path.join(root, "b"), "<deleted>");
  const markerContents = fingerprintFiles(root, ["a", "b"]);
  rmSync(path.join(root, "b"));
  assert.notEqual(fingerprintFiles(root, ["a", "b"]), expected);
  assert.notEqual(fingerprintFiles(root, ["a", "b"]), markerContents);
});
