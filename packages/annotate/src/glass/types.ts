
export type AnnotationIntent = "fix" | "change" | "question" | "approve";
export type AnnotationSeverity = "blocking" | "important" | "suggestion";
export type AnnotationStatus = "pending" | "acknowledged" | "resolved" | "dismissed";

export type JobPhase =
  | "queued"
  | "transcribing"
  | "planning"
  | "checkpoint"
  | "running"
  | "editing"
  | "changed"
  | "verifying"
  | "verified"
  | "verification-failed"
  | "changed-unverified"
  | "failed"
  | "cancelled";

export const TERMINAL_PHASES: readonly JobPhase[] = [
  "verified",
  "verification-failed",
  "changed-unverified",
  "failed",
  "cancelled",
];

export function isTerminal(phase: JobPhase): boolean {
  return TERMINAL_PHASES.includes(phase);
}

export type Job = {
  id: string;
  sessionId: string;
  annotationId: string;
  phase: JobPhase;
  detail?: string;
  workspacePath: string;
  agent: string;
  createdAt: string;
  updatedAt: string;
  changed?: string[];
  summary?: string;
  error?: string;
  verification?: {
    passed: boolean;
    kind: "verified" | "unchecked" | "failed";
    reason: string;
  };
};

export type Annotation = {
  id: string;
  x: number;
  y: number;
  comment: string;
  element: string;
  elementPath: string;
  timestamp: number;
  selectedText?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
  nearbyText?: string;
  cssClasses?: string;
  nearbyElements?: string;
  computedStyles?: string;
  fullPath?: string;
  accessibility?: string;
  isMultiSelect?: boolean;
  isFixed?: boolean;
  reactComponents?: string;
  sourceFile?: string;
  sessionId?: string;
  url?: string;
  intent?: AnnotationIntent;
  severity?: AnnotationSeverity;
  status?: AnnotationStatus;
  createdAt?: string;
  updatedAt?: string;
  sourceConfidence?: "fiber" | "grep" | "none";
  transcript?: {
    provider: string;
    durationMs: number;
    raw?: string;
    edited?: boolean;
  };
  beforeImage?: string;
};

export type GlassEvent =
  | { type: "job.created"; job: Job }
  | { type: "job.phase"; jobId: string; phase: JobPhase; detail?: string }
  | { type: "job.changed"; jobId: string; files: string[] }
  | { type: "job.reverted"; jobId: string; files: string[] }
  | { type: "job.log"; jobId: string; line: string }
  | { type: "job.done"; job: Job }
  | { type: "files.changed"; paths: string[] }
  | { type: "annotation.added"; annotation: Annotation }
  | { type: "annotation.created"; annotation: Annotation }
  | { type: "annotation.updated"; annotation: Annotation };
