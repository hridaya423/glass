
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Server } from "node:http";
import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { isAllowedOrigin, type ServerConfig } from "../config.js";
import { SSEHub, writeSSEHeaders } from "./sse.js";
import type { Store } from "../store.js";
import { revertChanges, restoreStash } from "../git/checkpoint.js";
import type { Annotation, GlassEvent, Job, JobPhase } from "../types.js";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_JSON_BYTES = 4 * 1024 * 1024;

export type LaunchJob = (job: Job) => void;

export type ServerDeps = {
  store: Store;
  hub: SSEHub;
  config: ServerConfig;
  launch: LaunchJob;
  cancel: (jobId: string) => Job | undefined;
  transcribeProviders: () => string[];
  transcribe: (
    audio: Buffer,
    mime: string,
    annotation: Annotation
  ) => Promise<{
    text: string;
    raw: string;
    provider: string;
    corrections: { from: string; to: string; kind: string; distance: number }[];
  }>;
};

function log(message: string): void {
  process.stderr.write(`[glass] ${message}\n`);
}

function corsHeaders(origin: string | undefined): Record<string, string> {
  if (!origin || !isAllowedOrigin(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Last-Event-ID",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    Vary: "Origin",
  };
}

type Ctx = { req: IncomingMessage; res: ServerResponse; origin?: string };

function sendJson(ctx: Ctx, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  ctx.res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    ...corsHeaders(ctx.origin),
  });
  ctx.res.end(body);
}

function sendError(ctx: Ctx, status: number, message: string): void {
  sendJson(ctx, status, { error: message });
}

function readBody(ctx: Ctx, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    ctx.req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("Payload too large"));
        ctx.req.destroy();
        return;
      }
      chunks.push(c);
    });
    ctx.req.on("end", () => resolve(Buffer.concat(chunks)));
    ctx.req.on("error", reject);
  });
}

async function parseJsonBody<T>(ctx: Ctx): Promise<T> {
  const raw = await readBody(ctx, MAX_JSON_BYTES);
  if (raw.length === 0) return {} as T;
  try {
    return JSON.parse(raw.toString("utf8")) as T;
  } catch {
    throw new Error("Invalid JSON");
  }
}

function tokenFrom(ctx: Ctx): string | undefined {
  const header = ctx.req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7).trim();
  return undefined;
}

function workspaceFor(requested: string | undefined, config: ServerConfig): string | undefined {
  try {
    const configured = resolve(config.workspace);
    const configuredReal = realpathSync(configured);
    const candidate = resolve(requested ?? config.workspace);
    const candidateReal = realpathSync(candidate);
    if (!statSync(candidateReal).isDirectory() || candidateReal !== configuredReal) return undefined;
    return configured;
  } catch {
    return undefined;
  }
}

function timingSafeEqual(a: string, b: string): boolean {

  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

type RouteHandler = (ctx: Ctx, params: Record<string, string>) => Promise<void> | void;
type Route = {
  method: string;
  pattern: RegExp;
  handler: RouteHandler;
  paramNames: string[];

  auth?: boolean;
};

export function createGlassServer(deps: ServerDeps): Server {
  const { store, hub, config } = deps;

  function emit(event: GlassEvent, sessionId?: string): void {
    const sequence = store.recordEvent(event, sessionId);
    hub.publish(event, sessionId, sequence);
  }

  function requireAuth(ctx: Ctx): boolean {
    const token = tokenFrom(ctx);
    if (!token || !timingSafeEqual(token, config.token)) {
      sendError(ctx, 401, "Unauthorized. Send the Glass token as a bearer token.");
      return false;
    }
    return true;
  }

  const health: RouteHandler = (_ctx) => {
    sendJson(_ctx, 200, {
      status: "ok",
      mode: "local",
      service: "glass",
      port: config.port,
      workspace: config.workspace,
      agent: config.agent,
      cloudPlanner: Boolean(config.cloudPlanUrl),
      transcribe: deps.transcribeProviders(),
    });
  };

  const status: RouteHandler = (ctx) => {
    sendJson(ctx, 200, {
      mode: "local",
      service: "glass",
      workspace: config.workspace,
      agent: config.agent,
      cloudPlanner: Boolean(config.cloudPlanUrl),
      transcribeProviders: deps.transcribeProviders(),
      activeListeners: hub.count,
      sessions: store.listSessions().length,
      jobs: store.listJobs().length,
    });
  };

  const createSession: RouteHandler = async (ctx) => {
    let body: { url?: string; projectId?: string; workspacePath?: string };
    try {
      body = await parseJsonBody(ctx);
    } catch (e) {
      return sendError(ctx, 400, (e as Error).message);
    }
    if (!body.url) return sendError(ctx, 400, "url is required");
    const workspace = workspaceFor(body.workspacePath, config);
    if (body.workspacePath && !workspace) {
      return sendError(ctx, 400, "workspacePath must name the daemon workspace");
    }
    const session = store.createSession(body.url, body.projectId, workspace);
    sendJson(ctx, 201, session);
  };

  const listSessions: RouteHandler = (ctx) => {
    sendJson(ctx, 200, store.listSessions());
  };

  const getSession: RouteHandler = (ctx, params) => {
    const session = store.getSession(params["id"]!);
    if (!session) return sendError(ctx, 404, "Session not found");
    const annotations = store.listAnnotations(session.id);
    sendJson(ctx, 200, { ...session, annotations });
  };

  const addAnnotation: RouteHandler = async (ctx, params) => {
    let body: Partial<Annotation>;
    try {
      body = await parseJsonBody<Partial<Annotation>>(ctx);
    } catch (e) {
      return sendError(ctx, 400, (e as Error).message);
    }
    if (!body.comment || !body.element || !body.elementPath) {
      return sendError(ctx, 400, "comment, element, and elementPath are required");
    }
    const annotation = store.addAnnotation(params["id"]!, body);
    if (!annotation) return sendError(ctx, 404, "Session not found");
    emit({ type: "annotation.added", annotation }, annotation.sessionId);
    sendJson(ctx, 201, annotation);
  };

  const getAnnotation: RouteHandler = (ctx, params) => {
    const annotation = store.getAnnotation(params["id"]!);
    if (!annotation) return sendError(ctx, 404, "Annotation not found");
    sendJson(ctx, 200, annotation);
  };

  const updateAnnotation: RouteHandler = async (ctx, params) => {
    let body: Partial<Annotation>;
    try {
      body = await parseJsonBody<Partial<Annotation>>(ctx);
    } catch (e) {
      return sendError(ctx, 400, (e as Error).message);
    }
    if (!store.getAnnotation(params["id"]!)) {
      return sendError(ctx, 404, "Annotation not found");
    }
    const annotation = store.updateAnnotation(params["id"]!, body)!;
    emit({ type: "annotation.updated", annotation }, annotation.sessionId);
    sendJson(ctx, 200, annotation);
  };

  const deleteAnnotation: RouteHandler = (ctx, params) => {
    const annotation = store.deleteAnnotation(params["id"]!);
    if (!annotation) return sendError(ctx, 404, "Annotation not found");
    sendJson(ctx, 200, { deleted: true, annotationId: params["id"] });
  };

  const getPending: RouteHandler = (ctx, params) => {
    const pending = store.getPendingAnnotations(params["id"]!);
    sendJson(ctx, 200, { count: pending.length, annotations: pending });
  };

  const getAllPending: RouteHandler = (ctx) => {
    const all = store.listSessions().flatMap((s) => store.getPendingAnnotations(s.id));
    sendJson(ctx, 200, { count: all.length, annotations: all });
  };

  const addThread: RouteHandler = async (ctx, params) => {
    let body: { role?: string; content?: string };
    try {
      body = await parseJsonBody(ctx);
    } catch (e) {
      return sendError(ctx, 400, (e as Error).message);
    }
    if (!body.role || !body.content) {
      return sendError(ctx, 400, "role and content are required");
    }
    if (body.role !== "human" && body.role !== "agent") {
      return sendError(ctx, 400, "role must be 'human' or 'agent'");
    }
    const annotation = store.addThreadMessage(
      params["id"]!,
      body.role,
      body.content
    );
    if (!annotation) return sendError(ctx, 404, "Annotation not found");
    emit({ type: "annotation.updated", annotation }, annotation.sessionId);
    sendJson(ctx, 201, annotation);
  };

  const requestAction: RouteHandler = async (ctx, params) => {
    if (!requireAuth(ctx)) return;
    let body: { output?: string };
    try {
      body = await parseJsonBody(ctx);
    } catch (e) {
      return sendError(ctx, 400, (e as Error).message);
    }
    const sessionId = params["id"]!;
    const session = store.getSession(sessionId);
    if (!session) return sendError(ctx, 404, "Session not found");
    if (!body.output) return sendError(ctx, 400, "output is required");

    const pending = store.getPendingAnnotations(sessionId).filter(
      (a) => (a.intent ?? "fix") !== "question"
    );
    const workspace = workspaceFor(session.workspacePath, config);
    if (!workspace) return sendError(ctx, 400, "Session workspace is not the daemon workspace");

    const jobs = pending.map((annotation) =>
      store.createJob({
        sessionId,
        annotationId: annotation.id,
        workspacePath: workspace,
        agent: config.agent,
        detail: "Queued from the toolbar",
      })
    );

    emit(
      {
        type: "annotation.updated",
        annotation: pending[0] ?? ({} as Annotation),
      },
      sessionId
    );
    for (const job of jobs) {
      emit({ type: "job.created", job }, sessionId);
      deps.launch(job);
    }

    sendJson(ctx, 200, {
      success: true,
      annotationCount: pending.length,

      delivered: {
        sseListeners: hub.countFor(sessionId),
        webhooks: 0,
        total: hub.countFor(sessionId),
      },
      jobs: jobs.map((j) => ({ id: j.id, phase: j.phase, annotationId: j.annotationId })),
    });
  };

  function openSse(ctx: Ctx, sessionId?: string): void {
    if (sessionId && !store.getSession(sessionId)) {
      return sendError(ctx, 404, "Session not found");
    }
    writeSSEHeaders(ctx.res, ctx.origin);
    const id = hub.add(ctx.res, sessionId);
    log(`SSE ${id} connected${sessionId ? ` (session ${sessionId})` : " (global)"}`);

    const lastEventId = ctx.req.headers["last-event-id"];
    if (lastEventId) {
      const since = parseInt(String(lastEventId), 10);
      if (!Number.isNaN(since)) {
        for (const e of store.getEventsSince(sessionId, since)) {
          ctx.res.write(
            `id: ${e.sequence}\nevent: ${e.type}\ndata: ${JSON.stringify(e.payload)}\n\n`
          );
        }
      }
    }
    ctx.req.on("close", () => hub.remove(id));
  }

  const globalSse: RouteHandler = (ctx) => openSse(ctx);
  const sessionSse: RouteHandler = (ctx, params) => openSse(ctx, params["id"]);

  const voice: RouteHandler = async (ctx, params) => {
    if (!requireAuth(ctx)) return;
    const annotation = store.getAnnotation(params["id"]!);
    if (!annotation) return sendError(ctx, 404, "Annotation not found");

    const mime = (ctx.req.headers["content-type"] ?? "audio/webm").split(";")[0]!.trim();
    if (!mime.startsWith("audio/") && mime !== "application/octet-stream") {
      return sendError(ctx, 415, `Expected an audio/* content-type, got ${mime}`);
    }

    let buf: Buffer;
    try {
      buf = await readBody(ctx, MAX_AUDIO_BYTES);
    } catch (e) {
      return sendError(ctx, 413, (e as Error).message);
    }
    if (buf.length === 0) return sendError(ctx, 400, "Empty audio body");

    try {
      const result = await deps.transcribe(buf, mime, annotation);
      sendJson(ctx, 200, result);
    } catch (e) {
      log(`transcription failed: ${(e as Error).message}`);
      sendError(ctx, 502, `Transcription failed: ${(e as Error).message}`);
    }
  };

  const fix: RouteHandler = async (ctx, params) => {
    if (!requireAuth(ctx)) return;
    const annotation = store.getAnnotation(params["id"]!);
    if (!annotation) return sendError(ctx, 404, "Annotation not found");
    if (!annotation.comment.trim()) {
      return sendError(ctx, 400, "annotation has no comment to act on");
    }

    let body: { workspacePath?: string; agent?: string } = {};
    try {
      body = await parseJsonBody<{ workspacePath?: string; agent?: string }>(ctx);
    } catch {
    }

    const session = annotation.sessionId ? store.getSession(annotation.sessionId) : undefined;
    const workspace = workspaceFor(
      body.workspacePath ?? session?.workspacePath,
      config,
    );
    if (!workspace) return sendError(ctx, 400, "workspacePath must name the daemon workspace");

    const job = store.createJob({
      sessionId: annotation.sessionId ?? "",
      annotationId: annotation.id,
      workspacePath: workspace,
      agent: body.agent ?? config.agent,
      detail: "Queued",
    });

    emit({ type: "job.created", job }, job.sessionId || undefined);
    deps.launch(job);
    sendJson(ctx, 201, job);
  };

  const listJobs: RouteHandler = (ctx) => {
    const url = new URL(ctx.req.url ?? "/", "http://127.0.0.1");
    const sessionId = url.searchParams.get("sessionId") ?? undefined;
    sendJson(ctx, 200, { jobs: store.listJobs(sessionId) });
  };

  const getJob: RouteHandler = (ctx, params) => {
    const job = store.getJob(params["id"]!);
    if (!job) return sendError(ctx, 404, "Job not found");
    sendJson(ctx, 200, job);
  };

  const cancelJob: RouteHandler = (ctx, params) => {
    if (!requireAuth(ctx)) return;
    const updated = deps.cancel(params["id"]!);
    if (!updated) return sendError(ctx, 404, "Job not found");
    sendJson(ctx, 200, updated);
  };

  const revertJob: RouteHandler = async (ctx, params) => {
    if (!requireAuth(ctx)) return;
    const job = store.getJob(params["id"]!);
    if (!job) return sendError(ctx, 404, "Job not found");
    if (job.reverted) {
      return sendJson(ctx, 200, {
        job,
        reverted: [],
        failed: [],
        alreadyReverted: true,
      });
    }

    const changed = job.changed ?? [];
    if (changed.length === 0) {
      return sendError(ctx, 400, "This job changed no files, so there is nothing to revert.");
    }

    const outcome = await revertChanges(job.workspacePath, changed, {
      expectedHead: job.checkpointHead,
      expectedHashes: job.agentFileHashes,
    });

    let stashError: string | undefined;
    if (job.checkpointStash && outcome.failed.length === 0) {
      try {
        await restoreStash(job.workspacePath, job.checkpointStash);
      } catch (err) {
        stashError =
          `Your earlier changes are still stashed as ${job.checkpointStash}: ` +
          `${(err as Error).message}`;
      }
    }

    const detail =
      outcome.failed.length === 0
        ? `Reverted ${outcome.reverted.length} file(s)`
        : `Reverted ${outcome.reverted.length} file(s), ${outcome.failed.length} could not be reverted`;

    const updated = store.updateJob(job.id, {
      detail,
      reverted: outcome.failed.length === 0,
    })!;
    emit({ type: "job.done", job: updated }, updated.sessionId || undefined);
    emit({ type: "job.reverted", jobId: job.id, files: outcome.reverted }, updated.sessionId || undefined);

    sendJson(ctx, 200, {
      job: updated,
      reverted: outcome.reverted,
      failed: outcome.failed,
      ...(stashError ? { stashError } : {}),
    });
  };

  const transcribeProviders: RouteHandler = (ctx) => {
    sendJson(ctx, 200, {
      providers: deps.transcribeProviders(),
      configured: deps.transcribeProviders().length > 0,
    });
  };

  const routes: Route[] = [

    { method: "GET", pattern: /^\/health$/, handler: health, paramNames: [] },
    { method: "GET", pattern: /^\/status$/, handler: status, paramNames: [] },
    { method: "GET", pattern: /^\/events$/, handler: globalSse, paramNames: [] },
    { method: "GET", pattern: /^\/pending$/, handler: getAllPending, paramNames: [] },
    { method: "GET", pattern: /^\/sessions$/, handler: listSessions, paramNames: [] },
    { method: "POST", pattern: /^\/sessions$/, handler: createSession, paramNames: [] },
    {
      method: "GET",
      pattern: /^\/sessions\/([^/]+)\/events$/,
      handler: sessionSse,
      paramNames: ["id"],
    },
    {
      method: "GET",
      pattern: /^\/sessions\/([^/]+)\/pending$/,
      handler: getPending,
      paramNames: ["id"],
    },
    {
      method: "POST",
      pattern: /^\/sessions\/([^/]+)\/action$/,
      handler: requestAction,
      paramNames: ["id"],
      auth: true,
    },
    {
      method: "POST",
      pattern: /^\/sessions\/([^/]+)\/annotations$/,
      handler: addAnnotation,
      paramNames: ["id"],
    },
    { method: "GET", pattern: /^\/sessions\/([^/]+)$/, handler: getSession, paramNames: ["id"] },
    { method: "PATCH", pattern: /^\/annotations\/([^/]+)$/, handler: updateAnnotation, paramNames: ["id"] },
    { method: "GET", pattern: /^\/annotations\/([^/]+)$/, handler: getAnnotation, paramNames: ["id"] },
    { method: "DELETE", pattern: /^\/annotations\/([^/]+)$/, handler: deleteAnnotation, paramNames: ["id"] },
    {
      method: "POST",
      pattern: /^\/annotations\/([^/]+)\/thread$/,
      handler: addThread,
      paramNames: ["id"],
    },

    {
      method: "POST",
      pattern: /^\/annotations\/([^/]+)\/voice$/,
      handler: voice,
      paramNames: ["id"],
      auth: true,
    },
    {
      method: "POST",
      pattern: /^\/annotations\/([^/]+)\/fix$/,
      handler: fix,
      paramNames: ["id"],
      auth: true,
    },
    { method: "GET", pattern: /^\/jobs$/, handler: listJobs, paramNames: [] },
    { method: "GET", pattern: /^\/jobs\/([^/]+)$/, handler: getJob, paramNames: ["id"] },
    {
      method: "POST",
      pattern: /^\/jobs\/([^/]+)\/cancel$/,
      handler: cancelJob,
      paramNames: ["id"],
      auth: true,
    },
    {
      method: "POST",
      pattern: /^\/jobs\/([^/]+)\/revert$/,
      handler: revertJob,
      paramNames: ["id"],
      auth: true,
    },
    {
      method: "GET",
      pattern: /^\/transcribe\/providers$/,
      handler: transcribeProviders,
      paramNames: [],
    },
  ];

  function matchRoute(method: string, pathname: string) {
    for (const route of routes) {
      if (route.method !== method) continue;
      const m = pathname.match(route.pattern);
      if (!m) continue;
      const params: Record<string, string> = {};
      route.paramNames.forEach((name, i) => {
        params[name] = m[i + 1]!;
      });
      return { route, params };
    }
    return null;
  }

  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${config.port}`);
    const origin = req.headers.origin as string | undefined;
    const ctx: Ctx = { req, res, origin };

    if (origin && !isAllowedOrigin(origin)) {
      return sendError(ctx, 403, "Cross-origin requests are not allowed");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...corsHeaders(origin),
        "Access-Control-Max-Age": "86400",
      });
      return res.end();
    }

    const match = matchRoute(req.method ?? "GET", url.pathname);
    if (!match) return sendError(ctx, 404, "Not found");

    if (match.route.auth && !requireAuth(ctx)) return;

    Promise.resolve()
      .then(() => match.route.handler(ctx, match.params))
      .catch((err: unknown) => {
        log(`handler error: ${(err as Error).message}`);
        if (!res.headersSent) sendError(ctx, 500, "Internal server error");
        else res.end();
      });
  });
}

export type { JobPhase };
