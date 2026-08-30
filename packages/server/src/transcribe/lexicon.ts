
import type { Annotation } from "../types.js";

const CSS_HINTS = [
  "display", "position", "top", "right", "bottom", "left", "z-index",
  "overflow", "overflow-x", "overflow-y", "width", "height", "min-width",
  "min-height", "max-width", "max-height", "margin", "padding", "border",
  "border-radius", "background", "background-color", "color", "font-size",
  "font-weight", "line-height", "opacity", "transform", "box-shadow",
  "flex", "flex-direction", "flex-wrap", "justify-content", "align-items",
  "gap", "grid", "grid-template-columns", "grid-template-rows", "sticky",
  "absolute", "relative", "fixed", "hidden", "visible", "scroll", "clip",
  "truncate", "whitespace", "inset", "translate", "scale", "transition",
];

export const STOPWORDS = new Set([
  "a", "about", "all", "an", "and", "any", "are", "as", "at", "be", "been",
  "but", "by", "can", "do", "does", "for", "from", "get", "gets", "had",
  "has", "have", "he", "her", "here", "his", "i", "if", "in", "is", "it",
  "its", "just", "like", "me", "my", "no", "not", "of", "on", "one", "or",
  "our", "out", "over", "said", "see", "she", "should", "so", "some", "than",
  "that", "the", "their", "them", "then", "there", "these", "they", "this",
  "to", "too", "up", "us", "use", "very", "was", "we", "were", "what", "when",
  "where", "which", "why", "will", "with", "would", "you", "your",
]);

function tokenize(text: string): string[] {
  return text
    .split(/[^A-Za-z0-9#.-]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function isGeneratedClass(cls: string): boolean {
  return (
    /^(css|sc|emotion|vite|tw|jss|makeStyles|Styled)-/i.test(cls) ||
    /^[a-z]{1,3}-[a-z0-9]{6,}$/i.test(cls) ||
    /^[A-Za-z0-9_-]{28,}$/.test(cls)
  );
}

function pushUniq(set: Set<string>, values: Iterable<string>): void {
  for (const v of values) {
    const s = v.trim();
    if (s.length < 2 || s.length > 40) continue;
    set.add(s);
  }
}

export function buildLexicon(annotation: Partial<Annotation>): string[] {
  const terms = new Set<string>();

  const classes = (annotation.cssClasses ?? "")
    .split(/\s+/)
    .concat(tokenize(annotation.element ?? ""))
    .filter((c) => c && !isGeneratedClass(c));
  pushUniq(terms, classes);

  pushUniq(
    terms,
    tokenize(annotation.elementPath ?? "").filter((t) => !STOPWORDS.has(t.toLowerCase()))
  );

  const captured = (annotation.computedStyles ?? "")
    .split(/[;\n]/)
    .map((decl) => decl.split(":")[0]?.trim() ?? "")
    .filter(Boolean);
  pushUniq(terms, captured);

  pushUniq(terms, CSS_HINTS);

  pushUniq(
    terms,
    tokenize(`${annotation.element ?? ""} ${annotation.accessibility ?? ""}`)
      .filter((t) => !STOPWORDS.has(t.toLowerCase()))
      .slice(0, 40)
  );

  const sourceFile = annotation.sourceFile?.split(":")[0];
  if (sourceFile) {
    const base = sourceFile.split("/").pop() ?? "";
    pushUniq(terms, [base.replace(/\.(tsx?|jsx?|css|scss|svelte|vue)$/, "")]);
  }

  return [...terms].slice(0, 120);
}

export function formatWhisperPrompt(terms: string[]): string {
  return `CSS and UI vocabulary: ${terms.join(", ")}.`;
}
