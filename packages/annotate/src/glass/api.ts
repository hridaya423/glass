
import type { Annotation, Job, JobPhase, GlassEvent } from "./types.js";
import type { TranscriptionResult } from "./voice/types.js";

export const DEFAULT_BASE_URL = "http://127.0.0.1:4747";

export type GlassClientOptions = {
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
};

export class GlassError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "GlassError";
  }
}

export class GlassClient {
  readonly baseUrl: string;
  private token: string | undefined;
  private fetchImpl: typeof fetch;

  constructor(options: GlassClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? ((...a) => fetch(...a));
  }

  setToken(token: string | undefined): void {
    this.token = token;
  }

  private async request<T>(
    path: string,
    init: RequestInit & { auth?: boolean } = {}
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (init.auth && this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    const res = await this.fetchImpl(this.baseUrl + path, { ...init, headers });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (!res.ok) {
      const message =
        body && typeof body === "object" && "error" in body
          ? String((body as { error: unknown }).error)
          : `HTTP ${res.status}`;
      throw new GlassError(message, res.status);
    }
    return body as T;
  }

  health() {
    return this.request<{
      status: string;
      service?: string;
      agent?: string;
      transcribe?: string[];
    }>("/health");
  }

  createSession(url: string, workspacePath?: string) {
    return this.request<{ id: string; url: string }>("/sessions", {
      method: "POST",
      body: JSON.stringify({ url, workspacePath }),
    });
  }

  addAnnotation(sessionId: string, annotation: Partial<Annotation>) {
    return this.request<Annotation>(`/sessions/${sessionId}/annotations`, {
      method: "POST",
      body: JSON.stringify(annotation),
    });
  }

  updateAnnotation(annotationId: string, patch: Partial<Annotation>) {
    return this.request<Annotation>(`/annotations/${annotationId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async transcribe(
    annotationId: string,
    blob: Blob,
    mimeType: string
  ): Promise<TranscriptionResult> {
    return this.request<TranscriptionResult>(`/annotations/${annotationId}/voice`, {
      method: "POST",
      auth: true,
      headers: { "Content-Type": mimeType },
      body: blob as unknown as BodyInit,
    });
  }

  fix(annotationId: string, workspacePath?: string) {
    return this.request<Job>(`/annotations/${annotationId}/fix`, {
      method: "POST",
      auth: true,
      body: JSON.stringify(workspacePath ? { workspacePath } : {}),
    });
  }

  requestAction(sessionId: string, output: string) {
    return this.request<{
      success: boolean;
      annotationCount: number;
      delivered: { sseListeners: number; webhooks: number; total: number };
      jobs: { id: string; phase: JobPhase; annotationId: string }[];
    }>(`/sessions/${sessionId}/action`, {
      method: "POST",
      auth: true,
      body: JSON.stringify({ output }),
    });
  }

  cancelJob(jobId: string) {
    return this.request<Job>(`/jobs/${jobId}/cancel`, { method: "POST", auth: true });
  }

  listJobs(sessionId?: string) {
    const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : "";
    return this.request<{ jobs: Job[] }>(`/jobs${q}`);
  }

  subscribe(
    onEvent: (event: GlassEvent) => void,
    options: { sessionId?: string } = {}
  ): () => void {
    if (typeof EventSource === "undefined") return () => {};
    const path = options.sessionId
      ? `/sessions/${encodeURIComponent(options.sessionId)}/events`
      : "/events";
    const source = new EventSource(this.baseUrl + path);

    const names: GlassEvent["type"][] = [
      "job.created",
      "job.phase",
      "job.changed",
      "job.reverted",
      "job.log",
      "job.done",
      "files.changed",
      "annotation.added",
      "annotation.created",
      "annotation.updated",
    ];
    for (const name of names) {
      source.addEventListener(name, (e) => {
        try {
          onEvent(JSON.parse((e as MessageEvent).data) as GlassEvent);
        } catch {}
      });
    }
    return () => source.close();
  }
}

export type { Job, JobPhase, Annotation, GlassEvent };
