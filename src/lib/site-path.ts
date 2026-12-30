/** Normalized site base path (no trailing slash), empty for local root hosting. */
export function siteBasePath(): string {
  const configured = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  if (!configured) {
    return "";
  }
  return configured.replace(/\/$/, "");
}

/** Prefix an absolute app path (`/data/...`, `/wasm/...`) with the configured base path. */
export function siteAssetPath(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const base = siteBasePath();
  return base ? `${base}${normalized}` : normalized;
}