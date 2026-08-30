import { describe, it, expect } from "vitest";
import { buildFixPrompt } from "./prompt.js";
import type { Annotation } from "../types.js";

const BASE: Annotation = {
  id: "a1",
  x: 10,
  y: 20,
  comment: "the tooltip is clipped by the card",
  element: "div.tooltip",
  elementPath: "div.page > div.card > div.tooltip",
  timestamp: 0,
};

describe("buildFixPrompt", () => {
  it("leads with what the user actually said, verbatim", () => {
    const p = buildFixPrompt(BASE);
    expect(p).toContain("the tooltip is clipped by the card");
    expect(p.indexOf("the tooltip is clipped")).toBeLessThan(p.indexOf("selector:"));
  });

  it("includes the selector and the element path", () => {
    const p = buildFixPrompt(BASE);
    expect(p).toContain("div.tooltip");
    expect(p).toContain("div.page > div.card > div.tooltip");
  });

  it("presents computed styles as evidence, not as a diagnosis", () => {
    const p = buildFixPrompt({
      ...BASE,
      computedStyles: "overflow: hidden; border-radius: 16px;",
    });
    expect(p).toContain("overflow: hidden");
    expect(p).toMatch(/fact, not a diagnosis/i);
  });

  it("trusts a fiber-resolved source file", () => {
    const p = buildFixPrompt({
      ...BASE,
      sourceFile: "src/components/Card.tsx:47",
      sourceConfidence: "fiber",
    });
    expect(p).toContain("src/components/Card.tsx:47");
    expect(p).toMatch(/trustworthy/i);
    expect(p).not.toMatch(/VERIFY IT/);
  });

  it("tells the agent to verify a grep-guessed source file", () => {
    const p = buildFixPrompt({
      ...BASE,
      sourceFile: "src/components/Card.tsx",
      sourceConfidence: "grep",
    });
    expect(p).toMatch(/guessed/i);
    expect(p).toMatch(/VERIFY IT/);
  });

  it("omits the source section when confidence is none", () => {
    const p = buildFixPrompt({
      ...BASE,
      sourceFile: "src/components/Card.tsx",
      sourceConfidence: "none",
    });
    expect(p).not.toContain("src/components/Card.tsx");
  });

  it("omits the source section when there is no source file", () => {
    expect(buildFixPrompt(BASE)).not.toMatch(/Source file/);
  });

  it("constrains the blast radius", () => {
    const p = buildFixPrompt(BASE);
    expect(p).toMatch(/smallest change/i);
    expect(p).toMatch(/refactor/i);
    expect(p).toMatch(/git commit/i);
    expect(p).toMatch(/start a dev server/i);
  });

  it("tells the agent that admitting failure beats guessing", () => {
    expect(buildFixPrompt(BASE)).toMatch(/cannot locate/i);
  });

  it("truncates very long computed styles", () => {
    const long = Array.from({ length: 200 }, (_, i) => `prop-${i}: value;`).join(" ");
    const p = buildFixPrompt({ ...BASE, computedStyles: long }, { maxStylesChars: 200 });
    expect(p).toMatch(/truncated/);
    expect(p.length).toBeLessThan(long.length);
  });

  it("includes nearby text and react component names when present", () => {
    const p = buildFixPrompt({
      ...BASE,
      nearbyText: "Total revenue",
      reactComponents: "<App> <Dashboard> <Tooltip>",
    });
    expect(p).toContain("Total revenue");
    expect(p).toContain("<App> <Dashboard> <Tooltip>");
  });

  it("appends caller-supplied extra instructions", () => {
    const p = buildFixPrompt(BASE, { extra: "Use Tailwind utilities only." });
    expect(p).toContain("Use Tailwind utilities only.");
    expect(p.trimEnd().endsWith("Use Tailwind utilities only.")).toBe(true);
  });

  it("does not invent a diagnosis the user did not give", () => {
    const p = buildFixPrompt(BASE);

    expect(p).not.toMatch(/the bug is/i);
    expect(p).not.toMatch(/you should change overflow/i);
  });
});
