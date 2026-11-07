import { httpHandlers } from "../../../../lib/http/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return httpHandlers.detail(request, (await context.params).id);
}
