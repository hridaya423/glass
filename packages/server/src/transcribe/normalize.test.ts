import { describe, it, expect } from "vitest";
import { normalizeTranscript, levenshtein } from "./normalize.js";
import { buildLexicon } from "./lexicon.js";

const LEXICON = buildLexicon({
  cssClasses: "card tooltip metric-row",
  element: "div.card",
  elementPath: "div.page > div.card",
  computedStyles: "overflow: hidden; border-radius: 16px; position: relative",
  accessibility: "group",
  sourceFile: "src/components/Card.tsx:47",
});

describe("levenshtein", () => {
  it("is zero for identical strings", () => {
    expect(levenshtein("overflow", "overflow")).toBe(0);
  });
  it("counts single edits", () => {
    expect(levenshtein("z-index", "zindex")).toBe(1);
    expect(levenshtein("hidden", "hiden")).toBe(1);
  });
  it("respects the max budget with an early exit", () => {
    expect(levenshtein("overflow", "completely-different", 2)).toBeGreaterThan(2);
  });
});

describe("normalizeTranscript — repairs CSS manglings", () => {
  it("collapses 'z index' into 'z-index' as a bigram", () => {
    const r = normalizeTranscript("the z index is wrong", LEXICON);
    expect(r.text).toContain("z-index");
    expect(r.corrections.some((c) => c.kind === "bigram" && c.to === "z-index")).toBe(true);
  });

  it("repairs a mangled single token within edit distance 2", () => {
    const r = normalizeTranscript("the overflow hiden is clipping it", LEXICON);
    expect(r.text).toContain("hidden");
  });

  it("repairs 'boarder radius' style mishearings", () => {
    const r = normalizeTranscript("the boarder radius is too big", LEXICON);
    expect(r.text.toLowerCase()).toContain("border-radius");
  });
});

describe("normalizeTranscript — must not damage ordinary speech", () => {
  it("leaves stopwords alone", () => {
    const r = normalizeTranscript("this is the one that is broken", LEXICON);
    expect(r.text).toBe("this is the one that is broken");
    expect(r.corrections).toHaveLength(0);
  });

  it("does not rewrite 'the index' into 'z-index'", () => {
    const r = normalizeTranscript("the index is wrong", LEXICON);
    expect(r.text).toBe("the index is wrong");
  });

  it("does not turn 'to hidden' into a single token", () => {
    const r = normalizeTranscript("it needs to go to hidden later", LEXICON);
    expect(r.text).toBe("it needs to go to hidden later");
  });

  it("preserves an already-correct transcript verbatim", () => {
    const text = "the tooltip is clipped by the card overflow hidden";
    const r = normalizeTranscript(text, LEXICON);
    expect(r.text).toBe(text);
    expect(r.corrections).toHaveLength(0);
  });
});

describe("buildLexicon", () => {
  it("includes the element's real classes", () => {
    expect(LEXICON).toContain("card");
    expect(LEXICON).toContain("tooltip");
  });

  it("includes captured CSS property names", () => {
    expect(LEXICON).toContain("overflow");
    expect(LEXICON).toContain("border-radius");
  });

  it("includes hyphenated CSS properties for bigram repair", () => {
    expect(LEXICON).toContain("z-index");
  });

  it("excludes stopwords", () => {
    for (const w of ["the", "and", "is"]) {
      expect(LEXICON).not.toContain(w);
    }
  });

  it("skips generated class names", () => {
    const l = buildLexicon({ cssClasses: "css-1x2y3z sc-abc123 real-class" });
    expect(l).toContain("real-class");
    expect(l).not.toContain("css-1x2y3z");
    expect(l).not.toContain("sc-abc123");
  });

  it("stays within the API hint budget", () => {
    const big = buildLexicon({
      cssClasses: Array.from({ length: 500 }, (_, i) => `cls-${i}`).join(" "),
      elementPath: "div > div > div",
    });
    expect(big.length).toBeLessThanOrEqual(120);
  });
});
