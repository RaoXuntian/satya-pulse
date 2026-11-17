import type { RuntimeEnvironment } from "../runtime/environment";
import { requireAdmin, smallJsonBody } from "./admin-auth";

export interface ColdStartView {
  options: { days: 3 | 5 | 7; maxPagesPerStream: number; budgetUsd: number; estimatedCostUsd: number | null; windowStart: string; windowEnd: string }[];
  run: null | {
    id: string; days: number; status: string; from: string; to: string;
    finishedSlices: number; totalSlices: number; reads: number;
    spendUsd: number; reservedUsd: number; remainingUsd: number; budgetUsd: number;
    storedPosts: number;
    ledger: readonly { day: string; posts: number; authors: number; chargedUsd: number; reservedUsd: number }[];
    stopReason: string | null; resumable: boolean;
    slices: {
      index: number; key: string; from: string; to: string; status: string; reads: number; pages: number;
      storedCount: number; resultCount: number;
      partialErrors: readonly { httpStatus: number | null; errorType?: string; errorTitle?: string; parameters?: readonly string[] }[];
      authorErrors: readonly {
        externalId: string; problem: { httpStatus: number | null; errorType?: string; errorTitle?: string; parameters?: readonly string[] };
      }[];
    }[];
  };
}
export interface ColdStartHttpService {
  status(): Promise<ColdStartView>;
  start(days: 3 | 5 | 7): Promise<{ runId: string }>;
  resume(runId: string): Promise<{ runId: string }>;
  run(runId: string): Promise<void>;
}
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
export function createColdStartHandlers(options: {
  environment?: RuntimeEnvironment;
  service: () => ColdStartHttpService;
  after: (task: () => Promise<void>) => void;
}) {
  async function handle(request: Request, action: "status" | "start" | "resume") {
    const environment = options.environment ?? process.env;
    const denied = requireAdmin(request, environment, action !== "status");
    if (denied) return denied;
    if (environment.SATYA_PULSE_MODE !== "live") return json({ error: { code: "live_unavailable" } }, 503);
    try {
      if (action === "status") return json(await options.service().status());
      const body = await smallJsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: { code: "invalid_input" } }, 400);
      const input = body as Record<string, unknown>;
      if (action === "start" ? Object.keys(input).length !== 2 || ![3, 5, 7].includes(Number(input.days)) ||
          typeof input.days !== "number" || input.confirmed !== true
        : Object.keys(input).length !== 1 || typeof input.runId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.runId)) {
        return json({ error: { code: "invalid_input" } }, 400);
      }
      const service = options.service();
      const admitted = action === "start" ? await service.start(input.days as 3 | 5 | 7) : await service.resume(input.runId as string);
      // Admission persists before responding. Never pass the incoming request's abort signal into the chain.
      options.after(async () => {
        try { await service.run(admitted.runId); }
        catch { console.error(JSON.stringify({ code: "cold_start_chain_failed" })); }
      });
      return json({ runId: admitted.runId }, 202);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "active_lease" ? 409 : code === "invalid_input" ? 400 :
        ["rate_limited", "read_budget_exhausted"].includes(code) ? 429 : 503;
      return json({ error: { code: ["active_lease", "invalid_input", "rate_limited", "read_budget_exhausted"].includes(code) ? code : "live_unavailable" } }, status);
    }
  }
  return {
    status: (request: Request) => handle(request, "status"),
    start: (request: Request) => handle(request, "start"),
    resume: (request: Request) => handle(request, "resume"),
  };
}
