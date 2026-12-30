import { parseFragment, type DefaultTreeAdapterTypes as Html } from "parse5";
import { parsePostUrl } from "./post-links.ts";

// Use the timestamp bits of modern X Snowflakes, never the publication date of the referring page.
export function postTimeMs(id: string): number {
  return Number(BigInt(id) >> 22n) + 1288834974657;
}

function textContent(node: Html.ChildNode): string {
  if ("value" in node) return node.value;
  if (!("tagName" in node) || ["script", "style", "template"].includes(node.tagName)) return "";
  if (node.tagName === "br") return "\n";
  return node.childNodes.map(textContent).join("");
}

export interface PublicPost {
  id: string;
  username: string;
  name: string | null;
  text: string;
  lang: string | null;
}

export function parseOEmbedPost(id: string, data: unknown): PublicPost {
  const payload = data as Record<string, unknown> | null;
  const author = typeof payload?.author_url === "string"
    ? /^https?:\/\/(?:x|twitter)\.com\/([a-z0-9_]{1,15})\/?$/i.exec(payload.author_url)?.[1]
    : null;
  const canonical = typeof payload?.url === "string" ? payload.url : "";
  const link = parsePostUrl(canonical);
  if (!author || !link || author.toLowerCase() !== link.username.toLowerCase() || link.id !== id) {
    throw new Error("oEmbed author or post ID mismatch");
  }
  // The paragraph contains the post. The surrounding attribution and date are not post text.
  const fragment = parseFragment(typeof payload?.html === "string" ? payload.html : "");
  const quote = fragment.childNodes.find((n): n is Html.Element => n.nodeName === "blockquote");
  const paragraph = quote?.childNodes.find((n): n is Html.Element => n.nodeName === "p");
  const text = paragraph && textContent(paragraph).trim();
  if (!text) throw new Error("Missing public oEmbed post text");
  return {
    id,
    username: author,
    name: typeof payload?.author_name === "string" ? payload.author_name.trim() || null : null,
    text,
    lang: paragraph.attrs.find((attr) => attr.name === "lang")?.value ?? null,
  };
}

// Stop the batch if the service is unavailable. An individual missing post can be skipped.
export class PublicEndpointUnavailable extends Error {}

export async function publicJson(url: URL, fetchImpl: typeof fetch): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { accept: "application/json", "user-agent": "Satya-Pulse" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new PublicEndpointUnavailable(error instanceof Error && error.name === "TimeoutError" ? "Timed out" : "Request failed");
  }
  if (!response.ok) {
    const message = `HTTP ${response.status}${response.status === 429 ? " (rate limited)" : ""}`;
    if ([400, 404, 410].includes(response.status)) throw new Error(message);
    throw new PublicEndpointUnavailable(message);
  }
  try {
    return await response.json();
  } catch {
    throw new PublicEndpointUnavailable("Expected a public JSON response");
  }
}

export async function fetchPublicPost(id: string, fetchImpl: typeof fetch): Promise<PublicPost> {
  const url = new URL("https://publish.x.com/oembed");
  url.searchParams.set("url", `https://x.com/i/status/${id}`);
  url.searchParams.set("omit_script", "true");
  return parseOEmbedPost(id, await publicJson(url, fetchImpl));
}
