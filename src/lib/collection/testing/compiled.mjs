import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const build = path.join(root, ".test-build", `collection-${randomUUID()}`);
mkdirSync(build, { recursive: true });
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"),
  "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node",
  "--strict", "--skipLibCheck", "--rootDir", path.join(root, "src"), "--outDir", build,
  ...["collection/streams.ts", "collection/page-commit.ts", "collection/ancestors.ts", "sync/demo-config.ts",
    "platforms/x/fixture-adapter.ts"].map((file) => path.join(root, "src/lib", file)),
], { cwd: root, stdio: "inherit" });
const require = createRequire(import.meta.url);
export const load = (file) => require(path.join(build, "lib", `${file}.js`));
export const streams = load("collection/streams");
export const pages = load("collection/page-commit");
export const ancestors = load("collection/ancestors");
export const lifecycle = load("collection/content-lifecycle");
export const { DemoLeaseStore, PostgresLeaseStore } = load("sync/lease");
export const { SyncBudget } = load("sync/budget");
export const { createDemoSyncConfig } = load("sync/demo-config");
export const { createDemoStore, metadataKey } = load("store/index");
export const { inTransaction } = load("db/repositories");
export const { createScriptedFixtureAdapter } = load("platforms/x/fixture-adapter");
