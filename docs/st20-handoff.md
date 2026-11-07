# ST20: final synthetic Demo integration

## Input and changes

Input `11e069dbdeedca10f90237ffb9494471cbf65b6a` combines accepted ST17 plus the
non-external ST18/ST19 deliverables. Branch `copilot/st-20-demo-delivery` is the
final integration review unit against main. The user has not authorized a main
merge, Live execution, deployment or publication.

Changed paths:

- `tests/acceptance/commands.mjs`, package scripts: include quality-harness and
  evidence-gate tests in the same complete verification.
- `tests/acceptance/source-tree{,.test}.mjs`, `scripts/verify-demo.mjs`: fingerprint
  every nonignored input, including documentation/JSON/labeling guides. The
  previous documentation exclusion is unsafe once those files feed checks.
- `Plan.md`, `Design.md`: record only the explicit current ownership/synthetic
  implementation authorization override. Technical defaults, DAG, matrices,
  identity/storage/budget rules and external gates are unchanged.
- `docs/demo-runbook.md`, README and environment example: exact startup,
  scenarios, per-ST source/PR index, merge order, limitations and blocked gates.

No product collection, classifier, analyzer, query or authorization behavior
was weakened. No dependency, production migration or deployment was added.

## Executed targeted verification

`npm run test:acceptance`: **21/21**; includes two new fingerprint regressions
for JSON/Markdown mutations and deterministic added/deleted input detection.
`npm run test:quality`: **79/79**. `npm run test:evidence`: **4/4**.
`npm run typecheck`: passed.

These are harness checks, not independent human quality or external evidence.
The final complete clean-commit pipeline is recorded below after execution.

## Gates and audit

Demo acceptance is distinct from Q2 quality, E1/E2 X capabilities/window, E4
host, P11/E5 content policy, Live acceptance and publication. Those external
activities remain blocked. Human labels, thresholds and retention periods were
not manufactured. E3 is not applicable, E6 not performed.

The runbook records the automatic non-main closure of #24/#25 and their later
same-branch corrections. Main is not changed. All task reviews were requested;
full returned bodies/folded findings/threads were read and corrections have
regressions. Code-review workflow success is not test CI or human approval.
