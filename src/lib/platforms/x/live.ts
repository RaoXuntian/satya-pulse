import "server-only";
import type { RequestContext } from "../../contracts";
import type { CandidateRequest, LiveTransport } from "./client";
import { createBoundedClient } from "./client";
import { createNormalizedXAdapter, type XAdapterOptions } from "./adapter";
import { XAdapterPreflightError } from "./internal";

export interface AuthorizedXTransportOptions {
  readonly bearerToken: string;
  readonly authorize: (request: CandidateRequest, context: RequestContext) => Promise<boolean>;
  readonly requestCapMs: number;
  readonly rootRelations: XAdapterOptions["rootRelations"];
  readonly frozenTargets: NonNullable<XAdapterOptions["frozenTargets"]>;
  /** Tests inject HTTP responses; production always uses the built-in fetch and fixed official origin. */
  readonly fetch?: typeof globalThis.fetch;
}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export function createLiveXAdapter(options: AuthorizedXTransportOptions) {
  if (!options.bearerToken || /[\s\r\n]/.test(options.bearerToken) || options.bearerToken.length > 8192) {
    throw new XAdapterPreflightError("live_unavailable");
  }
  const request = async (input: CandidateRequest, context: RequestContext) => {
    let authorizationDenied = false;
    let authorizationError: Error | undefined;
    const transport: LiveTransport = {
      kind: "live",
      async send(candidate, signal) {
        // Debit the durable authorization cap immediately before the single outbound attempt.
        if (signal.aborted) throw new Error("request_cancelled");
        let allowed: boolean;
        try { allowed = await options.authorize(candidate, context); }
        catch (error) {
          authorizationError = error instanceof Error ? error : new Error("live_unavailable");
          throw authorizationError;
        }
        if (!allowed) {
          authorizationDenied = true;
          throw new XAdapterPreflightError("live_unavailable");
        }
        if (signal.aborted) throw new Error("request_cancelled");
        const url = new URL(candidate.path, "https://api.x.com");
        for (const [key, value] of Object.entries(candidate.query)) url.searchParams.set(key, value);
        const response = await (options.fetch ?? globalThis.fetch)(url, {
          method: "GET", signal, redirect: "error", cache: "no-store",
          headers: { authorization: `Bearer ${options.bearerToken}`, accept: "application/json" },
        });
        const status = response.status;
        const readable = status === 200 || status === 400 || status === 401 || status === 402 || status === 403 ||
          status === 404 || status === 429 || status >= 500;
        if (!readable) await response.body?.cancel();
        return {
          httpStatus: status,
          retryAfterHeader: response.headers.get("retry-after"),
          rateLimitResetHeader: response.headers.get("x-rate-limit-reset"),
          async readBody(bodySignal: AbortSignal) {
            if (!response.body) throw new SyntaxError("invalid_payload");
            const reader = response.body.getReader();
            const chunks: Uint8Array[] = [];
            let size = 0;
            try {
              while (true) {
                if (bodySignal.aborted) throw new Error("request_cancelled");
                const next = await reader.read();
                if (next.done) break;
                size += next.value.byteLength;
                if (size > MAX_RESPONSE_BYTES) throw new SyntaxError("response_too_large");
                chunks.push(next.value);
              }
              return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
            } finally {
              await reader.cancel();
              reader.releaseLock();
            }
          },
        };
      },
    };
    const result = await createBoundedClient({ transport, endpointRequestCapMs: options.requestCapMs }).request(input, context);
    if (authorizationError) throw authorizationError;
    if (authorizationDenied) throw new XAdapterPreflightError("live_unavailable");
    return result;
  };
  return createNormalizedXAdapter({ request }, options);
}
