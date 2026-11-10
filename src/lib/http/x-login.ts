import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { inTransaction, type SqlPool } from "../db/repositories";
import { getLiveService } from "../live/application";
import { assertLiveRead, liveContext, type LiveSettings } from "../live/config";
import { databaseIdentity, liveLimits } from "../live/database";
import { reserveReadCredits } from "../live/credits";
import { evaluateActivityGate, reserveAuthorizedHttpAttempt, type HttpOperation } from "../access";
import { publicOrigin } from "./deployment";
import type { RuntimeEnvironment } from "../runtime/environment";
import { canonicalId } from "../platforms/x/internal";

const stateCookie = "satya-x-state";
const sessionCookie = "satya-x-session";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
function cookie(request: Request, name: string) {
  const found = (request.headers.get("cookie") ?? "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
  if (found.length !== 1) return null;
  const value = found[0].slice(name.length + 1);
  return value.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
const cookieHeader = (name: string, value: string, seconds: number) =>
  `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function redirect(url: string, headers: Headers) {
  headers.set("Location", url);
  headers.set("Cache-Control", "no-store");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(null, { status: 303, headers });
}

export function loginConfigured(environment: RuntimeEnvironment, settings: LiveSettings) {
  return environment.SATYA_PULSE_DEPLOYMENT === "remote" && environment.SATYA_PULSE_MODE === "live" &&
    environment.SATYA_PULSE_X_SEND_ENABLED === "true" &&
    !!settings.login && !!environment.X_OAUTH_CLIENT_ID && !!environment.X_OAUTH_CLIENT_SECRET &&
    (environment.SATYA_PULSE_AUTH_SECRET?.length ?? 0) >= 32;
}
export async function sessionSubject(request: Request, pool: SqlPool, settings: LiveSettings): Promise<string | null> {
  const token = cookie(request, sessionCookie);
  if (!token) return null;
  return inTransaction(pool, async client => {
    if (await databaseIdentity(client) !== settings.scope.databaseIdentity) return null;
    return (await client.query<{ subject_hash: string }>(
      "SELECT subject_hash FROM x_login_sessions WHERE token_hash=$1 AND expires_at>clock_timestamp()", [digest(token)],
    )).rows[0]?.subject_hash ?? null;
  }, liveLimits(settings));
}
export async function authorizeSignedInRefresh(
  request: Request, environment: RuntimeEnvironment,
  service: typeof getLiveService = getLiveService,
): Promise<"allowed" | "unauthenticated" | "rate_limited"> {
  if (request.method !== "POST" || request.headers.get("origin") !== publicOrigin(environment) ||
      request.headers.get("sec-fetch-site") === "cross-site" || !cookie(request, sessionCookie)) return "unauthenticated";
  const { pool, settings } = service(environment);
  if (!loginConfigured(environment, settings)) return "unauthenticated";
  const subject = await sessionSubject(request, pool, settings);
  if (!subject) return "unauthenticated";
  // User login grants only refresh admission, never new X entitlements or a new shared credit grant.
  return inTransaction(pool, async client => {
    const rows = (await client.query(
      `INSERT INTO x_refresh_limits(subject_hash,usage_day,daily_runs,not_before)
       VALUES($1,(clock_timestamp() AT TIME ZONE 'UTC')::date,1,clock_timestamp()+interval '15 minutes')
       ON CONFLICT(subject_hash) DO UPDATE SET
         daily_runs=CASE WHEN x_refresh_limits.usage_day=EXCLUDED.usage_day THEN x_refresh_limits.daily_runs+1 ELSE 1 END,
         usage_day=EXCLUDED.usage_day,not_before=EXCLUDED.not_before
       WHERE x_refresh_limits.not_before<=clock_timestamp()
         AND (x_refresh_limits.usage_day<>EXCLUDED.usage_day OR x_refresh_limits.daily_runs<3)
       RETURNING subject_hash`, [subject],
    )).rows;
    return rows.length > 0 ? "allowed" : "rate_limited";
  }, liveLimits(settings));
}

interface LoginDependencies {
  readonly environment?: RuntimeEnvironment;
  readonly service?: () => ReturnType<typeof getLiveService>;
  readonly fetch?: typeof globalThis.fetch;
}
async function smallJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("oauth_response_failed");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const value = await reader.read();
      if (value.done) break;
      bytes += value.value.byteLength;
      if (bytes > 65536) throw new Error("oauth_response_too_large");
      chunks.push(value.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally { await reader.cancel(); reader.releaseLock(); }
}
export function createXLoginHandlers(dependencies: LoginDependencies = {}) {
  const env = () => dependencies.environment ?? process.env;
  const service = () => (dependencies.service ?? (() => getLiveService(env())))();
  async function begin(request: Request) {
    try {
      const environment = env();
      const origin = publicOrigin(environment);
      if (request.method !== "GET" || request.headers.get("sec-fetch-site") === "cross-site" ||
          (request.headers.has("origin") && request.headers.get("origin") !== origin)) return json({ error: "unauthorized" }, 403);
      const { pool, settings } = service();
      if (!loginConfigured(environment, settings)) return json({ error: "login_unavailable" }, 503);
      const state = randomBytes(32).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      await inTransaction(pool, async client => {
        const identity = await databaseIdentity(client);
        assertLiveRead(settings, environment, identity);
        const permission = evaluateActivityGate("x_http", {
          ...liveContext(settings, environment, identity),
          http: { taskId: settings.login!.taskId, kind: "probe", endpoint: "/2/oauth2/token", requestType: "POST", fields: ["access_token"] },
        }, settings.evidence);
        if (!permission.allowed) throw new Error("login_unavailable");
        await client.query("SELECT pg_advisory_xact_lock(192837,2)");
        await client.query("DELETE FROM x_oauth_states WHERE expires_at<=clock_timestamp()");
        await client.query("DELETE FROM x_login_sessions WHERE expires_at<=clock_timestamp()");
        const count = (await client.query<{ n: number }>("SELECT count(*)::int AS n FROM x_oauth_states")).rows[0].n;
        if (count >= 100) throw new Error("login_rate_limited");
        await client.query("INSERT INTO x_oauth_states(state_hash,verifier,expires_at) VALUES($1,$2,clock_timestamp()+interval '10 minutes')",
          [digest(state), verifier]);
      }, liveLimits(settings));
      const url = new URL("https://x.com/i/oauth2/authorize");
      url.search = new URLSearchParams({
        response_type: "code", client_id: environment.X_OAUTH_CLIENT_ID!,
        redirect_uri: `${origin}/api/auth/x/callback`, scope: "tweet.read users.read", state,
        code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      }).toString();
      return redirect(url.href, new Headers({ "Set-Cookie": cookieHeader(stateCookie, state, 600) }));
    } catch { return json({ error: "login_unavailable" }, 503); }
  }
  async function callback(request: Request) {
    const environment = env();
    let origin: string;
    try { origin = publicOrigin(environment); } catch { return json({ error: "login_unavailable" }, 503); }
    const headers = new Headers({ "Set-Cookie": cookieHeader(stateCookie, "", 0) });
    try {
      const query = new URL(request.url).searchParams;
      const state = cookie(request, stateCookie);
      const code = query.get("code");
      if (request.method !== "GET" || query.getAll("state").length !== 1 || query.getAll("code").length !== 1 ||
          !state || query.get("state") !== state || !code || code.length > 2048) throw new Error("invalid_callback");
      const { pool, settings } = service();
      if (!loginConfigured(environment, settings)) throw new Error("login_unavailable");
      const verifier = await inTransaction(pool, async client => {
        assertLiveRead(settings, environment, await databaseIdentity(client));
        return (await client.query<{ verifier: string }>(
          "DELETE FROM x_oauth_states WHERE state_hash=$1 AND expires_at>clock_timestamp() RETURNING verifier", [digest(state)],
        )).rows[0]?.verifier;
      }, liveLimits(settings));
      if (!verifier) throw new Error("expired_callback");
      const authorize = async (endpoint: string, requestType: string, units: number) => inTransaction(pool, async client => {
        if (request.signal.aborted) throw new Error("request_cancelled");
        const identity = await databaseIdentity(client);
        const fields = endpoint === "/2/users/me" ? ["id"] : ["access_token"];
        const operation: HttpOperation = {
          taskId: settings.login!.taskId, kind: "probe", endpoint, requestType, fields,
        };
        if (!settings.login!.endpoints.includes(endpoint) || !settings.login!.requestTypes.includes(requestType) ||
            !fields.every(field => settings.login!.fields.includes(field))) throw new Error("login_unavailable");
        const decision = await reserveAuthorizedHttpAttempt("x_http", {
          ...liveContext(settings, environment, identity), http: operation,
        }, settings.evidence, {
          async reserve(key, maximum) {
            const row = (await client.query<{ attempts: string }>(
              `INSERT INTO http_authorization_ledger(scope_key,attempts) VALUES($1,1)
               ON CONFLICT(scope_key) DO UPDATE SET attempts=http_authorization_ledger.attempts+1
               WHERE http_authorization_ledger.attempts<$2 RETURNING attempts::text`,
              [key, Math.min(maximum, settings.login!.maxRequests)],
            )).rows[0];
            return row ? Number(row.attempts) : null;
          },
        });
        if (!decision.allowed) throw new Error("login_unavailable");
        if (units) await reserveReadCredits(client, settings.credits, units);
      }, liveLimits(settings));
      const call = dependencies.fetch ?? globalThis.fetch;
      await authorize("/2/oauth2/token", "POST", 0);
      const tokenResponse = await call("https://api.x.com/2/oauth2/token", {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
        headers: { "content-type": "application/x-www-form-urlencoded",
          authorization: `Basic ${Buffer.from(`${environment.X_OAUTH_CLIENT_ID}:${environment.X_OAUTH_CLIENT_SECRET}`).toString("base64")}` },
        body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier,
          redirect_uri: `${origin}/api/auth/x/callback`, client_id: environment.X_OAUTH_CLIENT_ID! }),
      });
      const token = await smallJson(tokenResponse);
      if (!token || typeof token !== "object" || !("access_token" in token) || typeof token.access_token !== "string" ||
          !token.access_token || token.access_token.length > 8192 || /[\s\r\n]/.test(token.access_token) ||
          !("token_type" in token) || typeof token.token_type !== "string" || token.token_type.toLowerCase() !== "bearer") throw new Error("invalid_oauth_response");
      await authorize("/2/users/me", "GET", 1);
      const userResponse = await call("https://api.x.com/2/users/me?user.fields=id", {
        redirect: "error", cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
        headers: { authorization: `Bearer ${token.access_token}` },
      });
      const user = await smallJson(userResponse);
      if (!user || typeof user !== "object" || !("data" in user) || !user.data || typeof user.data !== "object" ||
          !("id" in user.data) || typeof user.data.id !== "string" || canonicalId(user.data.id) === null) throw new Error("invalid_oauth_identity");
      const subject = createHmac("sha256", environment.SATYA_PULSE_AUTH_SECRET!).update(user.data.id).digest("hex");
      const session = randomBytes(32).toString("base64url");
      await inTransaction(pool, client => client.query(
        "INSERT INTO x_login_sessions(token_hash,subject_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '24 hours')",
        [digest(session), subject],
      ), liveLimits(settings));
      headers.append("Set-Cookie", cookieHeader(sessionCookie, session, 86400));
      return redirect(`${origin}/`, headers);
    } catch {
      // Codes, provider responses, profile data and access tokens never enter logs or redirects.
      console.error(JSON.stringify({ code: "x_login_failed" }));
      return redirect(`${origin}/?login=failed`, headers);
    }
  }
  async function session(request: Request) {
    if (env().SATYA_PULSE_DEPLOYMENT !== "remote" || env().SATYA_PULSE_MODE !== "live") return json({ enabled: false, signedIn: false });
    try {
      const { pool, settings } = service();
      if (!loginConfigured(env(), settings)) return json({ enabled: false, signedIn: false });
      return json({ enabled: true, signedIn: !!await sessionSubject(request, pool, settings) });
    } catch { return json({ error: "login_unavailable", enabled: false, signedIn: false }, 503); }
  }
  async function logout(request: Request) {
    try {
      if (request.method !== "POST" || request.headers.get("origin") !== publicOrigin(env())) return json({ error: "unauthorized" }, 403);
      const { pool, settings } = service();
      const token = cookie(request, sessionCookie);
      if (token) await inTransaction(pool, client => client.query("DELETE FROM x_login_sessions WHERE token_hash=$1", [digest(token)]), liveLimits(settings));
      return new Response(null, { status: 204, headers: { "Set-Cookie": cookieHeader(sessionCookie, "", 0), "Cache-Control": "no-store" } });
    } catch { return json({ error: "logout_failed" }, 503); }
  }
  return { begin, callback, session, logout };
}
export const xLogin = createXLoginHandlers();
