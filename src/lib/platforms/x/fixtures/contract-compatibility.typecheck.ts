import type {
  AdapterResult,
  AuthorIdentity,
  NormalizedPage,
  NormalizedPost,
  PlatformAdapter,
  SyncStore,
  TargetPostDto,
} from "../../../contracts";
import { classifyAuthorIdentity } from "../../../contracts";
import {
  mapCandidateLookup,
  mapCandidatePage,
  mergeSparseIdentity,
  type LookupMapping,
} from "./map-payload";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;

export type PageContract = Assert<
  Equal<ReturnType<typeof mapCandidatePage>, AdapterResult<NormalizedPage>>
>;
export type LookupContract = Assert<
  Equal<ReturnType<typeof mapCandidateLookup>, AdapterResult<LookupMapping>>
>;
export type LookupPostsContract = Assert<
  Equal<LookupMapping["posts"], readonly NormalizedPost[]>
>;
export type IdentityContract = Assert<
  Equal<ReturnType<typeof classifyAuthorIdentity>, AuthorIdentity>
>;
export type IdentityStates = Assert<
  Equal<AuthorIdentity, "target" | "other" | "unknown">
>;
export type ReadIdentityContract = Assert<
  Equal<TargetPostDto["authorIdentity"], AuthorIdentity>
>;
export type LookupContinuationContract = Assert<
  Equal<Parameters<SyncStore["applyLookupContinuation"]>[4], LookupMapping["posts"]>
>;
export type MergeContract = Assert<
  Equal<Extract<ReturnType<typeof mergeSparseIdentity>, { ok: true }>["post"], NormalizedPost>
>;

// Compile-only boundary evidence; not a runtime adapter or lifecycle projection.
export function checkLookupBoundary(result: ReturnType<typeof mapCandidateLookup>): void {
  type AdapterLookup = Awaited<ReturnType<PlatformAdapter["lookupPosts"]>>;
  // @ts-expect-error Local lookup diagnostics are not the shared adapter result.
  const notAnAdapterResult: AdapterLookup = result;
  const postsOnly: AdapterLookup = result.ok
    ? { ok: true, value: result.value.posts }
    : result;
  void notAnAdapterResult;
  void postsOnly;
}
