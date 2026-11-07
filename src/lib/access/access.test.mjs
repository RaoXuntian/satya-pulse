import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
mkdirSync(path.join(root, ".test-build"), { recursive: true });
const out = mkdtempSync(path.join(root, ".test-build/access-"));
after(() => rmSync(out, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"), "--target", "ES2022",
  "--module", "commonjs", "--moduleResolution", "node", "--strict", "--skipLibCheck",
  "--rootDir", path.join(root, "src"), "--outDir", out, path.join(root, "src/lib/access/index.ts"),
], { stdio: "inherit" });
const { evaluateActivityGate, authorizeLocalDemoRequest, DEMO_SCOPE, DEMO_EVIDENCE } =
  createRequire(import.meta.url)(path.join(out, "lib/access/index.js"));
const context = {
  ...DEMO_SCOPE, now: "2026-11-08T00:00:00.000Z",
  authenticated: true, subject: "synthetic-operator",
  accountId: "synthetic-account", databaseIdentity: "isolated-synthetic-database",
  tokenAvailable: true, sendEnabled: true,
};
const permissions = ["implementation_assignment", "synthetic_isolation", "read_approval",
  "database_identity", "http_authorization", "endpoint_capabilities", "window_scope",
  "host_capabilities", "content_policy", "quality_evaluation", "live_acceptance", "publication_approval"];
const records = permissions.map((permission) => ({
  ...context, permission, approved: true, revoked: false, approver: "synthetic-test",
  approvedAt: "2026-11-07T00:00:00.000Z", expiresAt: "2026-11-09T00:00:00.000Z",
  reviewCondition: "synthetic only", references: ["synthetic evidence fixture"],
}));
test("A48/A57 each activity requires its own positive scoped evidence; token is not authorization", () => {
  for (const activity of ["live_read", "x_http", "live_sync", "live_acceptance", "publication"]) {
    assert.equal(evaluateActivityGate(activity, context, []).allowed, false);
    assert.equal(evaluateActivityGate(activity, context, records).allowed, true);
    assert.equal(evaluateActivityGate(activity, { ...context, authenticated: false }, records).code, "unauthenticated");
    const required = evaluateActivityGate(activity, context, []).missing;
    for (const permission of required) {
      assert.equal(evaluateActivityGate(activity, context, records.filter((row) => row.permission !== permission)).allowed, false);
      for (const changes of [
        { revoked: true }, { approved: false }, { expiresAt: context.now }, { approvedAt: "2099-01-01T00:00:00Z" },
        { approver: "" }, { references: [] }, { reviewCondition: "" }, { designRevision: "other" },
        { environmentId: "other" }, { targetId: "other" }, { accountId: "other" }, { databaseIdentity: "other" },
      ]) assert.equal(evaluateActivityGate(activity, context, records.map((row) => row.permission === permission ? { ...row, ...changes } : row)).allowed, false);
    }
  }
});
test("Cached reads do not require HTTP capability, and publication is not implied by sync permission", () => {
  assert.equal(evaluateActivityGate("live_read", { ...context, tokenAvailable: false, sendEnabled: false }, records).allowed, true);
  assert.equal(evaluateActivityGate("x_http", { ...context, tokenAvailable: false }, records).allowed, false);
  assert.equal(evaluateActivityGate("live_sync", { ...context, sendEnabled: false }, records).allowed, false);
  assert.equal(evaluateActivityGate("publication", context, records.filter((row) => row.permission !== "publication_approval")).allowed, false);
});
test("Contradictory scoped evidence and unknown configuration fail closed", () => {
  assert.equal(evaluateActivityGate("live_read", context, [...records, { ...records[2], revoked: true }]).allowed, false);
  assert.equal(evaluateActivityGate("live_read", { ...context, now: "bad" }, records).code, "invalid_config");
  assert.equal(evaluateActivityGate("made_up", context, records).code, "invalid_config");
  assert.equal(evaluateActivityGate("live_read", context, [null]).code, "invalid_config");
  assert.equal(evaluateActivityGate("live_read", { ...context, authenticated: "true" }, records).code, "unauthenticated");
  assert.equal(evaluateActivityGate("x_http", { ...context, sendEnabled: "true" }, records).allowed, false);
  assert.equal(evaluateActivityGate("demo", { ...context, ...DEMO_SCOPE }, DEMO_EVIDENCE).allowed, true);
  assert.equal(evaluateActivityGate("live_sync", context, DEMO_EVIDENCE).allowed, false);
});
test("Local synthetic reads and same-origin POST work; external hosts/proxies/cross-site/missing origins deny", () => {
  const request = (url, headers = {}) => new Request(url, { headers });
  assert.equal(authorizeLocalDemoRequest(request("http://localhost:3000/api/posts"), false).allowed, true);
  assert.equal(authorizeLocalDemoRequest(request("http://127.0.0.1:3000/api/sync", { origin: "http://127.0.0.1:3000" }), true).allowed, true);
  for (const input of [
    request("https://external.example/api/posts"),
    request("http://localhost/api/posts", { host: "external.example" }),
    request("http://localhost/api/posts", { "x-forwarded-host": "external.example" }),
    request("http://localhost/api/posts", { origin: "https://external.example" }),
    request("http://localhost/api/posts", { "sec-fetch-site": "cross-site" }),
  ]) assert.equal(authorizeLocalDemoRequest(input, false).allowed, false);
  assert.equal(authorizeLocalDemoRequest(request("http://localhost/api/sync"), true).allowed, false);
  assert.equal(authorizeLocalDemoRequest(request("http://localhost:3000/api/sync", { origin: "http://localhost:3001" }), true).allowed, false);
});
