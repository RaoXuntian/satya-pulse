export const ANALYZER_VERSION = "heuristic-lexicon-4";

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
    pattern: /(?:\b(?:vs\s*code|visual\s+studio|c#|pull\s+request)\b|(?<![a-z0-9.-])\.net(?![a-z0-9.-]))|开发者|程序员|开源|写代码|编程/iu,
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

export const PRODUCT_DEFINITIONS = [
  {
    key: "copilot",
    labelEn: "Copilot",
    labelZh: "Copilot",
    pattern: /\b(?:copilot\+?|m365\s*copilot|github\s*copilot|bing\s*chat|microsoft\s*copilot)\b|副驾驶/iu,
  },
  {
    key: "teams",
    labelEn: "Teams",
    labelZh: "Teams",
    pattern: /\b(?:ms\s*teams|microsoft\s*teams|teams)\b|微软\s*teams/iu,
  },
  {
    key: "outlook",
    labelEn: "Outlook",
    labelZh: "Outlook",
    pattern: /\b(?:new\s*outlook|outlook|hotmail)\b|微软邮箱/iu,
  },
  {
    key: "windows",
    labelEn: "Windows",
    labelZh: "Windows",
    pattern: /\b(?:windows(?:\s*1[012])?|win\s*1[012]|wsl)\b|蓝屏|任务栏|资源管理器/iu,
  },
  {
    key: "m365",
    labelEn: "Office / M365",
    labelZh: "Office / M365",
    pattern: /\b(?:microsoft\s*365|office\s*365|m365|office|word|excel|ppt|powerpoint|onedrive|sharepoint|onenote|power\s*bi|powerbi)\b/iu,
  },
  {
    key: "surface",
    labelEn: "Surface",
    labelZh: "Surface",
    pattern: /\bsurface\b/iu,
  },
  {
    key: "azure",
    labelEn: "Azure",
    labelZh: "Azure",
    pattern: /\b(?:azure|foundry|cosmosdb|aks)\b/iu,
  },
  {
    key: "github",
    labelEn: "GitHub & VS Code",
    labelZh: "GitHub / VS Code",
    pattern: /(?:\b(?:github|vs\s*code|vscode|visual\s+studio|typescript|dotnet)\b|(?<![a-z0-9.-])\.net(?![a-z0-9.-]))/iu,
  },
  {
    key: "xbox",
    labelEn: "Xbox",
    labelZh: "Xbox",
    pattern: /\b(?:xbox|xgp|game\s*pass|gamepass)\b/iu,
  },
  {
    key: "microsoft",
    labelEn: "Microsoft",
    labelZh: "微软整体/职场",
    pattern: /\b(?:microsoft|msft|msra|satya)\b|微软|亚研院|纳德拉/iu,
  },
] as const;

export const OPINION_TAG_DEFINITIONS = [
  {
    key: "ai_efficiency",
    polarity: "positive",
    labelEn: "AI Efficiency",
    labelZh: "AI 提效",
    pattern: /自动纪要|一键生成|写代码快|提效|省时|生产力拉满|真香|神器|效率拉满|解放双手|\b(?:saves? (?:me |us )?(?:hours|time)|boosts? productivity|time[ -]saver|faster coding)\b/iu,
  },
  {
    key: "smooth_ux",
    polarity: "positive",
    labelEn: "Smooth & Sleek",
    labelZh: "流畅与颜值",
    pattern: /丝滑|流畅|颜值|质感|清爽|ui好看|好用|舒适|美观|\b(?:intuitive interface|easy to use|smooth experience|clean interface)\b/iu,
  },
  {
    key: "ecosystem_sync",
    polarity: "positive",
    labelEn: "Ecosystem Sync",
    labelZh: "生态协同",
    pattern: /多端协同|无缝|全家桶|办公刚需|联动|无缝衔接|生态完整|\b(?:seamless (?:sync|integration)|works across devices)\b/iu,
  },
  {
    key: "workplace_wlb",
    polarity: "positive",
    labelEn: "Culture & WLB",
    labelZh: "外企口碑/WLB",
    pattern: /神仙公司|神仙外企|\bwlb\b|不加班|福利好|养老|work[\s-]*life[\s-]*balance/iu,
  },
  {
    key: "lag_perf",
    polarity: "negative",
    labelEn: "Lag & Bloat",
    labelZh: "卡顿高占用",
    pattern: /卡顿|巨卡|太卡|卡成\s*ppt|占内存|内存占用|发热|续航崩|转圈圈?|好慢|太慢|臃肿|吃内存|\b(?:laggy|bloatware|memory hog|high cpu usage|too slow)\b/iu,
  },
  {
    key: "crash_bug",
    polarity: "negative",
    labelEn: "Crashes & Bugs",
    labelZh: "闪退与Bug",
    pattern: /闪退|崩溃|蓝屏|死机|报错|\bbugs?\b|抽风|故障|宕机|崩了|挂了|瘫痪|罢工|\b(?:outages?|crashes|crashing|blue screen|downtime)\b/iu,
  },
  {
    key: "search_ux",
    polarity: "negative",
    labelEn: "Poor UX & Search",
    labelZh: "交互与搜索难用",
    pattern: /反人类|搜不到|搜索太烂|搜索难用|找不到|难用|逻辑混乱|逆天设计|交互太差|\b(?:poor ux|clunky interface|hard to use|broken search)\b/iu,
  },
  {
    key: "sync_login",
    polarity: "negative",
    labelEn: "Sync & Login Issues",
    labelZh: "同步与登录掉线",
    pattern: /同步失败|掉线|连不上|登录不上|登陆不上|吞文件|收不到通知|延迟高|高延迟|登不上|\b(?:sync failed|sync issues|login issues|cannot log in|can't sign in)\b/iu,
  },
  {
    key: "ai_useless",
    polarity: "negative",
    labelEn: "Weak AI Quality",
    labelZh: "AI 鸡肋/幻觉",
    pattern: /鸡肋|智商税|幻觉|答非所问|胡说八道|智障|不如\s*chatgpt|不如\s*claude|\b(?:hallucinations?|hallucinates|useless ai|ai slop)\b/iu,
  },
  {
    key: "pricing_sub",
    polarity: "negative",
    labelEn: "Expensive Pricing",
    labelZh: "订阅昂贵",
    pattern: /太贵|涨价|割韭菜|续费贵?|性价比低|吃相难看|收费贵|\b(?:price hike|subscription (?:is )?too expensive|subscription price increase)\b/iu,
  },
] as const;

export type ThemeKey = (typeof THEME_DEFINITIONS)[number]["key"] | "general";
export type ProductKey = (typeof PRODUCT_DEFINITIONS)[number]["key"];
export type OpinionTagKey = (typeof OPINION_TAG_DEFINITIONS)[number]["key"];
export type Sentiment = "positive" | "neutral" | "negative" | "uncertain";
export type AnalysisValidity = "ok" | "low_confidence" | "unsupported_lang" | "empty" | "unavailable";

export interface PostAnalysis {
  readonly analyzerVersion: string;
  readonly sentiment: Sentiment;
  readonly score: number | null;
  readonly validity: AnalysisValidity;
  readonly language: string | null;
  readonly themes: readonly ThemeKey[];
  readonly products: readonly ProductKey[];
  readonly opinionTags: readonly OpinionTagKey[];
}

export interface AnalyzeOptions {
  readonly title?: string | null;
  readonly searchKeyword?: string | null;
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
  [/惊艳|遥遥领先|太棒|太强|非常好用|里程碑|革命性|赞爆|封神|yyds|天花板|生产力拉满|强烈安利|吹爆|神仙公司|神仙外企|太香了/giu, 2],
  [/优秀|伟大|好用|喜欢|强大|感谢|成功|支持|期待|真棒|点赞|牛逼|突破|精彩|给力|靠谱|领先|高效|高兴|满意|看好|丝滑|稳健|利好|真香|神器|狂喜|种草|省心|提效|清爽|流畅|良心|舒服|推荐|实用|救星|省时|颜值高/giu, 1.3],
];

const ZH_NEGATIVE: readonly [RegExp, number][] = [
  [/垃圾|灾难|彻底崩溃|太烂|恶心|流氓软件|没法用|最差|卡成\s*ppt|千万别升级|快逃|巨难用|吃相难看/giu, 2],
  [/失望|崩溃|差劲|糟糕|漏洞|宕机|卡顿|裁员|垄断|失败|难用|敷衍|故障|吐槽|落后|报错|死机|臃肿|鸡肋|割韭菜|忽悠|避雷|拔草|劝退|破防|反人类|智障|智商税|蓝屏|闪退|掉线|转圈圈|占内存|续航崩|搜不到|同步失败|吞文件|延迟高|太卡|巨卡|抽风|抓狂|无语|不好用|崩了|挂了|瘫痪|罢工|拉了坨大的|压价|垃圾邮件|陷阱/giu, 1.3],
];

const ZH_POSITIVE_EMOTICONS = /\[(?:赞R|派对R|飞吻R|哇R|色色R|大笑R)\]/gu;
const ZH_NEGATIVE_EMOTICONS = /\[(?:哭惹R|生气R|抓狂R|裂开R|叹气R|吐R|汗颜R|鄙视R|失望R|捂脸R|抠鼻R)\]/gu;
const ZH_CONTRAST_SPLIT = /(但是|然而|不过|可惜|就是太|结果却|但)/u;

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

// Market language has different meanings in product reviews. Only enable
// these terms in an explicit MSFT discussion, with normal negation handling.
const MARKET_POSITIVE = new Set([
  "bullish", "undervalued", "outperform", "outperforming", "outperformed",
  "upgraded", "overweight", "upside", "beat-estimates", "buy-rating",
]);
const MARKET_NEGATIVE = new Set([
  "bearish", "overvalued", "underperform", "underperforming", "underperformed",
  "downgraded", "underweight", "downside", "missed-estimates", "sell-rating",
]);

function isMarketDiscussion(text: string) {
  return /\$MSFT\b/iu.test(text);
}

// A company's earnings outlook and its engineering teams are not apps.
function productContext(text: string) {
  if (!isMarketDiscussion(text)) return text;
  return text
    .replace(/\b(?:outlook|teams)\b/giu, (word, offset: number) => {
      const before = text.slice(Math.max(0, offset - 24), offset);
      const after = text.slice(offset + word.length, offset + word.length + 24);
      if (/\b(?:microsoft|ms)\s*$/iu.test(before) && !/\b(?:earnings|growth|guidance)\b/iu.test(after)) return word;
      const app = word.toLowerCase() === "outlook"
        ? /\b(?:email|mail|calendar|inbox|client|app|sync|hotmail)\b|邮件|邮箱/iu
        : /\b(?:meeting|meetings|calls?|chat|app|video|slack|zoom)\b|会议|通话/iu;
      return app.test(before + " " + after) ? word : " ";
    })
    .replace(/\b(?:head office|office space|office buildings?|return to (?:the )?office|on the surface|below the surface|word of mouth)\b/giu, " ");
}

export function detectThemes(rawText: string): readonly ThemeKey[] {
  const lower = productContext(rawText).toLowerCase();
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

export function detectProducts(
  rawText: string,
  searchKeyword?: string | null,
): readonly ProductKey[] {
  const combined = searchKeyword ? `${rawText}\n${searchKeyword}` : rawText;
  if (!combined.trim()) return [];
  const context = productContext(combined);
  const matched: ProductKey[] = [];
  for (const def of PRODUCT_DEFINITIONS) {
    if (def.pattern.test(context)) {
      matched.push(def.key);
    }
  }
  return matched;
}

export function detectOpinionTags(rawText: string): readonly OpinionTagKey[] {
  if (!rawText.trim()) return [];
  const matched: OpinionTagKey[] = [];
  for (const def of OPINION_TAG_DEFINITIONS) {
    if (def.pattern.test(rawText)) {
      matched.push(def.key);
    }
  }
  return matched;
}

function scoreChineseSegment(
  segment: string,
  contrastMultiplier: number,
): { pos: number; neg: number } {
  let pos = 0;
  let neg = 0;

  // Mask "不好用" so ZH_POSITIVE's "好用" does not get negated on top of ZH_NEGATIVE's "不好用".
  const maskedForPositive = segment.replace(/不好用/gu, "___");

  for (const [pattern, weight] of ZH_POSITIVE) {
    for (const hit of maskedForPositive.matchAll(pattern)) {
      const idx = hit.index ?? 0;
      const prefix = maskedForPositive.slice(Math.max(0, idx - 3), idx);
      const isNegated = /不是很好|不太好|不怎么|不推荐|不实用|[不没未别非]/u.test(prefix);
      if (isNegated) neg += weight * 0.85 * contrastMultiplier;
      else pos += weight * contrastMultiplier;
    }
  }
  for (const [pattern, weight] of ZH_NEGATIVE) {
    for (const hit of segment.matchAll(pattern)) {
      const idx = hit.index ?? 0;
      const matchedText = hit[0];
      const prefix = segment.slice(Math.max(0, idx - 2), idx);
      // Avoid double-negating explicit negative compounds like "不好用" or "不..." phrases.
      if (matchedText.startsWith("不")) {
        neg += weight * contrastMultiplier;
      } else if (/[没未非不]/u.test(prefix)) {
        pos += weight * 0.5 * contrastMultiplier;
      } else {
        neg += weight * contrastMultiplier;
      }
    }
  }
  return { pos, neg };
}

export function analyzePostText(
  rawText: string | null | undefined,
  availability: string = "available",
  options?: AnalyzeOptions,
): PostAnalysis {
  const titleText = options?.title?.trim() ?? "";
  const bodyText = rawText?.trim() ?? "";
  const combinedRaw = titleText && bodyText
    ? `${titleText}\n${bodyText}`
    : titleText || bodyText;

  if (availability !== "available" || (rawText === null && !titleText) || (rawText === undefined && !titleText)) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "uncertain",
      score: null,
      validity: "unavailable",
      language: null,
      themes: [],
      products: options?.searchKeyword ? detectProducts("", options.searchKeyword) : [],
      opinionTags: [],
    };
  }

  if (!combinedRaw) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "uncertain",
      score: null,
      validity: "empty",
      language: null,
      themes: [],
      products: options?.searchKeyword ? detectProducts("", options.searchKeyword) : [],
      opinionTags: [],
    };
  }

  // Strip URLs and @mentions before scoring lexical sentiment so URL slugs/handles do not pollute polarity.
  const cleaned = combinedRaw
    .replace(/https?:\/\/\S+/giu, " ")
    .replace(/@[a-zA-Z0-9_]{1,15}/gu, " ")
    .replace(/\u2019/gu, "'")
    .trim();

  const themes = detectThemes(cleaned);
  const products = detectProducts(cleaned, options?.searchKeyword);
  const opinionTags = detectOpinionTags(cleaned);
  const market = isMarketDiscussion(cleaned) || options?.searchKeyword?.toUpperCase() === "$MSFT";

  if (!cleaned) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      sentiment: "neutral",
      score: 0,
      validity: "empty",
      language: null,
      themes,
      products,
      opinionTags,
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

  // Score Xiaohongshu bracket emoticons before stripping brackets/words.
  const posEmoticons = cleaned.match(ZH_POSITIVE_EMOTICONS);
  if (posEmoticons) posTotal += posEmoticons.length * 0.9;
  const negEmoticons = cleaned.match(ZH_NEGATIVE_EMOTICONS);
  if (negEmoticons) negTotal += negEmoticons.length * 0.9;

  // Keep market phrases within the existing negation and contrast logic.
  const marketText = market ? cleaned
    .replace(/(?:不|没|未)(?:看多|低估|超预期)/gu, " bearish ")
    .replace(/(?:不|没|未)(?:看空|高估)/gu, " bullish ")
    .replace(/\bbeats? (?:earnings |revenue )?(?:estimates|expectations)\b/giu, "beat-estimates")
    .replace(/\bmiss(?:ed|es)? (?:earnings |revenue )?(?:estimates|expectations)\b/giu, "missed-estimates")
    .replace(/\b(buy|sell) rating\b/giu, "$1-rating")
    .replace(/看多|低估|超预期/gu, " bullish ")
    .replace(/看空|高估|不及预期/gu, " bearish ")
    : cleaned;
  const textWithoutEmoticons = marketText
    .replace(ZH_POSITIVE_EMOTICONS, " ")
    .replace(ZH_NEGATIVE_EMOTICONS, " ");

  // Scan English tokens with negation, intensifier, and contrast-clause weighting.
  const tokenRegex = /[a-z0-9]+(?:-[a-z0-9]+)*(?:'[a-z]+)?|[.!?;,]/giu;
  let match: RegExpExecArray | null;
  let negationWindow = 0;
  let intensifier = 1;
  let contrastMultiplier = 1;

  while ((match = tokenRegex.exec(textWithoutEmoticons)) !== null) {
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

    const posWeight = POSITIVE_WEIGHTS.get(token) ?? (market && MARKET_POSITIVE.has(token) ? 1.4 : 0);
    const negWeight = NEGATIVE_WEIGHTS.get(token) ?? (market && MARKET_NEGATIVE.has(token) ? 1.4 : 0);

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

  // Scan Chinese multi-character phrases with preceding negation and contrast-clause weighting.
  if (hasChinese) {
    const parts = textWithoutEmoticons.split(ZH_CONTRAST_SPLIT);
    let zhContrast = 1;
    for (const part of parts) {
      if (!part) continue;
      if (ZH_CONTRAST_SPLIT.test(part)) {
        zhContrast = 1.35;
        continue;
      }
      const { pos, neg } = scoreChineseSegment(part, zhContrast);
      posTotal += pos;
      negTotal += neg;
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
      products,
      opinionTags,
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
      products,
      opinionTags,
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
    products,
    opinionTags,
  };
}
