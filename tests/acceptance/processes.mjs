import { spawn } from "node:child_process";
import path from "node:path";

export function spawnOwned(command, args, options = {}) {
  if (process.platform !== "linux") throw Error("Acceptance process ownership requires Linux and Python 3");
  const stdio = options.stdio ?? "pipe";
  const streams = Array.isArray(stdio) ? stdio.slice(0, 3) : [stdio, stdio, stdio];
  while (streams.length < 3) streams.push("pipe");
  // The subreaper is established before spawning the stage, and survives launcher exit.
  const child = spawn("python3", [path.resolve("tests/acceptance/process-supervisor.py"), command, ...args],
    { ...options, detached: true, stdio: [...streams, "pipe"] });
  const channel = child.stdio[3];
  let resolveReady, resolveCompleted, resolveStopped, rejectStopped, stopped = false, noChild = false;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const completed = new Promise((resolve) => { resolveCompleted = resolve; });
  const shutdown = new Promise((resolve, reject) => { resolveStopped = resolve; rejectStopped = reject; });
  void shutdown.catch(() => {}); // Failure may arrive before the owner calls stop().
  let buffer = "";
  channel.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const message = JSON.parse(line);
      if (message.type === "ready") resolveReady(true);
      if (message.type === "completed") resolveCompleted(message);
      if (message.type === "stopped") { stopped = true; resolveStopped(message); }
      if (message.type === "error") {
        noChild = true;
        resolveReady(false);
        resolveCompleted({ exitCode: null, signal: null, error: Error(message.error) });
      }
      if (message.type === "shutdown-error") rejectStopped(Error(message.error));
    }
  });
  channel.on("error", rejectStopped);
  child.once("error", (error) => {
    noChild = !child.pid;
    resolveReady(false);
    resolveCompleted({ exitCode: null, signal: null, error });
    rejectStopped(error);
  });
  channel.once("close", () => {
    resolveReady(false);
    if (!stopped) {
      const error = Error("Owned supervisor exited before cleanup was verified");
      resolveCompleted({ exitCode: null, signal: null, error });
      rejectStopped(error);
    }
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  let stopping;
  return {
    child, completed,
    stop({ graceMs = 5000, killMs = 3000 } = {}) {
      stopping ??= (async () => {
        if (!await ready) {
          if (!noChild) await shutdown;
          await closed;
          return { escalated: false, groups: [] };
        }
        channel.write(`${JSON.stringify({ action: "stop", graceMs, killMs })}\n`);
        const { escalated, groups } = await shutdown;
        let timeout;
        try {
          await Promise.race([closed, new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Object.assign(Error("Owned process stdio did not close"),
              { code: "owned_shutdown_incomplete" })), killMs);
          })]);
        } finally { clearTimeout(timeout); }
        return { escalated, groups };
      })().catch((cause) => {
        throw Object.assign(Error("Owned process shutdown could not be verified", { cause }), { code: "owned_shutdown_incomplete" });
      });
      return stopping;
    },
  };
}
export async function runBoundStage(command, args, { options, checkIdentity, onActive = () => {}, graceMs = 15000 }) {
  checkIdentity();
  const owned = spawnOwned(command, args, options);
  onActive(owned);
  let result;
  try {
    result = await owned.completed;
  } finally {
    // Keep ownership/stdio/verification lock until every descendant is stopped.
    await owned.stop({ graceMs });
    onActive(undefined);
  }
  checkIdentity(); // Required even for the final stage; no next iteration may exist.
  if (result.error) throw result.error;
  return result.signal ? 128 : result.exitCode;
}
