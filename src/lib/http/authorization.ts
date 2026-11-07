import "server-only";

/** NextURL normalizes 127.0.0.1 to localhost; retain the native URL for exact-origin checks. */
export function authorizationRequest(request: Request): Request {
  const nativeUrl: string = Object.getOwnPropertyDescriptor(Request.prototype, "url")!.get!.call(request);
  const native = new URL(nativeUrl);
  const normalized = new URL(request.url);
  if (native.hostname === "127.0.0.1" && normalized.hostname === "localhost" &&
      native.protocol === normalized.protocol && native.port === normalized.port &&
      request.headers.get("host") === native.host) {
    return new Request(nativeUrl, { method: request.method, headers: request.headers });
  }
  return request;
}
