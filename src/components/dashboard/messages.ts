import {
  OPINION_TAG_DEFINITIONS,
  PRODUCT_DEFINITIONS,
  THEME_DEFINITIONS,
  type ThemeKey,
} from "@/lib/analyze/analyzer";

export type Language = "zh" | "en";

export const LANGUAGE_STORAGE_KEY = "satya-pulse-lang";

const zhDictionary: Readonly<Record<string, string>> = {
  "Overview": "总览看板",
  "Feed": "推文流",
  "Data & Sync": "数据与同步",
  "Workspace": "观测空间",
  "Observing": "追踪目标",
  "Public Observatory": "公开对话观测",
  "Tracking @satyanadella conversations": "持续追踪 @satyanadella 相关讨论",
  "Satya Pulse · @satyanadella": "Satya Pulse · @satyanadella 公开对话观测",
  "Satya Pulse · Multi-Source": "Satya Pulse · X & 小红书多源舆情观测",
  "All": "全部",
  "RedNote": "小红书",
  "Microsoft": "微软生态",
  "Loading data…": "正在加载数据…",
  "No data available": "暂无数据",
  "No synced conversation data is available yet.": "当前尚无已同步的推文数据，请稍后再试。",
  "No Xiaohongshu notes synced yet": "暂未同步小红书话题笔记",
  "Connect your local RedNote collection tool to search Microsoft, Copilot, Teams, Outlook, and Windows notes and comments.": "完成本地小红书登录后，即可同步 Microsoft、Copilot、Teams、Outlook、Windows 等关键词的笔记与评论区并自动剖析舆论倾向。",
  "Unable to load data": "数据加载失败",
  "Conversation data could not be loaded. Please try again later.": "无法加载对话数据，请稍后再试。",
  "Satya's Posts": "Satya 本人发帖",
  "Topic Notes": "话题笔记",
  "Note Comments": "评论区反馈",
  "Community Feedback": "社区互动反馈",
  "Sentiment Balance": "社区正面率",
  "Opinion Balance": "舆论正面率",
  "Total Posts": "收录内容总数",
  "Note vs Comment": "主帖 vs 评论温差",
  "Authored timeline posts": "本人原创与主动发帖",
  "Mentions, replies & quotes": "提及、回复与引用讨论",
  "Among scored positive/negative posts": "在有明显倾向的评论中正面占比",
  "Daily Conversation & Sentiment": "每日互动声量与情感分布",
  "UTC daily distribution of Satya's posts and community reactions": "按 UTC 日期统计内容声量与社区正/中/负面反馈",
  "Community Sentiment": "社区情感分布",
  "Lexical & phrase heuristic score (-1 to +1)": "中英文科技与小红书语境评分（-1 至 +1）",
  "Conversation Themes": "热门科技主题",
  "Multi-label Microsoft & tech topic tagging": "非互斥主题标签 · 单条内容可命中多个领域",
  "Microsoft Product Sentiment": "微软产品线舆论倾向剖析",
  "Cross-product public opinion across Copilot, Teams, Outlook, Windows & M365": "拆解 Copilot、Teams、Outlook、Windows、M365 等产品的正负占比与口碑均分",
  "Opinion Signals": "高频好评与核心槽点",
  "Key praise drivers and pain points extracted from posts & comments": "从笔记与评论区提炼的用户赞点与痛点标签",
  "Praise Drivers": "好评驱动",
  "Pain Points": "核心槽点",
  "No opinion tags detected yet.": "当前筛选范围内暂未命中显著的赞点或槽点标签。",
  "Top Engaged Satya Posts": "高互动本人推文",
  "Most liked & reposted posts by @satyanadella": "@satyanadella 近期点赞与转发最高的推文",
  "Top Microsoft Topic Notes": "高热微软话题笔记",
  "Most liked & bookmarked Xiaohongshu notes": "点赞与收藏最高的微软生态小红书笔记",
  "Notable Community Reactions": "高热社区评论与引用",
  "Notable Comment Feedback": "高赞评论区真实反馈",
  "Most engaged mentions, replies, and quotes": "互动量最高的外部回复、引用与提及",
  "Top engaged comments under Microsoft notes": "微软相关笔记下互动最高的评论区观点",
  "Positive": "正面",
  "Neutral": "中性",
  "Negative": "负面",
  "Uncertain": "混合/待定",
  "All Posts": "全部内容",
  "All Feedback": "全部外部反馈",
  "RedNote Notes": "小红书笔记",
  "RedNote Comments": "小红书评论",
  "Mentions": "提及 (@)",
  "Replies": "回复",
  "Quotes": "引用转发",
  "Source": "数据来源",
  "Role": "角色类型",
  "Product": "产品线",
  "Sentiment": "情感倾向",
  "Theme": "讨论主题",
  "Opinion Tag": "观点标签",
  "All Products": "全部产品",
  "All Sentiments": "全部情感",
  "All Themes": "全部主题",
  "All Tags": "全部观点",
  "Sort By": "排序方式",
  "Newest First": "最新发布",
  "Top Engagement": "最高互动",
  "From (UTC)": "起始日期",
  "Through (UTC)": "截止日期",
  "Search": "搜索关键词",
  "Search tweet text, @handle, or author…": "搜索标题、正文、观点摘要或作者…",
  "Reset": "重置",
  "View Thread": "查看会话",
  "Open on X": "原帖",
  "Open on RedNote": "小红书原帖",
  "Authored": "本人发帖",
  "Repost": "转发",
  "Note": "笔记",
  "Comment": "评论",
  "Mention": "提及",
  "Reply": "回复",
  "Quote": "引用",
  "Likes": "点赞",
  "Saves": "收藏",
  "Shares": "分享",
  "Reposts": "转发",
  "Views": "浏览",
  "Previous": "上一页",
  "Next": "下一页",
  "Back to Feed": "返回列表",
  "Conversation Thread": "推文详情与会话脉络",
  "Ancestor Context": "上层父帖脉络",
  "Collected Replies": "已收录回复与评论",
  "Collected Quotes": "已收录引用转发",
  "No replies collected for this post yet.": "暂未收录该内容下的回复或评论。",
  "No quote posts collected for this post yet.": "暂未收录该推文的引用转发。",
  "No posts match the current filters.": "当前筛选条件下没有匹配的内容。",
  "Last synced": "最近同步",
  "Followers": "关注者",
  "Data Coverage & Sync History": "数据覆盖与同步记录",
  "Overview of archived posts, collection streams, and recent sync runs.": "查看已收录内容规模、各数据流覆盖状态及近期同步历史。",
  "Participants": "参与用户",
  "Collection Streams": "采集数据流",
  "Recent Sync History": "近期同步记录",
  "Stream": "数据流",
  "Latest Checkpoint": "最新位置",
  "Tracked Count": "已记录数",
  "Status": "状态",
  "Last Updated": "更新时间",
  "Mode": "模式",
  "Posts Updated": "更新内容",
  "Users Updated": "更新用户",
  "Completed At": "完成时间",
  "Date Span (UTC)": "时间跨度 (UTC)",
  "Explore full feed": "查看全部内容流",
  "Average score": "平均情感分",
  "AI Summary": "观点提炼",
  "Note & Comment Sentiment Summary": "本帖与评论区情绪倾向总结",
  "posts": "条",
  "notes": "篇笔记",
  "comments": "条评论",
  "users": "位用户",
};

export function translate(lang: Language, key: string): string {
  if (lang === "zh") {
    return zhDictionary[key] ?? key;
  }
  return key;
}

export function themeLabel(lang: Language, theme: ThemeKey | string): string {
  if (theme === "general") {
    return lang === "zh" ? "综合动态" : "General";
  }
  const found = THEME_DEFINITIONS.find((d) => d.key === theme);
  if (!found) return theme;
  return lang === "zh" ? found.labelZh : found.labelEn;
}

export function productLabel(lang: Language, product: string): string {
  const found = PRODUCT_DEFINITIONS.find((d) => d.key === product);
  if (!found) return product;
  return lang === "zh" ? found.labelZh : found.labelEn;
}

export function opinionTagLabel(lang: Language, tag: string): string {
  const found = OPINION_TAG_DEFINITIONS.find((d) => d.key === tag);
  if (!found) return tag;
  return lang === "zh" ? found.labelZh : found.labelEn;
}

export function sentimentLabel(lang: Language, sentiment: string): string {
  switch (sentiment) {
    case "positive":
      return translate(lang, "Positive");
    case "neutral":
      return translate(lang, "Neutral");
    case "negative":
      return translate(lang, "Negative");
    default:
      return translate(lang, "Uncertain");
  }
}

export function formatCompactNumber(value: number | null | undefined, lang: Language): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat(lang === "zh" ? "zh-CN" : "en-US", {
    notation: value >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
