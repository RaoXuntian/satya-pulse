export const ANALYZER_VERSION = "heuristic-lexicon-2";

export const THEME_DEFINITIONS = [
  {
    key: "ai/copilot",
    labelEn: "AI & Copilot",
    labelZh: "AI 与 Copilot",
    keywords: [
      "ai", "genai", "agi", "copilot", "agent", "agents", "agentic", "llm", "llms",
      "model", "models", "phi", "foundry", "inference", "reasoning", "multimodal",
      "prompt", "rag", "chatbot", "neural", "npu",
    ],
    pattern: /\b(?:gpt-\d+|o1|o3|copilot\+|ai\s+agent)\b|人工智能|大模型|智能体|生成式/iu,
  },
  {
    key: "azure/cloud",
    labelEn: "Azure & Cloud",
    labelZh: "Azure 与云计算",
    keywords: [
      "azure", "cloud", "datacenter", "datacenters", "kubernetes", "k8s", "aks",
      "cosmosdb", "fabric", "synapse", "serverless", "hyperscale", "infrastructure",
      "gpu", "gpus", "cluster", "clusters", "maia", "cobalt", "quantum",
    ],
    pattern: /云计算|云服务|云原生|数据中心|算力|量子计算/iu,
  },
  {
    key: "github/devtools",
    labelEn: "GitHub & DevTools",
    labelZh: "GitHub 与开发工具",
    keywords: [
      "github", "vscode", "typescript", "dotnet", "csharp", "compiler", "sdk",
      "api", "developer", "developers", "coding", "code", "programming", "open-source",
      "opensource", "oss", "repo", "repository", "devops", "playwright",
    ],
    pattern: /\b(?:vs\s*code|visual\s+studio|\.net|c#|pull\s+request)\b|开发者|程序员|开源|写代码|编程/iu,
  },
  {
    key: "windows/surface",
    labelEn: "Windows & Devices",
    labelZh: "Windows 与终端硬件",
    keywords: [
      "windows", "win11", "win10", "surface", "pc", "pcs", "laptop", "desktop",
      "os", "explorer", "taskbar", "directx", "wsl", "arm64", "snapdragon",
    ],
    pattern: /\b(?:windows\s*1[012]|copilot\+\s*pc)\b|操作系统|电脑|笔记本/iu,
  },
  {
    key: "m365/enterprise",
    labelEn: "M365 & Enterprise",
    labelZh: "M365 与企业办公",
    keywords: [
      "m365", "office", "teams", "excel", "word", "powerpoint", "outlook",
      "sharepoint", "onedrive", "dynamics", "powerbi", "linkedin", "enterprise",
      "productivity", "workplace", "workflow", "workflows",
    ],
    pattern: /\b(?:microsoft\s*365|power\s*bi|office\s*365)\b|企业办公|协同办公|生产力/iu,
  },
  {
    key: "security",
    labelEn: "Security & Trust",
    labelZh: "安全与合规",
    keywords: [
      "security", "secure", "cyber", "cybersecurity", "defender", "sentinel",
      "entra", "breach", "hack", "hacked", "vulnerability", "zero-trust", "zerotrust",
      "encryption", "privacy", "identity", "patch", "crowdstrike", "recall",
    ],
    pattern: /网络安全|信息安全|数据安全|隐私保护|安全漏洞|零信任/iu,
  },
  {
    key: "gaming/xbox",
    labelEn: "Xbox & Gaming",
    labelZh: "Xbox 与游戏",
    keywords: [
      "xbox", "gaming", "game", "games", "gamer", "gamers", "gamepass",
      "activision", "blizzard", "bethesda", "minecraft", "halo", "callofduty", "console",
    ],
    pattern: /\b(?:game\s+pass|call\s+of\s+duty)\b|游戏机|主机游戏|电子游戏/iu,
  },
  {
    key: "openai/partners",
    labelEn: "OpenAI & Partners",
    labelZh: "OpenAI 与生态合作",
    keywords: [
      "openai", "chatgpt", "altman", "nvidia", "jensen", "amd", "intel",
      "anthropic", "mistral", "meta", "llama", "partner", "partnership", "ecosystem",
    ],
    pattern: /\b(?:sam\s+altman|jensen\s+huang)\b|生态合作|战略合作/iu,
  },
  {
    key: "org/leadership",
    labelEn: "Leadership & Business",
    labelZh: "企业战略与财报",
    keywords: [
      "earnings", "revenue", "quarter", "fiscal", "fy25", "fy26", "fy27", "stock",
      "msft", "market", "cap", "valuation", "ceo", "leadership", "culture",
      "layoff", "layoffs", "reorg", "acquisition", "antitrust", "regulation", "invest", "investment",
    ],
    pattern: /\b(?:\$msft|q[1-4]\s+fy\d{2})\b|财报|营收|市值|股价|裁员|反垄断|监管|领导力|组织文化/iu,
  },
] as const;

export type ThemeKey = (typeof THEME_DEFINITIONS)[number]["key"] | "general";
export type Sentiment = "positive" | "neutral" | "negative" | "uncertain";
export type AnalysisValidity = "ok" | "low_confidence" | "unsupported_lang" | "empty" | "unavailable";

export interface PostAnalysis {
  readonly analyzerVersion: string;
  readonly sentiment: Sentiment;
  readonly score: number | null;
  readonly validity: AnalysisValidity;
  readonly language: string | null;
  readonly themes: readonly ThemeKey[];
}

const POSITIVE_WEIGHTS = new Map<string, number>([
  ["amazing", 2], ["awesome", 2], ["breakthrough", 2], ["brilliant", 2], ["excellent", 2],
  ["exceptional", 2], ["extraordinary", 2], ["fantastic", 2], ["game-changer", 2], ["gamechanger", 2],
  ["incredible", 2], ["love", 2], ["loved", 2], ["loving", 2], ["masterpiece", 2],
  ["outstanding", 2], ["phenomenal", 2], ["revolutionary", 2], ["stellar", 2], ["superb", 2],
  ["thrilled", 2], ["transformative", 2], ["wonderful", 2],
  ["admire", 1], ["appreciate", 1], ["beneficial", 1], ["best", 1.5], ["better", 1],
  ["celebrate", 1], ["clean", 1], ["congrats", 1.5], ["congratulations", 1.5], ["cool", 1],
  ["delighted", 1.5], ["effective", 1], ["efficient", 1], ["empower", 1], ["empowering", 1.2],
  ["excited", 1.5], ["exciting", 1.5], ["fast", 1], ["faster", 1], ["favorite", 1.5],
  ["glad", 1], ["good", 1], ["grateful", 1.5], ["great", 1.5], ["happy", 1.5],
  ["helpful", 1.5], ["huge", 1], ["impressed", 1.5], ["impressive", 1.5], ["improve", 1],
  ["improved", 1], ["improvement", 1], ["innovative", 1.2], ["innovation", 1], ["inspiring", 1.5],
  ["intuitive", 1.2], ["kudos", 1.5], ["leader", 1], ["leading", 1], ["milestone", 1.2],
  ["momentum", 1], ["neat", 1], ["nice", 1], ["optimistic", 1.2], ["pleased", 1.2],
  ["positive", 1], ["powerful", 1.2], ["praise", 1.2], ["productive", 1], ["progress", 1],
  ["promising", 1], ["proud", 1.5], ["reliable", 1.2], ["remarkable", 1.5], ["respect", 1.2],
  ["rock", 1], ["rocks", 1.5], ["seamless", 1.5], ["shipped", 1], ["smart", 1],
  ["smooth", 1.2], ["solid", 1.2], ["strong", 1], ["succeed", 1.2], ["success", 1.5],
  ["successful", 1.5], ["thank", 1], ["thanks", 1], ["useful", 1.2], ["valuable", 1.2],
  ["visionary", 1.5], ["welcome", 1], ["win", 1.5], ["winning", 1.5], ["wise", 1],
]);

const NEGATIVE_WEIGHTS = new Map<string, number>([
  ["abysmal", 2], ["atrocious", 2], ["awful", 2], ["broken", 2], ["catastrophe", 2],
  ["catastrophic", 2], ["crash", 1.8], ["crashed", 1.8], ["crashes", 1.8], ["crashing", 1.8],
  ["disaster", 2], ["disgusting", 2], ["garbage", 2], ["hate", 2], ["hated", 2],
  ["horrible", 2], ["nightmare", 2], ["outage", 1.8], ["pathetic", 2], ["ruined", 2],
  ["scam", 2], ["slop", 2], ["spyware", 2], ["sucks", 2], ["terrible", 2],
  ["trash", 2], ["unacceptable", 2], ["unusable", 2], ["useless", 2], ["worst", 2],
  ["annoyed", 1.2], ["annoying", 1.2], ["bad", 1.2], ["bloat", 1.5], ["bloated", 1.5],
  ["bloatware", 1.8], ["breach", 1.5], ["bug", 1.2], ["buggy", 1.5], ["bugs", 1.2],
  ["clumsy", 1.2], ["clunky", 1.5], ["complicated", 1], ["confusing", 1.2], ["crisis", 1.5],
  ["dead", 1.2], ["decline", 1], ["degraded", 1.5], ["delay", 1], ["delayed", 1],
  ["disappointed", 1.5], ["disappointing", 1.5], ["disappointment", 1.5], ["downgrade", 1.5],
  ["downtime", 1.5], ["dumb", 1.5], ["error", 1], ["errors", 1], ["expensive", 1],
  ["fail", 1.5], ["failed", 1.5], ["failing", 1.5], ["failure", 1.5], ["flaw", 1.2],
  ["flawed", 1.5], ["forced", 1.2], ["frustrated", 1.5], ["frustrating", 1.5], ["frustration", 1.5],
  ["glitch", 1.2], ["glitches", 1.2], ["greedy", 1.5], ["hack", 1.2], ["hacked", 1.5],
  ["hard", 0.6], ["hype", 0.8], ["ignore", 1], ["ignored", 1], ["incompetent", 1.8],
  ["insecure", 1.5], ["intrusive", 1.5], ["issue", 0.8], ["issues", 1], ["lag", 1.2],
  ["laggy", 1.5], ["layoff", 1.5], ["layoffs", 1.5], ["leak", 1.2], ["leaked", 1.2],
  ["lost", 1], ["mediocre", 1.2], ["mess", 1.5], ["messy", 1.2], ["misleading", 1.5],
  ["mistake", 1.2], ["monopoly", 1.2], ["noisy", 1], ["overhyped", 1.5], ["overpriced", 1.5],
  ["pain", 1.2], ["painful", 1.5], ["poor", 1.2], ["poorly", 1.2], ["problem", 1],
  ["problems", 1], ["regret", 1.5], ["regression", 1.5], ["ridiculous", 1.5], ["risk", 0.7],
  ["sad", 1.2], ["sadly", 1.2], ["shame", 1.5], ["slow", 1.2], ["slower", 1.2],
  ["spam", 1.5], ["spammy", 1.5], ["stupid", 1.8], ["stuck", 1], ["ugly", 1.2],
  ["unfortunate", 1], ["unfortunately", 1], ["unreliable", 1.5], ["vulnerable", 1.2],
  ["vulnerability", 1.2], ["waste", 1.5], ["weak", 1.2], ["weird", 0.8], ["worried", 1],
  ["worse", 1.5], ["wrong", 1.2],
]);

const ZH_POSITIVE: readonly [RegExp, number][] = [
  [/惊艳|遥遥领先|太棒|太强|非常好用|里程碑|革命性|赞爆/gu, 2],
  [/优秀|伟大|好用|喜欢|强大|感谢|成功|支持|期待|真棒|点赞|牛逼|突破|精彩|给力|靠谱|领先|高效|高兴|满意|看好|丝滑|稳健|利好/gu, 1.3],
];

const ZH_NEGATIVE: readonly [RegExp, number][] = [
  [/垃圾|灾难|彻底崩溃|太烂|恶心|流氓软件|没法用|最差/gu, 2],
  [/失望|崩溃|差劲|糟糕|漏洞|宕机|卡顿|裁员|垄断|失败|难用|敷衍|故障|吐槽|落后|报错|死机|臃肿|鸡肋|割韭菜|忽悠/gu, 1.3],
];

const POSITIVE_EMOJIS = new Set(["👍", "❤️", "❤", "🔥", "🚀", "🎉", "👏", "🙌", "✨", "💯", "😊", "😍", "🥳", "💪"]);
const NEGATIVE_EMOJIS = new Set(["👎", "😡", "🤬", "💩", "😢", "😭", "💔", "🤦", "🤮", "😤"]);

const NEGATIONS = new Set([
  "not", "no", "never", "neither", "nor", "none", "without", "hardly", "barely", "seldom",
  "isn't", "aren't", "wasn't", "weren't", "don't", "doesn't", "didn't", "won't",
  "wouldn't", "can't", "cannot", "couldn't", "shouldn't", "hasn't", "haven't",
]);

const INTENSIFIERS = new Map<string, number>([
  ["very", 1.35], ["really", 1.3], ["extremely", 1.5], ["super", 1.35], ["truly", 1.3],
  ["so", 1.25], ["incredibly", 1.45], ["absolutely", 1.45], ["highly", 1.3], ["deeply", 1.3],
  ["slightly", 0.6], ["somewhat", 0.65], ["kinda", 0.65],
]);

const CONTRAST_WORDS = new Set(["but", "however", "yet", "although", "though", "still"]);

export function detectThemes(rawText: string): readonly ThemeKey[] {
  const lower = rawText.toLowerCase();
  const wordTokens = new Set(
    (lower.match(/[a-z0-9+#.-]+/gu) ?? []).flatMap((token) => {
      const trimmed = token.replace(/^[.#+-]+|[.#+-]+$/gu, "");
      return trimmed ? [trimmed, ...trimmed.split(/[/-]/u).filter(Boolean)] : [];
    }),
  );

  const matched: ThemeKey[] = [];
  for (const def of THEME_DEFINITIONS) {
    const keywordHit = def.keywords.some((kw) => wordTokens.has(kw));
    const patternHit = def.pattern.test(rawText);
    if (keywordHit || patternHit) {
      matched.push(def.key);
    }
  }
  return matched.length > 0 ? matched : ["general"];
}

export function analyzePostText(
  rawText: string | null | undefined,
  availability: string = "available",
): PostAnalysis {
  if (availability !== "available" || rawText === null || rawText === undefined) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "uncertain",
      score: null,
      validity: "unavailable",
      language: null,
      themes: [],
    };
  }

  const trimmedRaw = rawText.trim();
  if (!trimmedRaw) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "uncertain",
      score: null,
      validity: "empty",
      language: null,
      themes: [],
    };
  }

  const themes = detectThemes(trimmedRaw);

  // Strip URLs and @mentions before scoring lexical sentiment so URL slugs/handles do not pollute polarity.
  const cleaned = trimmedRaw
    .replace(/https?:\/\/\S+/giu, " ")
    .replace(/@[a-zA-Z0-9_]{1,15}/gu, " ")
    .replace(/\u2019/gu, "'")
    .trim();

  if (!cleaned) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "neutral",
      score: 0,
      validity: "empty",
      language: null,
      themes,
    };
  }

  const hasEnglish = /[a-zA-Z]{2,}/u.test(cleaned);
  const hasChinese = /[\u3400-\u9fff]/u.test(cleaned);
  const hasOtherLetters = /[\p{L}]/u.test(
    cleaned.replace(/[a-zA-Z\u3400-\u9fff]/gu, ""),
  );
  const language = hasEnglish && hasChinese
    ? "en-zh"
    : hasEnglish
      ? "en"
      : hasChinese
        ? "zh"
        : null;

  let posTotal = 0;
  let negTotal = 0;

  // Scan English tokens with negation, intensifier, and contrast-clause weighting.
  const tokenRegex = /[a-z0-9]+(?:-[a-z0-9]+)*(?:'[a-z]+)?|[.!?;,]/giu;
  let match: RegExpExecArray | null;
  let negationWindow = 0;
  let intensifier = 1;
  let contrastMultiplier = 1;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    const token = match[0].toLowerCase();
    if (/^[.!?;,]$/u.test(token)) {
      negationWindow = 0;
      intensifier = 1;
      continue;
    }
    if (CONTRAST_WORDS.has(token)) {
      contrastMultiplier = 1.35;
      negationWindow = 0;
      intensifier = 1;
      continue;
    }
    if (NEGATIONS.has(token)) {
      negationWindow = 3;
      continue;
    }
    const boost = INTENSIFIERS.get(token);
    if (boost !== undefined) {
      intensifier = boost;
      continue;
    }

    const posWeight = POSITIVE_WEIGHTS.get(token) ?? 0;
    const negWeight = NEGATIVE_WEIGHTS.get(token) ?? 0;

    if (posWeight > 0 || negWeight > 0) {
      let signed = (posWeight - negWeight) * intensifier * contrastMultiplier;
      if (negationWindow > 0) {
        signed *= -0.8;
        negationWindow = 0;
      }
      if (signed > 0) posTotal += signed;
      else if (signed < 0) negTotal += Math.abs(signed);
      intensifier = 1;
    } else if (negationWindow > 0) {
      negationWindow--;
    }
  }

  // Scan Chinese multi-character phrases with preceding negation awareness.
  if (hasChinese) {
    for (const [pattern, weight] of ZH_POSITIVE) {
      for (const hit of cleaned.matchAll(pattern)) {
        const prefix = cleaned.slice(Math.max(0, (hit.index ?? 0) - 2), hit.index ?? 0);
        if (/[不没未别非]/u.test(prefix)) negTotal += weight * 0.85;
        else posTotal += weight;
      }
    }
    for (const [pattern, weight] of ZH_NEGATIVE) {
      for (const hit of cleaned.matchAll(pattern)) {
        const prefix = cleaned.slice(Math.max(0, (hit.index ?? 0) - 2), hit.index ?? 0);
        if (/[不没未非]/u.test(prefix)) posTotal += weight * 0.5;
        else negTotal += weight;
      }
    }
  }

  // Emoji polarity signals.
  for (const symbol of Array.from(cleaned)) {
    if (POSITIVE_EMOJIS.has(symbol)) posTotal += 1;
    else if (NEGATIVE_EMOJIS.has(symbol)) negTotal += 1;
  }

  // Pure non-EN/ZH script with zero emoji signals.
  if (!hasEnglish && !hasChinese && hasOtherLetters && posTotal === 0 && negTotal === 0) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "uncertain",
      score: null,
      validity: "unsupported_lang",
      language: null,
      themes,
    };
  }

  const net = posTotal - negTotal;
  const magnitude = posTotal + negTotal;
  const normalizedScore = magnitude === 0
    ? 0
    : Math.max(-1, Math.min(1, Number((net / (magnitude + 1.6)).toFixed(3))));

  // Conflicting strong positive and strong negative signals -> low_confidence / uncertain.
  if (posTotal >= 1.8 && negTotal >= 1.8 && Math.abs(normalizedScore) < 0.22) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "uncertain",
      score: normalizedScore,
      validity: "low_confidence",
      language,
      themes,
    };
  }

  const sentiment: Sentiment = normalizedScore >= 0.14
    ? "positive"
    : normalizedScore <= -0.14
      ? "negative"
      : "neutral";

  return {
    analyzerVersion: ANALYZER_VERSION,
    sentiment,
    score: normalizedScore,
    validity: "ok",
    language,
    themes,
  };
}
