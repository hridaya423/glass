
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ActionRequest } from "../types.js";

let httpBaseUrl = "http://localhost:4747";
let apiKey: string | undefined;

export function setHttpBaseUrl(url: string): void {
  httpBaseUrl = url;
}

export function setApiKey(key: string): void {
  apiKey = key;
}

let glassTokenOverride: string | undefined;

export function setGlassToken(token: string | undefined): void {
  glassTokenOverride = token;
}

export function readGlassToken(): string | undefined {
  if (glassTokenOverride !== undefined) return glassTokenOverride || undefined;
  const fromEnv = process.env.GLASS_TOKEN;
  if (fromEnv) return fromEnv;
  try {
    const home = process.env.HOME ?? process.env.USERPROFILE;
    if (!home) return undefined;
    const token = readFileSync(join(home, ".glass", "token"), "utf8").trim();
    return token || undefined;
  } catch {
    return undefined;
  }
}

type RequestOptions = { auth?: boolean };

function authHeaders(opts: RequestOptions): Record<string, string> {
  const headers: Record<string, string> = {};
  if (opts.auth) {
    const token = readGlassToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

async function httpGet<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { ...authHeaders(opts) };
  if (apiKey) {
    headers["x-api-key"] = apiKey;
  }
  const res = await fetch(`${httpBaseUrl}${path}`, { headers });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`HTTP ${res.status}: ${body}`);
  }
  return res.json() as Promise<T>;
}

async function httpPatch<T>(path: string, body: unknown, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...authHeaders(opts),
  };
  if (apiKey) {
    headers["x-api-key"] = apiKey;
  }
  const res = await fetch(`${httpBaseUrl}${path}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

async function httpPost<T>(path: string, body: unknown, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...authHeaders(opts),
  };
  if (apiKey) {
    headers["x-api-key"] = apiKey;
  }
  const res = await fetch(`${httpBaseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

const GetPendingSchema = z.object({
  sessionId: z.string().describe("The session ID to get pending annotations for"),
});

const AcknowledgeSchema = z.object({
  annotationId: z.string().describe("The annotation ID to acknowledge"),
});

const ResolveSchema = z.object({
  annotationId: z.string().describe("The annotation ID to resolve"),
  summary: z.string().optional().describe("Optional summary of how it was resolved"),
});

const DismissSchema = z.object({
  annotationId: z.string().describe("The annotation ID to dismiss"),
  reason: z.string().describe("Reason for dismissing this annotation"),
});

const ReplySchema = z.object({
  annotationId: z.string().describe("The annotation ID to reply to"),
  message: z.string().describe("The reply message"),
});

const GetSessionSchema = z.object({
  sessionId: z.string().describe("The session ID to get"),
});

const WatchAnnotationsSchema = z.object({
  sessionId: z.string().optional().describe("Optional session ID to filter. If not provided, watches ALL sessions."),
  batchWindowSeconds: z.number().optional().default(10).describe("Seconds to wait after first annotation before returning batch (default: 10, max: 60)"),
  timeoutSeconds: z.number().optional().default(120).describe("Max seconds to wait for first annotation (default: 120, max: 300)"),
});

const RunJobSchema = z.object({
  annotationId: z.string().describe("The annotation to fix. Its comment is the prompt the agent receives."),
  workspacePath: z.string().optional().describe("Absolute path to the repo the agent should edit. Defaults to the session's workspace, then the daemon's own."),
  agent: z.string().optional().describe("Runner id to use. Defaults to the daemon's configured agent (agy)."),
});

const JobStatusSchema = z.object({
  jobId: z.string().describe("The job ID returned by glass_run_job"),
});

const RevertJobSchema = z.object({
  jobId: z.string().describe("The job to undo"),
});

export const TOOLS = [
  {
    name: "glass_list_sessions",
    description: "List all active annotation sessions",
    inputSchema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "glass_get_session",
    description: "Get a session with all its annotations",
    inputSchema: {
      type: "object" as const,
      properties: {
        sessionId: {
          type: "string",
          description: "The session ID to get",
        },
      },
      required: ["sessionId"],
    },
  },
  {
    name: "glass_get_pending",
    description:
      "Get all pending (unacknowledged) annotations for a session. Annotations have a `kind` field: \"feedback\" (default), \"placement\" (design component placements), or \"rearrange\" (section reorder/resize). Placement and rearrange annotations include structured data.",
    inputSchema: {
      type: "object" as const,
      properties: {
        sessionId: {
          type: "string",
          description: "The session ID to get pending annotations for",
        },
      },
      required: ["sessionId"],
    },
  },
  {
    name: "glass_get_all_pending",
    description:
      "Get all pending annotations across ALL sessions. Includes feedback, design placements, and rearrange annotations. Each annotation has a `kind` field.",
    inputSchema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "glass_acknowledge",
    description:
      "Mark an annotation as acknowledged. Use this to let the human know you've seen their feedback and will address it.",
    inputSchema: {
      type: "object" as const,
      properties: {
        annotationId: {
          type: "string",
          description: "The annotation ID to acknowledge",
        },
      },
      required: ["annotationId"],
    },
  },
  {
    name: "glass_resolve",
    description:
      "Mark an annotation as resolved. Use this after you've addressed the feedback. Optionally include a summary of what you did.",
    inputSchema: {
      type: "object" as const,
      properties: {
        annotationId: {
          type: "string",
          description: "The annotation ID to resolve",
        },
        summary: {
          type: "string",
          description: "Optional summary of how it was resolved",
        },
      },
      required: ["annotationId"],
    },
  },
  {
    name: "glass_dismiss",
    description:
      "Dismiss an annotation. Use this when you've decided not to address the feedback, with a reason why.",
    inputSchema: {
      type: "object" as const,
      properties: {
        annotationId: {
          type: "string",
          description: "The annotation ID to dismiss",
        },
        reason: {
          type: "string",
          description: "Reason for dismissing this annotation",
        },
      },
      required: ["annotationId", "reason"],
    },
  },
  {
    name: "glass_reply",
    description:
      "Add a reply to an annotation's thread. Use this to ask clarifying questions or provide updates to the human.",
    inputSchema: {
      type: "object" as const,
      properties: {
        annotationId: {
          type: "string",
          description: "The annotation ID to reply to",
        },
        message: {
          type: "string",
          description: "The reply message",
        },
      },
      required: ["annotationId", "message"],
    },
  },
  {
    name: "glass_watch_annotations",
    description:
      "Block until new annotations appear, then collect a batch and return them. " +
      "Triggers automatically when annotations are created — the user just annotates in the browser " +
      "and the agent picks them up. Includes all annotation kinds: feedback, placement (design components), " +
      "and rearrange (section reorder/resize). After detecting the first new annotation, waits for a batch window " +
      "to collect more before returning. Use in a loop for hands-free processing. " +
      "After addressing each annotation, call glass_resolve with the annotation ID and a summary " +
      "of what you did. Only resolve annotations the user accepted — if the user rejects your change, " +
      "leave the annotation open.",
    inputSchema: {
      type: "object" as const,
      properties: {
        sessionId: {
          type: "string",
          description: "Optional session ID to filter. If not provided, watches ALL sessions.",
        },
        batchWindowSeconds: {
          type: "number",
          description: "Seconds to wait after first annotation before returning batch (default: 10, max: 60)",
        },
        timeoutSeconds: {
          type: "number",
          description: "Max seconds to wait for first annotation (default: 120, max: 300)",
        },
      },
      required: [],
    },
  },

  {
    name: "glass_run_job",
    description:
      "Launch a background agent to fix the thing an annotation complains about. " +
      "The annotation's comment becomes the agent's prompt. Returns immediately with a job ID — " +
      "the agent runs asynchronously, so poll glass_job_status for progress. " +
      "Before the agent touches anything the daemon takes a git checkpoint, so glass_revert_job " +
      "can put the repo back exactly as it was. Requires the daemon to be running (glass serve) " +
      "and a token at ~/.glass/token or in GLASS_TOKEN.",
    inputSchema: {
      type: "object" as const,
      properties: {
        annotationId: {
          type: "string",
          description: "The annotation to fix. Its comment is the prompt the agent receives.",
        },
        workspacePath: {
          type: "string",
          description: "Absolute path to the repo the agent should edit. Defaults to the session's workspace, then the daemon's own.",
        },
        agent: {
          type: "string",
          description: "Runner id to use. Defaults to the daemon's configured agent (agy).",
        },
      },
      required: ["annotationId"],
    },
  },
  {
    name: "glass_job_status",
    description:
      "Check on a job started by glass_run_job. Poll this until done is true. " +
      "The phase walks queued → running → planning → editing → verifying, and ends at one of: " +
      "verified (a real check passed), verification-failed (a real check broke — the change is bad), " +
      "changed-unverified (we could not check), failed, or cancelled. " +
      "verification-failed is deliberately NOT the same as changed-unverified: read the reason.",
    inputSchema: {
      type: "object" as const,
      properties: {
        jobId: {
          type: "string",
          description: "The job ID returned by glass_run_job",
        },
      },
      required: ["jobId"],
    },
  },
  {
    name: "glass_revert_job",
    description:
      "Undo everything a job changed. Only the files that job touched are reverted — " +
      "if the tree was dirty when it started, the daemon had stashed your work, and this puts " +
      "it back too. Use it when the agent got it wrong, or when the user rejected the change. " +
      "Check the failed array in the response; a file that could not be reverted is reported, " +
      "never silently skipped.",
    inputSchema: {
      type: "object" as const,
      properties: {
        jobId: {
          type: "string",
          description: "The job to undo",
        },
      },
      required: ["jobId"],
    },
  },
];

type Session = {
  id: string;
  url: string;
  status: string;
  createdAt: string;
};

type Annotation = {
  id: string;
  sessionId: string;
  comment: string;
  element: string;
  elementPath: string;
  url?: string;
  intent?: string;
  severity?: string;
  timestamp?: number;
  nearbyText?: string;
  reactComponents?: string;
  status: string;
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
};

type SessionWithAnnotations = Session & {
  annotations: Annotation[];
};

type PendingResponse = {
  count: number;
  annotations: Annotation[];
};

type JobPhase =
  | "queued"
  | "running"
  | "planning"
  | "editing"
  | "verifying"
  | "verified"
  | "verification-failed"
  | "changed-unverified"
  | "failed"
  | "cancelled";

const TERMINAL_PHASES: readonly JobPhase[] = [
  "verified",
  "verification-failed",
  "changed-unverified",
  "failed",
  "cancelled",
];

type Job = {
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
  verification?: {
    passed: boolean;
    kind: "verified" | "unchecked" | "failed";
    reason: string;
  };
};

type RevertResponse = {
  job: Job;
  reverted: string[];
  failed: string[];
  stashError?: string;
};

function mapJobForMcp(job: Job) {
  const done = TERMINAL_PHASES.includes(job.phase);
  const outcome =
    job.phase === "verified"
      ? "verified"
      : job.phase === "verification-failed"
        ? "verification-failed"
        : job.phase === "changed-unverified"
          ? "changed-unverified"
          : job.phase === "failed"
            ? "failed"
            : job.phase === "cancelled"
              ? "cancelled"
              : "in-progress";
  return {
    jobId: job.id,
    phase: job.phase,
    done,
    outcome,
    detail: job.detail,
    changed: job.changed ?? [],
    summary: job.summary,
    error: job.error,
    verdict: job.verification?.reason,
  };
}

function mapAnnotationForMcp(a: Annotation) {
  return {
    id: a.id,
    kind: a.kind || "feedback",
    comment: a.comment,
    element: a.element,
    elementPath: a.elementPath,
    url: a.url,
    intent: a.intent,
    severity: a.severity,
    timestamp: a.timestamp,
    nearbyText: a.nearbyText,
    reactComponents: a.reactComponents,
    ...(a.kind === "placement" && a.placement ? { placement: a.placement } : {}),
    ...(a.kind === "rearrange" && a.rearrange ? { rearrange: a.rearrange } : {}),
  };
}

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

export function success(data: unknown): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

export function error(message: string): ToolResult {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

type WatchAnnotationsResult =
  | { type: "annotations"; annotations: Annotation[]; sessions: string[] }
  | { type: "timeout" }
  | { type: "error"; message: string };

function watchForAnnotations(
  sessionId: string | undefined,
  batchWindowMs: number,
  timeoutMs: number
): Promise<WatchAnnotationsResult> {
  return new Promise((resolve) => {
    let aborted = false;
    const controller = new AbortController();
    let batchTimeout: ReturnType<typeof setTimeout> | null = null;
    const detectedSessions = new Set<string>();
    const collectedAnnotations: Annotation[] = [];

    const cleanup = () => {
      aborted = true;
      controller.abort();
      if (batchTimeout) clearTimeout(batchTimeout);
    };

    const timeoutId = setTimeout(() => {
      cleanup();
      resolve({ type: "timeout" });
    }, timeoutMs);

    const sseUrl = sessionId
      ? `${httpBaseUrl}/sessions/${sessionId}/events?agent=true`
      : `${httpBaseUrl}/events?agent=true`;

    const sseHeaders: Record<string, string> = { Accept: "text/event-stream" };
    if (apiKey) {
      sseHeaders["x-api-key"] = apiKey;
    }

    fetch(sseUrl, {
      signal: controller.signal,
      headers: sseHeaders,
    })
      .then(async (res) => {
        if (!res.ok) {
          clearTimeout(timeoutId);
          cleanup();
          resolve({ type: "error", message: `HTTP server returned ${res.status}: ${res.statusText}` });
          return;
        }
        if (!res.body) {
          clearTimeout(timeoutId);
          cleanup();
          resolve({ type: "error", message: "No response body from SSE endpoint" });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!aborted) {
          const { done, value } = await reader.read();
          if (done) {
            if (!aborted) {
              clearTimeout(timeoutId);
              cleanup();
              if (collectedAnnotations.length > 0) {
                resolve({
                  type: "annotations",
                  annotations: collectedAnnotations,
                  sessions: Array.from(detectedSessions),
                });
              } else {
                resolve({ type: "error", message: "SSE connection closed unexpectedly. The Glass server may have restarted." });
              }
            }
            return;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              try {
                const event = JSON.parse(line.slice(6));
                if (event.type === "annotation.created" || event.type === "annotation.added") {

                  if (event.sequence === 0) continue;

                  if (sessionId && event.sessionId !== sessionId) continue;

                  detectedSessions.add(event.sessionId);
                  collectedAnnotations.push(event.payload as Annotation);

                  if (!batchTimeout) {
                    batchTimeout = setTimeout(() => {
                      clearTimeout(timeoutId);
                      cleanup();
                      resolve({
                        type: "annotations",
                        annotations: collectedAnnotations,
                        sessions: Array.from(detectedSessions),
                      });
                    }, batchWindowMs);
                  }
                }
              } catch {
              }
            }
          }
        }
      })
      .catch((err) => {

        if (!aborted) {
          clearTimeout(timeoutId);
          const message = err instanceof Error ? err.message : "Unknown connection error";

          if (message.includes("ECONNREFUSED") || message.includes("fetch failed")) {
            resolve({ type: "error", message: `Cannot connect to HTTP server at ${httpBaseUrl}. Is the Glass server running?` });
          } else if (message.includes("abort")) {

            resolve({ type: "timeout" });
          } else {
            resolve({ type: "error", message: `Connection error: ${message}` });
          }
        }
      });
  });
}

export async function handleTool(name: string, args: unknown): Promise<ToolResult> {
  switch (name) {
    case "glass_list_sessions": {
      const sessions = await httpGet<Session[]>("/sessions");
      return success({
        sessions: sessions.map((s) => ({
          id: s.id,
          url: s.url,
          status: s.status,
          createdAt: s.createdAt,
        })),
      });
    }

    case "glass_get_session": {
      const { sessionId } = GetSessionSchema.parse(args);
      try {
        const session = await httpGet<SessionWithAnnotations>(`/sessions/${sessionId}`);
        return success(session);
      } catch (err) {
        if ((err as Error).message.includes("404")) {
          return error(`Session not found: ${sessionId}`);
        }
        throw err;
      }
    }

    case "glass_get_pending": {
      const { sessionId } = GetPendingSchema.parse(args);
      const response = await httpGet<PendingResponse>(`/sessions/${sessionId}/pending`);
      return success({
        count: response.count,
        annotations: response.annotations.map(mapAnnotationForMcp),
      });
    }

    case "glass_get_all_pending": {
      const response = await httpGet<PendingResponse>("/pending");
      return success({
        count: response.count,
        annotations: response.annotations.map(mapAnnotationForMcp),
      });
    }

    case "glass_acknowledge": {
      const { annotationId } = AcknowledgeSchema.parse(args);
      try {
        await httpPatch(`/annotations/${annotationId}`, { status: "acknowledged" });
        return success({ acknowledged: true, annotationId });
      } catch (err) {
        if ((err as Error).message.includes("404")) {
          return error(`Annotation not found: ${annotationId}`);
        }
        throw err;
      }
    }

    case "glass_resolve": {
      const { annotationId, summary } = ResolveSchema.parse(args);
      try {
        await httpPatch(`/annotations/${annotationId}`, {
          status: "resolved",
          resolvedBy: "agent",
        });
        if (summary) {
          await httpPost(`/annotations/${annotationId}/thread`, {
            role: "agent",
            content: `Resolved: ${summary}`,
          });
        }
        return success({ resolved: true, annotationId, summary });
      } catch (err) {
        if ((err as Error).message.includes("404")) {
          return error(`Annotation not found: ${annotationId}`);
        }
        throw err;
      }
    }

    case "glass_dismiss": {
      const { annotationId, reason } = DismissSchema.parse(args);
      try {
        await httpPatch(`/annotations/${annotationId}`, {
          status: "dismissed",
          resolvedBy: "agent",
        });
        await httpPost(`/annotations/${annotationId}/thread`, {
          role: "agent",
          content: `Dismissed: ${reason}`,
        });
        return success({ dismissed: true, annotationId, reason });
      } catch (err) {
        if ((err as Error).message.includes("404")) {
          return error(`Annotation not found: ${annotationId}`);
        }
        throw err;
      }
    }

    case "glass_reply": {
      const { annotationId, message } = ReplySchema.parse(args);
      try {
        await httpPost(`/annotations/${annotationId}/thread`, {
          role: "agent",
          content: message,
        });
        return success({ replied: true, annotationId, message });
      } catch (err) {
        if ((err as Error).message.includes("404")) {
          return error(`Annotation not found: ${annotationId}`);
        }
        throw err;
      }
    }

    case "glass_watch_annotations": {
      const parsed = WatchAnnotationsSchema.parse(args);
      const sessionId = parsed.sessionId;
      const batchWindowSeconds = Math.min(60, Math.max(1, parsed.batchWindowSeconds ?? 10));
      const timeoutSeconds = Math.min(300, Math.max(1, parsed.timeoutSeconds ?? 120));

      try {
        const pendingPath = sessionId ? `/sessions/${sessionId}/pending` : "/pending";
        const pending = await httpGet<PendingResponse>(pendingPath);
        if (pending.count > 0) {
          const sessions = [...new Set(pending.annotations.map((a) => a.sessionId))];
          return success({
            timeout: false,
            count: pending.count,
            sessions,
            annotations: pending.annotations.map(mapAnnotationForMcp),
          });
        }
      } catch (err) {
        console.error("[MCP] Pending drain failed, falling through to SSE watch:", err);
      }

      const result = await watchForAnnotations(
        sessionId,
        batchWindowSeconds * 1000,
        timeoutSeconds * 1000
      );

      switch (result.type) {
        case "annotations":
          return success({
            timeout: false,
            count: result.annotations.length,
            sessions: result.sessions,
            annotations: result.annotations.map(mapAnnotationForMcp),
          });
        case "timeout":
          return success({
            timeout: true,
            message: `No new annotations within ${timeoutSeconds} seconds`,
          });
        case "error":
          return error(result.message);
      }
    }

    case "glass_run_job": {
      const parsed = RunJobSchema.parse(args);
      try {
        const job = await httpPost<Job>(
          `/annotations/${parsed.annotationId}/fix`,
          {
            ...(parsed.workspacePath ? { workspacePath: parsed.workspacePath } : {}),
            ...(parsed.agent ? { agent: parsed.agent } : {}),
          },
          { auth: true },
        );
        return success({
          jobId: job.id,
          phase: job.phase,

          done: false,
          message: `Job ${job.id} started (agent: ${job.agent}). Poll glass_job_status until done.`,
        });
      } catch (err) {
        return error(`Could not start a job: ${(err as Error).message}`);
      }
    }

    case "glass_job_status": {
      const { jobId } = JobStatusSchema.parse(args);
      try {
        const job = await httpGet<Job>(`/jobs/${jobId}`);
        return success(mapJobForMcp(job));
      } catch (err) {
        if ((err as Error).message.includes("404")) {
          return error(`Job not found: ${jobId}`);
        }
        return error(`Could not read job: ${(err as Error).message}`);
      }
    }

    case "glass_revert_job": {
      const { jobId } = RevertJobSchema.parse(args);
      try {
        const res = await httpPost<RevertResponse>(
          `/jobs/${jobId}/revert`,
          {},
          { auth: true },
        );

        return success({
          jobId,
          reverted: res.reverted,
          failed: res.failed,
          complete: res.failed.length === 0,
          phase: res.job.phase,
          ...(res.stashError ? { stashError: res.stashError } : {}),
        });
      } catch (err) {
        if ((err as Error).message.includes("404")) {
          return error(`Job not found: ${jobId}`);
        }

        if ((err as Error).message.includes("400")) {
          return error(`Nothing to revert for job ${jobId}: it changed no files.`);
        }
        return error(`Could not revert job: ${(err as Error).message}`);
      }
    }

    default:
      return error(`Unknown tool: ${name}`);
  }
}

export async function startMcpServer(baseUrl?: string): Promise<void> {
  if (baseUrl) {
    setHttpBaseUrl(baseUrl);
  }

  const server = new Server(
    {
      name: "glass",
      version: "0.0.1",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: TOOLS };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
      return await handleTool(name, args);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      return error(message);
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const isRemote = httpBaseUrl.startsWith("https://") || (!httpBaseUrl.includes("localhost") && !httpBaseUrl.includes("127.0.0.1"));
  if (isRemote && apiKey) {
    console.error(`[MCP] Glass MCP server started on stdio (Remote: ${httpBaseUrl}, API key: configured)`);
  } else if (isRemote) {
    console.error(`[MCP] Glass MCP server started on stdio (Remote: ${httpBaseUrl}, API key: not configured)`);
  } else {
    console.error(`[MCP] Glass MCP server started on stdio (HTTP: ${httpBaseUrl})`);
  }
}
