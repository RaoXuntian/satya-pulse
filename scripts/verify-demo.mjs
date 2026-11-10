import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { stages } from "../tests/acceptance/commands.mjs";
import { matrix } from "../tests/acceptance/matrix.mjs";
import { validateRegistry, verifyEvidence } from "../tests/acceptance/registry.mjs";
import { runBoundStage } from "../tests/acceptance/processes.mjs";
import { fingerprintFiles } from "../tests/acceptance/source-tree.mjs";

const root = process.cwd();
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const inputSHA = "70be565bc2d09f5dc5811bed27a9176058d734ab";
git("merge-base", "--is-ancestor", inputSHA, "HEAD");
mkdirSync(".test-build", { recursive: true });
const lock = ".test-build/verify-demo.lock";
const lockFd = openSync(lock, "wx");
closeSync(lockFd);
const directory = path.join(".test-build", "acceptance", randomUUID());
mkdirSync(directory, { recursive: true });
const runtime = path.resolve(".test-build/runtime");
mkdirSync(runtime, { recursive: true });
const files = () => [...new Set(execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"],
  { encoding: "utf8" }).split("\0").filter(Boolean))].sort();
const hashTree = () => fingerprintFiles(root, files());
const sourceTreeHash = hashTree();
const evidence = {
  schemaVersion: 1, inputSHA, headSHA: git("rev-parse", "HEAD"), branch: git("branch", "--show-current"),
  sourceTreeHash, wholeTreeHash: sourceTreeHash, dirty: git("status", "--porcelain").length > 0,
  sourceHashDefinition: "SHA256 of all sorted nonignored tracked/untracked paths and bytes, including documentation, JSON evidence and labeling guides; every input must remain unchanged throughout.",
  startedAt: new Date().toISOString(), status: "running", stages: [], matrix: [],
  limitations: [
    "Synthetic only: no Live/quality/host/X-capability/publication acceptance.",
    "New real-browser success cases and the inherited actual manual-sync smoke use injected frozen clocks, not measured host performance; explicit deadline case fails.",
    "UI stage combines mocked regressions with actual product routes; the separate browser matrix uses actual Next APIs without response mocking.",
    "Real PostgreSQL uses existing UUID-isolated local Docker databases, not ambient DATABASE_URL; no full Live provider exists.",
    "Demo process restart resets memory. Actual backend termination and worker SIGKILL durability evidence is PostgreSQL only.",
  ],
};
const save = () => {
  writeFileSync(path.join(directory, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  writeFileSync(".test-build/acceptance/latest.json",
    `${JSON.stringify({ evidence: `${directory}/evidence.json`, status: evidence.status }, null, 2)}\n`);
};
const normalize = (file) => path.isAbsolute(file) ? path.relative(root, file) : file;
function nodeResult(file) {
  const events = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const summary = events.filter((e) => e.type === "test:summary").at(-1)?.data;
  if (!summary?.success) throw Error(`Missing successful Node summary: ${file}`);
  return { counts: summary.counts, tests: events.filter((e) => ["test:pass", "test:fail"].includes(e.type) && e.data.file)
    .map((e) => ({ file: normalize(e.data.file), name: e.data.name,
      status: e.type === "test:pass" && !e.data.skip && !e.data.todo ? "passed" : "not_passed" })) };
}
function browserResult(file) {
  const report = JSON.parse(readFileSync(file, "utf8")), tests = [];
  function walk(suites) {
    for (const suite of suites) {
      for (const spec of suite.specs ?? []) for (const test of spec.tests) tests.push({
        file: normalize(path.resolve(report.config.rootDir, spec.file)), name: spec.title,
        status: test.status === "expected" && test.expectedStatus === "passed" &&
          test.results.length === 1 && test.results[0].status === "passed" ? "passed" : "not_passed",
      });
      walk(suite.suites ?? []);
    }
  }
  walk(report.suites);
  const s = report.stats;
  if (report.errors?.length) throw Error(`Playwright global errors: ${file}`);
  return { tests, counts: { tests: tests.length, passed: tests.filter((t) => t.status === "passed").length,
    failed: s.unexpected, skipped: s.skipped, flaky: s.flaky, cancelled: 0, todo: 0 } };
}
let active, interrupted = false, shutdownIncomplete = false;
const interrupt = () => {
  interrupted = true;
  void active?.stop({ graceMs: 15000 }).catch(() => { shutdownIncomplete = true; });
};
function checkIdentity() {
  if (hashTree() !== sourceTreeHash) throw Error("Source tree changed during execution; no acceptance.");
  if (evidence.build && readFileSync(".next/BUILD_ID", "utf8").trim() !== evidence.build.buildId) {
    throw Error("Production build changed during execution; no acceptance.");
  }
}
process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
try {
  validateRegistry();
  save();
  for (const stage of stages) {
    if (interrupted) throw Error("Verification interrupted; no acceptance.");
    checkIdentity();
    console.log(`\n[${stage.id}] ${stage.command}`);
    const output = path.join(directory, `${stage.id}.${stage.kind === "node" ? "jsonl" : "log"}`);
    const json = path.join(directory, `${stage.id}.json`);
    const stdout = openSync(output, "w"), stderr = openSync(path.join(directory, `${stage.id}.stderr.log`), "w");
    const env = { ...process.env, TMPDIR: runtime, PLAYWRIGHT_BROWSERS_PATH: path.resolve(".test-build/browsers"),
      NEXT_TELEMETRY_DISABLED: "1", SATYA_PULSE_MODE: "demo" };
    for (const key of ["DATABASE_URL", "X_BEARER_TOKEN", "NODE_OPTIONS", "SATYA_PULSE_LOCAL_ISOLATION", "SATYA_PULSE_DEMO_SCENARIO",
      "SATYA_PULSE_DEPLOYMENT", "SATYA_PULSE_PUBLIC_ORIGIN", "SATYA_PULSE_ADMIN_TOKEN", "SATYA_PULSE_LIVE_SETTINGS",
      "SATYA_PULSE_LIVE_SETTINGS_FILE", "SATYA_PULSE_BIND_ADDRESS",
      "SATYA_PULSE_X_SEND_ENABLED", "RENDER_EXTERNAL_URL", "SATYA_PULSE_AUTH_SECRET",
      "X_OAUTH_CLIENT_ID", "X_OAUTH_CLIENT_SECRET"]) delete env[key];
    delete env.SATYA_TEST_POSTGRES_MAJOR;
    if (stage.kind === "browser") env.PLAYWRIGHT_JSON_OUTPUT_NAME = path.resolve(json);
    const started = Date.now();
    let exitCode;
    try {
      exitCode = await runBoundStage(stage.executable, stage.args, {
        options: { cwd: root, env, stdio: ["ignore", stdout, stderr] },
        checkIdentity, onActive: (owned) => { active = owned; },
      });
    } finally { closeSync(stdout); closeSync(stderr); }
    const result = { id: stage.id, command: stage.command, argv: [stage.executable, ...stage.args],
      exitCode, durationMs: Date.now() - started, sourceTreeHash: hashTree(), output };
    evidence.stages.push(result);
    save();
    if (interrupted || exitCode !== 0) throw Error(`${stage.id} interrupted or exited ${exitCode}; inspect ${output} and ${stage.id}.stderr.log`);
    Object.assign(result, stage.kind === "node" ? nodeResult(output) : stage.kind === "browser" ? browserResult(json) : {});
    if (result.sourceTreeHash !== sourceTreeHash) throw Error("Source tree changed during execution; no acceptance.");
    console.log(result.counts ? `${result.counts.passed}/${result.counts.tests} passed` : "passed");
    if (stage.id === "build") {
      evidence.build = { sourceTreeHash, buildId: readFileSync(".next/BUILD_ID", "utf8").trim() };
    }
    save();
  }
  checkIdentity();
  evidence.matrix = verifyEvidence(matrix, evidence.stages, sourceTreeHash);
  evidence.status = "passed";
  evidence.finishedAt = new Date().toISOString();
  save();
  console.log(`\n63/63 executed obligations passed. Evidence: ${directory}/evidence.json`);
} catch (error) {
  if (error.code === "owned_shutdown_incomplete") shutdownIncomplete = true;
  evidence.status = "failed";
  evidence.failure = error.message;
  evidence.finishedAt = new Date().toISOString();
  save();
  console.error(error.message);
  console.error(`Incomplete/failed evidence: ${directory}/evidence.json`);
  process.exitCode = 1;
} finally {
  if (!shutdownIncomplete) rmSync(lock);
  else console.error(`Shutdown was not proven complete; retaining ${lock} to prevent overlapping verification.`);
  process.removeListener("SIGINT", interrupt); process.removeListener("SIGTERM", interrupt);
}
