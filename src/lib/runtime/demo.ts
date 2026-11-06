import "server-only";

import type { PlatformAdapter } from "../contracts/adapter";
import type { NormalizedPost } from "../contracts/domain";

export function createDemoBootstrap() {
  // Empty, immutable bootstrap only; ST-04 owns the transactional SyncStore.
  const store = Object.freeze({
    posts: Object.freeze([] as NormalizedPost[]),
  });
  const adapter = Object.freeze<PlatformAdapter>({
    async resolveTarget() {
      // There is no target fixture yet; do not invent a real external identity.
      return {
        ok: false as const,
        error: {
          code: "invalid_payload" as const,
          httpStatus: null,
          retryAfter: null,
        },
      };
    },
    async fetchPage(request) {
      return {
        ok: true as const,
        value: {
          posts: [],
          nextToken: null,
          candidateBoundary: { kind: request.lowerBound.kind, value: null },
        },
      };
    },
    async lookupPosts() {
      return { ok: true as const, value: [] };
    },
  });
  return Object.freeze({ mode: "demo" as const, store, adapter });
}
