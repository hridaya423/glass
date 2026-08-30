
import { formatWhisperPrompt } from "./lexicon.js";

export type TranscribeRequest = {
  audio: Buffer;
  mime: string;
  filename: string;
  lexicon: string[];
};

export type TranscribeResult = {
  text: string;
  provider: string;
};

export interface TranscriptionProvider {
  readonly id: string;
  isAvailable(): boolean;
  transcribe(req: TranscribeRequest): Promise<TranscribeResult>;
}

function env(key: string): string | undefined {
  const v = process.env[key];
  return v && v.length > 0 ? v : undefined;
}

function extensionFor(mime: string): string {
  if (mime.includes("webm")) return "webm";
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("wav")) return "wav";
  return "webm";
}

class OpenAIProvider implements TranscriptionProvider {
  readonly id = "openai";

  private get key(): string | undefined {
    return env("OPENAI_API_KEY");
  }

  isAvailable(): boolean {
    return Boolean(this.key);
  }

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    const model = env("GLASS_TRANSCRIBE_MODEL") ?? "gpt-4o-mini-transcribe";
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(req.audio)], { type: req.mime }),
      `speech.${extensionFor(req.mime)}`
    );
    form.append("model", model);
    form.append("prompt", formatWhisperPrompt(req.lexicon));
    form.append("response_format", "json");

    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.key}` },
      body: form,
    });
    if (!res.ok) {
      throw new Error(`openai transcription failed (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { text?: string };
    return { text: (json.text ?? "").trim(), provider: this.id };
  }
}

class GroqProvider implements TranscriptionProvider {
  readonly id = "groq";

  private get key(): string | undefined {
    return env("GROQ_API_KEY");
  }

  isAvailable(): boolean {
    return Boolean(this.key);
  }

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    const model = env("GLASS_TRANSCRIBE_MODEL") ?? "whisper-large-v3-turbo";
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(req.audio)], { type: req.mime }),
      `speech.${extensionFor(req.mime)}`
    );
    form.append("model", model);
    form.append("prompt", formatWhisperPrompt(req.lexicon));
    form.append("response_format", "json");

    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.key}` },
      body: form,
    });
    if (!res.ok) {
      throw new Error(`groq transcription failed (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { text?: string };
    return { text: (json.text ?? "").trim(), provider: this.id };
  }
}

class DeepgramProvider implements TranscriptionProvider {
  readonly id = "deepgram";

  private get key(): string | undefined {
    return env("DEEPGRAM_API_KEY");
  }

  isAvailable(): boolean {
    return Boolean(this.key);
  }

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    const url = new URL("https://api.deepgram.com/v1/listen");
    url.searchParams.set("model", env("GLASS_TRANSCRIBE_MODEL") ?? "nova-3");
    url.searchParams.set("smart_format", "true");
    for (const term of req.lexicon.slice(0, 100)) {
      url.searchParams.append("keywords", `${term}:2`);
    }

    const contentType = req.mime.split(";")[0] ?? "audio/webm";
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Token ${this.key}`,
        "Content-Type": contentType,
      },
      body: new Uint8Array(req.audio),
    });
    if (!res.ok) {
      throw new Error(`deepgram transcription failed (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as {
      results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
    };
    const text = json.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";
    return { text: text.trim(), provider: this.id };
  }
}

class ElevenLabsProvider implements TranscriptionProvider {
  readonly id = "elevenlabs";

  private get key(): string | undefined {
    return env("ELEVENLABS_API_KEY");
  }

  isAvailable(): boolean {
    return Boolean(this.key);
  }

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(req.audio)], { type: req.mime }),
      `speech.${extensionFor(req.mime)}`
    );
    form.append("model_id", env("GLASS_TRANSCRIBE_MODEL") ?? "scribe_v2");
    form.append("language_code", "eng");
    for (const term of req.lexicon.slice(0, 100)) form.append("keyterms", term);

    const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": this.key! },
      body: form,
    });
    if (!res.ok) {
      throw new Error(`elevenlabs transcription failed (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { text?: string };
    return { text: (json.text ?? "").trim(), provider: this.id };
  }
}

export const PROVIDERS: TranscriptionProvider[] = [
  new ElevenLabsProvider(),
  new GroqProvider(),
  new OpenAIProvider(),
  new DeepgramProvider(),
];
