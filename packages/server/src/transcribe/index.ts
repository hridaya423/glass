
import { buildLexicon } from "./lexicon.js";
import { normalizeTranscript, type Correction } from "./normalize.js";
import { PROVIDERS, type TranscribeRequest } from "./providers.js";
import type { Annotation } from "../types.js";

export { buildLexicon, formatWhisperPrompt } from "./lexicon.js";
export { normalizeTranscript, levenshtein } from "./normalize.js";
export type { Correction } from "./normalize.js";
export { PROVIDERS } from "./providers.js";
export type { TranscriptionProvider } from "./providers.js";

export type TranscribeOutcome = {
  text: string;
  raw: string;
  provider: string;
  corrections: Correction[];
  lexicon: string[];
};

export function availableProviders(): string[] {
  return PROVIDERS.filter((p) => p.isAvailable()).map((p) => p.id);
}

function selectProvider(preferred: string) {
  if (preferred && preferred !== "auto") {
    const match = PROVIDERS.find((p) => p.id === preferred);
    if (!match) {
      throw new Error(
        `unknown transcription provider "${preferred}" (available: ${PROVIDERS.map((p) => p.id).join(", ")})`
      );
    }
    return match;
  }
  const available = PROVIDERS.find((p) => p.isAvailable());
  if (!available) {
    throw new Error(
      "no transcription provider configured. Set ELEVENLABS_API_KEY, GROQ_API_KEY, OPENAI_API_KEY or DEEPGRAM_API_KEY, " +
        "or set GLASS_TRANSCRIBE=none to type instead of speak."
    );
  }
  return available;
}

export async function transcribeAnnotation(
  audio: Buffer,
  mime: string,
  annotation: Partial<Annotation>,
  preferred: string = "auto"
): Promise<TranscribeOutcome> {
  const lexicon = buildLexicon(annotation);
  const provider = selectProvider(preferred);

  const req: TranscribeRequest = {
    audio,
    mime,
    filename: `speech.${mime.includes("mp4") ? "mp4" : "webm"}`,
    lexicon,
  };

  const result = await provider.transcribe(req);
  const normalized = normalizeTranscript(result.text, lexicon);

  return {
    text: normalized.text,
    raw: result.text,
    provider: `${provider.id}+normalized`,
    corrections: normalized.corrections,
    lexicon,
  };
}

export function passthrough(text: string, annotation: Partial<Annotation>): TranscribeOutcome {
  const lexicon = buildLexicon(annotation);
  const normalized = normalizeTranscript(text, lexicon);
  return {
    text: normalized.text,
    raw: text,
    provider: "none+normalized",
    corrections: normalized.corrections,
    lexicon,
  };
}
