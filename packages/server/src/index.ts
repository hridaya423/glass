
export { createDaemon, type Daemon, type DaemonOptions } from "./daemon.js";
export { openStore, type Store, type StoredEvent } from "./store.js";
export { SSEHub, writeSSEHeaders } from "./bridge/sse.js";
export { createGlassServer, type ServerDeps } from "./bridge/http.js";
export { JobExecutor } from "./jobs/executor.js";

export {
  registerRunner,
  getRunner,
  listRunners,
  missingRunner,
  type AgentRunner,
  type AgentRunContext,
  type AgentRunResult,
} from "./agents/runner.js";

export {
  availableProviders,
  transcribeAnnotation,
  passthrough,
  buildLexicon,
  formatWhisperPrompt,
  normalizeTranscript,
  levenshtein,
  PROVIDERS,
  type TranscribeOutcome,
  type Correction,
  type TranscriptionProvider,
} from "./transcribe/index.js";

export {
  DEFAULT_PORT,
  glassHome,
  dbPath,
  tokenPath,
  ensureGlassHome,
  readOrCreateToken,
  loadConfig,
  isAllowedOrigin,
  type ServerConfig,
} from "./config.js";

export {
  createVerifier,
  detectBuild,
  detectPackageManager,
  detectTypecheck,
  implicate,
  runCheck,
  type CheckOutcome,
  type CheckPlan,
  type VerifyOptions,
  type VisionJudge,
} from "./verify/index.js";

export {
  TERMINAL_PHASES,
  isTerminal,
  eventName,
  type Annotation,
  type AnnotationIntent,
  type AnnotationSeverity,
  type AnnotationStatus,
  type Session,
  type ThreadMessage,
  type Job,
  type JobPhase,
  type VerificationResult,
  type GlassEvent,
} from "./types.js";
