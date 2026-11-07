import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after } from "node:test";

const root = process.cwd();
const build = path.join(root, ".test-build", `acceptance-modules-${randomUUID()}`);
mkdirSync(build, { recursive: true });
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022",
  "--module", "commonjs", "--moduleResolution", "node", "--strict", "--skipLibCheck",
  "--rootDir", "src", "--outDir", build, "src/lib/http/handlers.ts"], { stdio: "inherit" });
const require = createRequire(import.meta.url);
export const load = (name) => require(path.join(build, "lib", `${name}.js`));
