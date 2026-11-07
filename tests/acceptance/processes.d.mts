import type { ChildProcess, SpawnOptions } from "node:child_process";
export interface OwnedProcess {
  /** Supervisor stdio/signal handle; completed reports the launched command's exit. */
  child: ChildProcess;
  completed: Promise<{ exitCode: number | null; signal: NodeJS.Signals | null; error?: Error }>;
  stop(options?: { graceMs?: number; killMs?: number }): Promise<{ escalated: boolean; groups: number[] }>;
}
export function spawnOwned(command: string, args: string[], options?: SpawnOptions): OwnedProcess;
export function runBoundStage(command: string, args: string[], input: {
  options?: SpawnOptions;
  checkIdentity: () => void;
  onActive?: (owned: OwnedProcess | undefined) => void;
  graceMs?: number;
}): Promise<number | null>;
