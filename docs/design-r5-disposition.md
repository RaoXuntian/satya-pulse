# R4 审查逐项处置（设计 r5）

> **历史快照，不是当前实现依据。** 用户已于 2026-11-06 接受 R5；当前计划与技术合同分别为 [Plan.md](../Plan.md) 和 [Design.md](../Design.md)。下方保留原文，其中批准状态、权威声明及取代关系均为历史记录，不能覆盖英文终稿。外部验证与执行授权仍以英文终稿的门槛为准。

权威设计为 [`design-r5.md`](design-r5.md)，待确认项为 [`open-decisions.md`](open-decisions.md)。本文件只处置 R4 审查意见。R4 审查正文未单独出现在本工作树；对其余开放项，按任务提供的 R4 verdict 摘要及 N12–N15 原文摘要逐项核对。以下引号标明摘录来自任务提供的 R4 verdict，或来自 r5 的可核对设计合同。

**状态只表示设计文档。** Addressed 不代表实现、测试、外部能力、合规或质量评估已完成。除 N4、N6、N8、N9、N11 外，R4 指定的 Partials 仍保留为整体 Partial，避免把写出算法说成覆盖已经成立。

## 1. Finding-by-finding disposition

| 项 | R4 意见（摘录） | r5 处置 | 设计状态 |
|---|---|---|---|
| **#3 增量与分页恢复** | “incremental/pagination recovery residual” | §4 C13–C14、§6 定义开放区间元组、冻结下界、当前 pass candidate、单 generation 一次自动重扫、第二次失效后的 `recovery_required` 和人工启动新 generation。每页关系/待办与 token 同事务提交。平台 token/索引行为仍属 E1/E2。 | **Partial**：恢复协议更可检查；端点返回、索引窗口及真实覆盖未验证。 |
| **#4 回访公平** | “revisit fairness residual” | §4 S5、§10.3 使用 lease 内递增 `last_attempt_seq`，将开始尝试的失败/中断也轮转；未选项只获得排序优先。保证明确限定在静态有限合格集、回访片运行且每片至少完成一次尝试等前提下。P7 与资源参数未确认。 | **Partial**：处理了固定失败前缀；不声称无条件选择、成功或覆盖。 |
| **#6 同步生命周期 / request deadline** | “sync lifecycle / request deadline residual” | 保留 §16.1–16.2 原子领取及所有写入的 `withLease`。§11、§16.3 为发现/回访分别设 lane deadline；每次请求以全局、阶段、提交保护、单次 cap 的最小剩余值为总 timeout。E4 宿主时限未知。 | **Partial**：设计限时完整；宿主能否履行及参数安全性未验证。 |
| **#8 删除与 ToS** | “deletion/ToS residual (honest limits OK; don't fake closed)” | §4 D3、§13 区分已观测不可用后的工程动作与履行删除义务；明确未再次取回的删除不可知，派生分析/墓碑/期限待 P11、E5。真实数据持久化继续被挡住。 | **Partial（保留）**：没有把隐藏正文或清正文写成合规证明。 |
| **#9 分析质量计划** | “analysis quality plan residual (plan, not fake eval)” | §14.4 增加冻结样本与 hash、分层抽样、双盲双人标注、分歧仲裁、混淆矩阵、逐类 F1/macro-F1/coverage、分层报告和预注册阈值。明确计划未执行，阈值未批准。 | **Partial**：计划有可检查步骤；无数据、无实际评估或已批准通过标准。 |
| **#10 统计** | “stats residual” | §12.1 明确 distinct `post_id` 集合、UTC 时间桶、情绪分母、未评分互斥桶、主题多重计数规则；P3–P5 仍未确认且 UI 必须标暂定。 | **Partial**：计算规则写明；产品语义/分母仍未获用户决定。 |
| **N3 分析补偿调度** | “analysis catch-up scheduling residual” | §4 AN1、§5.5、§11.1 用持久循环游标保证失败行不固定占队首；`analyses` 仍是完成依据，只有当前 hash/version 成功写入才离开积压。初始片先于 HTTP；剩余时间可额外 catch-up。 | **设计合同已补；运行能力未验证**：明确不保证处理能力足够或最终清空。 |
| **N4 租约原子性** | R4 verdict 已列为“Addressed already (keep)” | §4 L1–L4、§16.1–16.2 保留单行原子领取、owner/epoch 同事务复查、过期回收及迟到写入回滚；lookup、游标和错误记录也使用该路径。 | **Addressed（设计）**：未实现、未测试。 |
| **N5 checkpoint 不得越过待办** | “checkpoint must not advance past unpersisted relations/follow-up work” | §4 C9/C12/C13、§7 将帖子、可确定关系、scope、入集、缺父 lookup 任务与本页 token/checkpoint 纳入同一 `withLease` 事务；事务前崩溃全不提交，事务后崩溃从持久任务恢复。 | **Addressed（设计）**：页提交是完整可恢复单位；不等于 API 已返回所有后续数据。 |
| **N6 到期后重新入集** | R4 verdict 已列为“Addressed already (keep)” | §4 R5–R7、§10 保留惰性到期、仅发现流再次见到才重新开窗口、未再次发现则不领取。 | **Addressed（设计）**：P7 的暂定覆盖边界仍未确认。 |
| **N7 回访/分析饥饿** | “revisit/analysis starvation / fairness” | §10.3 的序号轮转和 §11 的分析游标及分片预算提供条件式机会；§10.3 明确不再承诺“下一轮一定选中”。未执行回访片或分析能力不足时欠账必须显示。 | **Partial**：消除设计中的固定前缀/head-of-line；不保证无资源运行时进度、无限新增负载下的固定完成时间或覆盖。 |
| **N8 作者身份** | R4 verdict 已列为“Addressed already (keep)” | §4 I1、§9 保留双方 ID 已知时只比较 ID；handle 降级只用于 ID 缺失。 | **Addressed（设计）**：实现行为未验证。 |
| **N9 互斥未评分桶** | R4 verdict 已列为“Addressed already (keep)” | §4 F5、§12.1 保留优先级单分类；`unknown`、空正文、不可用墓碑各落一个明确类别。 | **Addressed（设计）**：统计实现未验证。 |
| **N10 Live read/sync/store/accept gates** | “unify Live read / sync / store / accept gates” | §4 M1–M4、§15、`open-decisions.md` §4 对 Live 读取、探测、同步/持久化、验收、发布分别要求肯定授权和证据；缺项/未知/过期/撤销均 fail closed。 | **Addressed（设计）**：当前没有相应授权或 E1–E5 证据，故无活动被放行。 |
| **N11 空访间隔** | R4 verdict 已列为“Addressed already (keep)” | §4、§10.4、§19 场景 47 保留先加 streak，再按 `min(48h, 12h * 2^(streak-1))`；数字仍是 P8 暂定值。 | **Addressed（设计）**：P8 未获确认。 |
| **N12 lookup 后的 lease-safe continuation** | “After lookup returns, define atomic continuation of ancestor/next-hop work vs stale job state (lease-safe).” | §4 L6、§8、§16.2 定义 response 仅作候选输入；同一事务重验 owner/epoch/job/lookup，写父帖、边、scope、next-hop 并关闭当前任务。失锁、超时或任一写失败不落库，open 任务可重试。 | **Addressed（设计）**：调用链未实现/测试。 |
| **N13 reserved-budget request timeout** | “Request timeouts must not only follow global `work_deadline` … constrain in-flight request timeout by remaining reserved budget.” | §4 S4、§11.2、§16.3 对请求超时取全局、所属 lane、`commit_guard`、单次 cap 等剩余值的最小值；发现不能透支回访 deadline 或 HTTP 保留额。 | **Addressed（设计）**：T11 数值和 E4 实际宿主截止未验证。 |
| **N14 错误的“下一轮必选”推断** | “‘Must select next round’ inference is invalid — correct the claim/algorithm.” | §10.3、§18、场景 43/55 将保证改为排序优先；明确仅在回访片执行且完成尝试的条件下获得机会，删去无条件必选结论。 | **Addressed（设计）**：有条件的有限集合论述，不外推为运行保障。 |
| **N15 结论不等于执行权限** | “‘Already concluded/decided’ ≠ permission to execute; add positive pass criteria for gates.” | §4 M4、§15、`open-decisions.md` §4 要求按活动记录肯定授权、对象/环境、证据、批准人、时间、有效期和撤销状态；各阶段授权不能互相代替。 | **Addressed（设计）**：P0 仍未通过，且尚无任何活动授权。 |

## 2. 关键证据摘录

下列短引文用于定位可独立核查的合同；不是运行证据。

- **分页恢复（§6）：** “普通失败恢复继续当前 token；token 明确失效时，当前 generation 将 token 置空并从同一冻结下界开始一次完整 pass”。
- **Checkpoint（§7）：** “任一必需写入失败则整页回滚，checkpoint 不动”；“未完成的 lookup 靠 `open` 任务行恢复，不靠本轮内存”。
- **回访公平（§10.3）：** “这只保证排序优先，不保证一定执行。”
- **分析补偿（§11.1）：** “是否积压始终以 `analyses` 表和当前 hash/version 为准”；“本设计提供公平机会与可见欠账，不承诺最终清空。”
- **请求 deadline（§16.3）：** `request_timeout = min(per_request_cap, work_deadline - now - commit_guard, lane_deadline - now - commit_guard, host_request_deadline - now)`。
- **删除限制（§13）：** “未再次取回的删除仍不可见”；“隐藏正文、删正文但留分析、或仅停止发布，都不是删除义务已完成。”
- **质量评估（§14.4）：** “计划和指标定义不是采集许可、不是已执行评估，也不证明质量。”
- **Live gate（§15）：** “每个门槛都要有明确的正向证据；‘已讨论’‘已决定’‘没有发现阻断项’均不是授权或通过。”
- **N12（§8）：** “旧 epoch 响应即使比新任务先返回，也因步骤 1 失败而不能写入、关闭任务或发下一跳请求。”
- **N14（§10.3）：** “未选根在下一轮排序上先于本轮已尝试的根”；不含“下一轮必选”的断言。

## 3. 尚未关闭的边界

1. 设计文本没有运行过；本任务不实现代码、不写测试、不执行 X 请求。
2. P1–P11、T1–T11 均未获用户确认；E1、E2、E4、E5 未有验证证据，E3 对 v1 不适用。特别是 API pagination/indexing 能力、宿主实际时限、私有库中的真实数据授权及真实正文/派生分析删除规则，不能被本 disposition 宣称已通过。
3. #3、#4、#6、#8、#9、#10 和 N7 仍按上表保留 Partial。回归场景是将来的义务，不是已执行证据。
4. P0 仍关闭。没有设计通过、实现许可、探测许可、真实存储许可、验收接受或发布许可。
