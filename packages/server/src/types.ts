
export type AnnotationIntent = "fix" | "change" | "question" | "approve";
export type AnnotationSeverity = "blocking" | "important" | "suggestion";
export type AnnotationStatus = "pending" | "acknowledged" | "resolved" | "dismissed";

export type ThreadMessage = {
  id: string;
  role: "human" | "agent";
  content: string;
  timestamp: number;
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

  kind?: "feedback" | "placement" | "rearrange";
  placement?: {
    componentType: string;
    width: number;
    height: number;
    scrollY: number;
    text?: string;
  };
  rearrange?: {
    selector: string;
    label: string;
    tagName: string;
    originalRect: { x: number; y: number; width: number; height: number };
    currentRect: { x: number; y: number; width: number; height: number };
  };

  sessionId?: string;
  url?: string;
  intent?: AnnotationIntent;
  severity?: AnnotationSeverity;
  status?: AnnotationStatus;
  thread?: ThreadMessage[];
  createdAt?: string;
  updatedAt?: string;
  resolvedAt?: string;
  resolvedBy?: "human" | "agent";
  authorId?: string;

  sourceConfidence?: "fiber" | "grep" | "none";

  transcript?: {
    provider: string;
    durationMs: number;
    raw?: string;
    edited?: boolean;
  };

  beforeImage?: string;
};

export type Session = {
  id: string;
  url: string;
  status: "active" | "approved" | "closed";
  createdAt: string;
  updatedAt?: string;
  projectId?: string;
  metadata?: Record<string, unknown>;
  workspacePath?: string;
};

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
  checkpointStash?: string;
  checkpointHead?: string;
  treeWasClean?: boolean;
  agentFileHashes?: Record<string, string | null>;
  reverted?: boolean;
  verification?: VerificationResult;
};

export type VerificationResult = {
  passed: boolean;
  kind: "verified" | "unchecked" | "failed";
  reason: string;
  typecheck?: { passed: boolean; output: string };
  build?: { passed: boolean; output: string };
  vision?: { passed: boolean; reason: string };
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
  | { type: "annotation.updated"; annotation: Annotation };

export function eventName(e: GlassEvent): string {
  return e.type;
}
