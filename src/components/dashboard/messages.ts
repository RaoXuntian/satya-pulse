import { THEME_DEFINITIONS, type ThemeKey } from "@/lib/analyze/analyzer";

export type Language = "zh" | "en";

export const LANGUAGE_STORAGE_KEY = "satya-pulse-lang";

const zhDictionary: Readonly<Record<string, string>> = {
  "Overview": "总览看板",
  "Feed": "推文流",
  "Data & Sync": "数据与同步",
  "SQLite Inspector": "SQLite 数据库",
  "Workspace": "观测空间",
  "Observing": "追踪目标",
  "Public Observatory": "公开对话观测",
  "Tracking @satyanadella conversations": "持续追踪 @satyanadella 相关讨论",
  "Satya Pulse · @satyanadella": "Satya Pulse · @satyanadella 公开对话观测",
  "Refresh Data": "刷新数据",
  "Loading data…": "正在加载数据…",
  "Local SQLite · Static Web": "本地 SQLite · 纯静态网页",
  "Zero backend · Runs SQLite WASM in browser": "零后端进程 · 浏览器内 WASM 直读 SQLite",
  "Reload SQLite": "重载数据库",
  "Loading SQLite database…": "正在加载本地 SQLite 数据库…",
  "Local SQLite database not found": "尚未发现本地 SQLite 数据库文件",
  "Database load failed": "读取数据失败",
  "Retry": "重试",
  "Satya's Posts": "Satya 本人发帖",
  "Community Feedback": "社区互动反馈",
  "Sentiment Balance": "社区正面率",
  "Total Posts": "收录推文总数",
  "SQLite Snapshot": "本地库规模",
  "Authored timeline posts": "本人原创与主动发帖",
  "Mentions, replies & quotes": "提及、回复与引用讨论",
  "Among scored positive/negative posts": "在有明显倾向的评论中正面占比",
  "Users & sync checkpoints": "已收录用户与文件大小",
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
  "No replies collected in local SQLite for this post yet.": "暂未收录该推文下的回复。",
  "No quote posts collected in local SQLite for this post yet.": "暂未收录该推文的引用转发。",
  "No posts match the current filters.": "当前筛选条件下没有匹配的推文。",
  "Last synced": "最近同步",
  "Followers": "关注者",
  "SQLite Tables & Sync History": "本地 SQLite 存储状态与同步记录",
  "Inspect local database metrics, incremental cursors, sync logs, and run read-only SQL queries directly in your browser.": "在浏览器内直接查看本地 SQLite 表统计、增量游标、API 同步日志，并可实时执行只读 SQL 查询。",
  "Sync Cursors (Incremental Checkpoints)": "增量游标断点 (sync_cursors)",
  "Recent Sync Runs": "近期同步执行记录 (sync_runs)",
  "Read-Only SQL Playground": "浏览器内只读 SQL 查询台",
  "Run Query": "执行 SQL",
  "Only SELECT / WITH / PRAGMA / EXPLAIN queries are permitted in the browser inspector.": "仅允许执行 SELECT / WITH / PRAGMA / EXPLAIN 只读查询。",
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
