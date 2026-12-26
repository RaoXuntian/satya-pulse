import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzePostText, detectThemes } from "../src/lib/analyze/analyzer.ts";

describe("analyzePostText & detectThemes", () => {
  it("scores positive English & Chinese tech feedback accurately", () => {
    const en = analyzePostText(
      "@satyanadella The new GitHub Copilot agent mode in VS Code is genuinely impressive and super fast!",
    );
    assert.equal(en.validity, "ok");
    assert.equal(en.sentiment, "positive");
    assert.ok((en.score ?? 0) > 0.3);
    assert.ok(en.themes.includes("ai/copilot"));
    assert.ok(en.themes.includes("github/devtools"));

    const zh = analyzePostText("Azure AI 大模型部署体验非常丝滑，推理效率太强了，点赞！");
    assert.equal(zh.validity, "ok");
    assert.equal(zh.sentiment, "positive");
    assert.ok((zh.score ?? 0) > 0.3);
    assert.ok(zh.themes.includes("ai/copilot"));
    assert.ok(zh.themes.includes("azure/cloud"));
  });

  it("handles negations and contrast clauses ('but ...')", () => {
    const negated = analyzePostText("This update is not good and never helpful.");
    assert.equal(negated.sentiment, "negative");
    assert.ok((negated.score ?? 0) < -0.15);

    const contrast = analyzePostText(
      "Nice announcement, but Windows 11 patch regressions were terrible and broke explorer.",
    );
    assert.equal(contrast.sentiment, "negative");
    assert.ok((contrast.score ?? 0) < -0.15);
    assert.ok(contrast.themes.includes("windows/surface"));
  });

  it("does not misclassify Chinese idioms containing '云' as Azure/Cloud", () => {
    const themes = detectThemes("大家只是人云亦云、不知所云罢了");
    assert.deepEqual(themes, ["general"]);
  });

  it("does not penalize normal quoted phrases into unscored low_confidence", () => {
    const quoted = analyzePostText(
      'Satya called "agentic AI" a great milestone for enterprise productivity in Teams.',
    );
    assert.equal(quoted.validity, "ok");
    assert.equal(quoted.sentiment, "positive");
    assert.ok(quoted.themes.includes("ai/copilot"));
    assert.ok(quoted.themes.includes("m365/enterprise"));
  });

  it("handles empty or unavailable posts cleanly", () => {
    const unavail = analyzePostText(null, "unavailable");
    assert.equal(unavail.validity, "unavailable");
    assert.equal(unavail.sentiment, "uncertain");

    const urlOnly = analyzePostText("https://x.com/satyanadella/status/12345");
    assert.equal(urlOnly.validity, "empty");
  });
});
