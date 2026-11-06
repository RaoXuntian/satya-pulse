import { getRuntimeStatus } from "../lib/runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default function Home() {
  const status = getRuntimeStatus();
  return (
    <main>
      <h1>Satya Pulse</h1>
      <p role="status">
        {status.mode === "demo" ? "Sample Data — Demo" : "Live unavailable"}
      </p>
      {"error" in status ? (
        <p>{status.error.code}: {status.error.message} No sample data is substituted.</p>
      ) : (
        <p>
          Empty synthetic bootstrap. No posts, fixtures or collection runs are
          loaded. No X requests or Live database connections are made.
        </p>
      )}
      <p>This is not the product dashboard. Collection and coverage are not implemented.</p>
      <a href="/api/status">Runtime status (JSON)</a>
    </main>
  );
}
