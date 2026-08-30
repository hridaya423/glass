
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GlassClient } from "./api.js";
import { VoiceRecorder, MIN_RECORDING_MS } from "./voice/recorder.js";
import { attachHotkey, DEFAULT_HOTKEY, type HotkeySpec } from "./voice/hotkey.js";
import type { Recording, VoicePhase } from "./voice/types.js";

type SpeechAlternative = { transcript: string };
type SpeechResult = { 0?: SpeechAlternative };
type SpeechEvent = { resultIndex: number; results: ArrayLike<SpeechResult> };
type BrowserSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type BrowserSpeechConstructor = new () => BrowserSpeechRecognition;

function getBrowserSpeechConstructor(): BrowserSpeechConstructor | undefined {
  if (typeof window === "undefined") return undefined;
  const browser = window as Window & {
    SpeechRecognition?: BrowserSpeechConstructor;
    webkitSpeechRecognition?: BrowserSpeechConstructor;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export const UNDO_WINDOW_MS = 4000;

export type UseGlassVoiceOptions = {
  client: GlassClient;
  annotationId?: string;
  hotkey?: HotkeySpec | false;
  enabled?: boolean;
  onTranscribed?: (text: string) => void;
  onJobCreated?: (jobId: string) => void;
  onError?: (error: Error) => void;
};

export type GlassVoice = {
  phase: VoicePhase;
  transcript: string;
  setTranscript: (text: string) => void;
  error: string | undefined;
  elapsedMs: number;
  corrections: { from: string; to: string }[];
  canUndo: boolean;
  undoMsRemaining: number;
  start: () => void;
  stop: () => void;
  cancel: () => void;
  send: (text?: string) => void;
  undo: () => void;
  reset: () => void;
  supported: boolean;
};

export function useGlassVoice(options: UseGlassVoiceOptions): GlassVoice {
  const { client, annotationId, hotkey = DEFAULT_HOTKEY, enabled = true } = options;

  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [elapsedMs, setElapsedMs] = useState(0);
  const [corrections, setCorrections] = useState<{ from: string; to: string }[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [undoMsRemaining, setUndoMsRemaining] = useState(0);

  const recorderRef = useRef<VoiceRecorder | null>(null);
  const annotationIdRef = useRef(annotationId);
  const jobIdRef = useRef<string | null>(null);
  const rawRef = useRef("");
  const speechRef = useRef<BrowserSpeechRecognition | null>(null);
  const speechTextRef = useRef("");
  const speechStopResolveRef = useRef<(() => void) | null>(null);
  const tickRef = useRef<number | null>(null);
  const sendingRef = useRef(false);
  const onErrorRef = useRef(options.onError);
  const onTranscribedRef = useRef(options.onTranscribed);
  const onJobCreatedRef = useRef(options.onJobCreated);

  annotationIdRef.current = annotationId;
  onErrorRef.current = options.onError;
  onTranscribedRef.current = options.onTranscribed;
  onJobCreatedRef.current = options.onJobCreated;

  const recorderSupported = useMemo(
    () =>
      typeof window !== "undefined" &&
      typeof MediaRecorder !== "undefined" &&
      !!navigator?.mediaDevices,
    []
  );
  const browserSpeechSupported = useMemo(
    () => getBrowserSpeechConstructor() !== undefined,
    [],
  );
  const supported = recorderSupported || browserSpeechSupported;

  const fail = useCallback(
    (message: string) => {
      setError(message);
      setPhase("error");
      onErrorRef.current?.(new Error(message));
    },
    []
  );

  const clearTick = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  const stopUndoWindow = useCallback(() => {
    setCanUndo(false);
    setUndoMsRemaining(0);
  }, []);

  const startBrowserSpeech = useCallback((): boolean => {
    const Constructor = getBrowserSpeechConstructor();
    if (!Constructor) return false;

    const speech = new Constructor();
    speech.continuous = true;
    speech.interimResults = true;
    speech.lang = typeof navigator !== "undefined" ? navigator.language : "en-US";
    speechTextRef.current = "";
    speech.onresult = (event) => {
      let text = "";
      for (let index = 0; index < event.results.length; index++) {
        text += event.results[index]?.[0]?.transcript ?? "";
      }
      speechTextRef.current = text;
    };
    speech.onend = () => {
      speechRef.current = null;
      speechStopResolveRef.current?.();
      speechStopResolveRef.current = null;
    };
    try {
      speech.start();
    } catch {
      return false;
    }
    speechRef.current = speech;
    return true;
  }, []);

  const stopBrowserSpeech = useCallback((): Promise<void> => {
    const speech = speechRef.current;
    if (!speech) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        speechStopResolveRef.current = null;
        resolve();
      };
      speechStopResolveRef.current = finish;
      try {
        speech.stop();
      } catch {
        finish();
      }
      window.setTimeout(finish, 500);
    });
  }, []);

  const cancelBrowserSpeech = useCallback(() => {
    try {
      speechRef.current?.abort();
    } catch {
    }
    speechRef.current = null;
    speechStopResolveRef.current = null;
  }, []);

  const finish = useCallback(
    async (recording: Recording | null) => {
      const browserText = speechTextRef.current.trim();
      speechTextRef.current = "";
      if (!recording && !browserText) {
        setPhase((p) => (p === "error" ? p : "idle"));
        return;
      }
      const id = annotationIdRef.current;
      if (!id) {
        return fail("No annotation to attach this recording to.");
      }
      setPhase("transcribing");
      setError(undefined);
      try {
        const result = recording
          ? await client.transcribe(id, recording.blob, recording.mimeType)
          : {
              text: browserText,
              raw: browserText,
              provider: "browser",
              corrections: [],
              lexicon: [],
            };
        rawRef.current = result.raw;
        setTranscript(result.text);
        setCorrections(result.corrections);
        setPhase("review");
        onTranscribedRef.current?.(result.text);
      } catch (err) {
        if (!browserText) {
          fail((err as Error).message);
          return;
        }
        rawRef.current = browserText;
        setTranscript(browserText);
        setCorrections([]);
        setPhase("review");
        onTranscribedRef.current?.(browserText);
      }
    },
    [client, fail]
  );

  const start = useCallback(() => {
    if (!supported) return fail("This browser cannot record audio or speech.");
    if (phase === "recording" || phase === "requesting-mic") return;
    setError(undefined);
    setPhase("requesting-mic");
    setElapsedMs(0);

    const speechStarted = browserSpeechSupported && startBrowserSpeech();
    if (!recorderSupported) {
      if (!speechStarted) return fail("Browser speech recognition could not start.");
      setPhase("recording");
      clearTick();
      const startedAt = Date.now();
      tickRef.current = window.setInterval(
        () => setElapsedMs(Date.now() - startedAt),
        100,
      );
      return;
    }

    if (!recorderRef.current) {
      recorderRef.current = new VoiceRecorder({
        onError: (e) => fail(e.message),
      });
    }
    const recorder = recorderRef.current;
    recorder
      .start()
      .then(() => {
        setPhase("recording");
        clearTick();
        tickRef.current = window.setInterval(
          () => setElapsedMs(recorder.elapsedMs),
          100,
        );
      })
      .catch((err: Error) => {
        cancelBrowserSpeech();
        fail(err.message);
      });
  }, [browserSpeechSupported, cancelBrowserSpeech, clearTick, fail, phase, recorderSupported, startBrowserSpeech, supported]);

  const stop = useCallback(() => {
    clearTick();
    const recorder = recorderRef.current;
    const hadSpeech = Boolean(speechRef.current);
    const speechStopped = stopBrowserSpeech();
    if (recorder?.currentState === "recording") {
      void Promise.all([recorder.stop(), speechStopped]).then(([recording]) => finish(recording));
      return;
    }
    if (hadSpeech) {
      void speechStopped.then(() => finish(null));
      return;
    }
    setPhase((p) => (p === "recording" ? "idle" : p));
  }, [clearTick, finish, stopBrowserSpeech]);

  const cancel = useCallback(() => {
    clearTick();
    stopUndoWindow();
    void recorderRef.current?.cancel();
    cancelBrowserSpeech();
    speechTextRef.current = "";
    setTranscript("");
    setCorrections([]);
    setElapsedMs(0);
    setPhase("idle");
  }, [cancelBrowserSpeech, clearTick, stopUndoWindow]);

  const reset = useCallback(() => {
    clearTick();
    stopUndoWindow();
    void recorderRef.current?.cancel();
    cancelBrowserSpeech();
    speechTextRef.current = "";
    setTranscript("");
    setCorrections([]);
    setElapsedMs(0);
    setError(undefined);
    jobIdRef.current = null;
    sendingRef.current = false;
    setPhase("idle");
  }, [cancelBrowserSpeech, clearTick, stopUndoWindow]);

  const undo = useCallback(() => {
    const jobId = jobIdRef.current;
    if (!jobId) return;
    clearTick();
    stopUndoWindow();
    jobIdRef.current = null;
    void client
      .cancelJob(jobId)
      .then(() => setPhase("review"))
      .catch((err: Error) => fail(`Could not undo the job: ${err.message}`));
  }, [clearTick, client, fail, stopUndoWindow]);

  const send = useCallback(
    (text?: string) => {
      const body = (text ?? transcript).trim();
      const id = annotationIdRef.current;
      if (!body) return fail("Nothing to send — the transcript is empty.");
      if (!id) return fail("No annotation to attach this to.");
      if (sendingRef.current || phase === "sent" || phase === "sending") return;

      sendingRef.current = true;
      setPhase("sending");
      const wasEdited = body !== rawRef.current;

      client
        .updateAnnotation(id, {
          comment: body,
          transcript: {
            provider: "glass",
            durationMs: elapsedMs,
            raw: rawRef.current,
            edited: wasEdited,
          },
        })
        .then(() => client.fix(id))
        .then((job) => {
          sendingRef.current = false;
          jobIdRef.current = job.id;
          setPhase("sent");
          onJobCreatedRef.current?.(job.id);

          const deadline = Date.now() + UNDO_WINDOW_MS;
          setCanUndo(true);
          setUndoMsRemaining(UNDO_WINDOW_MS);
          clearTick();
          tickRef.current = window.setInterval(() => {
            const left = deadline - Date.now();
            if (left <= 0) {
              clearTick();
              stopUndoWindow();
              return;
            }
            setUndoMsRemaining(left);
          }, 100);
        })
        .catch((err: Error) => {
          sendingRef.current = false;
          fail(err.message);
        });
    },
    [clearTick, client, elapsedMs, fail, phase, stopUndoWindow, transcript]
  );

  useEffect(() => {
    if (!enabled || hotkey === false || !supported) return;
    return attachHotkey({
      spec: hotkey,
      onStart: start,
      onStop: stop,
    });
  }, [enabled, hotkey, start, stop, supported]);

  useEffect(
    () => () => {
      clearTick();
      void recorderRef.current?.cancel();
      cancelBrowserSpeech();
    },
    [cancelBrowserSpeech, clearTick]
  );

  return {
    phase,
    transcript,
    setTranscript: (text: string) => {
      setTranscript(text);
    },
    error,
    elapsedMs,
    corrections,
    canUndo,
    undoMsRemaining,
    start,
    stop,
    cancel,
    send,
    undo,
    reset,
    supported,
  };
}

export { MIN_RECORDING_MS };
