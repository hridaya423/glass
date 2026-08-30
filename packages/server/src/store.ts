
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { dbPath } from "./config.js";
import type {
  Annotation,
  Job,
  JobPhase,
  Session,
  ThreadMessage,
  GlassEvent,
} from "./types.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id            TEXT PRIMARY KEY,
  url           TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL,
  updated_at    TEXT,
  project_id    TEXT,
  workspace_path TEXT,
  metadata      TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_created ON sessions(created_at DESC);

CREATE TABLE IF NOT EXISTS annotations (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   TEXT NOT NULL,
  updated_at   TEXT,
  data         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_annotations_session ON annotations(session_id);
CREATE INDEX IF NOT EXISTS idx_annotations_status ON annotations(status);

CREATE TABLE IF NOT EXISTS jobs (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL,
  annotation_id TEXT NOT NULL,
  phase         TEXT NOT NULL,
  detail        TEXT,
  workspace_path TEXT NOT NULL,
  agent         TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  changed       TEXT,
  summary       TEXT,
  error         TEXT,
  checkpoint_stash TEXT,
  checkpoint_head TEXT,
  tree_was_clean INTEGER,
  agent_file_hashes TEXT,
  reverted INTEGER NOT NULL DEFAULT 0,
  verification  TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_session ON jobs(session_id);
CREATE INDEX IF NOT EXISTS idx_jobs_annotation ON jobs(annotation_id);

CREATE TABLE IF NOT EXISTS events (
  sequence   INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, sequence);
`;

export type Store = {
  db: Database.Database;

  createSession(url: string, projectId?: string, workspacePath?: string): Session;
  getSession(id: string): Session | undefined;
  listSessions(): Session[];
  updateSession(id: string, patch: Partial<Session>): Session | undefined;

  addAnnotation(sessionId: string, input: Partial<Annotation>): Annotation | undefined;
  getAnnotation(id: string): Annotation | undefined;
  listAnnotations(sessionId: string): Annotation[];
  getPendingAnnotations(sessionId: string): Annotation[];
  updateAnnotation(id: string, patch: Partial<Annotation>): Annotation | undefined;
  deleteAnnotation(id: string): Annotation | undefined;
  addThreadMessage(
    id: string,
    role: ThreadMessage["role"],
    content: string
  ): Annotation | undefined;

  createJob(input: Omit<Job, "id" | "createdAt" | "updatedAt" | "phase">): Job;
  getJob(id: string): Job | undefined;
  listJobs(sessionId?: string): Job[];
  jobsForAnnotation(annotationId: string): Job[];
  updateJob(id: string, patch: Partial<Job>): Job | undefined;

  recordEvent(event: GlassEvent, sessionId?: string): number;
  getEventsSince(sessionId: string | undefined, since: number): StoredEvent[];

  close(): void;
};

export type StoredEvent = {
  sequence: number;
  sessionId: string | null;
  type: string;
  payload: unknown;
  createdAt: string;
};

function nowIso(): string {
  return new Date().toISOString();
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function splitAnnotation(a: Annotation) {
  return {
    id: a.id,
    sessionId: a.sessionId ?? "",
    status: a.status ?? "pending",
    createdAt: a.createdAt ?? nowIso(),
    updatedAt: a.updatedAt ?? null,
    data: JSON.stringify(a),
  };
}

function rowToAnnotation(row: {
  id: string;
  session_id: string;
  status: string;
  created_at: string;
  updated_at: string | null;
  data: string;
}): Annotation {
  const parsed = parseJson<Annotation | null>(row.data, null);
  if (!parsed) {
    return {
      id: row.id,
      x: 0,
      y: 0,
      comment: "",
      element: "",
      elementPath: "",
      timestamp: 0,
      sessionId: row.session_id,
      status: row.status as Annotation["status"],
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? undefined,
    };
  }
  return { ...parsed, sessionId: row.session_id };
}

type JobRow = {
  id: string;
  session_id: string;
  annotation_id: string;
  phase: string;
  detail: string | null;
  workspace_path: string;
  agent: string;
  created_at: string;
  updated_at: string;
  changed: string | null;
  summary: string | null;
  error: string | null;
  checkpoint_stash: string | null;
  tree_was_clean: number | null;
  verification: string | null;
  checkpoint_head: string | null;
  agent_file_hashes: string | null;
  reverted: number;
};

function rowToJob(row: JobRow): Job {
  return {
    id: row.id,
    sessionId: row.session_id,
    annotationId: row.annotation_id,
    phase: row.phase as JobPhase,
    detail: row.detail ?? undefined,
    workspacePath: row.workspace_path,
    agent: row.agent,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    changed: parseJson<string[] | undefined>(row.changed, undefined),
    summary: row.summary ?? undefined,
    error: row.error ?? undefined,
    checkpointStash: row.checkpoint_stash ?? undefined,
    checkpointHead: row.checkpoint_head ?? undefined,
    treeWasClean: row.tree_was_clean === null ? undefined : row.tree_was_clean === 1,
    agentFileHashes: parseJson<Job["agentFileHashes"]>(row.agent_file_hashes, undefined),
    reverted: row.reverted === 1,
    verification: parseJson<Job["verification"]>(row.verification, undefined),
  };
}

export function openStore(path: string = dbPath()): Store {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);

  try {
    db.pragma("journal_mode = WAL");
  } catch {
    db.pragma("journal_mode = DELETE");
  }
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  const jobColumns = new Set(
    (db.prepare("PRAGMA table_info(jobs)").all() as { name: string }[]).map(
      (column) => column.name,
    ),
  );
  if (!jobColumns.has("checkpoint_head")) {
    db.exec("ALTER TABLE jobs ADD COLUMN checkpoint_head TEXT");
  }
  if (!jobColumns.has("agent_file_hashes")) {
    db.exec("ALTER TABLE jobs ADD COLUMN agent_file_hashes TEXT");
  }
  if (!jobColumns.has("reverted")) {
    db.exec("ALTER TABLE jobs ADD COLUMN reverted INTEGER NOT NULL DEFAULT 0");
  }

  const stmtInsertSession = db.prepare(
    `INSERT INTO sessions (id, url, status, created_at, project_id, workspace_path, metadata)
     VALUES (@id, @url, 'active', @createdAt, @projectId, @workspacePath, @metadata)`
  );
  const stmtGetSession = db.prepare(`SELECT * FROM sessions WHERE id = ?`);
  const stmtListSessions = db.prepare(
    `SELECT * FROM sessions ORDER BY created_at DESC`
  );
  const stmtUpdateSession = db.prepare(
    `UPDATE sessions SET
       url = COALESCE(@url, url),
       status = COALESCE(@status, status),
       updated_at = @updatedAt,
       project_id = COALESCE(@projectId, project_id),
       workspace_path = COALESCE(@workspacePath, workspace_path),
       metadata = COALESCE(@metadata, metadata)
     WHERE id = @id`
  );

  const stmtInsertAnnotation = db.prepare(
    `INSERT INTO annotations (id, session_id, status, created_at, updated_at, data)
     VALUES (@id, @sessionId, @status, @createdAt, @updatedAt, @data)`
  );
  const stmtGetAnnotation = db.prepare(`SELECT * FROM annotations WHERE id = ?`);
  const stmtListAnnotations = db.prepare(
    `SELECT * FROM annotations WHERE session_id = ? ORDER BY created_at ASC`
  );
  const stmtPendingAnnotations = db.prepare(
    `SELECT * FROM annotations WHERE session_id = ? AND status = 'pending' ORDER BY created_at ASC`
  );
  const stmtUpdateAnnotation = db.prepare(
    `UPDATE annotations SET status = @status, updated_at = @updatedAt, data = @data WHERE id = @id`
  );
  const stmtDeleteAnnotation = db.prepare(`DELETE FROM annotations WHERE id = ?`);

  const stmtInsertJob = db.prepare(
    `INSERT INTO jobs (id, session_id, annotation_id, phase, detail, workspace_path, agent, created_at, updated_at)
     VALUES (@id, @sessionId, @annotationId, 'queued', @detail, @workspacePath, @agent, @createdAt, @updatedAt)`
  );
  const stmtGetJob = db.prepare(`SELECT * FROM jobs WHERE id = ?`);
  const stmtListJobs = db.prepare(`SELECT * FROM jobs ORDER BY created_at DESC`);
  const stmtListJobsForSession = db.prepare(
    `SELECT * FROM jobs WHERE session_id = ? ORDER BY created_at DESC`
  );
  const stmtJobsForAnnotation = db.prepare(
    `SELECT * FROM jobs WHERE annotation_id = ? ORDER BY created_at DESC`
  );
  const stmtUpdateJob = db.prepare(
    `UPDATE jobs SET
       phase = COALESCE(@phase, phase),
       detail = @detail,
       updated_at = @updatedAt,
       changed = COALESCE(@changed, changed),
       summary = COALESCE(@summary, summary),
       error = @error,
       checkpoint_stash = COALESCE(@checkpointStash, checkpoint_stash),
       checkpoint_head = COALESCE(@checkpointHead, checkpoint_head),
       tree_was_clean = COALESCE(@treeWasClean, tree_was_clean),
       agent_file_hashes = COALESCE(@agentFileHashes, agent_file_hashes),
       reverted = COALESCE(@reverted, reverted),
       verification = COALESCE(@verification, verification)
     WHERE id = @id`
  );

  const stmtInsertEvent = db.prepare(
    `INSERT INTO events (session_id, type, payload, created_at) VALUES (?, ?, ?, ?)`
  );
  const stmtEventsSinceGlobal = db.prepare(
    `SELECT * FROM events WHERE sequence > ? ORDER BY sequence ASC`
  );
  const stmtEventsSinceSession = db.prepare(
    `SELECT * FROM events WHERE session_id = ? AND sequence > ? ORDER BY sequence ASC`
  );

  function toSession(row: Record<string, unknown>): Session {
    return {
      id: row["id"] as string,
      url: row["url"] as string,
      status: row["status"] as Session["status"],
      createdAt: row["created_at"] as string,
      updatedAt: (row["updated_at"] as string) ?? undefined,
      projectId: (row["project_id"] as string) ?? undefined,
      workspacePath: (row["workspace_path"] as string) ?? undefined,
      metadata: parseJson<Record<string, unknown> | undefined>(
        row["metadata"] as string | null,
        undefined
      ),
    };
  }

  const store: Store = {
    db,

    createSession(url, projectId, workspacePath) {
      const session: Session = {
        id: randomUUID(),
        url,
        status: "active",
        createdAt: nowIso(),
        ...(projectId ? { projectId } : {}),
        ...(workspacePath ? { workspacePath } : {}),
      };
      stmtInsertSession.run({
        id: session.id,
        url: session.url,
        createdAt: session.createdAt,
        projectId: session.projectId ?? null,
        workspacePath: session.workspacePath ?? null,
        metadata: null,
      });
      return session;
    },

    getSession(id) {
      const row = stmtGetSession.get(id) as Record<string, unknown> | undefined;
      return row ? toSession(row) : undefined;
    },

    listSessions() {
      return (stmtListSessions.all() as Record<string, unknown>[]).map(toSession);
    },

    updateSession(id, patch) {
      const existing = store.getSession(id);
      if (!existing) return undefined;
      stmtUpdateSession.run({
        id,
        url: patch.url ?? null,
        status: patch.status ?? null,
        updatedAt: nowIso(),
        projectId: patch.projectId ?? null,
        workspacePath: patch.workspacePath ?? null,
        metadata: patch.metadata ? JSON.stringify(patch.metadata) : null,
      });
      return store.getSession(id);
    },

    addAnnotation(sessionId, input) {
      if (!store.getSession(sessionId)) return undefined;
      const ts = Date.now();
      const annotation: Annotation = {
        id: input.id ?? randomUUID(),
        x: input.x ?? 0,
        y: input.y ?? 0,
        comment: input.comment ?? "",
        element: input.element ?? "",
        elementPath: input.elementPath ?? "",
        timestamp: input.timestamp ?? ts,
        ...input,
        sessionId,
        status: input.status ?? "pending",
        createdAt: nowIso(),
      };
      const s = splitAnnotation(annotation);
      stmtInsertAnnotation.run({ ...s, updatedAt: null });
      return annotation;
    },

    getAnnotation(id) {
      const row = stmtGetAnnotation.get(id) as Parameters<typeof rowToAnnotation>[0] | undefined;
      return row ? rowToAnnotation(row) : undefined;
    },

    listAnnotations(sessionId) {
      return (
        stmtListAnnotations.all(sessionId) as Parameters<typeof rowToAnnotation>[0][]
      ).map(rowToAnnotation);
    },

    getPendingAnnotations(sessionId) {
      return (
        stmtPendingAnnotations.all(sessionId) as Parameters<typeof rowToAnnotation>[0][]
      ).map(rowToAnnotation);
    },

    updateAnnotation(id, patch) {
      const existing = store.getAnnotation(id);
      if (!existing) return undefined;
      const merged: Annotation = {
        ...existing,
        ...patch,
        id: existing.id,
        sessionId: existing.sessionId,
        updatedAt: nowIso(),
      };
      const s = splitAnnotation(merged);
      stmtUpdateAnnotation.run({
        id: s.id,
        status: s.status,
        updatedAt: s.updatedAt,
        data: s.data,
      });
      return merged;
    },

    deleteAnnotation(id) {
      const existing = store.getAnnotation(id);
      if (!existing) return undefined;
      stmtDeleteAnnotation.run(id);
      return existing;
    },

    addThreadMessage(id, role, content) {
      const existing = store.getAnnotation(id);
      if (!existing) return undefined;
      const message: ThreadMessage = {
        id: randomUUID(),
        role,
        content,
        timestamp: Date.now(),
      };
      return store.updateAnnotation(id, { thread: [...(existing.thread ?? []), message] });
    },

    createJob(input) {
      const ts = nowIso();
      const id = randomUUID();
      stmtInsertJob.run({
        id,
        sessionId: input.sessionId,
        annotationId: input.annotationId,
        detail: input.detail ?? null,
        workspacePath: input.workspacePath,
        agent: input.agent,
        createdAt: ts,
        updatedAt: ts,
      });
      return store.getJob(id)!;
    },

    getJob(id) {
      const row = stmtGetJob.get(id) as JobRow | undefined;
      return row ? rowToJob(row) : undefined;
    },

    listJobs(sessionId) {
      const rows = sessionId
        ? (stmtListJobsForSession.all(sessionId) as JobRow[])
        : (stmtListJobs.all() as JobRow[]);
      return rows.map(rowToJob);
    },

    jobsForAnnotation(annotationId) {
      return (stmtJobsForAnnotation.all(annotationId) as JobRow[]).map(rowToJob);
    },

    updateJob(id, patch) {
      const existing = store.getJob(id);
      if (!existing) return undefined;
      stmtUpdateJob.run({
        id,
        phase: patch.phase ?? null,
        detail: patch.detail !== undefined ? patch.detail : existing.detail ?? null,
        updatedAt: nowIso(),
        changed: patch.changed ? JSON.stringify(patch.changed) : null,
        summary: patch.summary ?? null,
        error: patch.error !== undefined ? patch.error : existing.error ?? null,
        checkpointStash: patch.checkpointStash ?? null,
        checkpointHead: patch.checkpointHead ?? null,
        treeWasClean:
          patch.treeWasClean === undefined ? null : patch.treeWasClean ? 1 : 0,
        agentFileHashes: patch.agentFileHashes
          ? JSON.stringify(patch.agentFileHashes)
          : null,
        reverted: patch.reverted === undefined ? null : patch.reverted ? 1 : 0,
        verification: patch.verification ? JSON.stringify(patch.verification) : null,
      });
      return store.getJob(id);
    },

    recordEvent(event, sessionId) {
      const ts = nowIso();
      const info = stmtInsertEvent.run(
        sessionId ?? null,
        event.type,
        JSON.stringify(event),
        ts
      );
      return Number(info.lastInsertRowid);
    },

    getEventsSince(sessionId, since) {
      const rows = sessionId
        ? (stmtEventsSinceSession.all(sessionId, since) as Record<string, unknown>[])
        : (stmtEventsSinceGlobal.all(since) as Record<string, unknown>[]);
      return rows.map((r) => ({
        sequence: r["sequence"] as number,
        sessionId: (r["session_id"] as string) ?? null,
        type: r["type"] as string,
        payload: parseJson<unknown>(r["payload"] as string, null),
        createdAt: r["created_at"] as string,
      }));
    },

    close() {
      db.close();
    },
  };

  return store;
}
