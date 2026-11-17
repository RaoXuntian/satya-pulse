import type {
  ExternalId,
  NormalizedPage,
  NormalizedPost,
  PageRequest,
  RequestContext,
} from "./domain";
import type { AdapterResult, SanitizedProblem } from "./errors";

export interface AuthorLookupResult {
  readonly authors: NonNullable<NormalizedPage["authors"]>;
  readonly errors: readonly { readonly externalId: ExternalId | null; readonly problem: SanitizedProblem }[];
}

export interface PlatformAdapter {
  resolveTarget(
    handle: string,
    context: RequestContext,
  ): Promise<AdapterResult<{ readonly externalId: ExternalId; readonly handle: string }>>;
  fetchPage(
    request: PageRequest,
    context: RequestContext,
  ): Promise<AdapterResult<NormalizedPage>>;
  lookupPosts(
    ids: readonly ExternalId[],
    context: RequestContext,
  ): Promise<AdapterResult<readonly NormalizedPost[]>>;
  lookupAuthors?(
    ids: readonly ExternalId[],
    context: RequestContext,
  ): Promise<AdapterResult<AuthorLookupResult>>;
}
