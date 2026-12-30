import { TARGET_USERNAME, type SqlExecutor } from "../sqlite/schema.ts";
import { postTimeMs, publicJson } from "./free-posts.ts";
import { extractPostIds, isPostId } from "./post-links.ts";

export type FreeSource = "github" | "hn" | "github-related" | "manual" | "context" | "reply-mention";

// Follow only direct references already recorded on Satya's posts. Never infer them from text.
export function storedReferences(db: SqlExecutor): string[] {
  const rows = db.queryAll<{ id: string }>(`
    SELECT reply_to_id AS id FROM posts WHERE is_target_authored = 1 AND reply_to_id IS NOT NULL
    UNION
    SELECT quoted_id AS id FROM posts WHERE is_target_authored = 1 AND quoted_id IS NOT NULL
  `);
  return rows.map((row) => row.id).filter(isPostId);
}

export function mentionsSatya(text: string): boolean {
  return /@satyanadella\b|\bsatya\s+nadella\b|纳德拉|納德拉/iu.test(text);
}

// Many issues are daily digests. Ignore ambiguous paragraphs with multiple linked posts.
function relatedPostIds(bodies: string[]): string[] {
  return bodies.flatMap((body) => body.split(/\n\s*\n/).flatMap((paragraph) => {
    if (!mentionsSatya(paragraph)) return [];
    const ids = extractPostIds(paragraph);
    return ids.length === 1 ? ids : [];
  }));
}

// Search public references only. Titles, summaries and authors on these sites are not X metadata.
async function githubBodies(query: string, fetchImpl: typeof fetch): Promise<string[]> {
  const url = new URL("https://api.github.com/search/issues");
  url.search = new URLSearchParams({
    q: `${query} in:body`,
    sort: "created", order: "desc", per_page: "100",
  }).toString();
  const data = await publicJson(url, fetchImpl) as { items?: { body?: string | null }[] };
  if (!Array.isArray(data?.items)) throw new Error("Invalid GitHub search response");
  return data.items.map((item) => typeof item.body === "string" ? item.body : "");
}

async function hackerNewsLinks(fetchImpl: typeof fetch): Promise<string[]> {
  const url = new URL("https://hn.algolia.com/api/v1/search_by_date");
  url.search = new URLSearchParams({
    query: TARGET_USERNAME, restrictSearchableAttributes: "url", tags: "story", hitsPerPage: "100",
  }).toString();
  const data = await publicJson(url, fetchImpl) as { hits?: { url?: string | null }[] };
  if (!Array.isArray(data?.hits)) throw new Error("Invalid Hacker News search response");
  return data.hits.map((hit) => hit.url ?? "");
}

export async function discoverSatyaPosts(days: number, fetchImpl: typeof fetch) {
  const sources = ["github", "hn", "github-related"] as const;
  const results = await Promise.allSettled([
    githubBodies(`"x.com/${TARGET_USERNAME}/status"`, fetchImpl),
    hackerNewsLinks(fetchImpl),
    githubBodies('"Satya Nadella" "x.com"', fetchImpl),
  ]);
  const warnings: string[] = [];
  const ids = new Map<string, FreeSource>();
  const now = Date.now();
  for (const [index, result] of results.entries()) {
    const source = sources[index];
    if (result.status === "rejected") {
      warnings.push(`${source}: ${result.reason instanceof Error ? result.reason.message : "search failed"}`);
      continue;
    }
    const links = source === "github-related"
      ? relatedPostIds(result.value)
      : extractPostIds(result.value.join("\n"), true);
    for (const id of links) {
      const age = now - postTimeMs(id);
      if (age >= 0 && age <= days * 86_400_000 && !ids.has(id)) ids.set(id, source);
    }
  }
  return { ids, warnings, searches: sources.length };
}
