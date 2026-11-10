import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const build = path.join(root, ".test-build", `sync-${randomUUID()}`);
mkdirSync(build, { recursive: true });
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"),
  "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node",
  "--strict", "--skipLibCheck", "--rootDir", path.join(root, "src"), "--outDir", build,
  ...["lease.ts", "budget.ts", "demo-config.ts"].map((file) => path.join(root, "src/lib/sync", file)),
], { cwd: root, stdio: "inherit" });
const require = createRequire(import.meta.url);
export const { DemoLeaseStore, PostgresLeaseStore } = require(path.join(build, "lib/sync/lease.js"));
export const { SyncBudget, BudgetFailure } = require(path.join(build, "lib/sync/budget.js"));
export const { createDemoSyncConfig, DEMO_T11_PROVENANCE } = require(path.join(build, "lib/sync/demo-config.js"));
export const { createValidatedConfigSnapshot } = require(path.join(build, "lib/contracts/config.js"));
export const { createDemoStore, metadataKey } = require(path.join(build, "lib/store/index.js"));
export const { inTransaction, limitTransactionTime } = require(path.join(build, "lib/db/repositories.js"));
