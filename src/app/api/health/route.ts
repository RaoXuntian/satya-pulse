export function GET() {
  // Process liveness only; never claim database, X capability or data-readiness success.
  return Response.json({ status: "running" }, { headers: { "Cache-Control": "no-store" } });
}
