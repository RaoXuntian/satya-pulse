import "server-only";

import { createXAdapter, type XAdapterOptions } from "./adapter";
import {
  type CandidateRequest,
  type FixtureResponse,
  type FixtureTransport,
  XAdapterPreflightError,
} from "./client";
import type { CandidateHttpResponse } from "./fixtures";

export type FixtureOutcome =
  | { readonly type: "response"; readonly response: CandidateHttpResponse }
  | { readonly type: "transport_error" | "malformed_json" | "body_error" | "stall_headers" | "stall_body" };

export interface FixtureStep {
  readonly expect: {
    readonly path: string;
    /** Match these query fields; tests can inspect the complete recorded request. */
    readonly query?: Readonly<Record<string, string>>;
  };
  readonly outcome: FixtureOutcome;
}

function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const abort = () => reject(new Error("fixture_cancelled"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

export function createScriptedFixtureTransport(input: readonly FixtureStep[]) {
  const steps = structuredClone(input);
  const calls: CandidateRequest[] = [];
  let mismatch = false;
  const transport: FixtureTransport = Object.freeze<FixtureTransport>({
    kind: "fixture",
    async send(request, signal): Promise<FixtureResponse> {
      const step = steps[calls.length];
      calls.push(Object.freeze({ ...request, query: Object.freeze({ ...request.query }) }));
      if (!step || request.path !== step.expect.path ||
          Object.entries(step.expect.query ?? {}).some(([key, value]) => request.query[key] !== value)) {
        mismatch = true;
        throw new Error("fixture_script_mismatch");
      }
      const outcome = step.outcome;
      if (outcome.type === "transport_error") throw new Error("fixture_transport_error");
      if (outcome.type === "stall_headers") return untilAborted(signal);
      const response = outcome.type === "response"
        ? outcome.response
        : { httpStatus: 200, retryAfterHeader: null, body: null };
      return {
        httpStatus: response.httpStatus,
        retryAfterHeader: response.retryAfterHeader,
        rateLimitResetHeader: response.rateLimitResetHeader ?? null,
        async readBody(bodySignal) {
          if (outcome.type === "malformed_json") throw new SyntaxError("fixture_malformed_json");
          if (outcome.type === "body_error") throw new Error("fixture_body_error");
          if (outcome.type === "stall_body") return untilAborted(bodySignal);
          return structuredClone(response.body);
        },
      };
    },
  });
  return Object.freeze({
    transport,
    get calls(): readonly CandidateRequest[] { return Object.freeze([...calls]); },
    assertDone() {
      if (mismatch || calls.length !== steps.length) throw new Error("fixture_script_incomplete_or_mismatched");
    },
  });
}

export interface ScriptedFixtureAdapterOptions extends Omit<XAdapterOptions, "transport"> {
  readonly steps: readonly FixtureStep[];
}

export function createScriptedFixtureAdapter(options: ScriptedFixtureAdapterOptions) {
  if (!options || options.mode !== "demo") throw new XAdapterPreflightError("live_unavailable");
  const script = createScriptedFixtureTransport(options.steps);
  // Do not spread arbitrary options: credentials/configuration getters are never inspected.
  const adapter = createXAdapter({
    mode: "demo",
    transport: script.transport,
    clock: options.clock,
    endpointRequestCapMs: options.endpointRequestCapMs,
    frozenTargets: options.frozenTargets,
    rootRelations: options.rootRelations,
  });
  return Object.freeze({ adapter, script });
}
