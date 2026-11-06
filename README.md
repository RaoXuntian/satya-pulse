# satya-pulse

Microsoft opinion monitor (Satya-first): a Next.js web dashboard that ingests `@satyanadella` authored posts, @-mentions, and correctly scoped replies/quotes via the official X API, with heuristic sentiment/theme analysis.

## Status

设计审查未通过，**实现未获授权**。在用户明确批准 `docs/design-r5.md` 之前，不写产品代码、不安装依赖、不跑实现测试、不做 Demo、不部署、不合并。

| 文档 | 作用 |
|------|------|
| `docs/design-r5.md` | 权威工程契约 |
| `docs/design-r5-disposition.md` | 对 R4 审查的逐项处理 |
| `docs/design-r4.md` | 上一轮设计，保留作审查基线，已被 r5 取代 |
| `docs/design-r4-disposition.md` | 对 R3 审查的历史逐项处理 |
| `docs/open-decisions.md` | 仍需用户决定的产品参数，以及外部未验证项 |
| `docs/design-r3.md` | 历史设计，保留作审查基线，已被 r5 取代 |
| `docs/copilot-design-review-r3.md` | 对 `636d2dc` 的只读审查原文 |
| `PLAN.md` | R2 当时的计划原文；与 r5 冲突时以 r5 为准 |

工作区里有一批未提交的 Next.js 脚手架。它们产生于叫停实现之前，按要求保留，不删除。它们不是本设计的一部分，也不是已批准的实现。设计提交不包含这些文件。

## Docs

- `docs/design-r5.md` — current engineering-contract authority for review
- `docs/design-r5-disposition.md` — disposition of the R4 review
- `docs/design-r4.md` — previous design, retained as the R4 review baseline
- `docs/design-r4-disposition.md` — historical disposition of the R3 review
- `docs/open-decisions.md` — product decisions and external gates still open
- `docs/design-r3.md` — previous design, kept as the reviewed baseline
- `docs/copilot-design-review-r3.md` — read-only R3 review of commit `636d2dc`
- `PLAN.md` — plan text reviewed in R2; r5 wins where they conflict
- `docs/copilot-plan-review-r1.md` — first Copilot plan review
- `docs/copilot-plan-review-r2.md` — second Copilot plan review

## v1 intent

- Web dashboard (not mini-program)
- Depth: browse + sentiment/themes
- Coverage: Satya posts, others' @ mentions, and those posts' replies/quotes
- Official X API only; Demo vs Live isolation

实现要等 `docs/design-r5.md` 被用户明确批准。在那之前，远程会话只应审阅设计，不应开始编码。
