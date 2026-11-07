export const VALIDITIES = ["ok", "low_confidence", "unsupported_lang", "empty"];
export const SENTIMENTS = ["positive", "neutral", "negative"];
export const ALL_SENTIMENTS = [...SENTIMENTS, "uncertain"];

export function agreement(a, b) {
  if (a.length !== b.length) throw new Error("Agreement arrays must have equal lengths");
  const n = a.length;
  if (!n) return { n, matches: 0, rawAgreement: null, kappa: null, reason: "no_pairs" };
  const categories = [...new Set([...a, ...b])];
  const matches = a.filter((v, i) => v === b[i]).length;
  const expectedNumerator = categories.reduce((sum, v) =>
    sum + a.filter((x) => x === v).length * b.filter((x) => x === v).length, 0);
  const rawAgreement = matches / n;
  const expectedAgreement = expectedNumerator / (n * n);
  return {
    n, matches, rawAgreement, expectedAgreement,
    kappa: expectedNumerator === n * n ? null : (rawAgreement - expectedAgreement) / (1 - expectedAgreement),
    reason: expectedNumerator === n * n ? "constant_identical_labels_expected_agreement_one" : null,
  };
}

export function classification(gold, predicted, classes, predictionClasses = classes) {
  if (gold.length !== predicted.length) throw new Error("Classification arrays must have equal lengths");
  const matrix = Object.fromEntries(classes.map((c) => [c,
    Object.fromEntries(predictionClasses.map((p) => [p, 0]))]));
  gold.forEach((value, i) => {
    if (!classes.includes(value) || !predictionClasses.includes(predicted[i])) throw new Error("Unknown metric class");
    matrix[value][predicted[i]]++;
  });
  const perClass = Object.fromEntries(classes.map((c) => {
    const tp = matrix[c][c];
    const support = Object.values(matrix[c]).reduce((a, b) => a + b, 0);
    const predictedCount = classes.reduce((sum, other) => sum + matrix[other][c], 0);
    const fp = predictedCount - tp;
    const fn = support - tp;
    return [c, {
      tp, fp, fn, support, predictedCount,
      precision: predictedCount ? tp / predictedCount : 0,
      recall: support ? tp / support : 0,
      f1: 2 * tp + fp + fn ? 2 * tp / (2 * tp + fp + fn) : 0,
      zeroDenominators: [
        ...(!predictedCount ? ["precision"] : []),
        ...(!support ? ["recall"] : []),
        ...(!(2 * tp + fp + fn) ? ["f1"] : []),
      ],
    }];
  }));
  return {
    n: gold.length, rowMeaning: "human_gold", columnMeaning: "analyzer",
    classes, predictionClasses, matrix, perClass,
    macroF1: gold.length ? Object.values(perClass).reduce((sum, c) => sum + c.f1, 0) / classes.length : null,
    reason: gold.length ? null : "no_eligible_rows",
  };
}

export function scoreRows(rows) {
  const n = rows.length;
  const eligible = rows.filter((row) => row.gold.validity === "ok");
  const selective = eligible.filter((row) => row.predicted.validity === "ok");
  const count = (validity) => rows.filter((row) => row.predicted.validity === validity).length;
  const fraction = (numerator) => ({ numerator, denominator: n, value: n ? numerator / n : null });
  const sentiment = (subset) => classification(subset.map((r) => r.gold.sentiment),
    subset.map((r) => r.predicted.sentiment), SENTIMENTS, ALL_SENTIMENTS);
  return {
    n,
    validity: classification(rows.map((r) => r.gold.validity), rows.map((r) => r.predicted.validity), VALIDITIES),
    sentiment: sentiment(eligible),
    sentimentOnOkOutput: sentiment(selective),
    sentimentExclusions: {
      total: n - eligible.length,
      byGoldValidity: Object.fromEntries(VALIDITIES.filter((v) => v !== "ok")
        .map((v) => [v, rows.filter((r) => r.gold.validity === v).length])),
      analyzerAbstentionsOnEligible: eligible.filter((r) => r.predicted.validity !== "ok").length,
    },
    okCoverage: fraction(count("ok")),
    lowConfidenceRate: fraction(count("low_confidence")),
    abstentionRate: fraction(n - count("ok")),
    emptyRate: fraction(count("empty")),
    unsupportedRate: fraction(count("unsupported_lang")),
    errors: rows.filter((r) => r.gold.validity !== r.predicted.validity || r.gold.sentiment !== r.predicted.sentiment)
      .map((r) => ({ id: r.id, primary: r.primary, gold: r.gold, predicted: r.predicted })),
  };
}

export function summarize(rows, a, b) {
  const group = (keys, accepts) => Object.fromEntries(keys.map((key) => [key, scoreRows(rows.filter((r) => accepts(r, key)))]));
  const keys = (field) => [...new Set(rows.map((r) => r[field]))].sort();
  return {
    agreement: {
      joint: agreement(a.map((r) => `${r.validity}:${r.sentiment}`), b.map((r) => `${r.validity}:${r.sentiment}`)),
      validity: agreement(a.map((r) => r.validity), b.map((r) => r.validity)),
      sentimentIncludingUncertain: agreement(a.map((r) => r.sentiment), b.map((r) => r.sentiment)),
    },
    overall: scoreRows(rows),
    strata: {
      primary: group(keys("primary"), (r, k) => r.primary === k),
      language: group(keys("language"), (r, k) => r.language === k),
      length: group(keys("length"), (r, k) => r.length === k),
      emoji: group(["present", "absent"], (r, k) => r.emoji === k),
      secondaryOverlaps: group([...new Set(rows.flatMap((r) => r.overlaps))].sort(), (r, k) => r.overlaps.includes(k)),
    },
  };
}
