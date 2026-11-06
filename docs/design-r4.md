# Satya Pulse 设计 r4（工程契约）

> **历史快照，不是当前实现依据。** 用户已于 2026-11-06 接受 R5；当前计划与技术合同分别为 [Plan.md](../Plan.md) 和 [Design.md](../Design.md)。下方保留原文，其中批准状态、权威声明及取代关系均为历史记录，不能覆盖英文终稿。外部验证与执行授权仍以英文终稿的门槛为准。

状态：**供审查，不是实现授权。** P0 未通过。在用户明确书面批准本设计之前，不得写产品代码、不得安装依赖、不得跑实现测试、不得做 Demo、不得部署、发布或合并。

本文件是工程契约的权威文本，取代 `docs/design-r3.md`。与 `PLAN.md` 或 r3 冲突时以本文件为准。r3 和 `docs/copilot-design-review-r3.md` 保留作审查基线，不删除。逐项处理见 `docs/design-r4-disposition.md`。待确认项见 `docs/open-decisions.md`。Live 活动只认本文件第 15 节的表；其他文件不得用更宽的句子放行真实同步。

审查意见不是测量结果。下面的不变量是本设计的规则。写着“未验证”的外部事实，没有新证据。

---

## 1. 相对 r3 修订了什么

r3 的这些部分继续有效：全局边与 scope、反馈集不再引用不存在的 link relation、区间排空前不提升高水位、token 在同一下界重扫、空结果不退役、`needsAnalysis` 不看正文是否变化、Demo 不回落成 Live 的反向、`succeeded` 不是全量声明。

r3 里下面几句作废，因为它们和自己的别的句子冲突，或保证不了所写的不变量：

| r3 的写法 | 问题 | r4 |
|-----------|------|----|
| `begin` 先查询再插入 | 两个并发请求可以都看到“没有有效任务” | 第 16 节，单行租约的原子领取 |
| 只检查 checkpoint 和 `finish` 的所有权 | 检查通过后暂停，仍可能写入帖子和边 | 所有共享写入都在同一次原子提交里复查租约 |
| C9 只要求先写帖子 | quote 可以先抬高水位，scope 还没落库，反馈永久不可见 | 第 7 节，页提交单位 |
| §14 把 enroll、分类放在流排空之后 | 崩溃点不可恢复 | enroll、scope、lookup 任务与 checkpoint 同一次提交 |
| 只有访问结束才把根标成 `expired`；`active` 的 enroll 不改期限 | 跨过 TTL 的根永远不进重新入集分支 | 第 10 节，先惰性到期 |
| 失败根的 `next_visit_at` 不变，并按该时间排序 | 失败前缀占满名额 | 按 `last_attempt_at` 排序，失败仍保持到期 |
| 分析放在采集之后，没有预留 | 采集可以每轮耗尽截止时间 | 有积压时，分析在任何 HTTP 之前占用保护时间片 |
| 双方任一 ID 或 handle 命中即本人 | 不同作者 ID 会被缓存 handle 排除出反馈 | 第 9 节 |
| `empty` 与 `uncertain` 可同时计入未评分 | 分项相加会重复 | 第 12.1 节，互斥完备分类 |
| token、数据库、发送开关齐全就可以走 Live 存储 | 和“E1 未验证则 Live 不运行”以及 P11 的措辞不一致 | 第 15 节唯一门槛表 |
| 空访间隔 `base * 2^streak`，streak 先变成 1 | 首次空访是 24 小时，与“12 小时起”矛盾 | 第 10.4 节 |

---

## 2. 本设计决定什么，不决定什么

工程契约在本文件里闭合，供审查，不是开工许可：原子租约与写入防护、页提交单位、惰性到期与再入集、回访和分析的公平调度、作者身份、未评分分类、Live 活动门槛、在途请求不得吃掉收尾预留。

不由本文件代用户拍板：P1 回复深度、P2 quote 展开、P3 情绪含义、P4 主分母、P5 低置信统计、P6 资源帽、P7 成员资格期限、P8 间隔数字是否接受、P9 手动同步频率、P10 部分 Live、P11 保留与删除。暂定值都不是定稿。

不由本文件宣称成立：E1 端点权限与价格、E2 搜索窗口、E4 宿主数据库、鉴权和时限、E5 条款。E3（full-archive）对 v1 **不适用**，不是一项必须通过的能力。E6 只记录本阶段没有探测，不是能力门槛，设计批准也不等于可以自行探测。

可调参数 T1–T10 让状态机有确定输入。它们不是覆盖承诺，也不是用户已确认的产品参数。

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
| C4 | pagination token 失效时，在同一 `lower_bound` 上整段重扫并去重。同一次 drain 最多自动重扫一次。排空前不提升高水位。 |
| C5 | 时间游标只在新开区间时减去重叠并冻结。恢复时不重复减。雪花 ID 用整数比较，不加重叠。`"99"` 与 `"100"` 的较大者是 `100`。 |
| C6 | 页上限、HTTP 预算或时间预算打满而仍有下一页：区间保持开放，状态 `truncated`。不是 `complete`，也不是“零结果”。 |
| C7 | 401/403 不重试、不提升高水位，状态 `failed` / `permission_denied`。不是“零互动”。 |
| C8 | 429 不在本次请求里睡眠或立刻重试，保留 token。5xx 对同一 token 立刻重试一次，计入 HTTP 预算；仍失败则保留 token。 |
| C9 | 一页的 checkpoint 与该页的保留数据在同一次 `withLease` 里提交。提交集合见第 7 节。任一必需写入失败则整页回滚，checkpoint 不动。 |
| C10 | 原始候选不是提交集合。`out_of_focal`、`different_conversation`、纯转帖不新建帖、边或 scope。 |
| C11 | 分析行不属于页提交。页提交一旦使帖进入工作集，以后只靠 `needsAnalysis` 补分析。 |
| C12 | lookup 的网络调用不在页事务里。缺失父 id 的持久化任务行才是恢复点，并且必须进同一页提交。 |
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
| S1 | 到期根按 `last_attempt_at` 升序、再按 `root_external_id` 升序领取。一次尝试结束（成功、空、失败）都把 `last_attempt_at` 写成 now。因此上一轮被选中的根，下一轮排在仍到期且戳记更早的根后面。 |
| S2 | 任务开始时若分析积压非空，并且在工作截止前至少容得下一篇分析，则这篇分析在任何 HTTP 之前落库。 |
| S3 | 任务开始时若已有到期回访根，发现/新根阶段不得使用回访预留的 HTTP 次数和时间。 |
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
| L1 | 领取租约是对单行租约记录的一次原子更新。并发 `begin` 恰好一个成功，另一个 409。 |
| L2 | 过期租约在同一次成功的 `begin` 里把旧任务标成 `interrupted` / `lease_expired`。不会永久 409。 |
| L3 | 共享数据的每一次写入都在同一事务里复查 `owner` 与 `epoch`。失锁则整次回滚。旧任务的迟到 `finish` 不能修改新任务。 |
| L4 | 不用“凡是 `running` 就必须唯一”的索引代替租约行。 |
| L5 | 在途 HTTP 的超时不超过工作截止剩余时间。剩余时间 ≤ 0 时不得发请求。超时或失锁后的响应不提交。 |
| M1 | 读已有 Live 行、发 X 请求、写入真实正文、验收、发布，是不同的事。门槛只以第 15 节为准。 |
| M2 | 要求读 Live 但库打不开：错误加空结果，`usedSampleData=false`。不得改读 Demo。 |
| M3 | Demo 不发 X。本阶段不打开 Live 发送开关，不探测。 |
| D1 | 只有本次 payload 表明删除或不可用时才清正文。没有全库对账。 |
| D2 | 不可用期间旧正文不得写回。UI 不展示正文。统计类是 `withheld`，不是 neutral，也不是 `missing`。 |
| U1 | `not_run`、`failed`、`visit_failed`、`pending_ancestor` 禁止渲染成“0 条回复”。 |
| U2 | `succeeded` 只表示本轮已开始的流已排空且没有分析积压。不是全量覆盖。公平调度的欠账必须仍出现在 `not_visited` 或积压计数里，不能被这句话盖住。 |
| Q1 | 第 14.3 节是实现期回归标准，不是质量评估。第 14.4 节是尚未执行的评估计划。二者都不证明准确率。 |
| I1 | 目标与作者的外部 ID 都已知时，只比较 ID。ID 不同则不是目标作者，即使 handle 相同。缺 ID 时才用 handle。采集时的 `authored` 与统计时的排除使用同一个函数。 |

---

## 5. 数据模型

r3 第 5 节的帖、link、边、scope、分析、checkpoint、回访、job 继续有效，并加上下面两条。仍然没有 `posts.kind`，没有 `posts.watch_target_id`，边表没有 `watch_target_id`。

### 5.1 租约行

每个存储恰好一行 `sync_lease`：`owner_job_id` 可空，`epoch` 单调整数，`expires_at` 可空。

这是唯一的串行化点。job 表可以留下多条历史行，但只有租约行上的 owner 和 epoch 能写入。

### 5.2 `ancestor_lookups`

唯一键 `(watch_target_id, root_external_id, missing_external_id)`。`status`：`open | resolved`。`created_at`。

这是可恢复的待办，不是第二套产品队列，也不是后台线程。页提交把 `open` 行写进去。之后的访问读这些行再决定是否发 lookup。

### 5.3 回访行增加的字段

`last_attempt_at` 可空。入集和每次尝试结束时写入。排序用它，不用它代替 `next_visit_at` 的到期判断。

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

---

## 6. 区间状态机

本节的比较、重叠、失败和预算停止与 r3 的区间规则相同，受 C1–C8 约束。规范性例子不变：旧高水位 10；第 1 页 100、90，token T2；失败后 `completed_through` 仍是 10；恢复查询是 `since_id=10` 且 token=T2；token 失效后在下界 10 上重扫；只有无下一页时高水位才变成 100。

时间例子不变：新区间下界是 `T - overlap`，失败后再进入仍是这个下界，不是 `T - 2*overlap`。T1 的 30 分钟未验证，UI 不得声称它覆盖索引延迟。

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

lookup 的网络调用发生在页提交之后，读 `ancestor_lookups` 中 `open` 的行，并受第 11 节的回访预算约束。返回后用另一次 `withLease` 重算 scope：可以升为 `in_focal` 或 `beyond_depth`，也可以在父链证明为旁支时删掉该根的 scope。删 scope 不删其他根的 link（A5）。查不到则保持 pending（A4）。因为 id 上限没发出去的，保持 `open`，覆盖记 `ancestor_lookup_capped`。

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
| 没有行 | 新建。`enrolled_at=now`，`expires_at=enrolled_at+ttl`，`next_visit_at=now`，`empty_streak=0`，`last_attempt_at=now`，`status=active` |
| `expired`，且这次是发现流再次见到 | 新窗口：上述字段全部按新建重写。这就是 P7 暂定的“到期后再发现则重新入集”，现在走得到 |
| `active` 且 `expires_at > now` | 不改期限、streak、`next_visit_at` |
| `expired`，但不是再次发现 | 保持 `expired` |

ttl 暂定 14 天、从入集起算、不滑动。**14 天不是可检索窗口，也不是完整性保证。** 未再次出现在发现流里的到期根不会被回访补上（R7）。

### 10.3 领取

先 `expireDue`。合格条件：`status=active` 且 `expires_at > now` 且 `next_visit_at <= now`。

排序：`last_attempt_at` 升序，再 `root_external_id` 升序。取回访时间片和 HTTP 预留容得下的前若干个，并且不超过 T3 的回访帽。本轮已经在新根片里访问过的根不再进这批。

尝试结束时：

- 一律 `last_attempt_at = now`
- 有新 scope 或新帖：`empty_streak=0`，`next_visit_at = now + baseInterval`。不延长 `expires_at`
- 完成的空访问：按 10.4 推迟 `next_visit_at`，增加 streak
- 失败：不增加 streak，`next_visit_at` 保持到期（仍 `<= now`）。因为戳记已更新，下一轮它排到更早戳记的根后面，不能靠“一直是最早到期”占满名额

缺少 `conversation_id` 的失败不发 HTTP，但仍然消耗一个名额并更新戳记，所以也会轮转，不会永久占据前缀。

S1 的直接后果：设合格根 H 在第 K 轮没被选中，第 K 轮选中的根都已把戳记写成那一轮的时间。第 K+1 轮开始时 H 仍合格，则 H 的戳记更早，排在那些根前面。回访帽至少为 1 且回访片会运行时，H 在第 K+1 轮被选中。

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

任务开始时计算积压（N1）。积压为空：分析片长度为 0。

积压非空：分析片长度为 `usable` 的 20%，并且发生在任何 HTTP 之前。片内顺序：确认反馈、自发、pending、beyond_depth；同一层内 `posted_at` 升序，再 `external_id` 升序。先写旧的，避免每轮只处理最新帖。

每一行分析自己用 `withLease` 落库之后才算消耗名额。片内积压清空：剩余时间并入采集。片结束仍有积压：停在这里，记 `analysis_backlog`，任务至少 `partial`。

若工作截止前连一篇都写不下：记 `analysis_not_run` / `no_time`，不得假装有进展。只要写得下，S2 要求这篇出现在第一条 HTTP 之前。

采集耗尽自己的时间，不能取消已经在前面发生的这一片。

### 11.2 采集片如何拆开

分析片实际用掉的时间从 `usable` 里扣掉，剩下的是采集时间。HTTP 总预算是 T4 的暂定 80，分析不占用 HTTP。

在发现之前做快照：`expireDue` 之后、尚未读取时间线之前，数已经合格的回访根 `due_revisit_count`。

- `due_revisit_count > 0`：采集 HTTP 的一半和采集时间的一半预留给回访。发现和新根只能用另一半。发现提前结束（没有更多页，或新根帽已满且流已排空）时，剩下来的可以转给回访。反向不行：发现不得透支回访预留（S3）。
- `due_revisit_count = 0`：发现可以使用全部采集预算。本轮新入集但没访问到的根留下，下一轮进入回访快照并受到预留保护。

新根帽 T3 的 20、回访帽 30，都只在各自的片里生效。名额不是“如果还跑得到那一阶段”。

本轮新入集的根，`last_attempt_at` 在入集时写成 now，所以它们不会排到比更早戳记的合格根更前。它们不是失败前缀，也不允许变成新的永久前缀。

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

主题热度：`availability=available`，有有效分析，validity 为 `ok` 或 `low_confidence`。一帖每个主题 +1，体积仍是 1。`unknown`、`withheld`、`empty`、`unsupported_lang`、缺失分析不贡献主题。P5 仍可推翻“低置信进入主题、不进入情绪混合”。

体积按 `posted_at` 计确认反馈篇数，含未评分，不含仅 pending 和仅 beyond_depth。它不是情绪分母。图注必须说明：这是当前参数下的 `@satyanadella` 样本，不是整个 X，也不是全部微软话语；P1、P2、P4 未确认。

详情仍并列：已采集的 `in_focal` 回复数，和平台 `reply_count`。pending 与 beyond_depth 另计。旁支不画成该根的回复。

---

## 13. 删除与日志

D1、D2 不变。获知不可用后清空正文，分析行不物理删除，统计走 `withheld` 而不是 `missing`。未再次拉取的删除仍然不可见。

保留 TTL、分析行和墓碑是否删除、适用条款，仍是 P11 和 E5。隐藏正文不是删除义务已完成。第一次把真实正文写入持久化存储之前，P11 和 E5 必须已有决定。只是不对外发布，不能绕过这一条。合成样本不是真实正文。

日志可以有外部 id 和错误类别。不得有 bearer token，不得有帖子正文。

---

## 14. 分析版本、补偿、回归与评估计划

### 14.1 选择器

N1–N3 不变。有效版本暂定 `heuristic-lexicon-1`（T5）。同版本补洞不要求正文变化。版本升级造成的全体重算是另一件事，不代替补洞。

调度上的推进由 S2 和第 11.1 节保证。选择器正确但每轮跑不到分析，在 r3 里仍然可能；r4 把这件事从“已闭合”里拿掉，改由分析片保证。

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

R1/R2 要的是一份评估计划，不是把 14.3 叫成评估已经完成。本段只定义将来怎么做。现在不抽样、不标注、不收集真实帖。

- 对象：确认反馈与自发帖，按语言（en、zh、其他）、长度、否定、emoji、转述标记、混合文字分层。不声称代表整个 X。
- 计划规模：40 条。配额至少为明确极性 8、否定 8、讽刺或表扬加故障 6、转述 6、混合文字 6、空或不支持文字 6。这是计划配额，不是已经标好的集。
- 准则：标的是正文情绪，不是对微软的立场，除非 P3 已改。讽刺和转述不得标成有把握的 positive。空和不支持的文字不得标成 neutral。
- 至少一部分由两个人独立标。分歧记下来，不得悄悄改词典把分歧消掉。
- 若 P3 改成立场，本计划作废，必须重写。不能只改分析器标题。
- 在这份标注做完并报告分歧之前，不得把该启发式称为已经过质量评估。
- 标注要用真实正文，因此还要先过 P11 和 E5。计划写在这里，不是去采集的许可。

---

## 15. Live 活动门槛

本表是唯一口径。r3 第 12 节里“token、数据库和发送开关齐全即可走 Live 存储”作废。

| 活动 | 条件 | 明确不包含 |
|------|------|------------|
| 阅读合成 Demo | P0 批准实现之后才可以建。不发 X，不写真实正文 | 当前这个设计阶段 |
| 阅读已经在 Live 库里的行 | Live 库能打开。不发 X。不要求 E1 | 不能据此发同步；库打不开时不得改读 Demo |
| 任何 X HTTP，含能力探测 | 设计审查阶段禁止。P0 批准设计也不授予探测权。将来要有单独的验证任务 | E6 不是一项要“通过”的能力 |
| 真实同步：发 X 请求并持久化真实正文 | 同时满足：实现已获 P0 批准；探测任务另获授权；token、`DATABASE_URL`、发送开关都在；E1 对实际调用的端点已核实；E2 已记为已知窗口或明确未知且文案不声称补齐；E4 的时限和路由鉴权已有结论；**并且** P11 与 E5 已有决定 | 缺任何一条都不发请求、不落真实正文 |
| full-archive | 不调用 | E3 不适用，不必“通过” |
| 宣布 Live 覆盖验收通过 | P10 用书面最低流集合明确接受。`partial` 或 `succeeded` 都不是这句接受 | 实现者不能自定最低集合 |
| 对外发布 | P10 的接受，加上 P11 与 E5 | |
| 只在私有库保存真实正文、先不发布 | 与“真实同步”里对 P11、E5 的要求相同 | “不发布”不能豁免 |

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

将来的内存存储也必须用同一把锁包住 `withLease`。不允许 Demo 用更弱的“先检查再写”。这是协议要求，现在不实现。

### 16.3 工作截止与在途请求

`work_deadline = started_at + max_runtime - reserve`。

发 HTTP 之前：`remaining = work_deadline - now`。`remaining <= 0` 则不发。否则客户端超时为 `min(单次上限, remaining)`。超时则丢弃响应，不提交该页，区间停在上一成功页。

heartbeat 可以把 `expires_at` 续到 `min(now + lease, started_at + max_runtime + grace)`，不能更远。续租不等于可以把工作做到 `work_deadline` 之后。健康任务在 `started_at + max_runtime` 之前完成收尾。死掉的任务最迟在 `started_at + max_runtime + grace` 被下一次 `begin` 回收。

暂定：运行 25 秒，预留 2 秒，宽限 5 秒，租约上限因此是 30 秒。这些不是宿主测量值。宿主更短时，任务会被杀死，开放区间停在最后一次成功的页提交上。

---

## 17. 任务状态

| status | 何时 |
|--------|------|
| `failed` | 身份失败，或任何流成功之前失败 |
| `partial` | 已开始的流被截断或失败，或分析积压仍在，或预算停在中途 |
| `succeeded` | 已开始的流都 `complete`，且没有分析积压。必须同时显示 U2 |
| `interrupted` | 租约被后继 `begin` 回收 |
| `running` | 该 job 是租约 owner 且未过期 |

`pending_ancestor` 不单独把任务打成永久 `partial`，但计数必须可见。`succeeded` 不是全量声明。

状态改变只用 `POST /api/sync`。宿主路由鉴权仍是 E4。未验证前把该路由当成未保护。

---

## 18. 取代关系

PLAN 里 r3 已经废止的句子继续作废：边行上的目标外键、link 上的 reply/quote 分母、按页提升高水位、可选重叠、空结果退役、只在正文变化时补分析、无租约的 running 唯一行、partial Live 默认放行、把搜索窗口写成约 7 天。

r3 作废的句子见第 1 节。

未点名的产品方向、官方 API、Demo 不得冒充 Live、v1 排除项，继续有效。

---

## 19. 将来的验收场景

仍是义务清单，不是已经跑过的测试。P0 未通过，现在不写这些测试。r3 的 1–35 继续有效，并按本文件改解释：场景 25 的租约恢复必须满足 L1 和 L3，而不只是单线程下的过期判断。下面是本轮新增的。

36. 两个并发 `begin`：恰好一个 `running`，另一个 409。不存在两个 owner。
37. 旧 epoch 在新任务接管之后的 heartbeat 和内容写入都被拒绝，库里没有旧任务的迟到帖或边。
38. 工作截止剩余时间不足时不发请求。超时的响应不产生页提交。收尾预留不被在途请求占用。
39. quote 的帖、边、scope 与 checkpoint 同一次提交。提交前崩溃则高水位不动，重试不丢不重。提交后崩溃则 scope 已在，反馈可见。
40. 发现页的 link、入集与 checkpoint 同一次提交。提交前崩溃则根不会从增量里消失却又不在回访集。
41. 回复页的提交集合不含 `out_of_focal` 旁支。
42. 两次同步之间跨过 TTL：下一次开头根变为 `expired`，无需访问。发现流再次见到它则新开窗口。没有再次见到则不被领取。
43. 30 个持续失败的根占用一轮名额之后，一个戳记更早且仍到期的健康根在下一轮排在它们前面并被选中（回访帽 ≥ 1 且回访片会运行）。
44. 已有分析积压时，即使发现流本身会用完全部采集时间，至少一篇积压分析也在任何 HTTP 之前落库。
45. 作者 ID 与目标 ID 都已知且不同、handle 却相同：不是目标作者，不写 `authored`，不因此排除出反馈。
46. 空正文只计入 `empty`；墓碑只计入 `withheld`；`unknown` 只计入 `unknown_availability`。三类互斥。确认反馈各类之和等于篇数。
47. 第一次空访后的 `next_visit_at` 是 `baseInterval`（暂定 12 小时），不是 24 小时。第三次起才是 48 小时。
48. E1 未验证时不发真实同步。阅读已有 Live 行不发 X。不调用 full-archive。
49. 任务开始时已有到期回访根：发现阶段的 HTTP 和时间不超过未预留给回访的那一半。

---

## 20. 明确不做

- 不在本阶段发 X 请求、不探测、不收集 token、不安装依赖、不写产品代码、不跑测试、不部署、不合并。
- 不把 P1–P11 或 T1–T10 写成用户已确认。
- 不把 14.3 的回归标准写成质量评估已完成。
- 不估算美元成本。
- 不修改、回滚或删除 `015eb0b` 的审查提交，也不改未提交的脚手架。
- 不把 Copilot 的实现分支并入。
