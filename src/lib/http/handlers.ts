import "server-only";
import { randomUUID } from "node:crypto";
import type { CoverageDto, ErrorCode, FailureDto, Mode, SyncJobData, TargetsData } from "../contracts";
import { authorizeLocalDemoRequest, readLocalIsolation } from "../access";
import { readRuntimeMode, type RuntimeEnvironment } from "../runtime/environment";
import { QueryValidationError, readDetail, readFeed, readOverview } from "../queries";
import { demoCoverage, type DemoJobRecord } from "../sync/job";
import { getApplication, HttpConfigurationError, readDemoScenario, type ApplicationProvider, type HttpApplication } from "./application";
import { authorizationRequest } from "./authorization";
import { authorizeRemoteRequest, isRemote } from "./deployment";
import { createLiveApplication, getLiveApplication, getLiveService, type LiveApplication } from "../live/application";
import { LiveConfigurationError } from "../live/config";
import { hasAdminSession, sameOriginMutation } from "./admin-auth";
import { externalId, FILTER_KEYS, filters, HttpInputError, mode, pagination, parameters, syncBody, uuid } from "./validation";

type Surface = "targets" | "overview" | "posts" | "detail" | "sync" | "job";
const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const tags = (mode: Mode) => mode === "demo"
  ? { mode: "demo", usedSampleData: true } as const
  : { mode: "live", usedSampleData: false } as const;
function failure(mode: Mode, status: number, code: ErrorCode, extra: object = {}) {
  const dto: FailureDto = { ...tags(mode), error: { code } };
  return json({ ...dto, ...extra }, status);
}
function emptyResult(surface: Surface) {
  if (surface === "targets") return { data: { targets: [] } };
  if (surface === "posts") return { data: { posts: [] } };
  if (surface === "detail") return { data: { post: null, thread: [], scopedEdges: [] } };
  if (surface === "overview") return { data: { dailyFeedback: [], themeCounts: {} } };
  return {};
}
function jobData(job: DemoJobRecord): SyncJobData {
  return { jobId: job.id, status: job.status, startedAt: job.startedAt, finishedAt: job.finishedAt };
}
const UPSTREAM: readonly ErrorCode[] = [
  "permission_denied", "rate_limited", "transient_upstream", "page_token_invalid", "invalid_payload",
  "request_timeout", "request_cancelled", "transport_error", "identity_conflict", "identity_anomaly",
  "read_budget_exhausted",
  "x_credits_exhausted",
];
type ProductApplication = HttpApplication | LiveApplication;
async function jobCoverage(app: ProductApplication, targetId: string, job: DemoJobRecord): Promise<CoverageDto> {
  if (job.coverage) return job.coverage;
  // The target snapshot's coverage may belong to a successor; pin runs/errors to this job.
  const snapshot = await app.readSnapshot(targetId);
  return demoCoverage(snapshot.store, targetId, job.config, job.finishedAt ?? new Date().toISOString(), job);
}
async function jobResponse(
  app: ProductApplication, targetId: string, job: DemoJobRecord, post: boolean,
  unexpected: (extra: object) => Response,
): Promise<Response> {
  const coverage = await jobCoverage(app, targetId, job);
  const body = { ...tags(app.mode), data: jobData(job), coverage };
  if (post && job.status === "failed") {
    const code = job.errors.find((error) => UPSTREAM.includes(error.code))?.code ?? "unexpected_internal";
    const extra = { data: body.data, coverage, jobId: job.id };
    return code === "unexpected_internal" ? unexpected(extra) : failure(app.mode, ["read_budget_exhausted", "x_credits_exhausted"].includes(code) ? 429 : 502, code, extra);
  }
  return json(body);
}

export interface HttpDependencies {
  readonly environment?: RuntimeEnvironment;
  readonly application?: ApplicationProvider;
  readonly liveApplication?: (environment: RuntimeEnvironment) => Promise<LiveApplication>;
  readonly log?: (metadata: { readonly code: "unexpected_internal"; readonly correlationId: string; readonly surface: Surface }) => void;
}

export async function incrementalLiveApplication(
  environment: RuntimeEnvironment, service = getLiveService, factory = createLiveApplication,
): Promise<LiveApplication> {
  const { pool, settings } = service(environment);
  return factory(pool, { ...settings, collectionLookbackHours: 24 }, environment);
}

/** Constructor injection is server/test-only; no request header can select a provider or fixture. */
export function createHttpHandlers(dependencies: HttpDependencies = {}) {
  async function handle(surface: Surface, request: Request, id?: string): Promise<Response> {
    const environment = dependencies.environment ?? process.env;
    let responseMode: Mode = "live";
    const fail = (status: number, code: ErrorCode, extra: object = {}) =>
      failure(responseMode, status, code, {
        ...(responseMode === "live" ? emptyResult(surface) : {}), ...extra,
      });
    const unexpected = (extra: object = {}) => {
      const correlationId = randomUUID();
      const metadata = { code: "unexpected_internal", correlationId, surface } as const;
      (dependencies.log ?? ((value) => console.error(JSON.stringify(value))))(metadata);
      return fail(500, "unexpected_internal", { ...extra, correlationId });
    };
    try {
      if (surface === "sync" && !hasAdminSession(request, environment)) {
        responseMode = environment.SATYA_PULSE_MODE === undefined || environment.SATYA_PULSE_MODE === "demo" ? "demo" : "live";
        return fail(401, "unauthenticated");
      }
      let serverMode: Mode;
      try { serverMode = readRuntimeMode(environment); }
      catch { return fail(503, "invalid_config"); }
      responseMode = serverMode;
      if (new URL(request.url).searchParams.get("mode") === "live") responseMode = "live";
      const remote = isRemote(environment);
      const authorization = authorizationRequest(request);
      const requestUrl = new URL(authorization.url);
      const authorized = remote
        ? { allowed: surface === "sync" ? sameOriginMutation(request, environment) : authorizeRemoteRequest(request, false, environment) }
        : authorizeLocalDemoRequest(authorization, surface === "sync", readLocalIsolation(environment));
      if (!authorized.allowed || (!remote && (
          requestUrl.protocol !== "http:" ||
          (request.headers.has("x-forwarded-proto") && request.headers.get("x-forwarded-proto") !== "http") ||
          (request.headers.has("x-forwarded-port") && request.headers.get("x-forwarded-port") !== (requestUrl.port || "80")) ||
          ["authorization", "proxy-authorization", "x-api-key"].some((key) => request.headers.has(key))))) {
        return fail(403, "unauthorized");
      }
      const allowed = surface === "sync" ? [] : surface === "targets" ? ["mode"] : [
        "mode", "targetId",
        ...(surface === "overview" || surface === "posts" ? FILTER_KEYS : []),
        ...(surface === "posts" || surface === "detail" ? ["pageSize", "cursor"] : []),
      ];
      const query = parameters(request, allowed);
      const input = surface === "sync" ? await syncBody(request) : {
        mode: mode(query.get("mode")),
        targetId: query.get("targetId"),
      };
      responseMode = serverMode === "live" || input.mode === "live" ? "live" : "demo";
      const targetId = surface === "targets" ? undefined : uuid(input.targetId);
      const filter = surface === "overview" || surface === "posts" ? filters(query) : undefined;
      const page = surface === "posts" || surface === "detail" ? pagination(query) : undefined;
      const resourceId = surface === "detail" ? externalId(id) : surface === "job" ? uuid(id) : undefined;
      if (input.mode !== serverMode) return fail(503, "live_unavailable");
      if (responseMode === "live" && (!remote || serverMode !== "live")) return fail(503, "live_unavailable");
      if (request.signal.aborted) return fail(400, "request_cancelled");
      const app: ProductApplication = responseMode === "live"
        ? await (dependencies.liveApplication ?? (surface === "sync" ? incrementalLiveApplication : getLiveApplication))(environment)
        : await (dependencies.application ?? getApplication)(readDemoScenario(environment));
      const targets = await app.listTargets();
      const target = surface === "targets" ? targets.find((value) => value.enabled)
        : targets.find((value) => value.id === targetId && value.enabled);
      if (!target) return fail(404, "invalid_input");
      if (surface === "targets") {
        const data: TargetsData = { targets };
        return json({ ...tags(app.mode), data, coverage: (await app.readSnapshot(target.id)).coverage });
      }
      if (surface === "sync") {
        const result = await app.runSync(target.id, { signal: request.signal });
        if (result.kind === "busy") return fail(409, "active_lease", {
          jobId: result.jobId, leaseExpiresAt: result.expiresAt,
        });
        if (result.kind === "rejected") {
          const status = result.code === "active_lease" ? 409 : result.code === "rate_limited" ? 429 : result.code === "invalid_input" || result.code === "request_cancelled" ? 400
            : result.code === "unauthorized" || result.code === "unauthenticated" ? 403 : 503;
          return fail(status, result.code);
        }
        if (result.kind === "finished") return await jobResponse(app, target.id, result.job, true, unexpected);
        const job = await app.readJob(result.jobId);
        return fail(503, result.kind, {
          jobId: result.jobId, ...(job ? { data: jobData(job), coverage: await jobCoverage(app, target.id, job) } : {}),
        });
      }
      if (surface === "job") {
        const job = await app.readJob(resourceId!);
        if (!job || job.orchestration?.targetId !== target.id) return fail(404, "invalid_input");
        return await jobResponse(app, target.id, job, false, unexpected);
      }
      const snapshot = await app.readSnapshot(target.id);
      if (surface === "overview") return json(readOverview(snapshot, filter!));
      if (surface === "posts") return json(readFeed(snapshot, filter!, page!));
      const detail = readDetail(snapshot, resourceId!, page!);
      return detail ? json(detail) : fail(404, "invalid_input");
    } catch (error) {
      if (error instanceof HttpInputError || error instanceof QueryValidationError) return fail(400, "invalid_input");
      if (error instanceof HttpConfigurationError) return fail(503, "invalid_config");
      if (error instanceof LiveConfigurationError) return fail(503, error.code);
      return unexpected();
    }
  }
  return Object.freeze({
    targets: (request: Request) => handle("targets", request),
    overview: (request: Request) => handle("overview", request),
    posts: (request: Request) => handle("posts", request),
    detail: (request: Request, id: string) => handle("detail", request, id),
    sync: (request: Request) => handle("sync", request),
    job: (request: Request, id: string) => handle("job", request, id),
  });
}
export const httpHandlers = createHttpHandlers();
