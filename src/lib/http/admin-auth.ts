import "server-only";
import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { authorizeLocalDemoRequest, readLocalIsolation } from "../access";
import type { RuntimeEnvironment } from "../runtime/environment";
import { authorizationRequest } from "./authorization";
import { isRemote, publicOrigin } from "./deployment";

export const adminCookie = "satya-admin-session";
export const sessionSeconds = 12 * 60 * 60;
const hashPattern = /^scrypt\$32768\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{64})$/;
const response = (body: object, status = 200, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers } });

export function adminConfigured(environment: RuntimeEnvironment = process.env) {
  return hashPattern.test(environment.SATYA_PULSE_ADMIN_PASSWORD_HASH ?? "") &&
    (environment.SATYA_PULSE_AUTH_SECRET?.length ?? 0) >= 32;
}

export async function verifyAdminPassword(password: string, environment: RuntimeEnvironment): Promise<boolean> {
  const hash = hashPattern.exec(environment.SATYA_PULSE_ADMIN_PASSWORD_HASH ?? "");
  if (!hash || !adminConfigured(environment) || Buffer.byteLength(password) > 1024) return false;
  const actual = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, Buffer.from(hash[1], "hex"), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, value) => error ? reject(error) : resolve(value));
  });
  return timingSafeEqual(actual, Buffer.from(hash[2], "hex"));
}

function signature(payload: string, environment: RuntimeEnvironment) {
  return createHmac("sha256", environment.SATYA_PULSE_AUTH_SECRET!)
    .update(`${environment.SATYA_PULSE_ADMIN_PASSWORD_HASH}\0${payload}`).digest();
}

export function createAdminSession(environment: RuntimeEnvironment, now = Date.now()): string {
  if (!adminConfigured(environment)) throw new Error("admin_unavailable");
  const issued = Math.floor(now / 1000);
  const payload = Buffer.from(JSON.stringify({ v: 1, iat: issued, exp: issued + sessionSeconds, nonce: randomBytes(16).toString("hex") })).toString("base64url");
  return `${payload}.${signature(payload, environment).toString("base64url")}`;
}

export function validAdminSession(value: string | undefined, environment: RuntimeEnvironment = process.env, now = Date.now()): boolean {
  if (!adminConfigured(environment) || !value || value.length > 512) return false;
  const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!parts) return false;
  const supplied = Buffer.from(parts[2], "base64url");
  if (supplied.length !== 32 || !timingSafeEqual(supplied, signature(parts[1], environment))) return false;
  try {
    const data: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!data || typeof data !== "object" || !("v" in data) || data.v !== 1 ||
        !("iat" in data) || !Number.isSafeInteger(data.iat) || !("exp" in data) || !Number.isSafeInteger(data.exp)) return false;
    return Number(data.iat) <= Math.floor(now / 1000) && Number(data.exp) > Math.floor(now / 1000) &&
      Number(data.exp) - Number(data.iat) === sessionSeconds;
  } catch { return false; }
}

export function hasAdminSession(request: Request, environment: RuntimeEnvironment = process.env, now = Date.now()) {
  const values = (request.headers.get("cookie") ?? "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${adminCookie}=`));
  return values.length === 1 && validAdminSession(values[0].slice(adminCookie.length + 1), environment, now);
}

export function sameOriginMutation(request: Request, environment: RuntimeEnvironment): boolean {
  if (request.method !== "POST" || request.headers.get("sec-fetch-site") === "cross-site") return false;
  try {
    if (isRemote(environment)) return request.headers.get("origin") === publicOrigin(environment);
    return authorizeLocalDemoRequest(authorizationRequest(request), true, readLocalIsolation(environment)).allowed;
  } catch { return false; }
}

export function requireAdmin(request: Request, environment: RuntimeEnvironment = process.env, mutation = false): Response | null {
  if (!hasAdminSession(request, environment)) return response({ error: { code: "unauthenticated" } }, 401);
  if (mutation && !sameOriginMutation(request, environment)) return response({ error: { code: "unauthorized" } }, 403);
  return null;
}

function cookie(value: string, environment: RuntimeEnvironment, seconds = sessionSeconds) {
  const secure = environment.NODE_ENV === "production" || environment.SATYA_PULSE_DEPLOYMENT === "remote";
  return `${adminCookie}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

interface Attempt { count: number; until: number }
export function createLoginThrottle() {
  const attempts = new Map<string, Attempt>();
  const interval = 15 * 60 * 1000;
  return {
    reserve(ip: string, now: number): number {
      for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
      if (!attempts.has(ip) && attempts.size >= 10000) return interval / 1000;
      const current = attempts.get(ip) ?? { count: 0, until: now + interval };
      if (current.count >= 5) return Math.max(1, Math.ceil((current.until - now) / 1000));
      current.count++;
      attempts.set(ip, current);
      return 0;
    },
    clear(ip: string) { attempts.delete(ip); },
  };
}
const throttleKey = Symbol.for("satya-pulse.admin-login-throttle");
const shared = globalThis as typeof globalThis & { [throttleKey]?: ReturnType<typeof createLoginThrottle> };
shared[throttleKey] ??= createLoginThrottle();

export async function smallJsonBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !request.body ||
      request.headers.has("content-encoding") || request.signal.aborted) throw new Error("invalid_input");
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  request.signal.addEventListener("abort", cancel, { once: true });
  try {
    const text = await Promise.race([
      (async () => {
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        while (true) {
          const result = await reader.read();
          if (result.done) break;
          bytes += result.value.byteLength;
          if (bytes > 4096) throw new Error("invalid_input");
          chunks.push(result.value);
        }
        return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { cancel(); reject(new Error("invalid_input")); }, 5000);
      }),
    ]);
    if (request.signal.aborted) throw new Error("invalid_input");
    return JSON.parse(text) as unknown;
  } finally {
    if (timer) clearTimeout(timer);
    request.signal.removeEventListener("abort", cancel);
    cancel();
  }
}

export function createAdminAuthHandlers(options: {
  environment?: RuntimeEnvironment; now?: () => number; throttle?: ReturnType<typeof createLoginThrottle>;
} = {}) {
  const env = () => options.environment ?? process.env;
  const now = options.now ?? Date.now;
  const throttle = options.throttle ?? shared[throttleKey]!;
  return {
    async login(request: Request) {
      const environment = env();
      if (!sameOriginMutation(request, environment)) return response({ error: { code: "unauthorized" } }, 403);
      if (!adminConfigured(environment)) return response({ error: { code: "admin_unavailable" } }, 503);
      // Only a trusted, overwriting reverse proxy may supply client IPs. Otherwise fail closed to a shared bucket.
      const forwarded = environment.SATYA_PULSE_TRUST_PROXY_IP === "true" ? request.headers.get("x-real-ip") : null;
      const ip = forwarded && isIP(forwarded) ? forwarded : "unknown";
      const retry = throttle.reserve(ip, now());
      if (retry) return response({ error: { code: "rate_limited" } }, 429, { "Retry-After": String(retry) });
      try {
        const input = await smallJsonBody(request);
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 ||
            !("password" in input) || typeof input.password !== "string" || !input.password || Buffer.byteLength(input.password) > 1024) {
          return response({ error: { code: "invalid_input" } }, 400);
        }
        if (!await verifyAdminPassword(input.password, environment)) return response({ error: { code: "invalid_credentials" } }, 401);
        throttle.clear(ip);
        return response({ authenticated: true }, 200, { "Set-Cookie": cookie(createAdminSession(environment, now()), environment) });
      } catch { return response({ error: { code: "invalid_input" } }, 400); }
    },
    async logout(request: Request) {
      const denied = requireAdmin(request, env(), true);
      if (denied) return denied;
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "Set-Cookie": cookie("", env(), 0) } });
    },
    async session(request: Request) {
      return response({ enabled: adminConfigured(env()), authenticated: hasAdminSession(request, env(), now()) });
    },
  };
}
export const adminAuth = createAdminAuthHandlers();
