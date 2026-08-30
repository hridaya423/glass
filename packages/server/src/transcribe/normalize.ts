
import { STOPWORDS } from "./lexicon.js";

export type Correction = {
  from: string;
  to: string;
  kind: "bigram" | "token";
  distance: number;
};

export type NormalizeResult = {
  text: string;
  corrections: Correction[];
};

export function levenshtein(a: string, b: string, max?: number): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  if (max !== undefined && Math.abs(la - lb) > max) return max + 1;

  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0] ?? i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const del = (prev[j] ?? 0) + 1;
      const ins = (curr[j - 1] ?? 0) + 1;
      const sub = (prev[j - 1] ?? 0) + cost;
      const v = Math.min(del, ins, sub);
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (max !== undefined && rowMin > max) return max + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb] ?? la;
}

const PROTECTED_WORDS = new Set([
  ...STOPWORDS,
  "index", "content", "position", "display", "color", "colour", "border",
  "margin", "padding", "width", "height", "top", "bottom", "left", "right",
  "text", "font", "size", "weight", "line", "gap", "grid", "flex", "wrap",
  "shadow", "opacity", "scroll", "hidden", "visible", "block", "inline",
  "center", "space", "between", "around", "start", "end", "nowrap", "clip",
]);

function normalizeKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9-]/g, "");
}

export function normalizeTranscript(
  transcript: string,
  lexicon: string[]
): NormalizeResult {
  const corrections: Correction[] = [];

  const entries = new Map<string, string>();
  for (const term of lexicon) {
    const key = normalizeKey(term);
    if (!key || STOPWORDS.has(key)) continue;
    if (!entries.has(key)) entries.set(key, term);
  }
  const keys = [...entries.keys()];

  const hyphenated: { term: string; p1: string; p2: string }[] = [];
  for (const k of keys) {
    const seg = k.split("-");
    if (seg.length !== 2) continue;
    const [p1, p2] = seg;
    if (!p1 || !p2) continue;
    hyphenated.push({ term: entries.get(k)!, p1, p2 });
  }

  const parts = transcript.split(/(\s+)/);
  const words: { index: number; raw: string; key: string }[] = [];
  parts.forEach((part, index) => {
    if (!part.trim()) return;
    words.push({ index, raw: part, key: normalizeKey(part) });
  });

  const replaced = new Set<number>();
  const output = [...parts];

  for (let i = 0; i < words.length - 1; i++) {
    const a = words[i]!;
    const b = words[i + 1]!;
    if (replaced.has(a.index) || replaced.has(b.index)) continue;
    if (!a.key || !b.key) continue;
    if (STOPWORDS.has(a.key) || STOPWORDS.has(b.key)) continue;
    if (entries.has(a.key) && entries.has(b.key)) continue;

    let best: { term: string; d: number } | null = null;
    for (const h of hyphenated) {
      if (Math.abs(h.p1.length - a.key.length) > 2) continue;
      if (Math.abs(h.p2.length - b.key.length) > 2) continue;
      const d1 = levenshtein(a.key, h.p1, 2);
      if (d1 > 2) continue;
      const d2 = levenshtein(b.key, h.p2, 2);
      if (d2 > 2) continue;
      const d = d1 + d2;
      if (d > 2) continue;
      if (!best || d < best.d) best = { term: h.term, d };
    }
    if (!best) continue;

    output[a.index] = best.term;
    output[b.index] = "";
    replaced.add(a.index);
    replaced.add(b.index);
    corrections.push({
      from: `${a.raw} ${b.raw}`,
      to: best.term,
      kind: "bigram",
      distance: best.d,
    });
  }

  for (const w of words) {
    if (replaced.has(w.index)) continue;
    const key = w.key;
    if (!key || key.length < 3) continue;
    if (STOPWORDS.has(key)) continue;
    if (entries.has(key)) continue;
    if (PROTECTED_WORDS.has(key)) continue;

    let best: { key: string; term: string; d: number } | null = null;
    for (const k of keys) {
      if (Math.abs(k.length - key.length) > 2) continue;
      const d = levenshtein(key, k, 2);
      if (d > 0 && d <= 2 && (!best || d < best.d)) {
        best = { key: k, term: entries.get(k)!, d };
      }
    }

    if (best) {
      output[w.index] = best.term;
      replaced.add(w.index);
      corrections.push({ from: w.raw, to: best.term, kind: "token", distance: best.d });
    }
  }

  const text = output
    .filter((p, i) => !(replaced.has(i) && p === ""))
    .join("")
    .replace(/\s{2,}/g, " ")
    .trim();

  return { text, corrections };
}
