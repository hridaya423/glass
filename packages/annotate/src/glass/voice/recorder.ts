
import type { RecorderState, Recording } from "./types.js";

export const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg;codecs=opus",
] as const;

export function pickMimeType(
  isTypeSupported: (type: string) => boolean,
  candidates: readonly string[] = PREFERRED_MIME_TYPES
): string | undefined {
  for (const candidate of candidates) {
    try {
      if (isTypeSupported(candidate)) return candidate;
    } catch {
    }
  }
  return undefined;
}

export const MIN_RECORDING_MS = 300;
export const MAX_RECORDING_MS = 120_000;

export type VoiceRecorderOptions = {
  onStateChange?: (state: RecorderState) => void;
  onError?: (error: Error) => void;
  maxDurationMs?: number;
  mediaRecorderCtor?: typeof MediaRecorder;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
};

export class VoiceRecorder {
  private state: RecorderState = "idle";
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private maxTimer: number | null = null;
  private stopResolve: ((r: Recording | null) => void) | null = null;
  private mimeType: string | undefined;

  constructor(private options: VoiceRecorderOptions = {}) {}

  get currentState(): RecorderState {
    return this.state;
  }

  get elapsedMs(): number {
    if (this.state !== "recording") return 0;
    return Date.now() - this.startedAt;
  }

  private setState(next: RecorderState): void {
    if (this.state === next) return;
    this.state = next;
    this.options.onStateChange?.(next);
  }

  async start(): Promise<void> {
    if (this.state === "recording" || this.state === "requesting") return;

    const getUserMedia =
      this.options.getUserMedia ??
      (async (c: MediaStreamConstraints) => {
        if (typeof navigator === "undefined" || !navigator.mediaDevices) {
          throw new Error("This browser has no microphone API (navigator.mediaDevices).");
        }
        return navigator.mediaDevices.getUserMedia(c);
      });

    this.setState("requesting");
    let stream: MediaStream;
    try {
      stream = await getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      this.setState("idle");
      const error =
        err instanceof Error ? err : new Error("Could not open the microphone.");
      this.options.onError?.(error);
      throw error;
    }

    const Ctor =
      this.options.mediaRecorderCtor ??
      (typeof MediaRecorder !== "undefined" ? MediaRecorder : undefined);
    if (!Ctor) {
      this.releaseStream();
      this.setState("idle");
      const error = new Error("MediaRecorder is not available in this browser.");
      this.options.onError?.(error);
      throw error;
    }

    this.mimeType = pickMimeType((t) => Ctor.isTypeSupported(t));
    if (!this.mimeType) {
      this.releaseStream();
      this.setState("idle");
      const error = new Error(
        "No supported audio recording format. Try Safari, Chrome or Firefox."
      );
      this.options.onError?.(error);
      throw error;
    }

    let recorder: MediaRecorder;
    try {
      recorder = new Ctor(stream, { mimeType: this.mimeType });
    } catch (err) {
      this.releaseStream();
      this.setState("idle");
      const error = new Error(
        `Could not start recording as ${this.mimeType}: ${(err as Error).message}`
      );
      this.options.onError?.(error);
      throw error;
    }

    this.chunks = [];
    this.recorder = recorder;
    this.stream = stream;
    this.startedAt = Date.now();

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) this.chunks.push(event.data);
    };
    recorder.onerror = () => {
      const error = new Error("The audio recorder failed mid-recording.");
      this.options.onError?.(error);
      void this.cancel();
    };
    recorder.onstop = () => {
      this.clearMaxTimer();
      const durationMs = Date.now() - this.startedAt;
      const type = this.mimeType ?? "audio/webm";
      const blob = new Blob(this.chunks, { type });
      const resolve = this.stopResolve;
      this.stopResolve = null;
      this.chunks = [];
      this.releaseStream();
      this.setState("idle");
      resolve?.(
        blob.size > 0 && durationMs >= MIN_RECORDING_MS
          ? { blob, mimeType: type, durationMs }
          : null
      );
    };

    recorder.start(250);
    this.setState("recording");

    const max = this.options.maxDurationMs ?? MAX_RECORDING_MS;

    this.maxTimer = window.setTimeout(() => {
      void this.stop();
    }, max);
  }

  stop(): Promise<Recording | null> {
    if (this.state !== "recording" || !this.recorder) {
      return Promise.resolve(null);
    }
    this.setState("stopping");
    return new Promise<Recording | null>((resolve) => {
      this.stopResolve = resolve;
      try {
        this.recorder!.stop();
      } catch {
        this.stopResolve = null;
        this.clearMaxTimer();
        this.releaseStream();
        this.setState("idle");
        resolve(null);
      }
    });
  }

  async cancel(): Promise<void> {
    this.clearMaxTimer();
    if (this.recorder && this.state === "recording") {
      this.chunks = [];
      try {
        this.recorder.stop();
      } catch {}
    }
    this.stopResolve?.(null);
    this.stopResolve = null;
    this.chunks = [];
    this.releaseStream();
    this.setState("idle");
  }

  private clearMaxTimer(): void {
    if (this.maxTimer) {
      clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
  }

  private releaseStream(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.recorder = null;
  }
}
