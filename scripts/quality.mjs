import path from "node:path";
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { ROOT, prepare, evaluate } from "../evaluation/quality/harness.mjs";

const args = process.argv.slice(2);
const command = args.shift();
let reportFile;
try {
  if (!["prepare", "evaluate"].includes(command)) throw new Error("Use quality.mjs prepare|evaluate");
  const allowed = command === "prepare" ? ["out"] : ["run", "labels-a", "labels-b", "adjudication", "report"];
  const options = {};
  while (args.length) {
    const option = args.shift();
    const value = args.shift();
    const key = option.replace(/^--/u, "");
    if (!option.startsWith("--") || !allowed.includes(key) || !value || value.startsWith("--") || key in options) {
      throw new Error("Unknown, duplicate, or missing CLI option");
    }
    options[key] = path.resolve(value);
  }
  const defaultRun = path.join(ROOT, ".test-build/quality/run");
  if (command === "prepare") {
    const out = options.out ?? defaultRun;
    const report = prepare(out);
    console.log(JSON.stringify({ ...report, outputDirectory: out }, null, 2));
  } else {
    const run = options.run ?? defaultRun;
    reportFile = options.report ?? path.join(run, "report.json");
    if (existsSync(reportFile)) throw new Error("Report already exists; choose a fresh --report path (no stale report overwrite)");
    const report = evaluate({ run, labelsA: options["labels-a"], labelsB: options["labels-b"], adjudication: options.adjudication });
    mkdirSync(path.dirname(reportFile), { recursive: true });
    writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
    console.log(JSON.stringify({ status: report.status, qualityGate: "BLOCKED", qualityPassed: false, authorizationVerified: false,
      reasons: report.reasons, report: reportFile }, null, 2));
    process.exitCode = 2;
  }
} catch (error) {
  const report = { status: "BLOCKED", qualityGate: "BLOCKED", qualityPassed: false, authorizationVerified: false,
    reasons: ["invalid_input_or_execution_failure"], error: error.message, metrics: null };
  if (reportFile && !existsSync(reportFile)) {
    mkdirSync(path.dirname(reportFile), { recursive: true });
    writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
  }
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
}
