import { THEME_DEFINITIONS, type ThemeKey } from "@/lib/analyze/analyzer";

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
  "Loading data…": "正在加载数据…",
  "No data available": "暂无数据",
  "No synced conversation data is available yet.": "当前尚无已同步的推文数据，请稍后再试。",
  "Unable to load data": "数据加载失败",
  "Conversation data could not be loaded. Please try again later.": "无法加载对话数据，请稍后再试。",
  "Satya's Posts": "Satya 本人发帖",
  "Community Feedback": "社区互动反馈",
  "Sentiment Balance": "社区正面率",
  "Total Posts": "收录推文总数",
  "Authored timeline posts": "本人原创与主动发帖",
  "Mentions, replies & quotes": "提及、回复与引用讨论",
  "Among scored positive/negative posts": "在有明显倾向的评论中正面占比",
  "Daily Conversation & Sentiment": "每日互动声量与情感分布",
  "UTC daily distribution of Satya's posts and community reactions": "按 UTC 日期统计本人发帖与社区正/中/负面反馈",
  "Community Sentiment": "社区情感分布",
  "Lexical & phrase heuristic score (-1 to +1)": "中英文科技词典与短语启发式评分（-1 至 +1）",
  "Conversation Themes": "热门科技主题",
  "Multi-label Microsoft & tech topic tagging": "非互斥主题标签 · 单条推文可命中多个领域",
  "Top Engaged Satya Posts": "高互动本人推文",
  "Most liked & reposted posts by @satyanadella": "@satyanadella 近期点赞与转发最高的推文",
  "Notable Community Reactions": "高热社区评论与引用",
  "Most engaged mentions, replies, and quotes": "互动量最高的外部回复、引用与提及",
  "Positive": "正面",
  "Neutral": "中性",
  "Negative": "负面",
  "Uncertain": "混合/待定",
  "All Posts": "全部推文",
  "All Feedback": "全部外部反馈",
  "Mentions": "提及 (@)",
  "Replies": "回复",
  "Quotes": "引用转发",
  "Role": "角色类型",
  "Sentiment": "情感倾向",
  "Theme": "讨论主题",
  "All Sentiments": "全部情感",
  "All Themes": "全部主题",
  "Sort By": "排序方式",
  "Newest First": "最新发布",
  "Top Engagement": "最高互动",
  "From (UTC)": "起始日期",
  "Through (UTC)": "截止日期",
  "Search": "搜索关键词",
  "Search tweet text, @handle, or author…": "搜索推文正文、@用户名 或昵称…",
  "Reset": "重置",
  "View Thread": "查看会话",
  "Open on X": "原帖",
  "Authored": "本人发帖",
  "Repost": "转发",
  "Mention": "提及",
  "Reply": "回复",
  "Quote": "引用",
  "Likes": "点赞",
  "Reposts": "转发",
  "Views": "浏览",
  "Previous": "上一页",
  "Next": "下一页",
  "Back to Feed": "返回推文流",
  "Conversation Thread": "推文详情与会话脉络",
  "Ancestor Context": "上层父帖脉络",
  "Collected Replies": "已收录回复",
  "Collected Quotes": "已收录引用转发",
  "No replies collected for this post yet.": "暂未收录该推文下的回复。",
  "No quote posts collected for this post yet.": "暂未收录该推文的引用转发。",
  "No posts match the current filters.": "当前筛选条件下没有匹配的推文。",
  "Last synced": "最近同步",
  "Followers": "关注者",
  "Data Coverage & Sync History": "数据覆盖与同步记录",
  "Overview of archived posts, collection streams, and recent sync runs.": "查看已收录推文规模、各数据流覆盖状态及近期同步历史。",
  "Participants": "参与用户",
  "Collection Streams": "采集数据流",
  "Recent Sync History": "近期同步记录",
  "Stream": "数据流",
  "Latest Checkpoint": "最新位置",
  "Tracked Count": "已记录数",
  "Status": "状态",
  "Last Updated": "更新时间",
  "Mode": "模式",
  "Posts Updated": "更新推文",
  "Users Updated": "更新用户",
  "Completed At": "完成时间",
  "Date Span (UTC)": "时间跨度 (UTC)",
  "Explore full feed": "查看全部推文流",
  "Average score": "平均情感分",
  "posts": "条推文",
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
