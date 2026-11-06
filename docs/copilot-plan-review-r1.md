## 1. Summary

计划总体方向正确，明确落实了 **web dashboard、深度 B 的情绪/主题分析，以及他人 @Satya 帖子的回复和引用也纳入采集**这三项用户决策。技术栈、页面划分和官方 API 优先的原则合理，适合从空仓库启动。样例数据模式和平台 adapter 为早期演示及未来扩展提供了良好基础。但采集策略对 `conversation_id` 的使用存在实质性错误，会漏掉部分明确要求收集的回复。数据模型无法准确表达帖子同时属于多个类别、关联多个监控目标的情况。增量游标、旧帖互动回访、分页和权限降级也尚未形成可靠的闭环。情绪分析可以作为 baseline，但需要明确分析对象、可靠性限制和统计口径，避免把粗略文本分类包装成整体微软舆情。建议先修订采集与数据契约，再进入实现；目前适合做 UI 原型，但不足以直接指导可信的生产采集。

## 2. Findings

1. **Severity: High — `conversation_id` 查询不能覆盖所有 mention 帖子的回复**
   
   **Location:** “X collection strategy” — `conversation_id:{id} -is:retweet`
   
   **Issue:** 当采集到的 mention 或 Satya 自发帖本身是某条推文的回复时，其帖子 ID 不等于所在会话的 `conversation_id`。按该帖子 ID 搜索会漏掉回复；改用真实会话 ID 后，又可能收进同一会话中不属于该帖分支的内容。仅排除 retweet 也不等于只取得回复。
   
   **Suggestion:** 获取真实 `conversation_id` 和 `referenced_tweets`，按会话搜索，再按 `replied_to` 关系构建目标帖的后代分支。明确只收直接回复还是递归回复，以及 quote 帖自身的回复是否继续展开。

2. **Severity: High — 单一 `kind` 和 `watch_target_id` 与真实关系冲突**
   
   **Location:** “Data model” — `posts.watch_target_id`、`kind`、`parent_external_id`；“Extensibility seams” — `PostRelation`
   
   **Issue:** 一条帖子可以同时是 mention、reply 和 quote，也可以同时关联多个监控目标。现有全局唯一键配合单一目标外键会导致覆盖或丢失关联；单一 parent 字段也无法完整表达不同关系。计划提到 `PostRelation`，但 schema 中没有对应实体。
   
   **Suggestion:** 保留全局唯一的 `posts`，增加帖子与目标的多对多关联，以及带关系类型的帖子边表；将 authored/mention 视为相对目标的关联属性，而非互斥帖子类型。支持父帖暂未采集的情况，并明确请求所需的引用、作者、会话及 metrics 字段。

3. **Severity: High — 增量状态与分页提交规则缺失**
   
   **Location:** “X collection strategy” — “`since_id` / `start_time` cursors on the watch target”；`watch_targets` schema
   
   **Issue:** schema 只有 `last_synced_at`，没有实际游标。Authored、mentions、不同 root 的 replies/quotes 是独立数据流，不能共享一个高水位。分页中途失败、达到 cap 或进程重启后如何恢复没有定义，提前推进游标会永久跳过未处理数据。
   
   **Suggestion:** 按目标、采集流及必要的 root 保存 checkpoint，遵循各端点实际支持的分页/时间参数。定义页级幂等写入、未完成扫描的恢复机制，以及完整处理后才推进高水位的规则；对搜索延迟采用有限重叠窗口并去重。

4. **Severity: High — “recent N roots” 会漏掉旧帖的新互动**
   
   **Location:** “X collection strategy” — “For each collected root (capped, e.g. recent N per sync)”
   
   **Issue:** 若只处理本轮新增 root，旧帖后来出现的回复/引用永远不会采集；若每轮固定处理最新 N 条，较旧但仍活跃的帖子也会被饿死。“recent window + incremental” 尚未说明这个覆盖缺口。
   
   **Suggestion:** 将 root 发现与互动回访分开，维护有期限的回访集合，定义回访频率、轮转公平性、每轮预算和到期规则。手动同步也应执行回访，并在 UI 显示实际覆盖窗口及截断情况。

5. **Severity: High — API 可用性、配额和成本尚未证明可行**
   
   **Location:** “X collection strategy”；“Rate limits: small batches, backoff…”
   
   **Issue:** 仅凭 Bearer token 不能确认目标应用具备所有端点的读取权限和足够额度；对每个 root 分别分页拉取 quotes/replies 会产生明显请求放大。Recent search 无法因“graceful fallback”而补齐其窗口之外的数据，且计划的 recent/full-archive 降级方向不清楚。
   
   **Suggestion:** 实现前列出端点、认证方式、当前账号权限、搜索窗口和费用/配额矩阵。依据 root 数及分页数估算预算，设置每轮读取上限；明确 429、暂时性错误和 401/403 的不同处理方式。缺失权限或历史覆盖时应标为部分完成，而不是宣称完整采集。**本次只读材料不足以确认当前 X 产品权限和限额。**

6. **Severity: High — 同步执行生命周期和调用保护未定义**
   
   **Location:** Architecture — `/api/sync`；“Persist posts… enqueue analysis”；“Sync now”
   
   **Issue:** 同步包含大量网络请求、数据库写入和分析，但没有说明队列、执行时限、重入锁或恢复机制。长请求可能超过托管环境限制，重复点击可能并发耗费额度。“enqueue”也没有对应的持久化任务设计。Private/team publish 是否同时保护 API 路由尚未确认。
   
   **Suggestion:** 根据部署限制选择有硬预算的短同步，或持久化后台任务；定义任务状态、互斥、失败恢复和分析重试。明确同步端点使用受保护的 POST，并验证平台鉴权覆盖该路由，限制重复触发。

7. **Severity: Medium — Demo、真实采集失败和运行环境的边界模糊**
   
   **Location:** “Product defaults”；“X adapter + sync API with mock fallback”；“Secrets to bind… `X_BEARER_TOKEN` only”
   
   **Issue:** 缺少秘密时显示带标签的 sample data 是合理设计，但 “mock fallback” 没有限定是否也用于权限错误、限流或数据库故障。`DATABASE_URL` 缺失时的存储机制、是否允许真实同步，以及托管 Postgres 的注入和迁移流程也不明确。
   
   **Suggestion:** 明确区分 Demo 与 Live：Live 失败保留真实数据并报告错误，不能自动换成样例；Demo 不写入真实数据集。补充本地和部署环境变量矩阵、数据库迁移/seed 步骤，验证托管平台能力；秘密仅在服务端读取，不进入客户端包、日志或版本库。

8. **Severity: Medium — 使用官方 API 不等于完成 ToS 合规设计**
   
   **Location:** “X access: official API only”；`posts.raw`；“Post detail”
   
   **Issue:** 计划没有覆盖内容展示要求、缓存/保留规则、删除或不可用内容的处理、原始响应最小化，以及情绪分析用途是否符合适用条款。不能仅用“不 scraping”代表全部合规要求已解决。
   
   **Suggestion:** 增加上线前合规检查项，按实际适用的 X 条款确认展示、存储、分析及删除处理要求；只保存必要字段，并定义内容撤回后数据库、分析结果和页面的处理方式。

9. **Severity: Medium — 情绪 baseline 缺少质量和有效性契约**
   
   **Location:** “Sentiment + themes” — lexicon、emoji、negation；“re-run when post text changes”
   
   **Issue:** 词典法可以满足初版 baseline，但讽刺、混合语言、引用他人观点及无明显情绪的文本容易误判。未知语言或无法判断的文本若直接算 neutral，会扭曲分布。算法和词典更新后的重算机制也未定义。
   
   **Suggestion:** 将结果明确标为启发式分析，保留语言、分析版本及有效性状态；不确定内容应能从情绪统计中区分或排除。用小规模人工标注的相关语料评估典型误判，并支持分析版本改变后的重算。

10. **Severity: Medium — “微软舆情”的分析对象和聚合口径不明确**
    
    **Location:** “Goal”；“Overview — volume over time, sentiment mix, top themes”
    
    **Issue:** @Satya 的内容不必然谈论微软，正负情绪也不必然针对微软。把 Satya 自己的宣传帖、他人反馈和会话中无关内容混合统计，会产生误导。多重关系还可能导致重复计数，采集 cap 也使结果不能代表全量 X 舆情。
    
    **Suggestion:** 将 authored 内容与他人反馈分开，明确情绪描述的是“文本情绪”还是“对微软/产品的态度”。规定去重、时间桶、分母和主题热度口径；所有图表注明监控样本范围，不把有限样本称为全平台结论。

11. **Severity: Medium — Dashboard 未定义部分数据的可见表达**
    
    **Location:** “Frontend” — Feed、Post detail、Overview
    
    **Issue:** 页面和基本状态齐全，但没有说明分页、线程展开上限、缺失父帖、已删除内容和部分同步的展示。已有“sync status”不足以说明哪些来源成功、哪些被截断；API 返回的互动总数也可能远大于实际采集数。
    
    **Suggestion:** 为 Feed 和线程详情规定有界分页，展示来源级新鲜度、覆盖窗口、采集数与平台 metrics 的区别。明确区分“没有互动”“尚未采集”“权限不足”和“内容不可用”，并标出线程不完整状态。

12. **Severity: Medium — 验收计划过于笼统，无法证明核心覆盖正确**
    
    **Location:** “Implementation sequence” — “verify flows”；`verify-publish`
    
    **Issue:** 目前可能通过样例 UI 验证就进入发布，但核心风险在非顶层 mention、分页失败、旧帖新增互动和关系去重，普通 happy path 无法检验这些情况。
    
    **Suggestion:** 在计划中加入少量明确验收场景：mention 本身是回复、同帖兼具多种关系、跨页失败恢复、旧 root 新增回复/引用、重复同步幂等、权限/限流导致部分完成，以及 Demo/Live 隔离。将真实 API 可用性验证与样例演示验收分开。

## 3. Coverage checklist

| 项目 | 结论 | 说明 |
|---|---|---|
| Data ingestion：Satya posts、mentions、replies/quotes | **Partial** | 名义范围正确，但会话定位、关系建模和持续回访仍会造成漏采或误收。 |
| X API / ToS compliance | **Partial** | 明确官方 API 和不 scraping；权限、预算及内容生命周期合规尚未落实。 |
| Sentiment / theme analysis | **Partial** | 满足深度 B 的功能方向，但缺少质量评估、有效性状态和统计对象定义。 |
| Web dashboard UX | **Pass** | 明确选择 web，核心页面及过滤/钻取路径完整；仍需补齐部分数据展示。 |
| Extensibility：更多账号 / Xiaohongshu | **Partial** | Adapter 和 registry 合理，但单目标外键及互斥分类阻碍扩展；无需现在实现其他平台。 |
| Secrets & env | **Partial** | 已命名服务端凭据，但数据库注入、迁移、路由保护和 Demo/Live 边界需明确。 |
| v1 scope boundaries | **Pass** | Web、情绪分析和扩展后的采集范围明确；小红书、小程序、告警及多年回溯被合理排除。 |

## 4. Open questions

1. 回复覆盖究竟是直接回复还是全部后代？Quote 帖自己的回复/引用是否继续采集，最大展开范围是什么？
2. v1 的历史窗口、每轮 cap、旧帖回访期限和可接受的数据延迟是多少？仅手动同步是否满足使用预期？
3. 实际 X 应用拥有哪些端点权限和读取预算？权限不足时允许交付部分覆盖，还是必须阻止 Live 验收？
4. 情绪表示文本本身的情绪，还是针对微软、Satya 或具体产品的态度？哪些内容计入主面板分母？
5. 目标部署环境是否提供持久化任务执行、数据库注入及 API 鉴权？Demo 发布和真实数据上线分别以什么条件验收？

## 5. Verdict

**Needs rework。** 产品方向和 v1 边界无需推倒重来，但会话采集、关系模型和增量恢复属于核心正确性问题，不能留到实现时临时补齐。应先修订这些数据契约，并确认 API 权限、预算及覆盖降级规则，再开始编码。

