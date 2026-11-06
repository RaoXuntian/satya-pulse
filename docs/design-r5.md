# Satya Pulse 设计 r5（工程契约）

> **历史快照，不是当前实现依据。** 用户已于 2026-11-06 接受 R5；当前计划与技术合同分别为 [Plan.md](../Plan.md) 和 [Design.md](../Design.md)。下方保留原文，其中批准状态、权威声明及取代关系均为历史记录，不能覆盖英文终稿。外部验证与执行授权仍以英文终稿的门槛为准。

状态：**供审查，不是实现授权。** P0 未通过。在用户明确书面批准本设计之前，不得写产品代码、不得安装依赖、不得跑实现测试、不得做 Demo、不得部署、发布或合并。

本文件是工程契约的权威文本，取代 r4、`docs/design-r3.md` 和 `PLAN.md` 中与之冲突的设计内容。r3、r4 及审查文件保留作历史审查基线，不删除。对 R4 意见的逐项处理见 `docs/design-r5-disposition.md`。待确认项见 `docs/open-decisions.md`。Live 活动只认本文件第 15 节的门槛；其他文件不得用更宽的句子放行真实同步。

审查意见不是测量结果。下面的不变量是本设计规则，不是实现证据。分页覆盖、回访完成、外部删除发现、分析质量和 Live 能力仍受第 2 节、第 15 节及待确认项约束；本文不将设计规则写成运行结果。

---

## 1. 相对 r3 修订了什么

r3 的这些部分继续有效：全局边与 scope、反馈集不再引用不存在的 link relation、区间排空前不提升高水位、token 在同一下界重扫、空结果不退役、`needsAnalysis` 不看正文是否变化、Demo 不回落成 Live 的反向、`succeeded` 不是全量声明。

R4 的原子租约、页提交、惰性到期、分析优先、作者 ID、互斥统计桶、统一 Live 表和空访退避继续有效。r5 进一步限定分页恢复状态、跨阶段预算、lookup 响应的 lease-safe continuation、可证明的公平性条件、统计公式和执行门槛。下面的“Addressed”只表示设计合同已写明，不代表代码、平台或数据已验证。

r3 里下面几句作废，因为它们和自己的别的句子冲突，或保证不了所写的不变量：

| r3 的写法 | 问题 | r4 |
|-----------|------|----|
| `begin` 先查询再插入 | 两个并发请求可以都看到“没有有效任务” | 第 16 节，单行租约的原子领取 |
| 只检查 checkpoint 和 `finish` 的所有权 | 检查通过后暂停，仍可能写入帖子和边 | 所有共享写入都在同一次原子提交里复查租约 |
| C9 只要求先写帖子 | quote 可以先抬高水位，scope 还没落库，反馈永久不可见 | 第 7 节，页提交单位 |
| §14 把 enroll、分类放在流排空之后 | 崩溃点不可恢复 | enroll、scope、lookup 任务与 checkpoint 同一次提交 |
| 只有访问结束才把根标成 `expired`；`active` 的 enroll 不改期限 | 跨过 TTL 的根永远不进重新入集分支 | 第 10 节，先惰性到期 |
| 失败根的 `next_visit_at` 不变，并按该时间排序 | 失败前缀占满名额 | 按 `last_attempt_seq` 轮转排序，失败仍保持到期；机会受实际回访预算条件约束 |
| 分析放在采集之后，没有预留 | 采集可以每轮耗尽截止时间 | 有积压时，分析在任何 HTTP 之前占用保护时间片 |
| 双方任一 ID 或 handle 命中即本人 | 不同作者 ID 会被缓存 handle 排除出反馈 | 第 9 节 |
| `empty` 与 `uncertain` 可同时计入未评分 | 分项相加会重复 | 第 12.1 节，互斥完备分类 |
| token、数据库、发送开关齐全就可以走 Live 存储 | 和“E1 未验证则 Live 不运行”以及 P11 的措辞不一致 | 第 15 节唯一门槛表 |
| 空访间隔 `base * 2^streak`，streak 先变成 1 | 首次空访是 24 小时，与“12 小时起”矛盾 | 第 10.4 节 |

---

## 2. 本设计决定什么，不决定什么

本文件定义工程合同，但不声称运行闭环：原子租约与写入防护、页提交单位、惰性到期与再入集、分页恢复状态、回访和分析的条件式公平调度、作者身份、未评分分类、Live 活动门槛、分片请求 deadline。增量完整性、回访覆盖、宿主时限、删除合规和分析质量仍是部分或未验证事项。

不由本文件代用户拍板：P1 回复深度、P2 quote 展开、P3 情绪含义、P4 主分母、P5 低置信统计、P6 资源帽、P7 成员资格期限、P8 间隔数字是否接受、P9 手动同步频率、P10 部分 Live、P11 保留与删除。暂定值都不是定稿。

不由本文件宣称成立：E1 端点权限与价格、E2 搜索窗口、E4 宿主数据库、鉴权和时限、E5 条款。E3（full-archive）对 v1 **不适用**，不是一项必须通过的能力。E6 只记录本阶段没有探测，不是能力门槛，设计批准也不等于可以自行探测。

可调参数 T1–T11 让状态机有确定输入。它们不是覆盖承诺，也不是用户已确认的产品参数。

---

## 3. 继续有效的产品方向

不重开已确认边界：

- Web dashboard，不是微信小程序。
- v1 只启用 X 上的 `@satyanadella`。数据契约按多目标来写，是为了第二条目标不会覆盖边；不启用第二个账号。
- 采集面：自发帖、他人 `@` 他的帖，以及这些帖上的回复和 quote。深度和 quote 递归仍是 P1、P2。
- 情绪加轻量主题。情绪指什么仍是 P3。
- 只使用官方 X API。不抓取。
- 小红书只有将来的适配器边界，没有采集行为。
- 不做告警、多年回填、多租户、后台清扫线程、把样本称为全平台微软舆情。

---

## 4. 不变量

| ID | 不变量 |
|----|--------|
| C1 | 开放区间里成功的一页只更新 `candidate_high_water` 和 `page_token`，不改 `completed_through`。 |
| C2 | 只有本区间某一页没有 `next_token` 时，才令 `completed_through = max(旧值, candidate)` 并清除开放区间。高水位只升不降。空页也算排空。 |
| C3 | 恢复查询用冻结的 `lower_bound` 加上原来的 `page_token`。禁止改用 candidate 当新的 `since_id`。 |
| C4 | pagination token 失效时，在同一冻结 `lower_bound` 上整段重扫并去重。每个 recovery generation 最多自动重扫一次；排空前不提升高水位。 |
| C5 | 时间游标只在新开区间时减去重叠并冻结。恢复时不重复减。雪花 ID 用整数比较，不加重叠。`"99"` 与 `"100"` 的较大者是 `100`。 |
| C6 | 页上限、HTTP 预算或时间预算打满而仍有下一页：区间保持开放，状态 `truncated`。不是 `complete`，也不是“零结果”。 |
| C7 | 401/403 不重试、不提升高水位，状态 `failed` / `permission_denied`。不是“零互动”。 |
| C8 | 429 不在本次请求里睡眠或立刻重试，保留 token。5xx 对同一 token 立刻重试一次，计入 HTTP 预算；仍失败则保留 token。 |
| C9 | 一页的 checkpoint 与该页的保留数据在同一次 `withLease` 里提交。提交集合见第 7 节。任一必需写入失败则整页回滚，checkpoint 不动。 |
| C10 | 原始候选不是提交集合。`out_of_focal`、`different_conversation`、纯转帖不新建帖、边或 scope。 |
| C11 | 分析行不属于页提交。页提交一旦使帖进入工作集，以后只靠 `needsAnalysis` 补分析。 |
| C12 | lookup 的网络调用不在页事务里。缺失父 id 的持久化任务行才是恢复点，并且必须进同一页提交。 |
| C13 | 开放区间保存固定 `window_id`、`recovery_generation`、冻结 `lower_bound`、`page_token`、本 pass 的 `candidate_high_water` 与重扫计数。每次从冻结下界重启 pass 时，candidate 重置为旧 `completed_through`；不得用上次不完整 pass 的 candidate 作为下界或新 pass 的 candidate。页数据与下一 token 同一事务提交。 |
| C14 | 一个 recovery generation 在首次 token 失效后最多自动从冻结下界重扫一次。重扫 token 再失效则保留区间并置 `recovery_required`；下次明确人工 `POST /api/sync` 可启动新的 generation：保留 `window_id/lower_bound/completed_through`，递增 generation、清空 token、candidate 设为 `completed_through`、计数清零。不得自动循环或报告 complete。外部 ID 幂等去重。 |
| A1 | 回复搜索只用根帖保存的 `conversation_id`。为空则该回复流 `failed` / `missing_conversation_id`，禁止用根 id 顶替。quote 仍可按根 id 调用。 |
| A2 | 父链任一跳缺失、成环、或超过安全跳数：`pending_ancestor`。 |
| A3 | 只有整条父链已知且不到达焦点时，才是 `out_of_focal`。 |
| A4 | `pending_ancestor` 不会因时间或空跑变成 `out_of_focal`。 |
| A5 | 处理根 A 时不得删除根 B 已有的 link 或帖子行。 |
| A6 | 与 C10 相同：不能把“先把本页帖子都 upsert”理解成写入全部搜索候选。 |
| R1 | 回访状态只有 `active` 与 `expired`。空结果不退役，只推迟 `next_visit_at`。 |
| R2 | 权限失败、5xx 耗尽、429、预算截断、缺少 `conversation_id`，都不是空访问：不增加 `empty_streak`。 |
| R3 | 本轮因名额没访问到的新根仍入集，`next_visit_at = now`。 |
| R4 | 搜索窗口未知时不得假设 7 天，也不得声称缺口已补。 |
| R5 | 每次领取和 enroll 之前先做惰性到期：`expires_at <= now` 的 `active` 行改为 `expired`。不需要先访问，也不需要后台线程。 |
| R6 | enroll 先做 R5。已经 `expired` 且这次是发现流再次见到该根：新开成员资格窗口。仍为 `active` 且未到期：不改期限和领取时间。已到期但不是再次发现：保持 `expired`，不自动入集。 |
| R7 | 到期且没有再次发现的根不会被领取。这是 P7 的暂定含义，不是覆盖承诺。 |
| S1 | 到期根按 `last_attempt_seq` 升序、再按 `root_external_id` 升序领取。开始尝试时原子更新序号和 `last_attempt_at`，包括之后失败或任务中断的尝试。因此上一轮已开始尝试的根，后续排序排在仍到期且序号更早的未选根之后。 |
| S2 | 任务开始时若分析积压非空，并且在工作截止前至少容得下一篇分析，则这篇分析在任何 HTTP 之前落库。 |
| S3 | 任务开始时若已有到期回访根，发现/新根阶段不得使用回访预留的 HTTP 次数和时间。 |
| S4 | 每个 HTTP 尝试同时扣减所属阶段的请求数和时间；请求总超时不得超过全局剩余时间、阶段剩余时间或所需提交保护时间中最小的正值。 |
| S5 | `last_attempt_seq` 是租约内事务递增的次序键。每次开始尝试（含失败或中断）都更新它。未选根只获得排序优先，不承诺无条件在下一轮被选中；公平性只在后续同步实际运行回访片且每片能完成至少一个尝试时成立。 |
| E1 | 边的身份是 `(platform, from_external_id, to_external_id, edge_type)`，没有 `watch_target_id`。 |
| E2 | 同一身份再次写入只补内部 post id，不产生第二行。 |
| E3 | scope 唯一键包含 `watch_target_id` 和 `root_external_id`。 |
| F1 | link 的 relation 只有 `authored` 与 `mention`。 |
| F2 | Feed 与 Overview 只通过 `classify(targetId)` 取确认反馈。 |
| F3 | 确认反馈 = 不是目标作者，且（有 mention，或有该目标的 `in_focal` 回复/quote scope）。按 post id 一次。作者判定用第 9 节，不用“handle 或 ID 任一命中”。 |
| F4 | 仅 pending、仅 beyond_depth、仅自发、目标本人，都不进确认反馈。 |
| F5 | 确认反馈的每一篇恰好落入一个统计类。各类计数之和等于确认反馈篇数。`uncertain` 不是可相加的桶。 |
| N1 | 需要分析，当且仅当正文仍 `available`，且当前有效版本没有与当前 `text_hash` 一致的行。与本轮正文是否变化无关。 |
| N2 | 读取只认配置中的有效版本加当前哈希。旧版本不能填上缺失。 |
| N3 | `analyses` 表是分析是否存在的依据，不是 job 计数。 |
| AN1 | 分析调度游标只用于公平遍历，不代替分析行判断是否完成。选择一行后先在 lease 事务中推进游标，再计算；只有成功写入匹配当前哈希/有效版本的分析行才从积压移除。失败/中断行留在积压，游标回绕时可重试。 |
| L1 | 领取租约是对单行租约记录的一次原子更新。并发 `begin` 恰好一个成功，另一个 409。 |
| L2 | 过期租约在同一次成功的 `begin` 里把旧任务标成 `interrupted` / `lease_expired`。不会永久 409。 |
| L3 | 共享数据的每一次写入都在同一事务里复查 `owner` 与 `epoch`。失锁则整次回滚。旧任务的迟到 `finish` 不能修改新任务。 |
| L4 | 不用“凡是 `running` 就必须唯一”的索引代替租约行。 |
| L5 | 每次 HTTP 总超时不超过全局工作截止、当前阶段 deadline、提交保护和单请求上限的最小剩余值。任一值 ≤ 0 时不发请求；超时或失锁后的响应不提交。 |
| L6 | lookup 响应及其后续祖先/next-hop 工作，只能由同一 `withLease(job_id, epoch, …)` 原子提交。提交同时复查租约、job 和 lookup 当前状态，并写父帖/边/scope、关闭当前任务及建立下一跳任务。失锁、超时或事务失败时结果不落库，open 任务可重试。 |
| M1 | 读已有 Live 行、发 X 请求、写入真实正文、验收、发布，是不同的事。门槛只以第 15 节为准。 |
| M2 | 要求读 Live 但库打不开：错误加空结果，`usedSampleData=false`。不得改读 Demo。 |
| M3 | Demo 不发 X。本阶段不打开 Live 发送开关，不探测。 |
| M4 | 每种活动必须有对应的肯定授权和证据记录；未知、缺项、过期、撤销或仅有“没有发现禁止项”均按未通过处理。设计批准、探测授权、真实同步/存储授权、验收和发布授权互不替代。 |
| D1 | 只有本次 payload 表明删除或不可用时才清正文。没有全库对账。 |
| D2 | 不可用期间旧正文不得写回。UI 不展示正文。统计类是 `withheld`，不是 neutral，也不是 `missing`。 |
| D3 | 上述技术动作不等于履行删除或 ToS 义务。未再取回的删除不可知；派生分析和墓碑保留规则未获 P11/E5 决定前，不得写真实正文或宣称合规。 |
| U1 | `not_run`、`failed`、`visit_failed`、`pending_ancestor` 禁止渲染成“0 条回复”。 |
| U2 | `succeeded` 只表示本轮已开始的流已排空且没有分析积压。不是全量覆盖。公平调度的欠账必须仍出现在 `not_visited` 或积压计数里，不能被这句话盖住。 |
| Q1 | 第 14.3 节是实现期回归标准，不是质量评估。第 14.4 节是尚未执行的评估计划。二者都不证明准确率。 |
| Q2 | 质量评估必须先冻结样本方案、标注指南、指标和通过阈值，再双人独立标注与仲裁；未执行或未达到预注册标准时不得称为已评估/通过。P3 或 P11/E5 未决时不得收集真实正文。 |
| I1 | 目标与作者的外部 ID 都已知时，只比较 ID。ID 不同则不是目标作者，即使 handle 相同。缺 ID 时才用 handle。采集时的 `authored` 与统计时的排除使用同一个函数。 |

---

## 5. 数据模型

r3 第 5 节的帖、link、边、scope、分析、checkpoint、回访、job 继续有效，并增加以下辅助字段和状态。仍然没有 `posts.kind`，没有 `posts.watch_target_id`，边表没有 `watch_target_id`。

### 5.1 租约行

每个存储恰好一行 `sync_lease`：`owner_job_id` 可空，`epoch` 单调整数，`expires_at` 可空。

这是唯一的串行化点。job 表可以留下多条历史行，但只有租约行上的 owner 和 epoch 能写入。

### 5.2 `ancestor_lookups`

唯一键 `(watch_target_id, root_external_id, missing_external_id)`。行至少包含 `status=open|resolved`、`created_at`、`last_attempt_at`、`attempt_count` 和最近错误类别。`open` 表示可恢复工作，不表示已有请求在运行；HTTP 不持有数据库事务，也不锁住该行。

这是可恢复的待办，不是第二套产品队列，也不是后台线程。页提交把 `open` 行写进去。之后的访问按 `last_attempt_at` 升序（空值先）、`created_at`、外部 id 顺序选取。单租约保证同一时刻只有一个有效同步任务；租约过期后的新 owner 可以重复请求，外部 lookup 必须按 idempotent upsert 处理。

### 5.3 回访行增加的字段

`last_attempt_at` 可空，`last_attempt_seq` 为全局单调整数。入集时写入当前序号；开始尝试时在租约事务内先递增并记录序号和时间，以防进程在尝试中途被杀后永远重选同一个根。排序使用序号，不用它代替 `next_visit_at` 的到期判断。

### 5.4 可用性枚举

只有 `available | unavailable | deleted | unknown`。没有 `withheld` 这个存储值。

payload 映射：

| 来源信号 | 存储值 |
|----------|--------|
| deleted | `deleted` |
| withheld、suspended、unavailable | `unavailable` |
| 无上述信号，且有正文 | `available` |
| 只有外部 id，没有 payload | `unknown`，正文为空 |

`unknown` 不进入情绪混合，也不进入主题热度。展示为可用性未知，不是 0，也不是中性。

### 5.5 分析调度状态

每个目标最多一条 `analysis_cursor`，保存 `(posted_at, external_id)`；它不是完成水位。`analysis_attempts` 只保存 `post_id`、当前 `text_hash`、analyzer version、job id、attempt time 和错误类别，不保存额外正文，也不是完成依据。选择器可从游标后继续并回绕；选中候选后先用 `withLease` 推进游标，再计算；分析结果/错误记录各自在有效租约下写入。游标损坏时从最小排序键重建，不跳过任何仍符合 N1 的行。

---

## 6. 区间状态机

本节的比较、重叠、失败和预算停止与 r3 的区间规则相同，受 C1–C8 约束。规范性例子不变：旧高水位 10；第 1 页 100、90，token T2；失败后 `completed_through` 仍是 10；恢复查询是 `since_id=10` 且 token=T2；token 失效后在下界 10 上重扫；只有无下一页时高水位才变成 100。

时间例子不变：新区间下界是 `T - overlap`，失败后再进入仍是这个下界，不是 `T - 2*overlap`。T1 的 30 分钟未验证，UI 不得声称它覆盖索引延迟。

每个 stream checkpoint 的开放区间是一个完整恢复元组：`window_id`、`recovery_generation`、冻结 `lower_bound`、当前 pass 的 `page_token`（可空）、`candidate_high_water`、成功提交页数、重扫计数和状态。开新窗口时冻结下界；每个成功页只在 C9 所述事务中同时保存必要关系/待办和下一 token。网络错误、预算耗尽、进程终止不清空元组，也不推进 `completed_through`。普通失败恢复继续当前 token；token 明确失效时，当前 generation 将 token 置空并从同一冻结下界开始一次完整 pass，candidate 从此前 `completed_through` 重置。重扫再次失效则等下一次显式手动同步开启新 generation，按 C14 执行。每一 pass 只有自身在同一冻结下界上成功走到无 `next_token`，才可用其 candidate 推进 `completed_through`。

一次自动重扫从原始冻结下界开始，所有已见候选以平台外部 id 去重；`candidate_high_water` 取本 pass 所有成功页的最大数值 id，但只在该 pass 完整排空后可用于完成水位。若整段重扫仍因预算中止，保存最后成功页 token，之后从它继续。若 token 再次失效，保留原区间并置 `recovery_required`，不无限自动重试。API 的排序稳定性、token 寿命、`since_id`/`start_time` 支持及服务端窗口仍是 E1/E2，算法不保证 X 会返回其索引中不存在的数据。

端点是否支持 `since_id` / `start_time` 仍是 E1，默认未知。未知时不发真实同步。状态机本身不依赖“已经支持”这个未证实前提。

工作截止和在途请求见第 16 节。预算用尽时区间保持上次成功页提交之后的样子。

---

## 7. 页提交单位

网络调用在事务之外。事务不包住 HTTP。一次成功的页确认是一次 `withLease`，顺序固定为：先写可恢复的数据，最后写 checkpoint。不允许先写 checkpoint。

### 7.1 提交集合

分类在内存里完成，输入是已存储的快照加上本页。然后只把下面的对象放进事务：

- 要保留的帖：发现流上的自发/mention 根；互动流上分类为 `in_focal`、`beyond_depth`、`pending_ancestor` 的帖
- 这些帖上能够确定的 link
- 已经确定的边和 scope（quote 对已知根是 `in_focal`；回复按分类写 `in_focal`、`beyond_depth` 或 `pending_ancestor`）
- 本页新出现的自发/mention 根的回访入集行
- 本页 `pending_ancestor` 所缺父 id 的 `ancestor_lookups` 行，状态 `open`
- 最后：checkpoint 的 candidate、token、页计数，或在没有下一页时的 `completed_through`

不放进事务的：

- `out_of_focal`、`different_conversation`、纯转帖
- 尚未返回的 lookup HTTP 结果
- 分析行

事务失败或进程在提交前死亡：checkpoint 与本页数据都不在。下一轮用原下界和原 token 重取，upsert 幂等。

事务成功后进程死亡：高水位或 token 已经前进，但 link、scope 或入集行已经在。反馈不会因为“帖在、关系不在”而永久消失。未完成的 lookup 靠 `open` 任务行恢复，不靠本轮内存。

### 7.2 两条必须被这一定义挡住的断点

quote 页：帖、`quoted` 边、该目标该根的 `in_focal` scope，与 checkpoint 同生共死。不允许出现“雪花高水位已过该 quote，库里却没有 scope”。

发现页：mention 或 authored link 与该根的 enroll 行同生共死。不允许出现“高水位已过该根，回访集里却没有它”。

### 7.3 与 A6 的关系

“upsert 本页帖子”若理解成写入搜索返回的每一行，就和 A6 冲突。r4 删除这种读法。提交函数接收分类结果，不接收原始页。

---

## 8. 焦点分支与祖先

分类规则与 r3 相同，受 A1–A6 约束。`maxDepth` 仍是未确认的 P1，暂定 3。quote 仍只对当前目标的 authored/mention 根调用，暂定 P2，不展开 quote 的回复。

父指针只用 `replied_to`。安全跳数仍是 T4 的暂定 30。

lookup 的网络调用发生在页提交之后，读 `ancestor_lookups` 中 `open` 的行，并受第 11 节的回访预算约束。请求发出后若任务超时或失锁，响应一律丢弃。响应返回后只允许以下 continuation：

1. 在 `withLease(job_id, epoch, …)` 中锁租约行并确认 owner、epoch、job=`running`、租约未过期；再确认对应 lookup 行仍为 `open`。
2. 验证响应外部 id 等于请求的 `missing_external_id`。若不匹配或没有可用 payload，原 lookup 保持 `open`，只记录本次尝试/错误；不伪造父边或 scope。
3. 对有效响应，在同一个事务里幂等 upsert 父帖、确定的 `replied_to` 边，基于当前已持久化父链重算受影响 scope。若仍缺下一跳父 id，插入该根对应的 `open` lookup 行；若链已完整，依 A2–A4 更新为 `in_focal`、`beyond_depth` 或已证明的旁支结果。
4. 只有上述所有必须的父帖、边、scope 和下一跳任务成功写入后，才将当前 lookup 标为 `resolved`。事务整体提交；任一写入失败整体回滚，当前任务仍可重试。

两个 lookup 行对同一个 `missing_external_id` 的幂等 upsert 可以合并，但不得合并不同根的 scope。旧 epoch 响应即使比新任务先返回，也因步骤 1 失败而不能写入、关闭任务或发下一跳请求。查不到且响应本身有效时仍保持 pending（A4）；因 id 上限没发出去的保持 `open`，覆盖记 `ancestor_lookup_capped`。

---

## 9. 作者身份

函数 `isTargetAuthor(post, target)`：

1. 若 `target.external_user_id` 与 `post.author_external_id` 都非空：仅当两个 ID 相等时为真。handle 不参与。ID 不同则为假。
2. 仅当其中任一 ID 为空：handle 大小写不敏感相等则为真。

`authored` link 只在该函数为真时写入。反馈排除使用同一函数（I1）。

目标 ID 第一次成功解析后冻结。后来的用户查询若得到另一个 ID：该目标失败，原因 `identity_conflict`，不合并两套帖，也不清缓存 ID。

时间线上若出现作者 ID 与冻结 ID 不同的帖：不标 `authored`，覆盖记 `identity_anomaly`。不得用 handle 把它收成自发帖。

---

## 10. 回访、到期、再入集

### 10.1 惰性到期

`expireDue(now)` 在 enroll 和领取之前运行，包在 `withLease` 里：凡 `status=active` 且 `expires_at <= now`，改为 `expired`。

不访问该根也能到期。没有后台线程。一次同步如果隔了很久，跨过 TTL 的根会在这次同步开头变成 `expired`，而不是一直显示 `active`。

### 10.2 enroll

对单个根，先按 R5 看它是否已到期，然后：

| 当前状态 | 动作 |
|----------|------|
| 没有行 | 新建。`enrolled_at=now`，`expires_at=enrolled_at+ttl`，`next_visit_at=now`，`empty_streak=0`，`last_attempt_at=now`，`last_attempt_seq=当前全局序号`，`status=active` |
| `expired`，且这次是发现流再次见到 | 新窗口：上述字段全部按新建重写。这就是 P7 暂定的“到期后再发现则重新入集”，现在走得到 |
| `active` 且 `expires_at > now` | 不改期限、streak、`next_visit_at` |
| `expired`，但不是再次发现 | 保持 `expired` |

ttl 暂定 14 天、从入集起算、不滑动。**14 天不是可检索窗口，也不是完整性保证。** 未再次出现在发现流里的到期根不会被回访补上（R7）。

### 10.3 领取

先 `expireDue`。合格条件：`status=active` 且 `expires_at > now` 且 `next_visit_at <= now`。

排序：`last_attempt_seq` 升序，再 `root_external_id` 升序；`last_attempt_at` 仅用于审计。领取时先按顺序挑选到期根，但在首次 HTTP 前即在租约保护下更新尝试序号；开始尝试但没有发 HTTP（例如缺 `conversation_id`）也更新序号。只允许选择时间片、请求配额与 T3 回访帽均容纳的前缀。本轮已经在新根片里访问过的根不再进这批。

尝试结束时：

- 开始尝试时即在一次租约内事务写 `last_attempt_at = now`，并原子递增全局序号写入 `last_attempt_seq`；完成时更新结果/退避，不重复分配序号
- 有新 scope 或新帖：`empty_streak=0`，`next_visit_at = now + baseInterval`。不延长 `expires_at`
- 完成的空访问：按 10.4 推迟 `next_visit_at`，增加 streak
- 失败：不增加 streak，`next_visit_at` 保持到期（仍 `<= now`）。因为戳记已更新，下一轮它排到更早戳记的根后面，不能靠“一直是最早到期”占满名额

缺少 `conversation_id` 的失败不发 HTTP，但仍然消耗一个名额并更新戳记，所以也会轮转，不会永久占据前缀。

公平性范围（替代 r4 的“下一轮必选”推断）：设一组有限的根在连续同步期间始终符合领取条件。新入集根的 `last_attempt_seq` 取当前序号；每次在租约内取得调度名额（不论随后成功、空、失败或中断）都获得严格递增序号。因此本轮未选根在下一轮排序上先于本轮已取得名额的根。**这只保证排序优先，不保证一定执行。** 若后续每轮实际运行回访片、每片至少取得一个调度名额、T3 回访帽至少为 1，且该集合中根未过期/失去资格，则在集合不扩大的情况下每个根会在有限次名额分配中获得一次 scheduling turn。该 turn 不是成功 HTTP 或成功访问的保证；资源不足而没有取得名额的轮次不计入该界。该性质不保证 API 成功、互动被发现、已过期且未再次发现的根重入集，也不保证持续新增负载下的固定轮数上界。

### 10.4 空访间隔

暂定 `baseInterval = 12h`，`maxInterval = 48h`。这不是 P8 已确认。

完成的空访问：

1. `empty_streak = empty_streak + 1`
2. `interval = min(maxInterval, baseInterval * 2^(empty_streak - 1))`
3. `next_visit_at = now + interval`

因此第一次空访后等 12 小时，第二次 24 小时，第三次及以后 48 小时。r3 先加 streak 再用 `2^streak`，首次会得到 24 小时，该公式作废。

有新互动时的间隔是 `baseInterval`，与第一次空访的等待相同，都是 12 小时。这是两件不同的事，数字碰巧一样。

---

## 11. 预算与公平调度

数字都是 T10 / T4 的暂定值，不是宿主时限的测量。

记 `usable = max_runtime - reserve`。工作截止 `work_deadline = started_at + usable`。收尾预留只用于结束事务，不用于新的 HTTP 或新的分析。

### 11.1 分析片

任务开始时在 `expireDue` 后计算积压（N1）。积压为空：首个分析片长度为 0。为避免一个失败/中断行固定占据队首，每个 `watch_target` 持久化一个仅作遍历用途的分析游标 `(posted_at, external_id)`。选择器先按升序取游标之后的下一条需要分析的可用帖；到末尾则回绕到最小键。选中后、开始计算前先在 `withLease` 中推进游标；若进程随后被杀，缺失分析仍在 N1 积压中，后续遍历回绕会再见到。游标绝不表示分析已完成，是否积压始终以 `analyses` 表和当前 hash/version 为准。

若积压集合有限且稳定、每次分析片能取得至少一个候选的调度名额，则游标一圈内每条候选至少获得一次计算机会；新加入的行可能等到下一次回绕。此保证不包含计算成功，也不保证在持续新增数据或容量不足时有固定清空时间。

积压非空：首个分析片暂定为 `usable` 的 20%，并且发生在任何 HTTP 之前。片内顺序先按游标循环；没有游标时按确认反馈、自发、pending、beyond_depth，再按 `posted_at`、`external_id` 排序。此优先级不会让其余行永久排在队列后面，因为游标会循环。

每篇只在分析计算成功、租约内重新核对 availability/hash/version 并持久化分析行后，才从积压移除。计算失败不写伪造结果；在有效租约下记录错误类别，然后在剩余分析片容得下下一篇时继续尝试其他行；后续游标回绕时再尝试失败行。失锁时不写分析或错误，旧任务停止；游标已经推进，后继遍历不会永久卡在该行。若尝试失败且剩余片容不下其他分析，则停止分析片并记 `analysis_not_run` / 错误，不把失败说成进度。片内积压清空：剩余时间并入采集。片结束仍有积压：停在这里，记 `analysis_backlog`，任务至少 `partial`，UI 显示持续积压数和最老/最近错误状态。

若分析片剩余时间小于暂定单篇分析预算，记 `analysis_not_run` / `no_time`，不得假装有进展。只要一篇在该片截止前可完成，S2 要求这篇在第一条 HTTP 之前完成。具体单篇上限仍是 T11，尚未测量。

采集耗尽自己的时间，不能取消已经在前面发生的这一片。发现阶段提前结束且回访已消耗/结束后有剩余时间时，可按同一游标再跑分析片；该额外进度不抵扣下轮的前置分析预留。若新分析产生速度长期不低于处理能力，积压可能持续或增长；本设计提供公平机会与可见欠账，不承诺最终清空。

### 11.2 采集片如何拆开

分析片实际用掉的时间从 `usable` 里扣掉，剩下的是采集时间。HTTP 总预算是 T4 的暂定 80，分析不占用 HTTP。

在任务开始时先 `expireDue`，紧接着、分析片和时间线读取之前，数已经合格的回访根 `due_revisit_count`。该快照决定本轮是否以及多少资源预留，分析片消耗后再计算剩余采集时间。请求预算按实际发送的每个 HTTP 尝试扣减，包括重试和 lookup。HTTP 总额 `B` 分为 `discovery=floor(B/2)`、`revisit=B-discovery`；采集剩余时间 `T` 按毫秒分为 `discovery=floor(T/2)`、`revisit=T-discovery`，奇数余量给回访，不得丢弃或重复计数。

- `due_revisit_count > 0`：采集 HTTP 的一半和采集时间的一半预留给回访。发现和新根只能用另一半。先固定 `discovery_deadline = work_deadline - revisit_time_reserve`；发每个发现/新根请求前，计算 `min(request_cap, work_deadline-now-commit_guard, discovery_deadline-now-commit_guard)`，再与剩余发现 HTTP 数比较。任一预算不为正则不发请求。发现提前结束（没有更多页，或新根帽已满且流已排空）时，尚未使用的请求数和时间可以转给回访；反向不行：发现不得透支回访预留（S3）。
- `due_revisit_count = 0`：发现可以使用全部采集预算。本轮新入集但没访问到的根留下，下一轮进入回访快照并受到预留保护。

新根帽 T3 的 20、回访帽 30，都只在各自的片里生效。名额不是“如果还跑得到那一阶段”。

回访请求同样受 `work_deadline`、回访阶段截止、每请求上限、回访 HTTP 余量及 `commit_guard` 的最小值约束。若一次回访请求超时，时间片停止；不得用剩余发现预算追补发现阶段，也不得重复无限重试。已过截止的阶段不发送新请求，未访问根保留到期状态和 `not_visited` 账目。

本轮新入集的根，`last_attempt_seq` 取当时全局序号，所以已存在且更早尝试序号的合格根先排；并发入集不改变同一租约下的序列化顺序。新根仍可能受回访片预算影响而留到下一轮。

### 11.3 一轮里的顺序

1. 原子 `begin`
2. `expireDue`
3. 分析片（若有积压）
4. 发现流和新根访问，遵守第 7 节和 S3
5. 回访片：按 S1 领取，处理 quote、回复和 `open` lookup
6. 若采集提前结束且仍有积压，可以用剩余时间继续按同一顺序分析。这是额外进度，不代替第 3 步的保证
7. 原子 `finish`

第 5 步没轮到的合格根保持 `not_visited`。这个标记说明欠账，不代替 S1–S3。

---

## 12. 反馈集

`classify(targetId)` 仍是 Feed 和 Overview 的唯一入口（F2）。

标签：`authored`、`mention` 来自 link；`reply`、`quote` 来自该目标的 `in_focal` scope。确认反馈用 F3 和 I1。纯回复、纯 quote 进入；mention 加 quote 只计一次；目标本人不进入。

默认 Feed 比分母宽：自发 ∪ 确认反馈 ∪ unresolved ∪ beyond_depth。宽列表的计数不是主分母。`reply` 筛选不含 pending 和 beyond_depth。

P4 仍未确认这个集合是不是总览主数字。未确认前，主数字位置必须标成暂定。

### 12.1 统计类，恰好一个

对每一篇确认反馈，按这个顺序判定，命中即停止：

| 顺序 | 类 | 条件 |
|------|----|------|
| 1 | `withheld` | `availability` 为 `deleted` 或 `unavailable` |
| 2 | `unknown_availability` | `availability` 为 `unknown` |
| 3 | `missing` | 没有有效分析 |
| 4 | `empty` | 有效分析的 validity 为 `empty` |
| 5 | `unsupported_lang` | validity 为此值 |
| 6 | `low_confidence` | validity 为此值 |
| 7 | `positive` / `neutral` / `negative` | validity 为 `ok` 且情绪为三者之一 |
| 8 | `invalid_analysis` | 其余情况。不变量成立时不应出现，但计入分类，避免悄悄丢弃 |

情绪分母只含第 7 类。第 1–6 类和第 8 类是未评分明细。`uncertain` 可以出现在分析行上，但不得再作为一个桶相加。`validity=empty` 的行即使情绪是 uncertain，也只计入 `empty`。

因此：

- 可用的空正文：只算 `empty`
- 墓碑帖，即使分析缺失或正文已空：只算 `withheld`
- `unknown`：只算 `unknown_availability`

F5：上述各类篇数之和等于确认反馈篇数。

聚合按 UTC `posted_at` 日期桶、按唯一 `post_id` 去重。令 `C` 为 F3 的确认反馈集合；`V+`、`V0`、`V-` 分别是 C 中唯一落入第 7 类的 positive、neutral、negative 帖。情绪百分比仅在 `|V+|+|V0|+|V-| > 0` 时定义，分母为三者之和；否则显示“无可评分样本”，不是 0%。未评分明细各桶互斥且总和加情绪三类恰好为 `|C|`。按日体积是该日 `C` 的 distinct 帖数；自发帖另列，绝不与确认反馈混成同一个主分母。主题计数是每个主题命中的 distinct 帖数，一帖可命中多个主题，因此主题各项之和可以大于 `|C|`，不得显示为互斥构成百分比。

主题热度：`availability=available`，有有效分析，validity 为 `ok` 或 `low_confidence`。一帖每个主题 +1，体积仍是 1。`unknown`、`withheld`、`empty`、`unsupported_lang`、缺失分析不贡献主题。P5 仍可推翻“低置信进入主题、不进入情绪混合”。上述是当前计算提案，不是已批准的产品分母；P3–P5 未确认前，UI 标记暂定口径，不得称为用户定稿。

体积按 `posted_at` 计确认反馈篇数，含未评分，不含仅 pending 和仅 beyond_depth。它不是情绪分母。图注必须说明：这是当前参数下的 `@satyanadella` 样本，不是整个 X，也不是全部微软话语；P1、P2、P4 未确认。

详情仍并列：已采集的 `in_focal` 回复数，和平台 `reply_count`。pending 与 beyond_depth 另计。旁支不画成该根的回复。

---

## 13. 删除与日志

D1、D2 不变。若获准处理真实数据，已观测到不可用 payload 后在单一事务中清空正文及任何保留的原始正文载荷、置 `availability`、阻止旧 payload 回写，并记不含正文的审计事件；Feed/详情隐藏正文，统计走 `withheld` 而不是 `missing`。r4 的“分析行不物理删除”只是当前草案行为，可能仍保留可识别的派生信息，不能视为符合删除条款。

保留 TTL、分析行和墓碑是否删除、适用条款、删除信号如何发现及执行时限，仍是 P11 和 E5。没有周期性全库对账，未再次取回的删除仍不可见。隐藏正文、删正文但留分析、或仅停止发布，都不是删除义务已完成。第一次把真实正文持久化之前，必须有 P11 和 E5 的书面决定，并明确派生分析及墓碑处置；缺任何一项即不做真实同步/存储。合成样本不是真实正文，也不证明 Live 合规。

日志可以有外部 id 和错误类别。不得有 bearer token，不得有帖子正文。

---

## 14. 分析版本、补偿、回归与评估计划

### 14.1 选择器

N1–N3 不变。有效版本暂定 `heuristic-lexicon-1`（T5）。同版本补洞不要求正文变化。版本升级造成的全体重算是另一件事，不代替补洞。

选择器按 N1 从分析表缺口算积压；公平游标和前置分析片提供可检查的处理机会，成功行才退出积压，错误行会在后续游标回绕时重试。S2 只在分析片内至少容得下一篇时保证先于 HTTP，不意味着任何一轮都能处理，也不保证积压最终清空；处理能力不足时由 `analysis_backlog` 明示。

### 14.2 启发式行为标准

在 P3 改定之前，按正文情绪描述，不按立场。UI 必须写成启发式和暂定。行为标准与 r3 相同：空白为 `empty`；无极性的受支持语言为 `neutral` + `ok`；无词典文字为 `unsupported_lang` 而不是 neutral；否定词作用于后随极性词；表扬加故障/等待/裁员为 `low_confidence`，不得 `ok`+positive；转述和中英极性冲突为 `low_confidence`。

主题分组仍是 `ai/copilot`、`windows`、`azure/cloud`、`security`、`layoffs/org`、`gaming/xbox`、`openai`、`regulation`，否则 `other`。

### 14.3 回归标准

这些断言是将来实现 `heuristic-lexicon-1` 时的回归合同（Q1）。没有执行，也不是标注实验。

| 用例 | 断言 |
|------|------|
| 明确英文赞赏 | positive，ok |
| “not acceptable” 一类 | negative，ok |
| “not good” | negative，不是 positive |
| 空正文 | 只产生 empty，不另计 uncertain 桶 |
| 阿拉伯文且无词典命中 | unsupported_lang，不是 neutral |
| “love waiting … crash, amazing” 一类 | 禁止 ok+positive |
| “Satya said this is great” 一类 | low_confidence |
| 中英极性相反 | 禁止 ok+positive |
| “the event is on Tuesday” | neutral，ok |
| 中文裁员负面句 | negative，主题含 `layoffs/org` |
| 明确正负 emoji | 极性一致，ok |

换词典必须换版本号。

### 14.4 独立质量评估计划（未执行）

R1/R2 要的是评估计划，不是把 14.3 叫成评估完成。本计划只定义未来步骤；当前不抽样、不标注、不收集真实帖。

1. **先冻结目标和准则。** P3 决定是正文情绪还是立场后，写版本化标注指南，定义正/中/负/不确定/空/不支持、讽刺、转述及冲突文本的判例；冻结 analyzer version、代码/词典 hash、样本框、指标、通过阈值和失效处理，再抽样。P3 改变即重写方案。
2. **抽样。** 暂定 40 条计划样本，按语言（en、zh、其他）、长度、否定、emoji、转述、混合文字分层，保留分层计数及随机种子。配额暂定：明确极性 8、否定 8、讽刺或表扬加故障 6、转述 6、混合文字 6、空/不支持文字 6。类别可重叠；如配额不足则记录缺层，不用重复样本补数。该样本不代表整个 X。
3. **双人标注。** 至少两位标注者在看不到模型输出的情况下独立标注全部样本；记录逐例标签、分歧及 adjudicator 的最终标签。报告原始一致率及有定义的 Cohen κ；小样本或类别不平衡下同时列出混淆矩阵，不以 κ 单值替代错误分析。
4. **比较与报告。** 在冻结测试集上报告三类情绪的逐类 precision/recall/F1、macro-F1、coverage（输出 ok 的比例）、low-confidence/abstain 比例、有效性分类混淆矩阵，并按语言/否定/转述/混合文字列分层结果。列出最重要误判案例、置信区间或小样本限制、与人工分歧。不得调参后仍把同一批数据称为独立测试集；调参则另留 holdout 或重做样本。
5. **判定。** 通过阈值尚未由用户批准。评估开始前必须预注册阈值；若未预注册或未达阈值，只能报告探索性结果，不得称“通过”或“已验证”。词典/模型更改后版本号与 hash 更新，并对冻结集重跑；不把旧版本指标移植给新版本。

真实正文标注还须先通过 P11、E5 并确认允许此用途；否则只可用经批准的合成/许可数据，且必须说明其代表性限制。计划和指标定义不是采集许可、不是已执行评估，也不证明质量。

---

## 15. Live 活动门槛

本表是唯一口径。r3 第 12 节里“token、数据库和发送开关齐全即可走 Live 存储”作废。每个门槛都要有明确的正向证据；“已讨论”“已决定”“没有发现阻断项”均不是授权或通过。

| 活动 | 必须同时具备的正向 pass evidence | 缺证据时 |
|------|-----------------------------------|------------|
| 阅读合成 Demo | 用户对本设计的明确书面批准；实现范围明确；运行环境被标为 Demo，且不含真实正文、不发 X | 不建、不读 Demo |
| 阅读既有 Live 库中的行 | 用户明确选择 Live 读取；已确认所连接数据库的身份/环境及来源；对真实正文的显示、保留限制已有 P11/E5 决定；读取路径已证明不发 X、不回退到 Demo | 返回明确错误与空结果，不读取、不回退 |
| 任何 X HTTP，含能力探测 | 独立验证任务的明确书面授权，记录 account/environment、端点和字段、请求类型、调用上限、负责人、批准时间与失效/撤销条件；有效 token 和发送开关；按任务要求核实 E1、E4 | 不发请求。P0 或实现已批准都不能替代本授权 |
| 真实同步并持久化真实正文 | P0 对确切设计版本的书面批准；实现范围正向批准；独立探测授权（若所用端点尚未核实）；E1 的逐端点能力/认证/配额证据；E2 的窗口证据或明确未知记录及不声称补齐的文案；E4 的鉴权、DB、迁移和 deadline 实证；P11 与 E5 对正文、派生分析、保留和删除均有书面决定；部署环境中 token、DB identity、发送开关各自通过正向 preflight | 任一项缺少、未知、过期或撤销，即不发请求、不落真实正文 |
| full-archive | 明确不调用 | E3 不适用，不是“已通过” |
| 宣布 Live 覆盖验收通过 | P10 书面列明必须流集合、深度/边界、每流通过条件和允许误差；附带某个有界验收运行的逐流证据及未覆盖计数；每个必须流完成且无未解释缺口，由授权人明确接受该报告 | `partial`、`succeeded`、有令牌或“未发现问题”都不能替代验收 |
| 对外发布 | 上述验收正向接受；P11/E5 的发布与保留许可；明确发布版本、环境、数据范围和授权时间 | 不发布 |
| 只在私有库保存真实正文、先不发布 | 与真实同步/存储相同，需 P0、E1、E2、E4、E5、P11 的运行前正向证据；E3 不适用 | “不发布”不豁免 |

每项 evidence record 至少包含：活动类型、设计版本、环境/数据集、范围、肯定结论、证据链接或报告、批准人、时间、有效期及撤销状态。运行前重新检查有效期和撤销状态；任一字段不存在或证据相互矛盾时 fail closed。设计审查通过不代表用户已授予上述任何活动许可。

E1 未验证时：真实同步不运行。阅读已有行仍然可以不发请求。这两件事不再共用“Live 不运行”这一句。

调用次数公式仍只用于将来对照账单，不写美元：用户查询 1 次，加上各流页数、重试和 token 重扫。逻辑页数不是 HTTP 次数，也不是账单。

---

## 16. 租约

### 16.1 原子领取

`begin` 是对 `sync_lease` 那一行的一次加锁更新，整段提交或整段失败：

1. 锁住这一行。
2. 若 owner 非空且 `expires_at > now`：回滚，返回 409 和该 job id、到期时间。不插入新 job。
3. 若 owner 非空且已到期：在同一事务里把该 job 标为 `interrupted`，错误 `lease_expired`，写 `finished_at`。
4. 插入新的 `running` job。
5. `epoch` 加 1，owner 设为新 job，`expires_at = started_at + max_runtime + grace`。
6. 提交。调用方只拿到 `(job_id, epoch)`。

并发的两个 `begin`：锁让第二个看见第一个的未过期 owner，得到 409。L1 由这次更新保证，不由“先看一眼再插入”保证。

不存在一个可以单独调用、然后授权稍后写入的“检查所有权”接口。

### 16.2 写入防护

`withLease(job_id, epoch, mutations)` 是唯一的共享写入路径。它在同一事务里：

1. 锁租约行。
2. 要求 owner、epoch 都匹配，job 仍是 `running`，且 `expires_at > now`。
3. 应用 mutations。
4. 一起提交，或一起回滚。

检查失败：回滚，返回失锁，帖子、边、scope、checkpoint、回访、lookup、分析、job 状态都不变。

因此“检查时还是 owner，暂停到新任务接管后再写”不会留下迟到数据。旧 epoch 的 heartbeat 同样失败。

`finish` 使用同一防护。只有 owner 和 epoch 仍匹配时才写最终状态并清空 owner。否则不动租约，也不改后继任务。

页面、边和 scope 的写入都走这条路径，不只是 checkpoint。

lookup continuation、分析游标及失败记录同样是共享状态，必须使用该路径。HTTP 不在事务里；其响应只能作为候选输入，不能在 lease 校验之外直接写库或继续发下一跳请求。

将来的内存存储也必须用同一把锁包住 `withLease`。不允许 Demo 用更弱的“先检查再写”。这是协议要求，现在不实现。

### 16.3 工作截止与在途请求

`work_deadline = started_at + max_runtime - reserve`。

每个请求开始前必须重新计算所属阶段的 `lane_deadline`、`work_deadline` 和剩余请求数。客户端需要一个可中止的总请求 deadline（覆盖连接及响应等待，而非仅 socket idle timeout）；发送前设：

`request_timeout = min(per_request_cap, work_deadline - now - commit_guard, lane_deadline - now - commit_guard, host_request_deadline - now)`

`host_request_deadline` 仅在 E4 已知时可用；未知时不能因此放宽本设计的较短 deadline。若任何剩余值 ≤ 0、所属阶段请求数为 0、或无法为响应提交留出 `commit_guard`，不得发请求。发现阶段的 `lane_deadline` 是扣除尚未消费回访预留后的截止；因此即使请求仍可在全局截止前返回，也不能越过回访预留。每个 5xx 重试都重新计算全部剩余值并单独扣预算。429 不睡眠、不重试。

超时、取消或收到响应时已失锁：丢弃响应，不提交该页；区间保留上一成功提交后的 token。收到正常响应后，先检查租约仍有效，且 `min(work_deadline,lane_deadline)-now >= commit_guard`，再经 `withLease` 提交数据。若检查或提交失败，整个页回滚、token 不前进。租约失效后的旧任务不得续发下一请求。

heartbeat 可以把 `expires_at` 续到 `min(now + lease, started_at + max_runtime + grace)`，不能更远。续租不等于可以把工作做到 `work_deadline` 之后。健康任务在 `started_at + max_runtime` 之前完成收尾。死掉的任务最迟在 `started_at + max_runtime + grace` 被下一次 `begin` 回收。

暂定：运行 25 秒，收尾预留 2 秒，宽限 5 秒，租约上限因此是 30 秒；发现/回访在有到期根时各分配采集片的一半。T11 的单请求 cap、单篇分析预算和 `commit_guard` 必须在实现前配置为正值且小于对应阶段预算，不能用 0 代表无限。以上都不是宿主测量值或已批准参数。宿主更短时，任务会被杀死，开放区间停在最后一次成功的页提交上；不得宣称时限可靠。

---

## 17. 任务状态

| status | 何时 |
|--------|------|
| `failed` | 身份失败，或任何流成功之前失败 |
| `partial` | 已开始的流被截断/失败、checkpoint 为 `recovery_required`、存在分析积压，或预算停在中途 |
| `succeeded` | 已开始的流都 `complete`，且没有分析积压。必须同时显示 U2 |
| `interrupted` | 租约被后继 `begin` 回收 |
| `running` | 该 job 是租约 owner 且未过期 |

`pending_ancestor` 不单独把任务打成永久 `partial`，但计数必须可见。`succeeded` 不是全量声明。

状态改变只用 `POST /api/sync`。宿主路由鉴权仍是 E4。未验证前把该路由当成未保护。

---

## 18. 取代关系

PLAN 里 r3 已经废止的句子继续作废：边行上的目标外键、link 上的 reply/quote 分母、按页提升高水位、可选重叠、空结果退役、只在正文变化时补分析、无租约的 running 唯一行、partial Live 默认放行、把搜索窗口写成约 7 天。

r3 作废的句子见第 1 节。

r4 对“第 K+1 轮必然选中未选根”的推断由第 10.3 节取代。全局 `work_deadline` 不再是发现请求的唯一上限，按阶段 deadline 和 commit guard 限制请求，见第 11、16 节。N12–N15 的条款和状态见 disposition。

未点名的产品方向、官方 API、Demo 不得冒充 Live、v1 排除项，继续有效。

---

## 19. 将来的验收场景

仍是义务清单，不是已经跑过的测试。P0 未通过，现在不写这些测试。r3 的 1–35 继续有效，并按本文件改解释：场景 25 的租约恢复必须满足 L1 和 L3，而不只是单线程下的过期判断。r4 的 36–49 继续有效，但按本文件的条件式公平性和正向 gates 改读。下面是本轮新增的。

36. 两个并发 `begin`：恰好一个 `running`，另一个 409。不存在两个 owner。
37. 旧 epoch 在新任务接管之后的 heartbeat 和内容写入都被拒绝，库里没有旧任务的迟到帖或边。
38. 工作截止剩余时间不足时不发请求。超时的响应不产生页提交。收尾预留不被在途请求占用。
39. quote 的帖、边、scope 与 checkpoint 同一次提交。提交前崩溃则高水位不动，重试不丢不重。提交后崩溃则 scope 已在，反馈可见。
40. 发现页的 link、入集与 checkpoint 同一次提交。提交前崩溃则根不会从增量里消失却又不在回访集。
41. 回复页的提交集合不含 `out_of_focal` 旁支。
42. 两次同步之间跨过 TTL：下一次开头根变为 `expired`，无需访问。发现流再次见到它则新开窗口。没有再次见到则不被领取。
43. 30 个持续失败的根占用一轮名额之后，一个 `last_attempt_seq` 更早且仍到期的根在下一轮排序上先于刚尝试的根；只有回访片实际运行且至少能完成一次尝试时，才断言某个根获得机会。
44. 已有分析积压时，即使发现流本身会用完全部采集时间，至少一篇积压分析也在任何 HTTP 之前落库。
45. 作者 ID 与目标 ID 都已知且不同、handle 却相同：不是目标作者，不写 `authored`，不因此排除出反馈。
46. 空正文只计入 `empty`；墓碑只计入 `withheld`；`unknown` 只计入 `unknown_availability`。三类互斥。确认反馈各类之和等于篇数。
47. 第一次空访后的 `next_visit_at` 是 `baseInterval`（暂定 12 小时），不是 24 小时。第三次起才是 48 小时。
48. E1 未验证时不发真实同步。阅读已有 Live 行不发 X。不调用 full-archive。
49. 任务开始时已有到期回访根：发现阶段的请求数、请求超时及累计用时不超过未预留给回访的那一半；单个请求跨越发现 deadline 即不得发出。
50. pagination token 首次失效时，仅在原 `lower_bound` 上重扫，水位不前进且按外部 id 去重；第二次失效置 `recovery_required`，原区间仍可恢复。
51. 页面提交前崩溃时帖子关系、enroll、ancestor lookup 和 checkpoint 全部回滚；提交后崩溃时每个后续工作项均可从持久行恢复。
52. lookup 返回后租约已被新 epoch 接管：旧响应不得写父帖、边、scope，不得标 `resolved`，不得发 next-hop；新 owner 可重新读取 `open` 行。
53. 当前 lookup 在 lease 有效时返回：父帖/边/scope、当前任务 `resolved` 和下一跳 `open` 行同事务提交；任一必需写失败则整笔回滚。
54. 发现请求虽可在全局截止前完成但会越过回访 `lane_deadline` 或 `commit_guard`：不发送；其余回访时间/HTTP 预算未被占用。
55. 回访预算每轮只分配一个调度名额时，静态有限的合格集合按 `last_attempt_seq` 逐步轮转；无回访片或无名额的轮次不声称有选中保证；获得名额不等于请求成功。
56. 分析积压按游标循环；最早一条分析失败时，游标前进，其他待分析行继续获得尝试机会。未成功分析的行一直保留在 N1 定义的积压中。
57. 用户给出全部正向 gate evidence 时才可进入对应活动；分别缺少 P0、独立探测授权、E1/E4、P11/E5 或 P10 时，真实请求/存储/验收/发布各自被拒绝。
58. `C`、情绪分母、日体积和多主题帖子按 §12.1 公式计算；所有统计桶相加等于 `|C|`，主题计数允许因多主题而大于 `|C|`。
59. 对未再取回的已删除内容，系统不声称已发现或删除；分析质量计划的步骤和指标存在，但无执行数据时不得写成评估通过。

---

## 20. 明确不做

- 不在本阶段发 X 请求、不探测、不收集 token、不安装依赖、不写产品代码、不跑测试、不部署、不合并。
- 不把 P1–P11 或 T1–T11 写成用户已确认。
- 不把未获得肯定授权的活动当作已批准；不把缺少阻断证据当成通过。
- 不把 14.3 的回归标准写成质量评估已完成。
- 不估算美元成本。
- 不修改、回滚或删除 `015eb0b` 的审查提交，也不改未提交的脚手架。
- 不把 Copilot 的实现分支并入。
