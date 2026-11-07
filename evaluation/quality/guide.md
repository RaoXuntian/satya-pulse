# ST18 original-synthetic text-emotion labeling guide v1

This is a human labeling exercise, not a set of answer keys. All forty texts were
written for this repository; none is a real X post. Their fictional settings do
not represent observed users, organizations, events, or platform traffic.

## Independent labeling

A coordinator gives human A only `packet-A.json`, `labels-A.json`, and this guide;
human B receives the corresponding B files. Do **not** distribute the repository,
sample-frame tags, freeze manifest, other annotator's files, predictions, reports,
or analyzer source. Packets have independently seeded order, opaque item IDs, and
only the text to label. The source corpus is public: recruit annotators who have
not inspected the implementation or evaluation outputs. Blinding and independence
require an external coordinator's verification; checkbox attestations alone are
not proof. The tool cannot establish that two pseudonyms are two different humans.

Work independently, before discussion or adjudication. Set `independent` to true
only if accurate. Preserve each ID and the run digest. Use only pseudonym A or B;
do not enter names, emails, free-text biographies, or real post text. Fill every
row's `validity` and `sentiment`. Do not replace missing judgments with neutral.
Do not ask an agent to generate these labels.

## What to judge

Judge the **emotion conveyed by the text**, not agreement with a person, support
for an organization, factual correctness, theme, or stance. A negative emotion
about an event is not evidence of opposition to a target. Use only the supplied
text, without searching for authors or context.

Validity:

- `ok`: enough interpretable content to assign positive, neutral, or negative.
- `low_confidence`: an overall emotional reading cannot reasonably be resolved,
  for example genuinely unresolved competing readings or mixed emotions without
  a clear dominant tone. It is not a synonym for neutral.
- `empty`: no content after trimming whitespace.
- `unsupported_lang`: meaningful text cannot be interpreted within the English
  and Chinese language scope of this exercise. Mixed scripts need judgment:
  incidental supported characters do not automatically make a text interpretable.
  An interpretable standalone emoji is not automatically unsupported.

Sentiment:

- `positive`: predominantly favorable/pleasant emotion.
- `negative`: predominantly unfavorable/unpleasant emotion.
- `neutral`: interpretable text with no predominant positive or negative emotion.
- `uncertain`: mandatory for any non-`ok` validity, forbidden for `ok`.

Read negation in context, not as isolated keywords. Interpretable sarcasm may
express a clear negative emotion despite positive words. Consider the whole
text, attribution, and contrast in reported speech; do not infer the narrator's
stance from a quotation. Reported speech does not automatically require any one
label. Resolve mixed emotion only when one tone clearly dominates; otherwise
use low confidence. Emoji may modify emotion but are not an automatic answer.

## Adjudication

The coordinator locks both complete independent files before comparing them.
Agreement is calculated on these original labels, never overwritten with consensus.
For every disagreement in the `(validity, sentiment)` pair, an independent human
adjudicator sees both locked judgments and the text, but **not analyzer outputs**.
The adjudicator supplies one final valid pair per disagreement in
`adjudication.json`, with `basis: "human-adjudication"`. Do not include agreed rows
or omit unresolved disagreements. The `labelDigests` must match both exact
submitted label files. `quality:evaluate` reports those digests and disagreement
IDs before it will run the analyzer. The coordinator can use them to populate the
template. No personal adjudicator identity is stored.

The adjudicator may select either label or a third justified label. The
coordinator retains any qualitative rationale outside this machine-readable,
no-PII harness; no rationale text is accepted here. Lock adjudication before
evaluation. Disagreements left unresolved block metrics.

## Interpretation and failure response

This deliberately small, hand-authored, stratified set is not a random sample of
X, not multilingual coverage evidence, and not a calibrated estimate of product
performance. Primary categories are exclusive; secondary features overlap and
must never be summed as additional samples. Do not infer robust stratum quality
from one or two observations. These samples are not a tuning/holdout pair.
Tuning after seeing results requires a separate holdout or new test set.

No pass thresholds or data-use authorization have been supplied. Preparation is
not an approved preregistration. The freeze binds the current unapproved policy,
guide, frame, seed, analyzer/version/lexicon, harness, and toolchain. Any change
requires fresh preparation **before** new independent labels/evaluation, not a
post-hoc re-freeze to preserve favorable results. Even filled approval fields
remain unverified claims; this harness cannot issue a quality PASS.
