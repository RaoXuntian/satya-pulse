# Satya Pulse 设计 r3（工程契约）

> **历史快照，不是当前实现依据。** 用户已于 2026-11-06 接受 R5；当前计划与技术合同分别为 [Plan.md](../Plan.md) 和 [Design.md](../Design.md)。下方保留原文，其中批准状态、权威声明及取代关系均为历史记录，不能覆盖英文终稿。外部验证与执行授权仍以英文终稿的门槛为准。

> **已被 `docs/design-r4.md` 取代。** 本文件保留，作为 `636d2dc` 的审查基线，不删除。工程规则以 r4 为准。r3 disposition 里对增量、回访、任务恢复、分析补偿和质量的“设计已闭合”过强，不再沿用。

状态：**供审查，不是实现授权。** 用户尚未批准本设计。在用户明确书面确认设计通过之前，不得写产品代码、不得跑实现测试、不得做 Demo、不得部署或发布。完成原型不能当作免审例外。

本文件不再是权威文本。与 r4 冲突时以 r4 为准。逐项对照 R1/R2 的历史说明见 `docs/design-r3-disposition.md`。对 R3 审查的处理见 `docs/design-r4-disposition.md`。

审查意见是待检验的风险，不是已经测量过的事实。下面凡是写“不变量”的，是本设计自己的规则；凡是写“未验证”的，是还没有证据的外部事实，禁止把它们写成已通过。

---

## 1. 本设计决定什么，不决定什么

已在本文件闭合、不再留给实现时临场发挥的，只有工程契约：

- 增量区间怎样才算排空，分页失败和 pagination token 失效后怎样恢复
- 祖先缺失时怎样归属，以及什么时候才允许判成焦点分支之外
- 回访在空结果下不得提前退出
- 帖子边在多目标下的唯一身份，以及父帖后补时不产生第二条边
- Feed 与 Overview 共用的反馈集
- 分析预算耗尽之后，正文不变也必须能补写分析
- 任务锁的租约，以及进程被强制终止后的恢复
- 统计读哪一个分析版本，以及启发式质量的回归标准

不由本文件代替用户拍板的，是产品语义：回复深度、quote 是否继续展开、情绪指文本情绪还是立场、主分母、回访期限是否代表覆盖承诺、部分 Live 能否验收、保留期限。编号 P1–P11。

不由本文件宣称已经成立的，是外部事实：X 端点权限、配额、价格、搜索窗口、Cursor 的数据库注入、路由鉴权和请求时限、X 的展示与删除条款。编号 E1–E6。本设计阶段不发 X 请求，不读取、不收集、不记录凭据。

开发期数字（页数、租约毫秒、重叠窗口等）是可调参数 T1–T9。它们让状态机有确定的输入，**不是**覆盖承诺，也不是用户已确认的产品参数。

---

## 2. 继续有效的产品方向与 v1 边界

这些来自已确认方向，本轮不重开：

- Web dashboard，不是微信小程序。
- 监控对象先是 X 上的 `@satyanadella`。
- 采集面：他的自发帖、他人 `@` 他的帖、以及这些帖上的回复和 quote。
- 分析深度：情绪 + 轻量主题，可浏览、筛选、下钻。
- 只使用官方 X API。不抓取、不用非官方客户端。
- 可扩展缝：多个 `WatchTarget`、`PlatformAdapter`。v1 不启用第二个账号，也不做小红书采集；只保留接口边界。
- v1 不做：直播式告警、多年历史回填、多租户、持久化后台 worker、把本样本称为全平台微软舆情。

v1 只启用一个目标，并不取消多目标数据契约。N1 要求的是模型在第二个目标出现时不会丢边；所以表结构按多目标写，产品上仍只启用 `@satyanadella`。

---

## 3. 不变量一览

实现批准后，测试应直接锁定这些句子。现在只作为审查对象，不附带测试代码。

| ID | 不变量 |
|----|--------|
| C1 | 成功写入一页，只更新该开放区间的 `candidate_high_water` 和 `page_token`，不改变 `completed_through`。 |
| C2 | 只有当本区间某一页没有 `next_token`（自然排空，含空页）时，才令 `completed_through = max(旧值, candidate_high_water)` 并清除开放区间。高水位只升不降。 |
| C3 | 从新到旧翻页时，恢复查询的下界是开放区间冻结的 `lower_bound`，加上原来的 `page_token`。禁止改用 `candidate_high_water` 当新的 `since_id`。 |
| C4 | pagination token 失效时，在同一下界上整段重扫，去重，仍要排空后才提升 `completed_through`。 |
| C5 | 时间游标只在**新开**区间时把下界减去重叠；恢复开放区间时不得再次减重叠。雪花 ID 游标不做重叠。 |
| C6 | 页上限、HTTP 预算或时间预算打满而仍有下一页：区间保持开放，流状态为 `truncated`。不得标成 `complete`，不得显示成“零结果”。 |
| C7 | 401/403 不重试、不提升高水位，流状态为 `failed` / `permission_denied`。不得显示成“零互动”。 |
| C8 | 429 不在本次请求里睡眠或立刻重试；保留 token；任务为 `partial`。5xx 只立刻重试一次，同 token，计入 HTTP 预算；仍失败则保留 token。 |
| C9 | 先持久化本页帖子，再写 checkpoint。禁止先推进 token 再写帖。分析行同理：先落库再计数。 |
| A1 | 回复父指针只用 `replied_to`。搜索用根帖保存的 `conversation_id`。缺 `conversation_id` 时不拿根帖 id 顶替，该回复流为 `failed` / `missing_conversation_id`。 |
| A2 | 父链上任一跳缺失、成环、或超过安全跳数：`pending_ancestor`。不得判成焦点之外。 |
| A3 | 只有整条父链都已知、且不到达焦点时，才是 `out_of_focal`。 |
| A4 | `pending_ancestor` 不会因时间或空跑自动变成 `out_of_focal`。 |
| A5 | 处理根 A 时看到根 B 落在 A 的分支外，只能去掉 A 的 scope，不能删除 B 已有的 link 或帖子行。 |
| A6 | 纯因 `out_of_focal` 或 `different_conversation` 的候选，不新建帖子、不新建边。 |
| R1 | 回访状态只有 `active` 与 `expired`。没有“连续空结果退休”状态。空结果只加大 `next_visit_at` 间隔。 |
| R2 | 权限失败、5xx 耗尽、429、预算截断，都不是一次空访问：不增加 `empty_streak`，根保持到期。 |
| R3 | 本轮新发现但因名额没访问到的根，仍入回访集且 `next_visit_at = now`，后续任务按到期时间而不是按帖子新旧领取。 |
| R4 | 搜索窗口长度未知时，不得假设 7 天，也不得宣称缺口已被补上。 |
| E1 | `post_edges` 的身份是 `(platform, from_external_id, to_external_id, edge_type)`，列上没有 `watch_target_id`。 |
| E2 | 同一身份再次写入只补 `from_post_id` / `to_post_id`，不产生第二行。 |
| E3 | 目标作用域在 `edge_target_scopes`，唯一键含 `watch_target_id` 和 `root_external_id`。同一条边可以服务两个目标。 |
| F1 | `post_target_links.relations` 只有 `authored` 与 `mention`。回复和 quote 不是 link 标志。 |
| F2 | 确认反馈集、Feed 的 feedback/reply/quote 筛选、Overview 主分母，都调用同一个 `classify(targetId)`。 |
| F3 | 确认反馈 = 作者不是该目标，且（有 mention link，或有该目标的 `in_focal` 回复/quote scope）。按 post id 去重。 |
| F4 | 仅 `pending_ancestor`、仅 `beyond_depth`、仅自发、目标自己的自提及，都不进确认反馈。 |
| F5 | 情绪主混合的分母是：确认反馈、正文仍可用、有效分析版本匹配且 `text_hash` 匹配、`validity = ok`、情绪为 positive/neutral/negative。其余进未评分明细，不并入 neutral。 |
| N1 | 是否需要分析，只看“当前版本下没有与当前正文哈希一致的分析行”。不看正文这次同步有没有变化。 |
| N2 | 读统计时只认配置中的有效版本。旧版本行不得填上缺失的当前版本。 |
| N3 | 任务计数不是分析是否存在的依据；`analyses` 表才是。 |
| L1 | 存在未过期租约时，第二次开始任务得到 409，并带回正在运行的 job id。 |
| L2 | 租约已过期的 `running` 行在下次 `begin` 时改为 `interrupted` / `lease_expired`，然后允许新任务。不得永久 409。 |
| L3 | 失去锁的旧任务不能再写 checkpoint 或分析，也不能把后继任务标成 `succeeded`。 |
| L4 | 不使用“凡是 `running` 就必须唯一”的数据库约束来代替租约；否则无法回收被杀死的行。 |
| M1 | 显式要求 Live 但 token、`DATABASE_URL` 或 Live 开关任一缺失：结果是 `live_unavailable`，`usedSampleData = false`，不得改读 Demo 样本。 |
| M2 | Live 存储可读时，出错保留已有 Live 行并显示错误。Live 存储本身打不开时，显示错误和空结果，仍不得改读样本。 |
| M3 | Demo 同步不发起 X 网络请求。Live HTTP 在外部开关打开之前不得发送。本设计阶段不打开该开关。 |
| D1 | 只有本次拿到的 payload 表明删除、withheld 或不可用时，才把正文清掉。没有全库删除巡检。 |
| D2 | 不可用期间，旧正文不得写回。UI 不展示正文。该类帖不进入情绪混合和主题热度。 |
| U1 | 覆盖状态按流和按根记录。`not_run`、`failed`、`visit_failed`、`pending_ancestor` 都禁止渲染成“0 条回复”。 |
| U2 | `succeeded` 只表示本轮已开始的流排空且没有分析积压。它不是全量 X 或全量微软舆情的声明。 |
| Q1 | 质量回归用例是设计期标准，不是已完成的人工标注实验，也不是准确率认证。讽刺、转述观点、冲突的中英混合不得呈现为 `validity=ok` 且 `sentiment=positive`。 |

---

## 4. 概念模型

一篇帖子是全局内容行，身份是 `(platform, external_id)`。它不是某一种互斥的 `kind`，也不属于单个 `watch_target_id`。

相对某个目标的属性只有两种 link：`authored`、`mention`。可以同时存在。

回复和 quote 是帖子之间的边，再由 scope 说明“这条边为什么对某个目标、某根帖有意义”。

```mermaid
flowchart LR
  target[WatchTarget]
  post[Post]
  link[PostTargetLink]
  edge[PostEdge]
  scope[EdgeScope]
  analysis[Analysis]
  target --> link
  post --> link
  post --> edge
  edge --> scope
  target --> scope
  post --> analysis
```

一个确认过的例子：

- 会话根 `100`。Satya 的提及帖 `150` 回复了 `100`，所以 `150` 的 `conversation_id` 是 `100` 而不是 `150`。
- `151` 回复 `150`：在焦点分支内。
- `160` 也回复 `100`：同一会话的旁支，对根 `150` 而言是焦点之外。
- `181` 回复缺失的 `180`：祖先未定，不是旁支。
- 若后来查到 `180` 回复 `150`，`181` 变为焦点内。
- 若后来查到 `180` 回复 `160`，`181` 变为焦点外；`150` 自己的 mention link 保留。

另一个例子：quote 帖 `350` 引用自发帖 `200`，正文没有 `@satyanadella`。它没有 mention link，但有一条 `quoted` 边和 `in_focal` scope，因此在确认反馈里。它和“又 mention 又 quote”的帖都只占一行、只计一次。

---

## 5. 数据模型

逻辑模型如下。本设计不附带迁移文件，批准前不建库。

### 5.1 `watch_targets`

`id`，`platform`（v1 只用 `x`），`handle`（不含 `@`），`external_user_id`（可空），`display_name`，`enabled`。

第一次成功解析到的 `external_user_id` 写入后即冻结。后来的查询若得到另一个 id：该目标本轮失败，原因 `identity_conflict`，不把两套 id 的帖子并到一起，也不清掉已缓存的 id。

v1 启用 `satyanadella`。`microsoft`、`outlook`、`copilot` 只作为禁用占位，不参与同步。

### 5.2 `posts`

唯一键 `(platform, external_id)`。字段：作者 id、handle、显示名、正文、`lang`、url、`posted_at`、`conversation_id`（可空）、平台报告的 metrics（`like_count`、`repost_count`、`reply_count`、`quote_count`）、`availability`（`available | unavailable | deleted | unknown`）、`collected_at`、`updated_at`、`text_hash`。

没有 `kind`，没有 `watch_target_id`，不长期保存原始 API payload。

`text_hash` 是正文 UTF-8 的 SHA-256。metrics 永远保存平台报告值，采集条数在读取时计算，不回写进 metrics。

### 5.3 `post_target_links`

唯一键 `(post_id, watch_target_id)`。`relations` 是集合，元素只能是 `authored` 或 `mention`。`discovered_via`：`timeline | mentions | search | quote_endpoint | lookup`。

再次看到同一帖同一目标时合并 relations，不新开一行。

### 5.4 `post_edges`

唯一键 `(platform, from_external_id, to_external_id, edge_type)`。`edge_type`：`replied_to | quoted`。`from_post_id`、`to_post_id` 可空。

方向：`from` 是回复者或引用者，`to` 是被回复或被引用的外部 id。`to_external_id` 在看到引用关系时就已知，所以必填；帖子行可以尚不存在。

这张表没有 `watch_target_id`。不采纳“把目标 id 放进边行、又把目标排除在唯一键之外”的写法，因为第二个目标会覆盖或插不进去。也不采纳“每个目标复制一条边”的写法：父帖 id 后补时会分叉成两条身份。边是内容事实；目标是 scope。

### 5.5 `edge_target_scopes`

唯一键 `(edge_id, watch_target_id, root_external_id)`。`attribution`：`in_focal | pending_ancestor | beyond_depth`。

`out_of_focal`、`different_conversation`、`is_focal` 不写入 scope。

同一条边、两个目标、同一根或不同根：两行 scope，一行 edge。查询任一目标都能看到这条边。

### 5.6 `analyses`

唯一键 `(post_id, analyzer_version)`。字段：`sentiment`（`positive | neutral | negative | uncertain`）、`score`（可空）、`themes`、`lang`、`validity`（`ok | low_confidence | unsupported_lang | empty`）、`text_hash`、`updated_at`。

同一版本再次分析时替换该行，不追加平行的当前版本。旧版本行可以留下，但读取规则见第 10 节。

不变量：`validity = ok` 时，情绪只能是 positive、neutral、negative。`uncertain` 不得配 `ok`。

### 5.7 `sync_checkpoints`

唯一键 `(watch_target_id, stream_key)`。

`stream_key`：

- `authored_timeline`
- `mentions`
- `quotes:{rootExternalId}`
- `replies:{rootExternalId}`

字段：

- `cursor_kind`：`snowflake | time`
- `completed_through`：可空。已经完整处理到的排他下界。
- `open_lower_bound`、`open_candidate_high_water`、`open_page_token`、`open_pages_committed`、`open_rescan_generation`：开放区间；没有开放区间时皆空。

雪花流：timeline、mentions、quote tweets，比较用整数（BigInt），禁止字典序。`"99" < "100"` 必须成立。

时间流：回复搜索。值为 UTC ISO-8601。比较用时间顺序。边界是排他的：`created_at > lower_bound`。

### 5.8 `revisit_roots`

唯一键 `(watch_target_id, root_external_id)`。字段：`enrolled_at`、`expires_at`、`next_visit_at`、`last_visited_at`、`empty_streak`、`last_engagement_at`、`status`（`active | expired`）、`gap_warning`（可空）。

没有 `retired_empty`。

### 5.9 `sync_jobs`

`id`，`mode`（`demo | live`），`status`（`running | succeeded | partial | failed | interrupted`），`trigger`（v1 只有 `manual`），`started_at`，`finished_at`，`lock_expires_at`，预算与计数 JSON，`errors`，`coverage`。

计数只供展示。是否已分析、高水位走到哪里，以 `analyses` 和 `sync_checkpoints` 为准。

不建 `status = running` 的唯一索引。见 L4。

### 5.10 删除与孤儿行

判为焦点外时，不因为这次判定删除帖子行。若该帖已因别的根或 link 存在，只删除**这个目标、这个根**上的 scope。没有任何 link、也没有任何 scope 的帖子对所有查询不可见。v1 不级联物理删除。由此可能暂时留下正文；保留期限未定，见 P11 与 E5，不能把“先留着”说成已满足删除义务。

---

## 6. 增量区间、分页失败、token 失效

### 6.1 为什么按区间，而不是按页推进高水位

这些列表从新到旧。第 1 页拿到 `100、90` 并带下一页 token，只说明更新的 id 见过了，较旧的页还没处理。此时若把 `since_id` 改成 `100`，随后失败再从头查，`80、70` 会永久掉出窗口。

所以“提交一页”和“排空本轮查询区间”是两件事。

### 6.2 状态机

没有开放区间时，`begin` 新开一区：

- 雪花：`lower_bound = completed_through`。不加重叠。
- 时间：`lower_bound = completed_through - overlap`。`completed_through` 为空则下界为空。重叠只在这一步减一次。
- `candidate_high_water` 空，`page_token` 空，`pages_committed = 0`。
- **不**修改 `completed_through`。

已有开放区间时，`resume` 原样使用冻结的 `lower_bound` 和 `page_token`。不得重新计算重叠，不得把 candidate 当成下界。

一页成功之后：

1. 先把本页帖子 upsert 完成。
2. `candidate_high_water = max(candidate, 本页排序键)`。
3. 若有 `next_token`：保存 token，`pages_committed + 1`，`completed_through` 不动，区间仍开放。
4. 若没有 `next_token`：`completed_through = max(旧 completed_through, candidate)`，清除开放区间。空页也算排空；高水位保持原值（max 不会把它拉低）。

规范性数字例子：

| 步骤 | completed_through | lower_bound | candidate | page_token |
|------|-------------------|-------------|-----------|------------|
| 开始，旧高水位 10 | 10 | 10 | 空 | 空 |
| 第 1 页 100、90，token=T2 | 10 | 10 | 100 | T2 |
| 第 2 页失败 | 10 | 10 | 100 | T2 |
| 恢复查询 | 仍用 since_id=10 **并且** token=T2 | | | |
| token 失效后的重扫 | 10 | 10 | 100 | 空 |
| 重扫排空，最新 id 仍为 100 | 100 | 区间清除 | | |

恢复查询若误用 `since_id=100`，即为违反 C3。

时间例子：`completed_through = T`，新区间下界 `T - overlap`。中途失败后再进入，下界仍是 `T - overlap`，不是 `T - 2*overlap`。

### 6.3 token 失效

同一轮 drain 里最多整段重扫一次：

- `page_token` 置空，`lower_bound` 与 candidate 保留，`pages_committed` 归零，`rescan_generation + 1`。
- 重扫结果按 `(platform, external_id)` upsert。
- 只有重扫走到没有 `next_token`，才提升 `completed_through`。
- 同一次 drain 里重扫后又一次 token 失效：停止。区间保持开放，token 为空，原因 `pagination_token_invalid`。高水位不动。下次任务从同一下界再扫。

### 6.4 其他停止条件

| 条件 | 高水位 | 区间 | 流状态 |
|------|--------|------|--------|
| 自然排空 | 升到 candidate | 清除 | `complete` |
| 页数达到上限且仍有下一页 | 不动 | 保持开放 | `truncated` / `page_cap` |
| HTTP 或时间预算在下一页之前用尽 | 不动 | 保持上次已提交的页 | `truncated` / `budget_http` 或 `budget_time` |
| 429 | 不动 | token 保留 | `truncated` / `rate_limited` |
| 5xx，同 token 立即重试 1 次后仍失败 | 不动 | token 保留 | `truncated` / `server_error` |
| 401/403 | 不动 | 不标 complete | `failed` / `permission_denied` |

5xx 的那一次重试计入 HTTP 预算，不另睡眠。429 不在这次请求中睡眠：`Retry-After` 只记录，留给下一次人工同步。禁止为了等待把租约占满。

预算判断发生在**发出请求之前**和**开始一条新分析之前**。截止时刻是 `started_at + max_runtime - reserve`。`reserve` 只留给收尾写入（job 行、已完成页的 checkpoint），不留给新的一页。

### 6.5 端点参数尚未验证

状态机不依赖“X 已经支持 since_id”这个未证实前提。请求映射分两档，档位本身是 E1 的结果，默认 **unknown**：

- 已验证支持 `since_id` 或 `start_time`：发送冻结下界，并在有 token 时同时发送 token。
- 已验证不支持：只发送 pagination token；新区间第一页不送伪造成的 since_id。排空规则不变，仍然只有无下一页时才动 `completed_through`。
- 尚未验证：Live 不得运行（见第 12 节）。状态机仍按上面的表审查。将来的 fixture 客户端必须支持下界加 token，以便锁住 C3，但这不是现在要写的代码。

重叠窗口 T1 提议 30 分钟，只作用于时间游标。它不是索引延迟的测量值。UI 不得声称这 30 分钟覆盖了 X 的索引滞后。

雪花比较必须用整数。审查点：排序键 `99` 与 `100` 的 candidate 是 `100`。

---

## 7. 焦点分支与缺失祖先

### 7.1 采集入口

对每个被选中的根（自发或 mention）：

1. 使用根帖上保存的真实 `conversation_id` 做回复搜索。禁止在它为空时改搜根帖 id。为空则 `replies:{id}` = `failed` / `missing_conversation_id`，quote 仍可按根帖 id 进行。
2. quote 只对“本目标上具有 authored 或 mention link 的根 id”调用。不对纯回复、不对 quote 出来的新帖再调用。这是 P2 的暂定开关，不是已确认的产品决定。
3. 不跟随 quote 帖自己的回复。那些回复在 quote 自己的会话里。
4. 纯转帖（`referenced` 含 `retweeted`、且不是 quote）不入库、不成为根。

### 7.2 分类

输入：焦点根、它的 `conversation_id`、本次搜索结果、本会话已存储的帖和边、lookup 补到的帖。`maxDepth` 是参数 P1，不是常量信仰。

父指针只取 `replied_to`。沿父链向上，带环检测，安全跳数 T4 提议 30。

| 结果 | 条件 | 是否写入 |
|------|------|----------|
| `is_focal` | 就是根 | 根已作为 link 存在，不把根自己写成一条“回复自己”的反馈 |
| `in_focal` | 到达根，且跳数 ≤ maxDepth | 帖、指向直接父级的边、scope=`in_focal` |
| `beyond_depth` | 到达根，但跳数 > maxDepth | 同样写入，scope=`beyond_depth`。这是深度帽省略，不是无关 |
| `out_of_focal` | 父链完整，到达的是另一个根，或不经过焦点 | 不新建。若先前有本根的 pending scope，删除该 scope |
| `pending_ancestor` | 任一父 id 不在已知集合、成环、或超过安全跳数 | 写入帖和指向直接父外部 id 的边，scope=`pending_ancestor` |
| `different_conversation` | 候选自带的 `conversation_id` 与焦点会话不同 | 忽略，不写成焦点外 |

跳数：直接回复焦点是 1。`maxDepth = 3` 时，1、2、3 为 `in_focal`，4 为 `beyond_depth`。这个数字只是 P1 的暂定值。

每次访问都用当前已知父链重算，不把上一次的 attribution 当成事实。因此：

- lookup 或下一次存储可以把 pending 变成 `in_focal`、`beyond_depth` 或 `out_of_focal`
- 将来若 P1 的深度变大，已保存的 `beyond_depth` 帖和边可以重算进 `in_focal`，而不依赖搜索窗口还在

### 7.3 祖先 lookup

第一遍分类后，收集缺失父 id。每个根每次访问最多 T4 提议的 20 个 id，合成一次 lookup。

- 返回的帖并入已知集，整批重算，再按 7.2 写入或删 scope。
- lookup 标明 withheld/deleted 的 id：若我们已有正文，走第 11 节的墓碑规则。
- 仍然缺失的，保持 `pending_ancestor`。
- 因为上限没查的 id：保持 pending，流覆盖上记 `ancestor_lookup_capped`。不是零互动，也不是无关。

禁止用超时把 pending 收成 `out_of_focal`（A4）。若用户以后想老化，必须改规则，而不是实现时顺手加。

### 7.4 与其他根的隔离

会话搜索会返回别的根和旁支。分类结果只影响当前 `(target, root)` 的 scope。根 B 出现在根 A 的搜索里且对 A 是焦点外时，不得删除 B 的 `post_target_links`。见 A5、A6。

---

## 8. 回访

### 8.1 入集

每篇对本目标具有 `authored` 或 `mention` 的帖都是根。纯回复、纯 quote 不是根，除非它们自己也有 mention 或 authored。

`enroll`：

- 已是 `active`：不改 `enrolled_at`、`expires_at`、`empty_streak`、`next_visit_at`。重复同步不能把期限不断往后推。
- 不存在：`enrolled_at = now`，`expires_at = enrolled_at + ttl`，`next_visit_at = now`，`empty_streak = 0`，`status = active`。
- 已 `expired` 又在发现流里重新出现：新开一轮资格（新的 enrolled_at、streak 归零）。这是工程选择，受 P7 约束；它不是空结果路径。

ttl 的暂定写法是 14 天、从入集起算、不滑动。**14 天成员资格不是 14 天可检索，也不是完整性保证。** 在 P7 确认前，任何 UI 或验收都不得把 ttl 说成覆盖期。

### 8.2 一次访问之后

仅当这次 quote 流和回复流都没有失败、也没有被预算截断时，才记录一次完成的访问。

- 有新的 scope 或新帖：`empty_streak = 0`，`last_engagement_at = now`，`next_visit_at = now + baseInterval`。不延长 `expires_at`。
- 没有新东西：`empty_streak + 1`，`next_visit_at = now + min(maxInterval, baseInterval * 2^emptyStreak)`。`status` 仍为 `active`，只要 `now < expires_at`。
- `now >= expires_at`：这次若已经做完，结束后标 `expired`。过期条件只看时间，不看 streak。

访问失败（401/403、5xx 耗尽、429、预算截断、缺少 conversation_id）：不增加 streak，不把结果叫“无互动”。`next_visit_at` 保持到期，覆盖记 `visit_failed` 及原因。

暂定间隔 T2：base 12 小时，上限 48 小时。这只影响频率，不构成“多久同步一次可以接受”的产品承诺。那是 P9。

### 8.3 领取顺序与饥饿

一轮任务：

1. 本轮新入集、且尚未在本轮访问过的根，按 `posted_at` 从新到旧，最多 `maxNewRoots`（T3 提议 20）。
2. 其余到期根：`status=active` 且 `expires_at > now` 且 `next_visit_at <= now`，按 `next_visit_at`、再按 `root_external_id` 排序，去掉第 1 步已访问的，最多 `maxRevisitRoots`（T3 提议 30）。

第 1 步没排上的新根，`next_visit_at` 仍是 now，所以下一轮会在回访名额里被领走，而不是永远让位给更新的帖。这是对“只处理最近 N 个根”的替换。

### 8.4 搜索窗口

E2 未验证前，`search_window` 配置为未知，不默认 7 天。

- 回复流的覆盖始终带 `search_window_unverified`。
- 不计算“已超过 7 天所以缺口闭合/不闭合”这种依赖假窗口的结论。
- 不声称重叠或回访补上了窗口外的历史回复。
- 人工同步如果隔很久才点一次，窗口外的回复可以丢失；UI 必须能说出“未声称补齐”，而不是只显示最后同步时间。可接受的同步间隔是 P9，未定。

---

## 9. 反馈集、Feed、Overview

### 9.1 唯一分类函数

`classify(targetId)` 产出每篇相关帖的标签和桶。Feed、Overview、详情的分母都调用它。禁止各写一套 “reply/quote 关系”。

一篇帖进入该目标的工作集，当且仅当它有该目标的 link，或是该目标某条 scope 的 `from` 侧。

标签：

- `authored`：link 含 authored
- `mention`：link 含 mention
- `reply`：存在该目标的 `in_focal` 且 `replied_to` 的 scope
- `quote`：存在该目标的 `in_focal` 且 `quoted` 的 scope

作者是目标本人：`external_user_id` 已知名且相等，或 handle 大小写不敏感相等。二者任一命中即视为目标作者。

确认反馈（F3）：不是目标作者，并且（有 mention，或有 `reply` 标签，或有 `quote` 标签）。按 post id 一次。

因此：

- 纯回复（正文没有 `@handle`）靠 `in_focal` 回复边进入
- 纯 quote 靠 `in_focal` quote 边进入
- mention 加 quote 只计一次
- 目标自己的帖，即使带 mention，只在自发面板，不在反馈里
- 只有 pending 的帖：`unresolved`，不在确认反馈
- 只有 beyond_depth 的帖：`beyond_depth` 桶，不在确认反馈
- 旁支且没有本目标 link：不在工作集

P4 问的是：确认反馈是否就是总览主数字。分类公式本身不再悬空；主数字的位置在 P4 确认前必须标成暂定，不能写成用户已定的“微软舆情”。

### 9.2 情绪混合

在确认反馈中再切一刀，得到情绪分母（F5）：

计入：`availability=available`，存在有效分析（第 10 节），`validity=ok`，情绪 ∈ {positive, neutral, negative}。

不计入，并分项展示，禁止并进 neutral：

| 桶 | 条件 |
|----|------|
| `missing` | 没有有效分析 |
| `low_confidence` | 有效分析的 validity 为此值 |
| `unsupported_lang` | 同上 |
| `empty` | 同上 |
| `uncertain` | 情绪为 uncertain（按不变量应同时不是 ok） |
| `withheld` | `deleted` 或 `unavailable` |

`low_confidence` 排除出情绪混合，是 T6 / P5 的建议，不是用户定稿。在 P5 被反对之前，审查用的规则是“排除”。不得把未评分显示成中性占比。

自发帖用同一套有效性分析规则，单独一组数字，不加入反馈分母。

### 9.3 主题热度

对象：确认反馈，非 withheld，有有效分析，且 validity ∈ {`ok`, `low_confidence`}。一篇帖的每个主题 +1。一篇两个主题，热度各 +1，体积仍是 1。`unsupported_lang`、`empty`、缺失分析不贡献主题。没有任何具体主题时记 `other`。

主题热度因此大于情绪分母（含低置信）。这是故意的：关键词仍可参考，极性不可信。P5 若否定这一点，查询规则要一起改，不能只改文案。

### 9.4 体积与时间

体积按 `posted_at` 分桶，计算的是确认反馈篇数，含未评分，不含仅 pending、不含仅 beyond_depth。它不是情绪分母。自发体积另行分桶。

图注必须同时表达这两句含义：样本是当前采集参数下监控到的 `@satyanadella` 对话；不是整个 X；不是全部微软话语。暂定参数未确认时，图注还要说明深度、quote 范围和分母仍是开发期暂定。

### 9.5 Feed 筛选

| 筛选 | 结果 |
|------|------|
| `feedback` | 确认反馈，与 Overview 体积同一批 id |
| `reply` | 有 `reply` 标签。不含 pending，不含 beyond_depth |
| `quote` | 有 `quote` 标签 |
| `mention` | 有 mention link |
| `authored` | 自发面板 |
| `unresolved` | unresolved 桶 |
| 默认 `all` | 自发 ∪ 确认反馈 ∪ unresolved ∪ beyond_depth |

默认列表比分母宽，是为了让未定和超深度可见。默认列表的计数不得称作主分母。

分页上限 20。空、错误、截断是不同状态。

### 9.6 详情

线程展示该根的 `in_focal`、`beyond_depth`、`pending_ancestor`。不把 `out_of_focal` 的旁支画成这个根的回复。

父帖行不存在时显示缺失父 id，不显示编造的父正文。

并列两个数：已采集的 `in_focal` 回复数，以及平台 `metrics.reply_count`。pending 与 beyond_depth 另计，避免用采集数冒充平台数，或用两者之差暗示“其余都无关”。

`deleted` / `unavailable`：不显示正文。

---

## 10. 分析版本、预算补偿、质量标准

### 10.1 有效版本

有效版本是配置里的一个版本号。提议 `heuristic-lexicon-1`（T5）。

有效行 = `analyzer_version` 等于该版本，且 `text_hash` 等于帖子当前哈希。查询不取“最新的任意版本”。当前版本缺失时，即使旧版本是 positive，统计上也是 `missing`，不是 positive。

### 10.2 谁需要分析

`needsAnalysis`：`availability=available`，且不存在有效行。

正文相对上轮没有变化、但当前版本没有行：仍然需要。版本升级造成的全体重算是另一条合法入口，它不代替“同版本补洞”。

不分析 `deleted` / `unavailable`。

### 10.3 补偿顺序与持久化

每轮同步在采集之后、结束之前，用同一条 `needsAnalysis` 选择帖子。顺序：

1. 确认反馈
2. 自发
3. pending
4. beyond_depth

同一层内按 `posted_at` 降序，再按 `external_id` 降序。

写完一行才算消耗一个分析名额。进程死在写入之前：下轮仍会选中。预算用尽而仍有需要分析的帖：任务 `partial`，原因 `analysis_backlog`。job 上的计数字段不能让下轮跳过它们（N3）。

没有独立 worker。补偿就在下一次手动同步（或将来若批准，与同步共用选择器的显式重算入口）。v1 设计不依赖第二条隐藏队列。

规范性例子：预算只够 1 篇，库里 3 篇正文之后都不变。第一轮 partial，只有 1 行当前版本。第二轮把另外两篇补上。若其中一篇只有 v0 没有 v1，第一轮之后它仍算 missing。

### 10.4 启发式行为标准

v1 分析器是词典 + emoji + 否定，不是官方微软情绪，也不是对微软/Satya/产品的立场。立场还是文本情绪，是 P3，未确认。在 P3 改定之前，行为标准按**正文情绪**写；UI 必须写成启发式和暂定，禁止写成“微软舆情结论”。

行为标准（将来的 `heuristic-lexicon-1` 必须满足，现在不实现）：

- 空白正文：`empty`，情绪 uncertain，无主题，score 空。
- 明确无极性的受支持语言陈述：`neutral` + `ok`。这是“没有情绪词”，不是“判断失败”。
- 否定词（not / no / never / n't / 不 / 没 / 没有）作用于其后有限窗口内的极性词。
- 无相应词典的文字（例如阿拉伯文，且没有极性命中）：`unsupported_lang`，不得记为 neutral。
- 讽刺或“表扬词 + 故障/等待/裁员词”：`low_confidence`，不得为 `ok` + positive。
- 转述（said / says / according to / 说 / 据称）：`low_confidence`。
- 中英极性冲突：`low_confidence`。
- 主题来自固定分组：`ai/copilot`、`windows`、`azure/cloud`、`security`、`layoffs/org`、`gaming/xbox`、`openai`、`regulation`，否则 `other`。查询层再按 9.3 决定哪些 validity 进入热度。

### 10.5 回归用例

这些是设计期规定的回归标准（Q1）。没有做过成规模的人工标注，不得报告准确率。

| 用例 | 断言 |
|------|------|
| 明确英文赞赏 | positive，ok，且主题符合文中产品词 |
| 明确英文否定，含 “not acceptable” 一类 | negative，ok |
| “not good” | negative，不是 positive |
| 空正文 | empty |
| 阿拉伯文且无词典命中 | unsupported_lang，不是 neutral |
| “love waiting … crash, amazing” 一类 | 禁止 ok+positive |
| “Satya said this is great” 一类 | low_confidence |
| 中英极性相反 | 禁止 ok+positive |
| 无极性的通知句 “the event is on Tuesday” | neutral，ok |
| 中文裁员负面句 | negative，主题含 `layoffs/org` |
| 明确正/负 emoji | 极性与 emoji 一致，ok |

将来实现若不能同时满足这些断言，就不能把该版本标成 `heuristic-lexicon-1`。换词典必须换版本号，从而触发 10.2 的重算，而不是悄悄改统计。

---

## 11. 删除、保留、日志

能规定的发现方式：本次 timeline、mentions、quote、search、lookup 的结果里，该 id 被标为 withheld、deleted 或 unavailable。没有一个后台任务把历史库逐条对账。未再次见到的帖，可能仍显示为 available。这个缺口必须可见，不能写成“已与 X 同步删除”。

见到之后：`availability` 置为对应值，正文改成空串，`text_hash` 跟随空串。在恢复为 `available` 且新 payload 带来正文之前，禁止用旧正文覆盖。UI 不显示正文。情绪与主题不使用该帖（`withheld` 桶）。分析行本设计不物理删除。

未规定、因而不能宣称完成的：适用的 X 条款、正文与派生分析的保留 TTL、墓碑 id 是否也要删、展示署名要求。见 P11、E5。隐藏正文不等于履行删除义务。

日志可以有外部 id 和错误类别。日志不得有 bearer token，不得有帖子正文。token 不得进入客户端包、仓库或 `NEXT_PUBLIC_*`。

---

## 12. Demo 与 Live

运行模式在服务端决定。

| 条件 | 结果 |
|------|------|
| 没有人要求 Live，且未配置 Live 所需项 | Demo：带标记的样本。样本存储与 Live 存储分开 |
| 要求 Live，且 token、`DATABASE_URL`、Live 发送开关三者都在 | 才可以走 Live 存储。即便如此，E1–E6 未过也不构成验收通过 |
| 要求 Live，但三者缺一 | `live_unavailable`。空结果或仅 Live 库里已有的行。`usedSampleData=false`。禁止改读样本 |

Live 请求失败：不把页面换成样本（M2）。Demo 的同步实现将来只能打 fixture 端口，不能打 X（M3）。

Live 发送开关是环境上的外部闸，不是本设计里已经打开的东西。本阶段不设置它，不探测端点，不花费 API 配额。

`succeeded` 的定义见 U2，两种模式相同。Demo 跑完样本不得显示“Live 已验收”或“覆盖完整”。

PLAN 里“权限不全时仍可按带标签的 partial Live 交付，除非用户以后要求完整覆盖”**不作为授权**。`partial` 只是一轮任务的诚实状态。哪些流是上线的最低集合、哪些缺口可以接受，是 P10。P10 未明确接受之前，Live 验收标准不降低。

---

## 13. 任务锁与强制终止

`begin`：

1. 所有 `running` 且 `lock_expires_at <= now` 的行改为 `interrupted`，错误 `lease_expired`，清空锁，写入 `finished_at`。
2. 若仍有 `running` 且租约未过期：返回 409 和该 job id、`lock_expires_at`。不开始新任务。
3. 否则插入新的 `running` 行，`lock_expires_at = now + lease`。

每次 HTTP 请求前 heartbeat：仅当该 job 仍是 `running` 时，把租约延到 `now + lease`。否则判定失锁，停止，不再写。

checkpoint 写入、分析写入、`finish` 都要再次检查所有权。`finish` 发现状态已不是 `running`：返回失锁，不得把后继任务改成 `succeeded` 或 `partial`。

租约长度 T4：提议 `lease = max_runtime + grace`，例如 runtime 25s、reserve 2s、grace 5s、lease 30s。这些数字不是宿主时限的测量。宿主若更短，任务会被杀死；下次 `begin` 在租约到期后回收。开放区间因为按页提交，停在最后一页成功之后，高水位不会跳过未写之页（C9）。

被杀死的进程不会自己 `finish`。恢复动作只发生在下一次 `begin`。不依赖后台清扫线程。

规范性例子：job A 在运行，租约已过，`begin` 启动 job B，A 变为 `interrupted`。A 的迟到 `finish(succeeded)` 不能改变 B。A 在失锁后的 checkpoint 写入被拒绝。

---

## 14. 一轮同步的顺序

批准后的实现应按这个顺序，使不变量可单点检查。现在不实现。

1. `begin`（含租约回收）。冲突则 409，不产生副作用。
2. 解析用户 id。401/403 或 `identity_conflict`：若尚无成功的流，任务 `failed`；不改高水位。
3. 排空 `authored_timeline`，再排空 `mentions`。每页遵守第 6 节。作者是目标则加 `authored`；正文 `@handle` 或来自 mentions 流则加 `mention`。纯转帖丢弃。
4. 按第 8 节 enroll。
5. 按第 8.3 节选根。
6. 对每个选中的根：排空 quote 区间，再排空回复搜索区间，分类，lookup，重算，然后 `recordVisit` 或 `recordFailedVisit`。
7. 按第 10.3 节补分析。
8. `finish`。

任务状态：

| status | 何时 |
|--------|------|
| `failed` | 身份失败，或在任一流成功之前即失败 |
| `partial` | 任一已开始的流 `truncated`/`failed`，或分析仍有积压，或预算停在中途 |
| `succeeded` | 已开始的流都 `complete`，无分析积压。仍须配 U2 的非全量声明 |
| `interrupted` | 租约过期或失锁 |
| `running` | 租约有效 |

`pending_ancestor` 不单独把任务打成 `partial`：父帖可能永久不可得，否则 `succeeded` 永远达不到，标签就失去作用。未决数量放在覆盖计数里，成功的任务也要显示。`succeeded` 仍然不是全量声明（U2）。

覆盖记录至少包括：每个 stream 的 state、reason、pages、`completed_through`、区间是否仍开放；每个访问过的根的 `new_engagement | no_new_engagement | visit_failed`；以及 `not_visited` 的根计数。另计 HTTP 次数、分析写入数、分析剩余数、pending 数、beyond_depth 数。

调用次数公式，只用于以后对照账单，不代入价格：

`1（用户查询） + timeline 页数 + mentions 页数 + 每个被访问根的（quote 页数 + 回复页数 + 至多 1 次 lookup）`

被访问根数 ≤ `maxNewRoots + maxRevisitRoots`。每流页数 ≤ `maxPagesPerStream`。T3 提议 20、30、5。这不是费用估算，E1 之前不得写出美元数字。

状态改变只用 `POST /api/sync`。GET 不启动同步。宿主是否给该路由做了鉴权是 E4，未验证前必须把它当成未保护路由来设计威胁，而不是当成已经私有。

---

## 15. 对 PLAN.md 的取代关系

下列原句不再有效。PLAN 正文保留，是为了让审查能看到差异；实现以本节所指的本文件规则为准。

| PLAN 中的写法 | 本设计的替换 |
|---------------|----------------|
| `post_edges` 上既有 `watch_target_id`，唯一键又是不含目标的 `(from, to, edge_type)` | 第 5.4–5.5 节：边全局唯一，scope 单独唯一 |
| 反馈分母写成 link relation ∈ {mention, reply, quote}，而 link 只有 authored/mention | 第 9 节 F1–F4 |
| “提交成功的一页/段之后即可推进高水位”容易被读成第一页之后就推进 | 第 6 节 C1–C4。只有区间排空才推进 |
| 搜索重叠是 optional | 时间游标新开区间时重叠是状态机的一部分（C5）。时长未验证 |
| 回访“14 天或直到连续空结果” | 空结果不退役（R1）。14 天只是未确认的成员资格提议（P7） |
| 预算耗尽则留下缺失分析，但下次仅在正文变化时分析 | 第 10 节 N1–N3 |
| 唯一 running 行，没有租约回收 | 第 13 节 L1–L4 |
| partial Live 默认不阻断验收 | 第 12 节。P10 未接受前不降低 Live 标准 |
| recent search“往往约 7 天” | 窗口未知（R4、E2） |

未列出的 PLAN 内容——产品方向、官方 API、Demo/Live 不得串味、验收要分开、v1 排除项——继续有效。

---

## 16. 批准之后才允许的验收场景

下面每一条都是将来的测试义务，**不是**现在已经跑过的测试。设计未批准前不写这些测试。

1. 提及帖本身是回复：搜索用 `conversation_id` 不用根 id；后代在分支内；旁支不入库；另一个根的 link 不被删。
2. 同一帖 mention + quote：一行 post，反馈计 1，两个标签都在。
3. 第 1 页成功、第 2 页失败：`completed_through` 仍是旧值；恢复查询是旧下界 + 旧 token；较旧 id 最终入库。
4. token 失效：同一下界重扫；排空前高水位不动；重复 id 不产生第二行；`99` 与 `100` 的高水位是 `100`。
5. 时间区间失败后恢复，重叠不被减两次。
6. 空页排空不把高水位拉低。
7. 页上限：区间保持开放，状态 `truncated`，不是 complete，也不是零结果。
8. 401/403：高水位不动；展示不是“0 互动”。
9. 429：不立即重试；token 还在；任务 partial。
10. 5xx：只立即重试一次；仍失败则 token 保留。
11. 离开“本轮新根”之后，旧根上的新回复靠回访采集到。
12. 多次空访问且未到 ttl：根仍是 active；之后的新回复仍能被领到。
13. 失败访问不增加 empty streak。
14. 搜索窗口未知时覆盖带 `search_window_unverified`，文案不声称补齐。
15. 同一回复边关联两个目标：一行 edge，两行 scope，两边查询都可见。
16. 后补父帖：同一 edge 身份，`to_post_id` 被填上，行数仍为 1。
17. pending 不在情绪分母，文案不称无关；lookup 证明在分支内之后进入分母；证明在分支外之后只删该 scope。
18. beyond_depth 不在 `reply` 筛选里，也不在分母里；可见为深度帽省略。
19. 纯回复、纯 quote 在反馈内；自发与自提及不在。
20. Feed 的 feedback 筛选 id 集合等于 Overview 反馈体积的 id 集合。
21. 只有旧版本分析时，混合计为 missing，不计入 positive。
22. `low_confidence` 不进混合，也不被算成 neutral。
23. 分析预算耗尽后，正文不变的下一轮把缺失行补齐。
24. 同版本正文变化会替换该版本行。
25. 租约过期可回收并标 interrupted；未过期则 409；旧 finish 不能改写新任务；失锁后的 checkpoint 写入失败。
26. 连续两轮成功同步，帖与边的行数不增加（幂等）。
27. `live_unavailable` 的结果集不含样本行；Demo 路径不对 X 发请求。
28. withheld 帖正文为空且不能被旧正文写回；不进情绪混合。
29. 纯转帖不成为根。
30. quote 请求的 id 都是 authored/mention 根，不是纯回复 id。
31. 任务 `succeeded` 的展示含“不是全量覆盖”。
32. 第 10.5 节的陷阱用例不被标成 ok+positive。
33. 新根名额为 1、实际有 3 个根时，后两轮回访会领走其余根，而不丢弃它们。
34. 双主题帖在两个主题上各 +1，体积 +1。
35. 先持久化帖、再推进 token：只写了帖还没写 token 时，重试不产生重复帖，也不跳页。

---

## 17. 非规范性的实现草图

批准前不创建这些模块。列出职责只为说明边界：

- 区间状态机与分类、回访、反馈查询、分析选择，应是纯规则，不直接做 HTTP。
- X 读取端口与 Live 发送端口分开。Demo 只能提供 fixture 端口。
- 存储端口执行第 5 节的唯一键。Demo 存储和 Live 存储是两个实现，不能在错误时互换。
- 页面只读 `classify` 的结果和覆盖词汇，不自己推断“零回复”。

v1 页面仍是 Overview、Feed、详情、Targets。Targets 上只有 `@satyanadella` 启用。

---

## 18. 明确不做

- 不在本设计阶段发 X 请求、不探测配额、不收集 token。
- 不把 T1–T9 或 P1–P11 写成用户已确认。
- 不估算美元成本。
- 不实现、不测试、不部署、不发布。
- 不把 Copilot 的另一分支并入，不修改那条分支。
- 不把样本称为微软整体舆情。
- 不引入抓取、小程序、小红书采集、告警、多年回填或后台 worker。
