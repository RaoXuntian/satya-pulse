import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const build = path.join(root, ".test-build", `orchestration-${randomUUID()}`);
mkdirSync(build, { recursive: true });
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"),
  "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node",
  "--strict", "--skipLibCheck", "--rootDir", path.join(root, "src"), "--outDir", build,
  path.join(root, "src/lib/runtime/application.ts"),
], { cwd: root, stdio: "inherit" });
const require = createRequire(import.meta.url);
export const load = (file) => require(path.join(build, "lib", `${file}.js`));
export const { DemoSyncRunner, demoCoverage } = load("sync/job");
export const { DemoLeaseStore, PostgresLeaseStore } = load("sync/lease");
export const { SyncBudget } = load("sync/budget");
export const { createDemoSyncConfig } = load("sync/demo-config");
export const { createDemoStore, metadataKey } = load("store/index");
export const revisit = load("collection/revisit");
export const pages = load("collection/page-commit");
export const { createDemoApplication } = load("runtime/application");
export const { DEMO_TARGET_ID: targetId, DEMO_SCENARIOS, createSyntheticFixture } = load("runtime/fixtures");
export const queries = load("queries/index");
export const { analyze } = load("analyze/analyzer");
export const { inTransaction } = load("db/repositories");
