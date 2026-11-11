import "server-only";

import type { NormalizedPost } from "../contracts/domain";
import type { FailureDto } from "../contracts/errors";
import type { ModeReadSuccessDto } from "../contracts/read-models";
import { createDemoBootstrap } from "./demo";
import { readRuntimeMode, type RuntimeEnvironment } from "./environment";
import { assertLiveRead, readLiveSettings } from "../live/config";

type UnavailableRuntime = {
  readonly mode: "live";
  readonly failure: Extract<FailureDto, { mode: "live" }>;
};

export type Runtime =
  | ReturnType<typeof createDemoBootstrap>
  | UnavailableRuntime;

export type RuntimeStatusDto =
  (ModeReadSuccessDto<readonly NormalizedPost[]> | (FailureDto & { readonly data: readonly never[] })) &
  { readonly readOnly?: boolean; readonly collectionLookbackHours?: number };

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
  if (environment.SATYA_PULSE_DEPLOYMENT === "remote" && environment.SATYA_PULSE_MODE === "live") {
    try {
      const settings = readLiveSettings(environment);
      assertLiveRead(settings, environment, settings.scope.databaseIdentity!);
      // Configuration-only metadata. Product reads independently verify the actual database identity.
      return { mode: "live", usedSampleData: false, readOnly: true,
        collectionLookbackHours: settings.collectionLookbackHours, data: [], coverage: {
        streams: [], pendingAncestorCount: 0, beyondDepthCount: 0, unvisitedRootCount: 0,
        openAncestorLookupCount: 0, analysisBacklogCount: 0, oldestAnalysisBacklogAt: null,
      } };
    } catch {
      return { mode: "live", usedSampleData: false, readOnly: true, data: [], error: { code: "live_unavailable" } };
    }
  }
  const runtime = composeRuntime(environment);
  if (runtime.mode === "live") {
    return { ...runtime.failure, data: [] };
  }
  return {
    mode: runtime.mode,
    usedSampleData: true,
    ...(environment.SATYA_PULSE_DEPLOYMENT === "remote" ? { readOnly: true } : {}),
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
