import { NextResponse } from "next/server";
import { XPlatformAdapter } from "@/lib/platforms/x/adapter";
import { withSyncMutex } from "@/lib/sync-job";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { mode?: string };
  if (body.mode === "demo") {
    return NextResponse.json({ mode: "demo", status: "succeeded", message: "Fixtures reloaded; no Live data written." });
  }

  if (process.env.APP_MODE !== "live") {
    return NextResponse.json({ error: "Live sync is not enabled; Demo mode never writes Live data." }, { status: 409 });
  }
  if (!process.env.DATABASE_URL || !process.env.X_BEARER_TOKEN) {
    return NextResponse.json({ error: "Live sync requires DATABASE_URL and X_BEARER_TOKEN." }, { status: 503 });
  }

  const probe = await new XPlatformAdapter(process.env.X_BEARER_TOKEN).capabilityProbe();
  if (!probe.available) {
    return NextResponse.json({ mode: "live", status: "partial", coverage: {}, errors: [probe.reason] }, { status: 501 });
  }

  try {
    return await withSyncMutex(async () =>
      NextResponse.json({ mode: "live", status: "partial", message: "Live collection is not implemented." }, { status: 501 }),
    );
  } catch {
    return NextResponse.json({ error: "A sync job is already running." }, { status: 409 });
  }
}
