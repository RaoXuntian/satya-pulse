# ST18 — synthetic quality harness; external quality gate BLOCKED

## Scope and input

- Worktree: `/root/.copilot/session-state/7fdca0d8a5f74646b2f77d6b9ac2d6b0/files/st18`.
- Branch: `copilot/st-18-quality-harness`; intended base: `copilot/demo-accepted`.
- Frozen input commit: `6b9348317afb616cb0d3096de899594af6bfdf12`.
- Requirements: current `Plan.md` ST18, `Design.md` §13.4,
  `docs/st-10-handoff.md`, and the current analyzer/DTO contracts.
- ST10/ST17 prerequisites were provided as accepted. The parent reported its
  **clean-base** `npm run verify:demo`: 578/578 tests, 63/63 A obligations,
  typecheck/build successful; evidence
  `.test-build/acceptance/81ca7264-608c-44d5-9088-d3fc40d2c688/evidence.json`
  in the parent worktree. This is not a new ST18 independent quality result.
- Only harness, original synthetic data, guidance, tests, this handoff, and
  three additive package scripts changed. Analyzer/lexicon/version/DTO/identity
  remain unchanged. No nested agents, X calls/tokens/real bodies, production DB,
  deployment, merge, or release operation.

**Harness implementation is complete. ST18 acceptance remains BLOCKED.** There
are no human labels, adjudication, approved thresholds, or independently verified
data-use/evaluation authorization. Unit labels are explicitly synthetic UNIT
fixtures, are isolated and removed, and are not annotation evidence.

## Files and interfaces

- `evaluation/quality/samples.json`: schema v1, `original-synthetic`, fixed seed
  `st18-original-text-emotion-v1`, 40 distinct items. Duplicate IDs and
  NFKC/trim/whitespace/case-normalized duplicate texts are rejected.
- `evaluation/quality/guide.md`: text **emotion**, not target stance; language
  scope, ambiguity, neutral versus missing, independent A/B labeling,
  blinding, human adjudication, and no-tuning/holdout protocol.
- `evaluation/quality/thresholds.json`: all six thresholds **null**, threshold
  and data-use approvals **unapproved**. Failure response is frozen.
- `evaluation/quality/metrics.mjs`: agreement, confusion matrices, scores/rates,
  exclusions, overlapping strata, and per-item error summaries.
- `evaluation/quality/harness.mjs`: validation, source freeze, blinded packet
  preparation, label/adjudication alignment, and actual analyzer execution.
- `scripts/quality.mjs`: CLI; `evaluation/quality/quality.test.mjs`: UNIT tests.

`prepare(out)` produces `freeze.json`, `guide.md`, `packet-A.json`,
`packet-B.json`, `labels-A.json`, `labels-B.json`, and `adjudication.json`.
Output directories must be new or empty. The deterministic freeze binds the
analyzer's inline lexicon/rules and version, contracts, dataset/frame/seed,
guide, threshold/data-use policy, metric/harness/CLI code, package/lockfile,
TypeScript compiler bytes/version, and Node version. This is a technical
snapshot of an **unapproved** policy, not proof of authorized preregistration.
Any changed input requires fresh preparation before a new labeling run.

Packets contain only schema version, opaque run digest, A/B pseudonym, and
`{id,text}` rows in independently seeded orders. They contain no strata,
generated labels, analyzer outputs, output-derived order, or answer keys.
Preparation does not execute the analyzer. Give each human **only** their own
packet/template plus the guide, not the repository, freeze, or report. An
external coordinator must verify actual human independence and blinding.

Label documents require exactly:
`{schemaVersion:1,kind:"human",runDigest,annotator:"A"|"B",independent:boolean,rows}`.
Rows are `{id,validity,sentiment}`; both labels start null. Supported validity
values are `ok`, `low_confidence`, `unsupported_lang`, `empty`. `ok` requires
`positive`, `neutral`, or `negative`; all non-ok labels require `uncertain`.
Both independent documents must cover every ID exactly once. Missing labels
are never neutral. Unexpected fields (including personal identities), malformed
enums, inconsistent pairs, unknown/duplicate IDs, wrong pseudonyms, stale
digests, and nonhuman provenance are rejected.

For disagreements, evaluation first returns BLOCKED with `disagreementIDs`,
`unresolvedIDs`, and SHA-256 `labelDigests` for both exact input files; **no
predictions are produced**. The human adjudicator resolves exactly those IDs
using the texts and locked judgments, without seeing analyzer outputs.
`adjudication.json` requires
`{schemaVersion:1,kind:"human-adjudication",runDigest,labelDigests:{A,B},rows}`.
Each row is `{id,validity,sentiment,basis:"human-adjudication"}`. Agreed/unknown/
duplicate rows and stale independent-label hashes are rejected. No adjudication
is needed if there are no disagreements. Partial resolution blocks evaluation.
The original independent labels are retained for agreement, never overwritten.

After complete validated inputs, the harness compiles the **real**
`src/lib/analyze/analyzer.ts` with the repository's existing TypeScript-to-CJS
pattern, then calls `analyze(text,{now:()=>0,deadline:20})`. The deterministic
clock avoids hardware-dependent deadline variation for these bounded inputs;
this is not a latency benchmark. Compiler output lives under ignored
`.test-build/quality/compiled-*` and is cleaned up. Source hashes are checked
before and after compilation/evaluation; distributed packets and guide are
also checked against their frozen inputs.

Self-attested `claimed-approved` fields and numeric bounds can be structurally
validated for future exploratory use, but **never** verify authorization or
unlock acceptance. There is deliberately **no PASS code path or threshold
acceptance comparator**. `qualityGate` is always `BLOCKED`, `qualityPassed` and
`authorizationVerified` always false. Complete inputs can yield
`status: "EXPLORATORY"` with missing-gate reasons; incomplete inputs yield
`status: "BLOCKED"` and `metrics: null`. External acceptance requires a separately
verified authorization/preregistration process, not merely editing JSON.

## Metric definitions

- Agreement uses the two **original** human files, over all 40 rows, separately
  for joint `(validity,sentiment)`, validity, and four-way sentiment (including
  `uncertain`). Raw agreement = exact matches/N. Cohen kappa =
  `(observed - expected)/(1 - expected)` with expected agreement from the two
  annotators' marginal proportions. No pairs yields null/reason; identical
  constant labels yield raw agreement 1 but **kappa null with explicit reason**.
  Different constant labels yield kappa 0, not an undefined or NaN fallback.
- Validity matrix: all rows, four gold rows × four analyzer columns.
  Sentiment matrix: **only gold-ok rows**, three scored gold rows × four
  analyzer columns, including `uncertain` abstentions. Rows are human gold;
  columns are analyzer predictions.
- Per class: precision TP/(TP+FP), recall TP/(TP+FN), F1
  2TP/(2TP+FP+FN). Zero denominators produce 0 and are explicitly listed.
  Macro-F1 averages the fixed four validity or three sentiment classes,
  including absent classes as zero, not just classes that happened to appear.
  Empty eligible subsets have macro-F1 null/reason, not a perfect result.
- Analyzer abstentions on gold-ok rows are false negatives for the gold
  sentiment class; they are **not dropped** from the primary sentiment result.
  Gold non-ok rows are excluded from sentiment scores and counted by validity.
  A separately named `sentimentOnOkOutput` is a selective diagnostic on
  gold-ok AND analyzer-ok rows, never a replacement for the primary score.
- Coverage = analyzer-ok/N. Abstention = all analyzer-non-ok/N.
  Low-confidence, empty, unsupported rates each use **all N** as denominator;
  low-confidence is a subset of abstention. Reports retain numerator and
  denominator; empty strata have rate null.
- Primary, language, code-point-length, emoji, and secondary-overlap summaries
  use the same formulas. Error entries include opaque ID and final gold/
  prediction pairs, without text or identities. Overlap counts are not added
  to N. Tiny purposive strata cannot support population or X-quality claims.

## Actual sample frame

Primary planned/actual: clear polarity **8/8**, negation **8/8**,
sarcasm/praise-plus-failure **6/6**, reported speech **6/6**, mixed **6/6**,
empty/unsupported **6/6**. Every primary shortage is **0**; total **40**.

- Language: English 24, Chinese 8, English/Chinese 2, other 5, none 1.
  These are authored sample metadata, not analyzer predictions.
- Length (Unicode code points): empty 1, short (1–40) 14,
  medium (41–159) 20, long (160+) 5.
- Emoji (`Extended_Pictographic`): present 7, absent 33.
- Secondary overlaps: negation 1, sarcasm/praise-plus-failure 1, mixed 4;
  other secondary categories 0. Those zeros are not primary shortages.
- No declared language/length/emoji feature bucket is absent. Feature presence
  checks are not invented sampling quotas or numeric quality thresholds.
- The empty/unsupported primary group has one empty and five distinct original
  unsupported-script examples, not duplicated blank strings to inflate N.

## Executed commands and evidence

All commands ran in this worktree using Node `v26.12.1`.

1. Initial `npm run test:analyzer` failed because TypeScript was absent.
   Only then, `npm ci --no-audit --no-fund` restored existing locked dependencies
   (74 packages). No dependency or lockfile change.
2. Initial harness run: 77/78 passed; the hand-computed unbalanced UNIT test
   incorrectly expected chance agreement .74. For marginals 9/1 and 7/3,
   chance agreement is **.66** and kappa **7/17**; corrected the test, not the
   metric to match an incorrect expected value.
3. Final `npm run test:quality`: **79/79 passed**, no skips.
4. `npm run test:analyzer`: **49/49 passed**, no skips.
5. `npm run typecheck` and `npm run build`: passed.
6. `npm run quality:prepare`: exit **0**, packets/templates successfully
   prepared; output status **BLOCKED**.
7. `npm run quality:evaluate`: exit **2**, expected persisted **BLOCKED** report
   with null metrics and all missing human/threshold/data-use/verification
   gates. **This expected failure is not a quality pass.**
8. `git diff --check`: passed.

Default artifacts:
`.test-build/quality/run/{freeze.json,packet-A.json,packet-B.json,labels-A.json,labels-B.json,guide.md,adjudication.json,report.json}`.
The actual templates remain entirely blank; no human labels were filled.
CLI logs: `.test-build/quality/{prepare.log,evaluate.log}`. Validation logs:
`.test-build/quality-tests-final.log`, `quality-analyzer.log`,
`quality-typecheck.log`, `quality-build.log`, `quality-install.log`.
Generated artifacts are ignored, never committed.

Dry-run freeze digest:
`9eacaea1e01bf93c6febe1cbc241e36fe7f7845fdd64665289ca8c01b4afd8d3`.
Input SHA-256:

| Input path | SHA-256 |
|---|---|
| `evaluation/quality/samples.json` | `54f358605b84674fbb165e2ea820b3ae4904e66797edfecadd7fb80192645803` |
| `evaluation/quality/guide.md` | `53a291be449a8e02ecae6e12e0b2b372c0d2b6338dcd63495805a9c87fbaf45f` |
| `evaluation/quality/thresholds.json` | `f4d72f7482afc0052e937217224934d2851fb1b8f1a7daa95516515b907db557` |
| `src/lib/analyze/analyzer.ts` (unchanged) | `176618d5c41232dd86a1065345738f7988dace55d49389f4adc575bf1a23b0a0` |

For a fresh reproducible preparation, choose an unused directory:

```sh
npm run quality:prepare -- --out .test-build/quality/new-run
npm run quality:evaluate -- --run .test-build/quality/new-run
# Expected exit 2 with blank templates; report.json is written.

# Only after actual independent human work; never fabricate these inputs:
npm run quality:evaluate -- --run .test-build/quality/new-run \
  --labels-a path/to/human-A.json --labels-b path/to/human-B.json \
  --adjudication path/to/human-adjudication.json \
  --report .test-build/quality/new-run/later-report.json
```

`evaluate` exits **2** for BLOCKED or EXPLORATORY; malformed/stale inputs or
execution failures exit **1**. Existing reports are never overwritten: choose
a new `--report` path for subsequent submissions so an earlier result is not
silently replaced. The coordinator must keep reports away from annotators.
No actual authorization, independent quality pass, Live gate, or release is
claimed. ST19/ST20 are outside this task.

## Draft and review disposition

Draft PR **28** targets `copilot/demo-accepted`. No PR template was present in
the worktree. The specialized PR tool was attempted after the successful push
and reported no active client; the permitted `gh` fallback created the draft.
`gh pr edit --add-reviewer Copilot` could not resolve the login, so the REST
request for `copilot-pull-request-reviewer[bot]` was used successfully; the
timeline confirms the Copilot review request at `2026-11-07T18:04:01Z`.

Copilot review **5814163500**, submitted `2026-11-07T18:06:43Z`, reviewed
implementation head `aee85dc3ebf27027f83508bc26d928b63738a1ab`. Its **entire**
body, including the folded details, was read. It recommends approval with no
active issues; the review state is `COMMENTED`, not a formal `APPROVED` vote.
The REST inline/issue-comment lists and complete GraphQL review-thread list
were also read: all were empty. No hidden or open findings required a fix or
regression. Review polling was bounded to four 30-second checks.

The final handoff-only follow-up records this disposition without changing
the reviewed implementation or frozen inputs. Review JSON is retained under
`.test-build/quality/pr28-{reviews,review-comments,issue-comments}.json`.
Code review is **not** independent human labeling or quality authorization;
ST18 acceptance remains **BLOCKED**.
