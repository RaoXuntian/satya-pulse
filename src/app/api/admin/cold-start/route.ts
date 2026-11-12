import { after } from "next/server";
import { createColdStartHandlers } from "@/lib/http/admin-cold-start";
import { adminLiveService } from "@/lib/http/admin-live-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = createColdStartHandlers({ service: adminLiveService, after });
export const GET = handlers.status;
export const POST = handlers.start;
