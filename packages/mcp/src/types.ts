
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
};

export type AnnotationIntent = "fix" | "change" | "question" | "approve";
export type AnnotationSeverity = "blocking" | "important" | "suggestion";
export type AnnotationStatus = "pending" | "acknowledged" | "resolved" | "dismissed";

export type Session = {
  id: string;
  url: string;
  status: SessionStatus;
  createdAt: string;
  updatedAt?: string;
  projectId?: string;
  metadata?: Record<string, unknown>;
};

export type SessionStatus = "active" | "approved" | "closed";

export type SessionWithAnnotations = Session & {
  annotations: Annotation[];
};

export type ThreadMessage = {
  id: string;
  role: "human" | "agent";
  content: string;
  timestamp: number;
};

export type AFSEventType =
  | "annotation.created"
  | "annotation.added"
  | "annotation.updated"
  | "annotation.deleted"
  | "session.created"
  | "session.updated"
  | "session.closed"
  | "thread.message"
  | "action.requested";

export type ActionRequest = {
  sessionId: string;
  annotations: Annotation[];
  output: string;
  timestamp: string;
};

export type AFSEvent = {
  type: AFSEventType;
  timestamp: string;
  sessionId: string;
  sequence: number;
  payload: Annotation | Session | ThreadMessage | ActionRequest;
};

export type Organization = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt?: string;
};

export type UserRole = "owner" | "admin" | "member";

export type User = {
  id: string;
  email: string;
  orgId: string;
  role: UserRole;
  createdAt: string;
  updatedAt?: string;
};

export type ApiKey = {
  id: string;
  keyPrefix: string;
  keyHash: string;
  userId: string;
  name: string;
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
};

export type UserContext = {
  userId: string;
  orgId: string;
  email?: string;
  role?: UserRole;
};

export interface AFSStore {
  createSession(url: string, projectId?: string): Session;
  getSession(id: string): Session | undefined;
  getSessionWithAnnotations(id: string): SessionWithAnnotations | undefined;
  updateSessionStatus(id: string, status: SessionStatus): Session | undefined;
  listSessions(): Session[];

  addAnnotation(
    sessionId: string,
    data: Omit<Annotation, "id" | "sessionId" | "status" | "createdAt">
  ): Annotation | undefined;
  getAnnotation(id: string): Annotation | undefined;
  updateAnnotation(
    id: string,
    data: Partial<Omit<Annotation, "id" | "sessionId" | "createdAt">>
  ): Annotation | undefined;
  updateAnnotationStatus(
    id: string,
    status: AnnotationStatus,
    resolvedBy?: "human" | "agent"
  ): Annotation | undefined;
  addThreadMessage(
    annotationId: string,
    role: "human" | "agent",
    content: string
  ): Annotation | undefined;
  getPendingAnnotations(sessionId: string): Annotation[];
  getSessionAnnotations(sessionId: string): Annotation[];
  deleteAnnotation(id: string): Annotation | undefined;

  getEventsSince(sessionId: string, sequence: number): AFSEvent[];

  close(): void;
}
