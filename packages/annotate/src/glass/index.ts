
export { GlassClient, GlassError, DEFAULT_BASE_URL } from "./api.js";
export type { GlassClientOptions } from "./api.js";

export { useGlassVoice, UNDO_WINDOW_MS } from "./use-glass-voice.js";
export type { UseGlassVoiceOptions, GlassVoice } from "./use-glass-voice.js";

export { useGlassUpdates, SETTLE_MS } from "./use-glass-updates.js";
export type { UpdateState, UpdateOptions, UpdateMode } from "./use-glass-updates.js";

export { TranscriptChip } from "./transcript-chip.js";
export type { TranscriptChipProps } from "./transcript-chip.js";

export { VoiceRecorder, pickMimeType, PREFERRED_MIME_TYPES, MIN_RECORDING_MS, MAX_RECORDING_MS } from "./voice/recorder.js";
export type { VoiceRecorderOptions } from "./voice/recorder.js";

export {
  attachHotkey,
  matchesHotkey,
  allowsHotkey,
  DEFAULT_HOTKEY,
  GLASS_VOICE_ATTR,
} from "./voice/hotkey.js";
export type { HotkeySpec, HotkeyHandlers, KeyLike } from "./voice/hotkey.js";

export type {
  RecorderState,
  Recording,
  VoicePhase,
  TranscriptionResult,
  TranscriptCorrection,
} from "./voice/types.js";

export {
  TERMINAL_PHASES,
  isTerminal,
  type Annotation,
  type Job,
  type JobPhase,
  type GlassEvent,
  type AnnotationIntent,
  type AnnotationSeverity,
  type AnnotationStatus,
} from "./types.js";
