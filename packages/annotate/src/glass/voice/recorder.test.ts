import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pickMimeType, PREFERRED_MIME_TYPES, MIN_RECORDING_MS, VoiceRecorder } from "./recorder.js";

describe("pickMimeType", () => {
  it("prefers opus in webm when supported", () => {
    const supported = new Set(["audio/webm", "audio/webm;codecs=opus"]);
    expect(pickMimeType((t) => supported.has(t))).toBe("audio/webm;codecs=opus");
  });

  it("falls through to plain webm when opus is unavailable", () => {
    const supported = new Set(["audio/webm"]);
    expect(pickMimeType((t) => supported.has(t))).toBe("audio/webm");
  });

  it("lands on mp4 for Safari, which supports none of the webm entries", () => {
    const supported = new Set(["audio/mp4"]);
    expect(pickMimeType((t) => supported.has(t))).toBe("audio/mp4");
  });

  it("returns undefined when nothing is supported", () => {
    expect(pickMimeType(() => false)).toBeUndefined();
  });

  it("survives a browser that throws on unknown codec strings", () => {
    let calls = 0;
    const result = pickMimeType(() => {
      calls++;
      throw new Error("bad codec string");
    });
    expect(result).toBeUndefined();
    expect(calls).toBe(PREFERRED_MIME_TYPES.length);
  });

  it("honours a custom candidate list", () => {
    expect(pickMimeType((t) => t === "audio/ogg", ["audio/ogg"])).toBe("audio/ogg");
  });
});

class FakeMediaRecorder {
  static isTypeSupported = (t: string) => t === "audio/webm;codecs=opus";
  state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  started = 0;

  constructor(
    public stream: unknown,
    public options: { mimeType: string }
  ) {}

  start() {
    this.started++;
    this.state = "recording";
  }

  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio-bytes"], { type: this.options.mimeType }) });
    this.onstop?.();
  }
}

function fakeStream() {
  return { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
}

function makeRecorder(overrides: Record<string, unknown> = {}) {
  return new VoiceRecorder({
    mediaRecorderCtor: FakeMediaRecorder as unknown as typeof MediaRecorder,
    getUserMedia: async () => fakeStream(),
    ...overrides,
  });
}

describe("VoiceRecorder", () => {
  beforeEach(() => vi.useRealTimers());

  it("records and reports duration and mime type", async () => {
    const recorder = makeRecorder();
    await recorder.start();
    expect(recorder.currentState).toBe("recording");

    const now = vi.spyOn(Date, "now");
    const startedAt = Date.now();
    now.mockReturnValue(startedAt + 1500);
    const result = await recorder.stop();
    now.mockRestore();

    expect(result).not.toBeNull();
    expect(result!.mimeType).toBe("audio/webm;codecs=opus");
    expect(result!.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result!.durationMs).toBeLessThan(1600);
    expect(result!.blob.size).toBeGreaterThan(0);
  });

  it("returns to idle after stopping", async () => {
    const recorder = makeRecorder();
    await recorder.start();
    await recorder.stop();
    expect(recorder.currentState).toBe("idle");
  });

  it("discards a recording shorter than the floor", async () => {
    const now = vi.spyOn(Date, "now");
    const recorder = makeRecorder();
    await recorder.start();
    const startedAt = Date.now();
    now.mockReturnValue(startedAt + MIN_RECORDING_MS - 1);
    const result = await recorder.stop();
    now.mockRestore();
    expect(result).toBeNull();
  });

  it("keeps a recording at exactly the floor", async () => {
    const now = vi.spyOn(Date, "now");
    const recorder = makeRecorder();
    await recorder.start();
    const startedAt = Date.now();
    now.mockReturnValue(startedAt + MIN_RECORDING_MS);
    const result = await recorder.stop();
    now.mockRestore();
    expect(result).not.toBeNull();
  });

  it("does not start twice", async () => {
    const recorder = makeRecorder();
    await recorder.start();
    await recorder.start();
    const stream = (recorder as unknown as { stream: { getTracks(): unknown[] } }).stream;
    expect(recorder.currentState).toBe("recording");
    await recorder.stop();
    expect(stream).toBeTruthy();
  });

  it("resolves null when cancelled", async () => {
    const recorder = makeRecorder();
    await recorder.start();
    const pending = recorder.stop();
    await recorder.cancel();
    expect(await pending).toBeNull();
  });

  it("stops the microphone tracks on cancel", async () => {
    const track = { stop: vi.fn() };
    const recorder = new VoiceRecorder({
      mediaRecorderCtor: FakeMediaRecorder as unknown as typeof MediaRecorder,
      getUserMedia: async () => ({ getTracks: () => [track] }) as unknown as MediaStream,
    });
    await recorder.start();
    await recorder.cancel();
    expect(track.stop).toHaveBeenCalled();
  });

  it("reports microphone denial as an error and returns to idle", async () => {
    const onError = vi.fn();
    const recorder = new VoiceRecorder({
      mediaRecorderCtor: FakeMediaRecorder as unknown as typeof MediaRecorder,
      getUserMedia: async () => {
        throw new Error("Permission denied");
      },
      onError,
    });
    await expect(recorder.start()).rejects.toThrow("Permission denied");
    expect(onError).toHaveBeenCalled();
    expect(recorder.currentState).toBe("idle");
  });

  it("fails clearly when no MIME type is supported", async () => {
    class NoneSupported {
      static isTypeSupported = () => false;
    }
    const onError = vi.fn();
    const recorder = new VoiceRecorder({
      mediaRecorderCtor: NoneSupported as unknown as typeof MediaRecorder,
      getUserMedia: async () => fakeStream(),
      onError,
    });
    await expect(recorder.start()).rejects.toThrow(/No supported audio recording format/);
    expect(recorder.currentState).toBe("idle");
  });

  it("emits state transitions in order", async () => {
    const seen: string[] = [];
    const recorder = makeRecorder({ onStateChange: (s: string) => seen.push(s) });
    await recorder.start();
    await recorder.stop();
    expect(seen).toEqual(["requesting", "recording", "stopping", "idle"]);
  });

  it("reports elapsed time while recording", async () => {
    const recorder = makeRecorder();
    await recorder.start();
    expect(recorder.elapsedMs).toBeGreaterThanOrEqual(0);
    await recorder.stop();
    expect(recorder.elapsedMs).toBe(0);
  });
});

describe("VoiceRecorder max duration", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("auto-stops at the configured maximum", async () => {
    const recorder = makeRecorder({ maxDurationMs: 1000 });
    const startPromise = recorder.start();
    await vi.advanceTimersByTimeAsync(0);
    await startPromise;

    expect(recorder.currentState).toBe("recording");
    await vi.advanceTimersByTimeAsync(1001);
    expect(recorder.currentState).toBe("idle");
  });
});
