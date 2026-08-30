
export type RecorderState = "idle" | "requesting" | "recording" | "stopping";

export type Recording = {
  blob: Blob;
  mimeType: string;
  durationMs: number;
};

export type VoicePhase =
  | "idle"
  | "requesting-mic"
  | "recording"
  | "transcribing"
  | "review"
  | "sending"
  | "sent"
  | "error";

export type TranscriptCorrection = {
  from: string;
  to: string;
  kind: "bigram" | "token";
  distance: number;
};

export type TranscriptionResult = {
  text: string;
  raw: string;
  provider: string;
  corrections: TranscriptCorrection[];
  lexicon: string[];
};
