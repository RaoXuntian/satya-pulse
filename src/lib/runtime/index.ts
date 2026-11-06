import "server-only";

import type { NormalizedPost } from "../contracts/domain";
import type { FailureDto } from "../contracts/errors";
import type { ModeReadSuccessDto } from "../contracts/read-models";
import { createDemoBootstrap } from "./demo";
import { readRuntimeMode, type RuntimeEnvironment } from "./environment";

type UnavailableRuntime = {
  readonly mode: "live";
  readonly failure: Extract<FailureDto, { mode: "live" }>;
};

export type Runtime =
  | ReturnType<typeof createDemoBootstrap>
  | UnavailableRuntime;

export type RuntimeStatusDto =
  | ModeReadSuccessDto<readonly NormalizedPost[]>
  | (FailureDto & { readonly data: readonly never[] });

export function composeRuntime(
  environment: RuntimeEnvironment = process.env,
): Runtime {
  try {
    if (readRuntimeMode(environment) === "demo") {
      return createDemoBootstrap();
    }
  } catch {
    // Invalid/unreadable configuration must not select Demo or expose raw errors.
  }

  // No Live factory, credential read, database driver or X client exists in ST-02.
  return {
    mode: "live",
    failure: {
      mode: "live",
      usedSampleData: false,
      error: {
        code: "live_unavailable",
        message: "Live dependencies and authorization are not enabled.",
      },
    },
  };
}

export function getRuntimeStatus(
  environment: RuntimeEnvironment = process.env,
): RuntimeStatusDto {
  const runtime = composeRuntime(environment);
  if (runtime.mode === "live") {
    return { ...runtime.failure, data: [] };
  }
  return {
    mode: runtime.mode,
    usedSampleData: true,
    data: runtime.store.posts,
    coverage: {
      streams: [],
      pendingAncestorCount: 0,
      beyondDepthCount: 0,
      unvisitedRootCount: 0,
      openAncestorLookupCount: 0,
      analysisBacklogCount: 0,
      oldestAnalysisBacklogAt: null,
    },
  };
}
