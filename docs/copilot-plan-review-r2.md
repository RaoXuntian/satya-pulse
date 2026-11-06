## 1. Summary

修订版明显改善：12 项旧发现中，**5 项 Addressed、7 项 Partially addressed**。真实会话定位、Demo/Live 隔离、权限验证门槛和具体验收场景已进入计划；但增量恢复、回访终止条件及分析补偿仍未闭环。

另有三个新增设计缺陷：边表唯一键与目标作用域冲突、反馈分母与关系模型不一致、预算耗尽后未分析帖子缺少补偿入口。**可以继续 Demo 原型，但当前计划还不足以直接指导可信的 Live 采集与统计实现。** 本次未验证实际 X 权限、配额或 Cursor 托管能力。

## 2. Finding-by-finding disposition (1–12)

| # / 原严重度 | 状态 | 证据：PLAN.md 章节及引文 | 残余风险 |
|---|---|---|---|
| **1 / High** | **Addressed** | “Replies (focal-branch)”明确使用“**true `conversation_id`**”，并“**Keep only descendants of the focal root**”。 | 原始会话 ID 错误已修正。搜索窗口或分页截断可能缺少中间祖先，仍须定义待解析关系及补查策略；不能把无法判定归属的回复当作已确定无关。depth 3 与 quote 展开范围尚未获用户确认。 |
| **2 / High** | **Partially addressed** | “Data model”移除单一 `kind` / `watch_target_id`，引入 `post_target_links`、`post_edges`；支持“**parent not yet collected**”。 | 多关系方向正确，但 `post_edges.watch_target_id` 与不含目标的唯一键冲突，见新增 N1。还需固定延迟解析前后的边身份，确保补齐父帖不会生成重复边。 |
| **3 / High** | **Partially addressed** | “sync_checkpoints”规定“**Advance high water only after a fully committed successful page/segment**”；“Incremental & recovery”保留 `page_token_in_progress`。 | **提交一页不等于排空增量区间。** 对从新到旧分页的流，若第一页后提升高水位，随后分页失败并从新高水位重启，会跳过较旧未处理页。须持久化本轮原始查询边界、候选高水位及恢复参数；仅在相应区间完整处理后提升已完成高水位，并定义 token 失效后的重扫。搜索延迟的 overlap 仍只是 optional。 |
| **4 / High** | **Partially addressed** | “Revisit policy”要求“**Enroll every newly discovered authored/mention root**”，按 `next_visit_at` / priority 轮转；默认“**14 days or until consecutive empty engagement passes**”。 | 连续空结果不能证明以后没有互动，提前退出仍会漏掉迟到回复。未规定 empty streak 阈值、TTL 起算点和实际回访间隔；手动同步也可能间隔超过搜索窗口。建议空结果降低回访频率，而非提前终止；覆盖承诺必须明确这些边界。 |
| **5 / High** | **Addressed** | “Pre-launch verification gates”列出端点权限、认证方式、窗口、rate/cost 和请求预算；“Rate limits & errors”区分 429、5xx、401/403。 | 已将未知能力正确改为验证门槛，而非假设可用。实际可行性仍未证明；20/30/5 等数量上限不替代费用与请求估算。Partial Live 尚不是用户已授权的发布策略。 |
| **6 / High** | **Partially addressed** | “SyncJob lifecycle & API protection”定义 POST、互斥、预算、任务状态，以及 Route Handler 鉴权验证。 | 缺少宿主强制终止后的任务恢复规则；采用唯一 `running` 行时需有租约/过期回收，避免永久 409。运行预算也必须覆盖请求超时和收尾提交。分析延期没有补偿闭环，见 N3。 |
| **7 / Medium** | **Addressed** | “Demo vs Live boundary”明确“**never swap Live view to sample data**”“**Demo never writes Live**”；无 `DATABASE_URL` 时仅 Demo。 | 原 mock fallback 歧义已消除。实现时仍须落实服务端模式判定、存储隔离及迁移流程；数据库注入是外部门槛，不能因已写入计划就视为验证通过。 |
| **8 / Medium** | **Partially addressed** | “Compliance checklist”要求核实 display/storage/deletion 条款；“**On `availability=deleted/unavailable`: hide body in UI**”。 | 已加入正确检查项，但只定义了获知不可用后的反应，未定义如何获知删除/withholding、如何清理存储及派生分析。保留 TTL 仍未确定；隐藏正文不等于完成删除义务。 |
| **9 / Medium** | **Partially addressed** | “Sentiment + themes”加入 heuristic 标识、`validity`、`uncertain`、`analyzer_version`，并排除部分无效结果。 | 缺少首轮要求的小规模人工标注质量评估，尤其是讽刺、混合语言和引用观点。还需明确 `low_confidence` 是否计入统计；若保留多个分析版本，查询必须选择唯一有效版本。版本重算不能替代 N3 的缺失分析补偿。 |
| **10 / Medium** | **Partially addressed** | “Stats口径”规定“**Dedup by post id**”、按 `posted_at` 分桶、authored 独立展示，并附样本范围说明。 | 文本情绪及主分母仍是待确认产品决定；更重要的是，反馈集使用的 `reply` / `quote` link relation 并不存在于所列 link schema，见 N2。theme heat 的计数及多主题口径也应补齐。 |
| **11 / Medium** | **Addressed** | “Frontend”增加 coverage/partial/truncation、bounded pagination、missing parent、incomplete thread，以及“**collected vs reported**”。 | 部分数据展示已形成明确要求。实现应确保状态来自对应采集流，而非仅全局 job 状态，尤其不能将未访问或权限失败显示成“零互动”。 |
| **12 / Medium** | **Addressed** | “Acceptance scenarios”给出八个具体场景，并要求“**Separate Demo UI acceptance from Live API acceptance**”。 | 已覆盖首轮主要反例。还应补充本轮暴露的恢复边界：token 失效、祖先缺失、静默 root 后续新增互动、预算耗尽后补分析，以及纯 reply/quote 的统计归属。 |

## 3. New findings (if any)

### N1. **Severity: Medium — 边表唯一键不能表达多目标作用域**

**Location:** “Data model” — `post_edges.watch_target_id`；`unique (from, to, edge_type)`。

**Issue:** 同一回复/引用边可能同时属于多个监控目标。当前唯一键只允许保存一次，却又把唯一的 `watch_target_id` 放在该行上；第二个目标会发生冲突或丢失关联。单目标 v1 暂不触发，但不满足已声明的多目标扩展契约。

**Suggestion:** 若边按目标存储，将 `watch_target_id` 纳入唯一键；若边全局共享，则将目标作用域另行关联。明确采用其中一种模型，并验证同一边关联两个目标时均可查询。

### N2. **Severity: High — 反馈分母引用了 schema 未定义的 link relation**

**Location:** “Product defaults” — “links where relation ∈ {mention, reply, quote}”；“Data model” — `post_target_links.relations` 仅列出 `authored`、`mention`。

**Issue:** 纯回复或纯引用不一定在正文中 @Satya。按默认分母直接过滤 link flags，会漏掉这部分核心反馈；按边查询虽然可行，但计划未将其写成统一、目标隔离的计算契约。“link to target as engagement”也没有明确对应字段。

**Suggestion:** 定义唯一的反馈集：针对当前目标，将 mention links 与目标作用域内的 reply/quote edges 对应帖子合并，排除目标作者并按 post ID 去重。Feed relation filters 和 Overview 复用该定义。验收至少包含不带显式 mention 的纯 reply、纯 quote，以及 mention+quote 的重复归属。

### N3. **Severity: High — 分析预算耗尽后，未分析帖子可能永久遗漏**

**Location:** “SyncJob lifecycle & API protection” — “**run inline after upsert for changed text**”；预算耗尽后“**leave posts with `analyses` missing**”。

**Issue:** 首次采集已保存帖子但未分析；下次同步正文未变化，便不再满足“changed text”条件。计划没有定义扫描缺失分析的入口，因此重跑同步不保证补齐。`analyzer_version` 变化才触发重算，也不能解决同版本的遗漏。

**Suggestion:** 在现有同步或显式重算路径中，按持久化数据选择缺失/过期分析并继续处理，不依赖正文再次变化；无需因此引入后台 worker。增加“预算耗尽→再次同步且正文不变→最终补齐分析”的验收场景。

## 4. Coverage checklist

| 项目 | 结论 | 说明 |
|---|---|---|
| Data ingestion：Satya posts、mentions、replies/quotes | **Partial** | 会话定位已修正；增量区间提交、缺失祖先处理及回访退出仍未闭环。 |
| X API / ToS compliance | **Partial** | 权限与预算验证门槛明确；实际能力、保留规则和删除处理链路尚未落实。 |
| Sentiment / theme analysis | **Partial** | 有效性、版本及样本说明明显改善；缺少质量评估、缺失分析补偿和一致的统计查询契约。 |
| Web dashboard UX | **Pass** | 核心页面、过滤钻取、模式隔离和部分数据展示要求齐全。 |
| Extensibility：更多账号 / Xiaohongshu | **Partial** | Adapter 与多对多模型方向正确；边的目标作用域唯一性仍需修正。 |
| Secrets & env | **Partial** | 服务端秘密与 Demo/Live 边界明确；数据库注入、迁移、鉴权及运行时限制待外部验证。 |
| v1 scope boundaries | **Pass** | 保留已确认的 web、深度 B 及他人 mention 的互动覆盖；排除项清晰，但覆盖上限不能自动视作用户已接受。 |

## 5. Defaults / open questions that still block coding

**不是所有待确认项都要阻止任何编码，但不能把“合理建议”当作生产行为及验收范围的授权。**

| 类别 | 判断 |
|---|---|
| **可作为开发期保守默认** | Manual Sync、20 个新 root / 30 个回访 root / 每流 5 页，可用于 Demo 和受限开发验证；它们是资源上限，不是完整性或成本保证。无需为这些数字阻止 UI、接口骨架及 fixture 工作。 |
| **对应业务契约定稿前需用户锁定** | 文本情绪还是微软/Satya/产品立场；主面板是否仅统计其他用户反馈；depth 3、quote 后续展开范围。它们影响产品含义和验收，不能由实现者默认为已确认。 |
| **Live 覆盖承诺前需锁定** | 回访 TTL 起算点、空结果退出条件、手动同步可接受延迟及窗口外漏采范围。14 天回访集合不等于 14 天可检索，也不保证长期不点击 Sync 后能补齐。 |
| **Partial Live 必须显式接受** | 当前“not blocked unless user later requires full coverage”不应作为默认授权。需明确最低必需采集流及可接受缺口；未决定时可交付 Demo，但不能自行降低已确认采集范围的 Live 验收标准。 |
| **必须外部验证，不能靠用户选择替代** | X 端点权限、认证、窗口、费用；宿主数据库、迁移、Route Handler 鉴权及请求时限。Budgeted synchronous 仅在预算能留出终止和提交余量时成立。 |
| **真实数据存储/发布前必须确定** | 适用条款、保留 TTL、删除/withholding 获取与清理流程。鉴权、秘密保护和合规门槛不能以“partial coverage”豁免。 |

此外，checkpoint 提交协议、边唯一性、反馈集查询和分析补偿属于**工程契约缺口**，不需要用户代为决策，但应在相应核心实现前修订明确。

## 6. Verdict

**Needs rework。** 修订方向正确，且已有足够清晰的 Demo/UI 实现依据；但分页恢复仍可能漏数据，关系模型与统计口径不一致，未分析数据也缺少可靠补偿。这些直接影响核心采集和深度 B 分析的可信度，不能仅靠 partial 标签化解。

先补齐上述工程契约，并锁定影响产品语义和 Live 验收的默认值；实际 X 与宿主能力则按明确门槛验证，无须为继续 Demo 原型假装它们已经通过。

