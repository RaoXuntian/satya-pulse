import "server-only";

import type { RequestContext } from "../../contracts/domain";
import type { AdapterResult } from "../../contracts/errors";
import type { CandidateHttpResponse } from "./fixtures";
import { failure, instantMillis, record, XAdapterPreflightError } from "./internal";

export { XAdapterPreflightError } from "./internal";

export const xCandidateCapabilities = Object.freeze({
  status: "unverified",
  execution: "fixture_only",
  liveEnabled: false,
  origin: "https://api.x.com",
  endpoints: Object.freeze([
    "/2/users/by/username/:username",
    "/2/users",
    "/2/users/:id/tweets",
    "/2/users/:id/mentions",
    "/2/tweets/:id/quote_tweets",
    "/2/tweets/search/recent",
    "/2/tweets?ids=",
  ]),
  recentSearchWindow: "unverified",
  recentSearchWindowDays: null,
  backfillClaim: false,
  fullArchive: "never_called",
  authentication: "unverified",
  paginationAndFiltering: "unverified",
  quotasAndPrice: "unverified",
  localMaxPageSize: 100,
  localMaxLookupIds: 100,
} as const);

export interface CandidateRequest {
  readonly method: "GET";
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
}

export interface FixtureResponse {
  readonly httpStatus: number;
  readonly retryAfterHeader: string | null;
  readonly rateLimitResetHeader?: string | null;
  readBody(signal: AbortSignal): Promise<unknown>;
}

/** An injected, offline test seam, not an HTTP implementation or authorization. */
export interface FixtureTransport {
  readonly kind: "fixture";
  send(request: CandidateRequest, signal: AbortSignal): Promise<FixtureResponse>;
}
export interface LiveTransport {
  readonly kind: "live";
  send(request: CandidateRequest, signal: AbortSignal): Promise<FixtureResponse>;
}

export interface FixtureClock {
  /** UTC epoch milliseconds, for timestamps and the absolute context deadline. */
  now(): number;
  /** Monotonically increasing elapsed milliseconds, independent of UTC adjustments. */
  monotonicNow(): number;
  /** Schedule using elapsed time, not an adjustable UTC clock. */
  schedule(callback: () => void, delayMs: number): () => void;
}

export const systemFixtureClock: FixtureClock = Object.freeze<FixtureClock>({
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  schedule(callback, delayMs) {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
});

export interface CandidateClientOptions {
  readonly mode: "demo";
  readonly transport: FixtureTransport;
  readonly endpointRequestCapMs: number;
  readonly clock?: FixtureClock;
}

function permittedRequest(request: CandidateRequest): boolean {
  return record(request) && request.method === "GET" &&
    typeof request.path === "string" &&
    /^(?:\/2\/users|\/2\/users\/by\/username\/[a-z0-9_]{1,15}|\/2\/users\/(?:0|[1-9][0-9]*)\/(?:tweets|mentions)|\/2\/tweets\/(?:0|[1-9][0-9]*)\/quote_tweets|\/2\/tweets\/search\/recent|\/2\/tweets)$/.test(request.path) &&
    record(request.query) && Object.values(request.query).every((value) => typeof value === "string");
}

export function createCandidateClient(options: CandidateClientOptions) {
  // Inspect the mode before touching any transport or optional configuration.
  if (!options || options.mode !== "demo") {
    throw new XAdapterPreflightError("live_unavailable");
  }
  if (!options.transport || options.transport.kind !== "fixture") throw new XAdapterPreflightError("invalid_input");
  return createBoundedClient(options);
}

/** Transport authentication/authorization is owned by the separate Live transport, never by URL input. */
export function createBoundedClient(options: {
  readonly transport: FixtureTransport | LiveTransport;
  readonly endpointRequestCapMs: number;
  readonly clock?: FixtureClock;
}) {
  const { transport, endpointRequestCapMs, clock = systemFixtureClock } = options;
  if (!transport || !["fixture", "live"].includes(transport.kind) || typeof transport.send !== "function" ||
      !Number.isSafeInteger(endpointRequestCapMs) || endpointRequestCapMs <= 0 ||
      endpointRequestCapMs > 2_147_483_647 ||
      !clock || typeof clock.now !== "function" || typeof clock.monotonicNow !== "function" ||
      typeof clock.schedule !== "function") {
    throw new XAdapterPreflightError("invalid_input");
  }

  return Object.freeze({
    async request(
      request: CandidateRequest,
      context: RequestContext,
    ): Promise<AdapterResult<CandidateHttpResponse>> {
      if (!permittedRequest(request) || !record(context) ||
          typeof context.jobId !== "string" || !context.jobId.trim() ||
          typeof context.epoch !== "string" || !context.epoch.trim() ||
          !["discovery", "revisit"].includes(context.lane) ||
          !(context.signal instanceof AbortSignal)) {
        return failure("invalid_payload");
      }
      const deadline = instantMillis(context.deadline);
      const monotonicStart = clock.monotonicNow();
      const utcStart = clock.now();
      if (deadline === null || !Number.isFinite(utcStart) || !Number.isFinite(monotonicStart)) {
        return failure("invalid_payload");
      }
      const parentSignal = context.signal;
      if (parentSignal.aborted) return failure("request_cancelled");
      const timeoutMs = Math.min(deadline - utcStart, endpointRequestCapMs);
      if (timeoutMs <= 0) return failure("request_timeout");
      // Freeze the initial UTC allowance in elapsed time; clock rollback cannot extend it.
      const elapsedCutoff = monotonicStart + timeoutMs;
      const hasExpired = () => clock.monotonicNow() >= elapsedCutoff || clock.now() >= deadline;

      const controller = new AbortController();
      let httpStatus: number | null = null;
      let interruption: "request_cancelled" | "request_timeout" | null = null;
      let notify!: (value: AdapterResult<never>) => void;
      const interrupted = new Promise<AdapterResult<never>>((resolve) => { notify = resolve; });
      const cancel = (reason: "request_cancelled" | "request_timeout") => {
        if (interruption !== null) return;
        interruption = reason;
        notify(failure(reason, httpStatus));
        controller.abort();
      };
      const onAbort = () => cancel("request_cancelled");
      parentSignal.addEventListener("abort", onAbort, { once: true });
      const clearTimer = clock.schedule(
        () => cancel("request_timeout"),
        Math.max(0, elapsedCutoff - clock.monotonicNow()),
      );
      const snapshot = Object.freeze({
        method: request.method,
        path: request.path,
        query: Object.freeze({ ...request.query }),
      });

      const attempt = async (): Promise<AdapterResult<CandidateHttpResponse>> => {
        let readingBody = false;
        try {
          if (hasExpired()) cancel("request_timeout");
          if (controller.signal.aborted) return failure(interruption!);
          const response = await transport.send(snapshot, controller.signal);
          if (hasExpired()) cancel("request_timeout");
          if (controller.signal.aborted) return failure(interruption!, httpStatus);
          if (!record(response) || !Number.isInteger(response.httpStatus) ||
              response.httpStatus < 100 || response.httpStatus > 599 ||
              (response.retryAfterHeader !== null && typeof response.retryAfterHeader !== "string") ||
              (response.rateLimitResetHeader != null && typeof response.rateLimitResetHeader !== "string") ||
              typeof response.readBody !== "function") {
            return failure("invalid_payload");
          }
          const resetHeader = response.rateLimitResetHeader ?? null;
          httpStatus = response.httpStatus;
          // Status-only failures must not be masked by a malformed or stalled body.
          // Error bodies are read so type/title can be sanitized; a bad body cannot replace the status.
          let body: unknown = null;
          const keepStatus = httpStatus !== 200 && httpStatus !== 400;
          if (httpStatus === 200 || httpStatus === 400 || httpStatus === 401 || httpStatus === 402 || httpStatus === 403 ||
              httpStatus === 404 || httpStatus === 429 || httpStatus >= 500) {
            readingBody = true;
            try {
              body = await response.readBody(controller.signal);
            } catch (error) {
              if (!keepStatus) {
                return failure(
                  error instanceof SyntaxError ? "invalid_payload" : "transport_error",
                  httpStatus,
                );
              }
              body = null;
            }
          }
          return {
            ok: true,
            value: {
              httpStatus,
              retryAfterHeader: response.retryAfterHeader,
              rateLimitResetHeader: resetHeader,
              body,
            },
          };
        } catch (error) {
          return failure(
            readingBody && error instanceof SyntaxError ? "invalid_payload" : "transport_error",
            httpStatus,
          );
        }
      };

      try {
        const result = await Promise.race([attempt(), interrupted]);
        if (interruption !== null) return failure(interruption, httpStatus);
        if (parentSignal.aborted) return failure("request_cancelled", httpStatus);
        if (hasExpired()) return failure("request_timeout", httpStatus);
        return result;
      } finally {
        clearTimer();
        parentSignal.removeEventListener("abort", onAbort);
        controller.abort();
      }
    },
  });
}
