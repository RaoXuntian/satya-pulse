import type { EffectiveAnalysisDto } from "../contracts/read-models";

export const ANALYZER_VERSION = "heuristic-lexicon-1";
export const MAX_ANALYSIS_CHARACTERS = 100_000;

const positive = new Set(["good", "great", "excellent", "love", "helpful", "happy", "amazing", "wonderful", "thanks", "success"]);
const negative = new Set(["bad", "terrible", "hate", "broken", "failure", "failed", "awful", "sad", "disappointed", "bug", "bugs", "crash"]);
const negations = new Set(["not", "no", "never", "isn't", "wasn't", "don't", "doesn't", "can't", "cannot"]);
const themes: readonly [string, readonly string[], RegExp | null][] = [
  ["ai/copilot", ["ai", "copilot"], /\u4eba\u5de5\u667a\u80fd/u],
  ["windows", ["windows"], null],
  ["azure/cloud", ["azure", "cloud"], /\u4e91/u],
  ["security", ["security", "secure", "breach"], /\u5b89\u5168/u],
  ["layoffs/org", ["layoff", "layoffs", "organization", "reorg"], /\u88c1\u5458/u],
  ["gaming/xbox", ["gaming", "game", "xbox"], /\u6e38\u620f/u],
  ["openai", ["openai"], null],
  ["regulation", ["regulation", "regulatory", "antitrust"], /\u76d1\u7ba1/u],
];

export class AnalysisError extends Error {
  constructor(readonly code: "deadline_exceeded" | "invalid_analysis", message: string) {
    super(message);
    this.name = "AnalysisError";
  }
}

export interface AnalysisOptions {
  readonly deadline: number;
  readonly now: () => number;
}

/** Deadlines use the caller's monotonic clock, including synchronous scanning. */
export function analyze(text: string, options: AnalysisOptions): EffectiveAnalysisDto {
  const check = () => {
    if (!Number.isFinite(options.deadline) || options.now() >= options.deadline) {
      throw new AnalysisError("deadline_exceeded", "Analysis deadline exceeded");
    }
  };
  check();
  if (text.length > MAX_ANALYSIS_CHARACTERS) {
    throw new AnalysisError("invalid_analysis", "Analysis input exceeds the bounded scanner limit");
  }
  const result = (
    validity: EffectiveAnalysisDto["validity"],
    sentiment: EffectiveAnalysisDto["sentiment"],
    language: string | null,
    matchedThemes: readonly string[],
  ): EffectiveAnalysisDto => {
    check();
    return Object.freeze({
      analyzerVersion: ANALYZER_VERSION, validity, sentiment, language,
      score: null, themes: Object.freeze([...matchedThemes]),
    });
  };
  if (!text.trim()) return result("empty", "uncertain", null, []);

  const tokens = /[\u3400-\u9fff]|(?:(?![\u3400-\u9fff])[\p{L}\p{M}\p{N}_])+(?:['\u2019](?:s|t|re|ve|ll|d|m)(?![\p{L}\p{M}\p{N}_]))?|[^\s]/giu;
  let token: RegExpExecArray | null;
  let english = false;
  let chinese = false;
  let unsupported = false;
  let positives = 0;
  let negatives = 0;
  let negationWords = 0;
  let chineseNegation = false;
  let failureSignal = false;
  let singleQuoteOpen = false;
  let singleQuoted = false;
  const words = new Set<string>();
  while ((token = tokens.exec(text)) !== null) {
    check();
    const word = token[0].toLowerCase().replaceAll("\u2019", "'");
    if (word === "'" || word === "\u2018") {
      const before = text[token.index - 1];
      if (singleQuoteOpen && word !== "\u2018") {
        singleQuoted = true;
        singleQuoteOpen = false;
      } else if (word === "\u2018" || before === undefined || !/[\p{L}\p{M}\p{N}_]/u.test(before)) {
        singleQuoteOpen = true;
      }
    }
    words.add(word);
    const isEnglish = /^[a-z0-9_]+(?:'[a-z]+)?$/u.test(word) && /[a-z]/u.test(word);
    english ||= isEnglish;
    chinese ||= /^[\u3400-\u9fff]$/u.test(word);
    unsupported ||= !isEnglish && !/^[\u3400-\u9fff]$/u.test(word) && /\p{L}/u.test(word);
    let polarity = positive.has(word) ? 1 : negative.has(word) ? -1 : 0;
    if (/^[\u597d\u8d5e\u7231]$/u.test(word) || ["\u{1f60a}", "\u{1f44d}", "\u2764"].includes(word)) polarity = 1;
    if (/^[\u574f\u5dee]$/u.test(word) || ["\u{1f622}", "\u{1f621}", "\u{1f44e}"].includes(word)) polarity = -1;
    if (polarity && (negationWords > 0 || chineseNegation)) polarity *= -1;
    if (polarity > 0) positives++;
    if (polarity < 0) negatives++;
    if (isEnglish && negationWords > 0) negationWords--;
    if (negations.has(word)) negationWords = 3;
    if (/^\p{P}$/u.test(word)) negationWords = 0;
    chineseNegation = /^[\u4e0d\u6ca1\u672a]$/u.test(word);
    failureSignal ||= ["waiting", "wait", "layoff", "layoffs", "failed", "failure", "broken"].includes(word);
  }
  check();
  const language = english && chinese ? "en-zh" : english ? "en" : chinese ? "zh" : null;
  const matchedThemes: string[] = [];
  for (const [theme, keywords, pattern] of themes) {
    check();
    if (keywords.some((keyword) => words.has(keyword)) || pattern?.test(text)) matchedThemes.push(theme);
  }
  if (!matchedThemes.length) matchedThemes.push("other");
  if (unsupported && positives === 0 && negatives === 0) return result("unsupported_lang", "uncertain", null, matchedThemes);
  const reportedSpeech = ["said", "says", "reportedly", "according"].some((word) => words.has(word)) ||
    /["\u201c\u201d\u300c\u300d]|\u8868\u793a|\u636e\u8bf4/u.test(text);
  failureSignal ||= /\u7b49\u5f85|\u88c1\u5458|\u5931\u8d25/iu.test(text);
  if (reportedSpeech || singleQuoted || (positives > 0 && (negatives > 0 || failureSignal))) {
    return result("low_confidence", "uncertain", language, matchedThemes);
  }
  return result("ok", positives > negatives ? "positive" : negatives > positives ? "negative" : "neutral", language, matchedThemes);
}
