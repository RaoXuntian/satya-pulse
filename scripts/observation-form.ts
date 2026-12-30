import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { postTimeMs } from "../src/lib/x/free-posts.ts";
import { parseObservation } from "../src/lib/x/observations.ts";

const MAX_BYTES = 4 * 1024 * 1024;

/** A temporary, loopback-only clipboard destination. No X or database access. */
export function observationForm(dir: string, start: number, end: number) {
  return createServer(async (req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const host = `127.0.0.1:${req.socket.localPort}`;
    if (req.headers.host !== host) return res.writeHead(403).end();
    const page = (message = "") => res.end(`<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>Satya Pulse · X observations</title>
      <style>body{font:16px/1.5 system-ui;color:#e2e8f0;background:#0b1220;max-width:46rem;margin:7vh auto;padding:1rem}
      textarea{box-sizing:border-box;display:block;width:100%;margin:.5rem 0 1rem;background:#101e32;color:inherit}
      textarea,button{padding:.8rem;border:1px solid #36506a;border-radius:.55rem}button{background:#67e8f9;color:#102237;font-weight:600}strong{color:#67e8f9}</style>
      <main><h1>Satya Pulse · X observations</h1><p>Local file only. Paste a JSON array of public card metadata. Keep account and session data out.</p>
      <p>From ${new Date(start).toISOString()} until ${new Date(end).toISOString()} (exclusive).</p>
      <strong role="status">${message}</strong><form method="post" action="/save" autocomplete="off">
      <label>Public post records<textarea name="records" required spellcheck="false" rows="10"></textarea></label>
      <button type="submit">Save local checkpoint</button></form></main></html>`);
    if (req.method === "GET" && req.url === "/") return page();
    if (req.method !== "POST" || req.url !== "/save" || req.headers.origin !== `http://${host}` ||
        req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
      return res.writeHead(403).end();
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BYTES) return res.writeHead(413).end();
        chunks.push(chunk);
      }
      const data = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      const value: unknown = JSON.parse(data.get("records") ?? "");
      if (!Array.isArray(value) || !value.length) throw new Error("Expected a batch");
      const rows = value.map(parseObservation);
      if (rows.some(row => postTimeMs(row.id) < start || postTimeMs(row.id) >= end)) {
        res.statusCode = 400;
        return page("No records saved. A status ID is outside the selected date range.");
      }
      const filename = `visible-${Date.now()}.json`;
      writeFileSync(join(dir, filename), JSON.stringify(rows), { flag: "wx", mode: 0o600 });
      return page(`Saved ${rows.length} records in ${filename}`);
    } catch (error) {
      const fileError = error instanceof Error && "code" in error;
      res.statusCode = fileError ? 500 : 400;
      return page(fileError ? "Could not write the checkpoint. Check the local directory."
        : "No records saved. Check the JSON, IDs, author handles, sources and counts.");
    }
  });
}
