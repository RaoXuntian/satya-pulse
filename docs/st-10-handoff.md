# ST-10: Versioned synthetic text analyzer

- Input: main `dc708c74e3eaa5a254e8528efcbef2144942c491` (ST-01/ST-02).
- Owner: Copilot, GPT-6 Astra. No Cursor task or external request.
- Paths: `src/lib/analyze/analyzer.ts`, its test, `package.json`, this handoff.
- Interface: `analyze(text, {now, deadline}) -> EffectiveAnalysisDto`, using the
  shared contract. `now` and `deadline` are in the same monotonic clock domain.
- Version: `heuristic-lexicon-1`. English whole-word lexicons, three following
  English words for negation (punctuation ends the window), immediate Chinese
  character negation, explicit polarity emoji, fixed theme patterns. Changes to
  these rules require a new version.
- No score calibration is claimed; score is null. Conflicting polarity,
  praise-plus-failure/waiting/layoffs and reported speech abstain. Empty and
  unsupported text are separate from neutral. Themes are deduplicated.
- Complexity: input beyond 100,000 UTF-16 code units explicitly fails, never
  truncates. The synchronous scanner checks its injected deadline at each token,
  between theme scans and before returning. An error retains analysis debt;
  ST-11 owns fenced hash/version persistence and error recording.

## Executed evidence

The initial implementation's `npm test` passed **35/35**, including **22**
analyzer cases; `npm run typecheck` and `npm run build` passed. The first baseline invocation failed because
TypeScript/node_modules were absent; `npm ci --no-audit --no-fund` restored the
lockfile dependencies before the successful run. No dependencies were added.

Synthetic cases exercise A24's pure recomputation seam, A32, theme uniqueness,
immutability, deterministic repeat results and CPU deadline failure. Hash-match
write protection and integrated A24 evidence remain ST-04/ST-11/ST-17 obligations.
These assertions are **not independent quality evaluation**. Human labeling,
preregistered thresholds, host limits, real X capabilities and release remain
unapproved. No real text was processed.

## Review regression follow-up

The full Copilot review of `d361718` (including its issue bodies) identified four
tokenization/language defects. The same unreleased version's implementation now
honors its intended whole-word and punctuation contract for ASCII identifiers,
typographic contractions, Unicode delimiters and unsupported-script text with
product names or supported emoji. Ten explicit regression vectors accompany
these corrections. This is not a new independent quality assessment.

After fixes, `npm test` passed **45/45** (32 analyzer cases) and
`npm run typecheck` passed.

The second review's full body also contained two **previously missed** issues,
not just its one open thread. Fixed complete non-Han Unicode word boundaries,
single-quoted spans (without mistaking contractions or possessives for quotes),
and retention of unsupported text's themes for query-layer eligibility.
The subsequent `npm test` passed **53/53** (40 analyzer cases), and
`npm run typecheck` passed. No valid earlier tests were removed.

The third review said "No open issues" but included **two previously missed**
findings. Both were treated as active: English themes/attribution now reuse
complete scanner tokens, and standalone quotation boundaries support adjacent
punctuation, emoji and Han characters. Added regressions; `npm test` passed
**59/59** (46 analyzer cases), and `npm run typecheck` passed.

The fourth review found closing quotes consumed before adjacent Latin text.
Restricted apostrophe suffixes to English contraction/possessive forms, retaining
standalone closing quotes; added straight/curly adjacency and contraction
regressions. `npm test` passed **62/62** (49 analyzer cases), and
`npm run typecheck` passed. This remains the unreleased baseline implementation.
