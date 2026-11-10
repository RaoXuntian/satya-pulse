import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
export const build = path.join(root, ".test-build", `catch-up-${randomUUID()}`);
mkdirSync(build, { recursive: true });
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"),
  "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node",
  "--strict", "--skipLibCheck", "--rootDir", path.join(root, "src"), "--outDir", build,
  path.join(root, "src/lib/analyze/catch-up.ts"), path.join(root, "src/lib/sync/demo-config.ts"),
], { cwd: root, stdio: "inherit" });
const require = createRequire(import.meta.url);
export const {
  DemoAnalysisStore, PostgresAnalysisStore, needsAnalysis, runInitialAnalysis, runTailAnalysis,
  analysisCoverage, RECENT_ANALYSIS_ERRORS,
} = require(path.join(build, "lib/analyze/catch-up.js"));
export const { analyze, ANALYZER_VERSION } = require(path.join(build, "lib/analyze/analyzer.js"));
export const { analysisRows } = require(path.join(build, "lib/analyze/analysis-state.js"));
export const { DemoLeaseStore, PostgresLeaseStore } = require(path.join(build, "lib/sync/lease.js"));
export const { SyncBudget } = require(path.join(build, "lib/sync/budget.js"));
export const { createDemoSyncConfig } = require(path.join(build, "lib/sync/demo-config.js"));
export const { createDemoStore, metadataKey } = require(path.join(build, "lib/store/index.js"));
export const { inTransaction, sha256Text } = require(path.join(build, "lib/db/repositories.js"));
export const { readOverview, readFeed } = require(path.join(build, "lib/queries/index.js"));
