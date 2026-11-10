import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { RuntimeEnvironment } from "../runtime/environment";
import { HttpConfigurationError } from "./application";

export function isRemote(environment: RuntimeEnvironment): boolean {
  const value = environment.SATYA_PULSE_DEPLOYMENT;
  if (value !== undefined && value !== "local" && value !== "remote") throw new HttpConfigurationError();
  return value === "remote";
}

export function publicOrigin(environment: RuntimeEnvironment): string {
  const raw = environment.SATYA_PULSE_PUBLIC_ORIGIN ?? environment.RENDER_EXTERNAL_URL;
  if (!raw) throw new HttpConfigurationError();
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.pathname !== "/" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new HttpConfigurationError();
  }
  return url.origin;
}

/** Anonymous reads never imply permission to spend API credits or mutate shared state. */
export function authorizeRemoteRequest(
  request: Request, mutation: boolean, environment: RuntimeEnvironment,
): boolean {
  const origin = publicOrigin(environment);
  if (request.headers.has("origin") && request.headers.get("origin") !== origin) return false;
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  // Proxy headers are not identity or authorization. The externally configured origin is authoritative.
  if (!mutation) return request.method === "GET" || request.method === "HEAD";
  if (request.method !== "POST") return false;
  const token = environment.SATYA_PULSE_ADMIN_TOKEN;
  if (!token || token.length < 32 || /[\r\n\s]/.test(token)) throw new HttpConfigurationError();
  const supplied = request.headers.get("authorization") ?? "";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(`Bearer ${token}`));
}
