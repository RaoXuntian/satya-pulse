import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
function nodeTests(id, script, minimumTests) {
  const [node, ...args] = pkg.scripts[script].split(" ");
  if (node !== "node" || !args.includes("--test") || args.includes("&&")) throw Error(`Invalid test command: ${script}`);
  return {
    id, kind: "node", command: `npm run ${script}`, executable: process.execPath,
    args: ["--test-reporter=./tests/acceptance/node-reporter.mjs", ...args],
    files: args.filter((arg) => arg.endsWith(".test.mjs")), minimumTests,
  };
}
function browser(id, config, command, minimumTests) {
  return { id, kind: "browser", command, executable: process.execPath,
    args: ["node_modules/@playwright/test/cli.js", "test", "--config", config, "--workers=1", "--reporter=json"],
    directory: id === "ui" ? "tests/ui/" : "tests/acceptance/browser/", minimumTests };
}
export const stages = [
  { id: "typecheck", kind: "command", command: "npm run typecheck", executable: "npm", args: ["run", "typecheck"] },
  nodeTests("unit", "test:unit", 373),
  nodeTests("integration", "test:acceptance", 22),
  nodeTests("quality-harness", "test:quality", 79),
  nodeTests("evidence-gates", "test:evidence", 4),
  nodeTests("postgres-safety", "test:postgres:safety", 17),
  { id: "build", kind: "command", command: "npm run build", executable: "npm", args: ["run", "build"] },
  nodeTests("http", "test:http:built", 12),
  nodeTests("postgres", "test:postgres", 100),
  nodeTests("remote-live-integration", "test:live", 8),
  nodeTests("vm-config", "test:vm", 3),
  browser("ui", "playwright.config.ts", "npm run test:ui -- --workers=1", 69),
  browser("browser", "playwright.acceptance.config.ts", "npm run test:ui:acceptance -- --workers=1", 14),
];
