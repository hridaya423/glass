
import type { Annotation } from "../types.js";

export type BuildPromptOptions = {
  extra?: string;
  maxStylesChars?: number;
};

function has(v: string | undefined | null): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, "") + " …(truncated)";
}

function sourceSection(annotation: Annotation): string | null {
  if (!has(annotation.sourceFile)) return null;
  const confidence = annotation.sourceConfidence ?? "fiber";
  if (confidence === "fiber") {
    return `Source file (resolved from the React component tree, trustworthy):\n  ${annotation.sourceFile}`;
  }
  if (confidence === "grep") {
    return (
      `Probable source file (guessed by searching for the selector — VERIFY IT):\n` +
      `  ${annotation.sourceFile}`
    );
  }
  return null;
}

export function buildFixPrompt(
  annotation: Annotation,
  options: BuildPromptOptions = {}
): string {
  const maxStyles = options.maxStylesChars ?? 1200;
  const sections: string[] = [];

  sections.push(`The user is looking at a web page and reported this problem:\n\n  "${annotation.comment.trim()}"`);

  const elementBits: string[] = [];
  elementBits.push(`  selector:      ${annotation.element || "(unknown)"}`);
  if (has(annotation.elementPath)) {
    elementBits.push(`  path:          ${truncate(annotation.elementPath, 400)}`);
  }
  if (has(annotation.cssClasses)) {
    elementBits.push(`  css classes:   ${truncate(annotation.cssClasses, 300)}`);
  }
  if (has(annotation.reactComponents)) {
    elementBits.push(`  react:         ${truncate(annotation.reactComponents, 300)}`);
  }
  if (has(annotation.nearbyText)) {
    elementBits.push(`  nearby text:   ${truncate(annotation.nearbyText, 300)}`);
  }
  if (has(annotation.accessibility)) {
    elementBits.push(`  accessibility: ${truncate(annotation.accessibility, 200)}`);
  }
  sections.push(`About the element they selected:\n${elementBits.join("\n")}`);

  if (has(annotation.computedStyles)) {
    sections.push(
      `Computed CSS on that element in the browser right now (this is fact, not a diagnosis):\n${truncate(
        annotation.computedStyles,
        maxStyles
      )}`
    );
  }

  const source = sourceSection(annotation);
  if (source) sections.push(source);

  sections.push(
    [
      "What to do:",
      "  1. Find the code responsible for the element above.",
      "  2. Make the smallest change that fixes the reported problem.",
      "  3. Change ONLY what the fix requires.",
      "",
      "Do NOT:",
      "  - refactor, rename, or reformat surrounding code",
      "  - add tests, comments, or documentation unless asked",
      "  - change unrelated files",
      "  - run git commit, git push, or any git write operation",
      "  - start a dev server or install dependencies",
      "",
      "If you cannot locate the element, say so plainly instead of guessing. A",
      "'cannot find it' answer is far more useful than an edit to the wrong file.",
    ].join("\n")
  );

  if (has(options.extra)) sections.push(options.extra!.trim());

  return sections.join("\n\n");
}
