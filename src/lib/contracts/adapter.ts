import type {
  ExternalId,
  NormalizedPage,
  NormalizedPost,
  PageRequest,
  RequestContext,
} from "./domain";
import type { AdapterResult } from "./errors";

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
  ): Promise<AdapterResult<NonNullable<NormalizedPage["authors"]>>>;
}
