export interface SyncClocks {
  monotonicNow(): number;
  wallNow(): number;
}

export const systemClocks: SyncClocks = Object.freeze({
  monotonicNow: () => performance.now(),
  wallNow: () => Date.now(),
});

export function instantMs(value: string): number {
  const result = Date.parse(value);
  if (!Number.isFinite(result)) throw new Error("invalid_deadline");
  return result;
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}
