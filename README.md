# satya-pulse

Microsoft opinion monitor (Satya-first): a Next.js web dashboard that ingests `@satyanadella` authored posts, @-mentions, and correctly scoped replies/quotes via the official X API, with heuristic sentiment/theme analysis.

## Status

设计审查未通过，**实现未获授权**。在明确批准 `docs/design-r3.md` 之前，不写产品代码、不跑实现测试、不做 Demo、不部署。

| 文档 | 作用 |
|------|------|
| `docs/design-r3.md` | 权威工程契约 |
| `docs/design-r3-disposition.md` | 对 R1/R2 的逐项处理 |
| `docs/open-decisions.md` | 仍需用户决定的产品参数，以及外部未验证项 |
| `PLAN.md` | R2 当时的计划原文；与 design-r3 冲突时以 design-r3 为准 |

工作区里有一批未提交的 Next.js 脚手架。它们产生于叫停实现之前，按要求保留，不删除。它们不是本设计的一部分，也不是已批准的实现。设计提交不包含这些文件。

## Docs

- `docs/design-r3.md` — engineering-contract authority for this review
- `docs/design-r3-disposition.md` — finding-by-finding disposition of R1/R2
- `docs/open-decisions.md` — product decisions and external gates still open
- `PLAN.md` — plan text reviewed in R2; superseded where design-r3 section 15 says so
- `docs/copilot-plan-review-r1.md` — first Copilot plan review
- `docs/copilot-plan-review-r2.md` — second Copilot plan review

## v1 intent

- Web dashboard (not mini-program)
- Depth: browse + sentiment/themes
- Coverage: Satya posts, others' @ mentions, and those posts' replies/quotes
- Official X API only; Demo vs Live isolation

实现要等设计被明确批准。在那之前，远程会话只应审阅上述设计，不应开始编码。
