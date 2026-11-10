const origin = process.env.SATYA_PULSE_PUBLIC_ORIGIN ?? process.env.RENDER_EXTERNAL_URL;
const token = process.env.SATYA_PULSE_ADMIN_TOKEN;
if (!origin || !token) throw new Error("Public origin and admin token are required in the environment");
const base = new URL(origin);
if (base.protocol !== "https:" || base.username || base.password || base.pathname !== "/" || base.search || base.hash) {
  throw new Error("Expected an HTTPS public origin");
}
try {
  const targetsResponse = await fetch(new URL("/api/targets?mode=live", base), { signal: AbortSignal.timeout(15000) });
  if (!targetsResponse.ok) throw new Error("live_read_not_ready");
  const targets = await targetsResponse.json();
  if (targets.mode !== "live" || targets.usedSampleData !== false) throw new Error("unexpected_data_mode");
  const target = targets.data?.targets?.find(item => item.enabled && item.handle.toLowerCase() === "satyanadella");
  if (!target) throw new Error("target_not_configured");
  const response = await fetch(new URL("/api/sync", base), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(40000),
    headers: { authorization: `Bearer ${token}`, origin: base.origin, "content-type": "application/json" },
    body: JSON.stringify({ mode: "live", targetId: target.id }),
  });
  const result = await response.json();
  if (result.mode !== "live" || result.usedSampleData !== false) throw new Error("unexpected_data_mode");
  // Metadata only: no post bodies, tokens, full upstream responses or connection strings.
  console.log(JSON.stringify({ httpStatus: response.status, jobId: result.data?.jobId ?? result.jobId,
    status: result.data?.status, error: result.error?.code,
    streams: result.coverage?.streams?.map(stream => ({
      stream: stream.stream, status: stream.status, collectedCount: stream.collectedCount, reasons: stream.reasons,
    })),
  }, null, 2));
  if (!response.ok || result.data?.status !== "succeeded") process.exitCode = 1;
} catch {
  console.error("remote_sync_unconfirmed: inspect persisted job/status before retrying; no credentials were logged");
  process.exitCode = 1;
}
