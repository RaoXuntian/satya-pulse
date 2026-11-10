import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const port = process.env.PORT ?? "3000";
const bind = process.env.SATYA_PULSE_BIND_ADDRESS ?? "0.0.0.0";
if (!["127.0.0.1", "0.0.0.0"].includes(bind)) throw new Error("Invalid bind address");
if (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error("Invalid PORT");
if (!["live", "demo"].includes(process.env.SATYA_PULSE_MODE ?? "")) throw new Error("Remote mode must be explicit");
if (process.env.SATYA_PULSE_LOCAL_ISOLATION) throw new Error("Local isolation cannot be asserted remotely");
const child = spawn(process.execPath, [
  createRequire(import.meta.url).resolve("next/dist/bin/next"), "start",   "--hostname", bind, "--port", port,
], { stdio: "inherit", env: { ...process.env, SATYA_PULSE_DEPLOYMENT: "remote", NEXT_TELEMETRY_DISABLED: "1" } });
child.on("error", () => { console.error("remote_server_start_failed"); process.exitCode = 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
