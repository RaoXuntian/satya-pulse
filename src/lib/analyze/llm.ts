import {
  OPINION_TAG_DEFINITIONS,
  PRODUCT_DEFINITIONS,
  type OpinionTagKey,
  type ProductKey,
  type Sentiment,
} from "./analyzer.ts";

export interface LlmAnalyzerConfig {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly batchSize?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly log?: (message: string) => void;
}

export interface LlmOpinionInput {
  readonly id: string;
  readonly title?: string | null;
  readonly text: string;
  readonly isComment: boolean;
}

export interface LlmOpinionResult {
  readonly id: string;
  readonly sentiment: Sentiment;
  readonly score: number;
  readonly products: readonly ProductKey[];
  readonly opinionTags: readonly OpinionTagKey[];
  readonly opinionSummary: string | null;
  readonly analyzerVersion: string;
}

const VALID_SENTIMENTS = new Set<string>(["positive", "neutral", "negative", "uncertain"]);
const VALID_PRODUCTS = new Set<string>(PRODUCT_DEFINITIONS.map((p) => p.key));
const VALID_OPINION_TAGS = new Set<string>(OPINION_TAG_DEFINITIONS.map((t) => t.key));

export function resolveLlmConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): LlmAnalyzerConfig | null {
  const apiKey = (env.LLM_API_KEY ?? env.OPENAI_API_KEY ?? "").trim();
  if (!apiKey) return null;
  const baseUrl = (env.LLM_BASE_URL ?? env.OPENAI_BASE_URL ?? "https://api.openai.com/v1")
    .trim()
    .replace(/\/+$/u, "");
  const model = (env.LLM_MODEL ?? env.OPENAI_MODEL ?? "gpt-4o-mini").trim();
  return { apiKey, baseUrl, model };
}

function stripJsonFence(content: string): string {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function sanitizeResult(raw: unknown, model: string): LlmOpinionResult | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === "string" ? rec.id.trim() : "";
  if (!id) return null;

  const rawSentiment = typeof rec.sentiment === "string" ? rec.sentiment.toLowerCase() : "neutral";
  const sentiment: Sentiment = VALID_SENTIMENTS.has(rawSentiment)
    ? (rawSentiment as Sentiment)
    : "neutral";

  const rawScore = Number(rec.score);
  const score = Number.isFinite(rawScore)
    ? Math.max(-1, Math.min(1, Number(rawScore.toFixed(3))))
    : sentiment === "positive"
      ? 0.5
      : sentiment === "negative"
        ? -0.5
        : 0;

  const products = Array.isArray(rec.products)
    ? rec.products.filter((p): p is ProductKey => typeof p === "string" && VALID_PRODUCTS.has(p))
    : [];

  const opinionTags = Array.isArray(rec.opinionTags)
    ? rec.opinionTags.filter(
        (t): t is OpinionTagKey => typeof t === "string" && VALID_OPINION_TAGS.has(t),
      )
    : [];

  const opinionSummary = typeof rec.opinionSummary === "string" && rec.opinionSummary.trim()
    ? rec.opinionSummary.trim().slice(0, 140)
    : null;

  return {
    id,
    sentiment,
    score,
    products,
    opinionTags,
    opinionSummary,
    analyzerVersion: `llm:${model}`,
  };
}

export async function analyzePostsWithLlm(
  items: readonly LlmOpinionInput[],
  config: LlmAnalyzerConfig,
): Promise<Map<string, LlmOpinionResult>> {
  const results = new Map<string, LlmOpinionResult>();
  if (items.length === 0) return results;

  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  const log = config.log ?? console.log;
  const batchSize = Math.max(1, Math.min(30, config.batchSize ?? 15));
  const endpoint = `${config.baseUrl.replace(/\/+$/u, "")}/chat/completions`;

  const allowedProducts = Array.from(VALID_PRODUCTS).join(", ");
  const allowedTags = Array.from(VALID_OPINION_TAGS).join(", ");

  const systemPrompt = [
    "You are an expert Chinese/English social media opinion analyst focusing on Microsoft products on Xiaohongshu (小红书).",
    "For each item, analyze its true sentiment (accounting for sarcasm, contrast clauses, slang like 种草/真香/避雷/反人类).",
    "Return strict JSON: {\"results\":[{\"id\":\"...\",\"sentiment\":\"positive|neutral|negative|uncertain\",\"score\":-1..1,\"products\":[...],\"opinionTags\":[...],\"opinionSummary\":\"一句话提炼核心观点或痛点(<=40字)\"}]}.",
    `Allowed products: ${allowedProducts}.`,
    `Allowed opinionTags: ${allowedTags}.`,
    "Only use allowed values. Never invent IDs.",
  ].join("\n");

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            {
              role: "user",
              content: JSON.stringify({
                items: batch.map((item) => ({
                  id: item.id,
                  type: item.isComment ? "comment" : "note",
                  title: item.title ?? undefined,
                  text: item.text.slice(0, 600),
                })),
              }),
            },
          ],
        }),
      });

      if (!response.ok) {
        log(`Warning: LLM analysis batch failed with HTTP ${response.status}; falling back to offline lexicon.`);
        continue;
      }

      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const rawContent = payload.choices?.[0]?.message?.content;
      if (!rawContent) continue;

      const parsed = JSON.parse(stripJsonFence(rawContent)) as { results?: unknown[] };
      const list = Array.isArray(parsed.results) ? parsed.results : [];
      for (const entry of list) {
        const sanitized = sanitizeResult(entry, config.model);
        if (sanitized) {
          results.set(sanitized.id, sanitized);
        }
      }
    } catch (error) {
      log(
        `Warning: LLM analysis batch skipped (${error instanceof Error ? error.message : String(error)}); falling back to offline lexicon.`,
      );
    }
  }

  return results;
}
