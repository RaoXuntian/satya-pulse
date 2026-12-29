import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyzePostText,
  detectOpinionTags,
  detectProducts,
  detectThemes,
} from "../src/lib/analyze/analyzer.ts";

describe("analyzePostText, detectThemes, detectProducts & detectOpinionTags", () => {
  it("scores positive English & Chinese tech feedback accurately", () => {
    const en = analyzePostText(
      "@satyanadella The new GitHub Copilot agent mode in VS Code is genuinely impressive and super fast!",
    );
    assert.equal(en.validity, "ok");
    assert.equal(en.sentiment, "positive");
    assert.ok((en.score ?? 0) > 0.3);
    assert.ok(en.themes.includes("ai/copilot"));
    assert.ok(en.themes.includes("github/devtools"));
    assert.ok(en.products.includes("copilot"));
    assert.ok(en.products.includes("github"));

    const zh = analyzePostText("Azure AI 大模型部署体验非常丝滑，推理效率太强了，点赞！");
    assert.equal(zh.validity, "ok");
    assert.equal(zh.sentiment, "positive");
    assert.ok((zh.score ?? 0) > 0.3);
    assert.ok(zh.themes.includes("ai/copilot"));
    assert.ok(zh.themes.includes("azure/cloud"));
    assert.ok(zh.products.includes("azure"));
  });

  it("handles negations and contrast clauses ('but ...' and Chinese '但是 ...')", () => {
    const negated = analyzePostText("This update is not good and never helpful.");
    assert.equal(negated.sentiment, "negative");
    assert.ok((negated.score ?? 0) < -0.15);

    const contrast = analyzePostText(
      "Nice announcement, but Windows 11 patch regressions were terrible and broke explorer.",
    );
    assert.equal(contrast.sentiment, "negative");
    assert.ok((contrast.score ?? 0) < -0.15);
    assert.ok(contrast.themes.includes("windows/surface"));
    assert.ok(contrast.products.includes("windows"));

    const zhContrast = analyzePostText(
      "Teams 颜值不错，但是占内存太卡了，经常闪退避雷 [哭惹R]",
    );
    assert.equal(zhContrast.sentiment, "negative");
    assert.ok((zhContrast.score ?? 0) < -0.15);
    assert.ok(zhContrast.products.includes("teams"));
    assert.ok(zhContrast.opinionTags.includes("lag_perf"));
    assert.ok(zhContrast.opinionTags.includes("crash_bug"));
  });

  it("detects Xiaohongshu colloquialisms, emoticons, products & opinion tags", () => {
    const praise = analyzePostText(
      "出差办公刚需，真香神器，强烈安利 [赞R]",
      "available",
      { title: "Surface + M365 Copilot 生产力拉满", searchKeyword: "Microsoft Copilot" },
    );
    assert.equal(praise.sentiment, "positive");
    assert.ok(praise.products.includes("surface"));
    assert.ok(praise.products.includes("copilot"));
    assert.ok(praise.products.includes("m365"));
    assert.ok(praise.opinionTags.includes("ai_efficiency"));

    const pain = analyzePostText("新版 Outlook 同步失败还经常搜不到邮件，真的反人类，巨难用！");
    assert.equal(pain.sentiment, "negative");
    assert.ok(pain.products.includes("outlook"));
    assert.ok(pain.opinionTags.includes("sync_login"));
    assert.ok(pain.opinionTags.includes("search_ux"));

    assert.deepEqual(detectProducts("随便聊聊日常", "Microsoft Teams"), ["teams", "microsoft"]);
    assert.ok(detectOpinionTags("神仙外企 WLB 太舒服了").includes("workplace_wlb"));

    // Email domains containing ".net." must not false-match GitHub / .NET
    assert.ok(!detectProducts("jimmy@public2.bta.net.cn").includes("github"));
    assert.ok(detectProducts("We migrated our .NET 9 service to VS Code").includes("github"));

    // Colloquial outage reports should classify as negative + crash_bug
    const strike = analyzePostText("圣诞预热！ outlook、copilot双双罢工！");
    assert.equal(strike.sentiment, "negative");
    assert.ok(strike.opinionTags.includes("crash_bug"));

    const down = analyzePostText("Outlook怎么又双叒叕崩了");
    assert.equal(down.sentiment, "negative");
    assert.ok(down.opinionTags.includes("crash_bug"));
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
