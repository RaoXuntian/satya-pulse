import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const [mode, ...args] = process.argv.slice(2);
if (!["dev", "start"].includes(mode)) throw new Error("Expected dev or start");
let port = process.env.PORT ?? "3000";
for (let index = 0; index < args.length; index += 2) {
  const option = args[index];
  const value = args[index + 1];
  if (option === "--port" || option === "-p") port = value;
  else if (option !== "--hostname" || value !== "127.0.0.1") {
    throw new Error("Local Demo launcher permits only --port and --hostname 127.0.0.1");
  }
}
if (!/^\d+$/u.test(port ?? "") || Number(port) < 1 || Number(port) > 65535) throw new Error("Invalid local port");
const child = spawn(process.execPath, [
  createRequire(import.meta.url).resolve("next/dist/bin/next"), mode,
  "--hostname", "127.0.0.1", "--port", port,
], {
  stdio: "inherit",
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", SATYA_PULSE_DEPLOYMENT: "local", SATYA_PULSE_LOCAL_ISOLATION: "loopback-no-proxy-v1" },
});
child.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
