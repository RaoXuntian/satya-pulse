export interface SyncBudget {
  maxRequests: number;
  maxRoots: number;
  deadline: number;
}

export class SyncBudgetGuard {
  private requests = 0;
  private roots = 0;

  constructor(private readonly budget: SyncBudget) {}

  takeRequest(): boolean {
    if (this.requests >= this.budget.maxRequests || Date.now() >= this.budget.deadline) {
      return false;
    }
    this.requests += 1;
    return true;
  }

  takeRoot(): boolean {
    if (this.roots >= this.budget.maxRoots || Date.now() >= this.budget.deadline) {
      return false;
    }
    this.roots += 1;
    return true;
  }

  get counts() {
    return { requests: this.requests, roots: this.roots };
  }
}

let syncInProgress = false;

export async function withSyncMutex<T>(work: () => Promise<T>): Promise<T> {
  if (syncInProgress) throw new Error("A sync job is already running");
  syncInProgress = true;
  try {
    return await work();
  } finally {
    syncInProgress = false;
  }
}
