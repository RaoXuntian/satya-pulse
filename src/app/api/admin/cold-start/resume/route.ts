import { after } from "next/server";
import { createColdStartHandlers } from "@/lib/http/admin-cold-start";
import { adminLiveService } from "@/lib/http/admin-live-service";

export const runtime = "nodejs";
const handlers = createColdStartHandlers({ service: adminLiveService, after });
export const POST = handlers.resume;
