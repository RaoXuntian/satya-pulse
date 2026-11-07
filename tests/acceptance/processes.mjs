import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

function processes() {
  // Only process identities/states, never another process's arguments or environment.
  return execFileSync("ps", ["-eo", "pid=,ppid=,pgid=,stat="], { encoding: "utf8" }).trim().split("\n")
    .map((line) => {
      const [pid, parent, group, state] = line.trim().split(/\s+/);
      return { pid: Number(pid), parent: Number(parent), group: Number(group), state };
    });
}
function descendants(groups) {
  const rows = processes();
  const owned = new Set(rows.filter((row) => groups.has(row.group)).map((row) => row.pid));
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) if (owned.has(row.parent) && !owned.has(row.pid)) {
      owned.add(row.pid); changed = true;
    }
  }
  for (const row of rows) if (owned.has(row.pid)) groups.add(row.group);
  return rows.filter((row) => owned.has(row.pid) && !row.state.startsWith("Z"));
}
function signal(groups, name) {
  for (const group of groups) {
    try { process.kill(-group, name); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
  }
}
export function spawnOwned(command, args, options = {}) {
  if (process.platform === "win32") throw Error("Acceptance process ownership requires POSIX process groups");
  // An isolated, awaited group, not an unref'ed/background daemon.
  const child = spawn(command, args, { ...options, detached: true });
  const completed = new Promise((resolve) => {
    child.once("error", (error) => resolve({ exitCode: null, signal: null, error }));
    child.once("exit", (exitCode, signal) => resolve({ exitCode, signal }));
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  let stopping;
  return {
    child, completed,
    stop({ graceMs = 5000, killMs = 3000 } = {}) {
      stopping ??= (async () => {
        if (!child.pid) { await completed; await closed; return { escalated: false, groups: [] }; }
        const groups = new Set([child.pid]);
        let remaining = descendants(groups), escalated = false;
        if (remaining.length) {
          signal(groups, "SIGTERM");
          const cutoff = Date.now() + graceMs;
          while ((remaining = descendants(groups)).length && Date.now() < cutoff) await delay(50);
          if (remaining.length) {
            escalated = true;
            signal(groups, "SIGKILL");
            const killCutoff = Date.now() + killMs;
            while ((remaining = descendants(groups)).length && Date.now() < killCutoff) {
              signal(groups, "SIGKILL");
              await delay(50);
            }
          }
        }
        if (remaining.length) throw Object.assign(Error("Owned process tree did not terminate"), { code: "owned_shutdown_incomplete" });
        await completed;
        let timeout;
        try {
          await Promise.race([closed, new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Object.assign(Error("Owned process stdio did not close"),
              { code: "owned_shutdown_incomplete" })), killMs);
          })]);
        } finally { clearTimeout(timeout); }
        return { escalated, groups: [...groups] };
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
