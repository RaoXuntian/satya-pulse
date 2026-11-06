import type {
  AdapterResult,
  ErrorCode,
  FailureDto,
  FeedFilters,
  ModeReadSuccessDto,
  OverviewData,
  SanitizedError,
} from "../src/lib/contracts";

const errorCode: ErrorCode = "invalid_config";
const sanitizedError: SanitizedError = { code: errorCode };
const failure: FailureDto = {
  mode: "demo",
  usedSampleData: true,
  error: sanitizedError,
};
const adapterResult: AdapterResult<string> = { ok: true, value: "ok" };
const overview: OverviewData = {
  targetId: "target-1",
  unknownIdentityCount: 1,
  authoredCount: 2,
  feedbackCount: 3,
  sentimentCounts: {
    positive: 1,
    neutral: 1,
    negative: 0,
    uncertain: 1,
  },
};
const overviewResponse: ModeReadSuccessDto<OverviewData> = {
  mode: "demo",
  usedSampleData: true,
  data: overview,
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
const unknownIdentityFilter: FeedFilters = { filter: "unknown_identity" };
const unknownAvailabilityFilter: FeedFilters = {
  filter: "unknown_availability",
};

void [
  failure,
  adapterResult,
  overviewResponse,
  unknownIdentityFilter,
  unknownAvailabilityFilter,
];
