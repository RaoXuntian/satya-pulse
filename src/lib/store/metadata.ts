import type { EffectiveAnalysisDto } from "../contracts";
import { validateExternalId } from "./validation";

export type DemoAnalysisRow = EffectiveAnalysisDto & {
  readonly postExternalId: string;
  readonly textHash: string;
};

// Internal storage rows, not transport DTOs. Schedulers own their row schemas.
export type DemoMetadataTable =
  | "lease"
  | "jobs"
  | "revisitRoots"
  | "ancestorLookups"
  | "contentEvents"
  | "analyses"
  | "analysisCursors"
  | "analysisAttempts";

export const metadataTables: readonly DemoMetadataTable[] = Object.freeze([
  "lease", "jobs", "revisitRoots", "ancestorLookups", "contentEvents",
  "analyses", "analysisCursors", "analysisAttempts",
]);

export function metadataKey(...parts: readonly string[]): string {
  return JSON.stringify(parts);
}

export function immutableRow<T>(value: T): Readonly<T> {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return Object.freeze(value.map(immutableRow)) as unknown as Readonly<T>;
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.freeze(Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, immutableRow(item)]),
    )) as Readonly<T>;
  }

  throw new Error("invalid_metadata_row");
}

export function validateAnalysisRow(value: unknown, key: string): asserts value is DemoAnalysisRow {
  const row = value as DemoAnalysisRow | null;
  if (!row || typeof row !== "object" || typeof row.postExternalId !== "string" ||
    typeof row.textHash !== "string" || row.textHash.length !== 64 || !/^[a-f0-9]{64}$/.test(row.textHash) ||
    typeof row.analyzerVersion !== "string" || row.analyzerVersion.length === 0 ||
    key !== metadataKey(row.postExternalId, row.analyzerVersion) ||
    !["positive", "neutral", "negative", "uncertain"].includes(row.sentiment) ||
    !["ok", "low_confidence", "unsupported_lang", "empty"].includes(row.validity) ||
    (row.validity === "ok" && row.sentiment === "uncertain") ||
    (row.score !== null && (!Number.isFinite(row.score) || row.score < -1 || row.score > 1)) ||
    (row.language !== null && typeof row.language !== "string") ||
    !Array.isArray(row.themes) || row.themes.some((theme) => typeof theme !== "string") ||
    new Set(row.themes).size !== row.themes.length) throw new Error("invalid_analysis");
  validateExternalId(row.postExternalId);
}

export type DemoMetadata = Record<DemoMetadataTable, Map<string, unknown>>;
export type DemoMetadataSnapshot = Readonly<Record<
  DemoMetadataTable, readonly (readonly [string, unknown])[]
>>;

export function emptyMetadata(): DemoMetadata {
  return Object.fromEntries(metadataTables.map((table) => [table, new Map()])) as DemoMetadata;
}

export function cloneMetadata(metadata: DemoMetadata): DemoMetadata {
  return Object.fromEntries(metadataTables.map((table) => [table, new Map(metadata[table])])) as DemoMetadata;
}

export function snapshotMetadata(metadata: DemoMetadata): DemoMetadataSnapshot {
  return Object.freeze(Object.fromEntries(metadataTables.map((table) =>
    [table, Object.freeze([...metadata[table]].map((entry) => Object.freeze(entry)))],
  ))) as DemoMetadataSnapshot;
}
