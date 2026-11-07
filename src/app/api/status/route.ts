import { getRuntimeStatus } from "../../../lib/runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export function GET() {
  const status = getRuntimeStatus();
  return Response.json(status, {
    status: "error" in status ? 503 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}
