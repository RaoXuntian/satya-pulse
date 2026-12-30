import { TARGET_USERNAME } from "../sqlite/schema.ts";

// Only extract identifiers. Never follow URLs from search results, embeds, or files.
const STATUS_URL = /https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/([a-z0-9_]{1,15}|i\/web)\/status(?:es)?\/([1-9]\d{14,18})(?![\w-])/gi;

export function isPostId(value: string): boolean {
  return /^[1-9]\d{14,18}$/.test(value) && BigInt(value) <= 0x7fffffffffffffffn;
}

export function extractPostIds(text: string, targetOnly = false): string[] {
  const ids = new Set<string>();
  for (const [, handle, id] of text.matchAll(STATUS_URL)) {
    if (targetOnly && handle.toLowerCase() !== TARGET_USERNAME) continue;
    if (isPostId(id)) ids.add(id);
  }
  return [...ids];
}

export function parsePostUrl(value: string) {
  const match = value.matchAll(STATUS_URL).next().value;
  if (match?.index === 0 && isPostId(match[2]) && /^(?:[/?#]\S*)?$/.test(value.slice(match[0].length))) {
    return { username: match[1], id: match[2] };
  }
}

export function parsePostId(value: string): string {
  if (isPostId(value)) return value;
  const post = parsePostUrl(value);
  if (post) return post.id;
  throw new Error("Expected an X/Twitter status URL or a modern numeric post ID.");
}
