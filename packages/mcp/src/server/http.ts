
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { TOOLS, handleTool, error as toolError } from "./mcp.js";
import {
  createSession,
  getSession,
  getSessionWithAnnotations,
  addAnnotation,
  updateAnnotation,
  getAnnotation,
  deleteAnnotation,
  listSessions,
  getPendingAnnotations,
  addThreadMessage,
  getEventsSince,
} from "./store.js";
import { eventBus } from "./events.js";
import type { Annotation, AFSEvent, ActionRequest } from "../types.js";

function log(message: string): void {
  process.stderr.write(message + "\n");
}

let cloudApiKey: string | undefined;
const CLOUD_API_URL = "https://agentation-mcp-cloud.vercel.app/api";

export function setCloudApiKey(key: string | undefined): void {
  cloudApiKey = key;
}

function isCloudMode(): boolean {
  return !!cloudApiKey;
}

const sseConnections = new Set<ServerResponse>();
const agentConnections = new Set<ServerResponse>();

const mcpTransports = new Map<string, StreamableHTTPServerTransport>();

function createMcpSession(): { server: Server; transport: StreamableHTTPServerTransport } {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
  });

  const server = new Server(
    { name: "glass", version: "0.1.0" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      return await handleTool(req.params.name, req.params.arguments);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      return toolError(message);
    }
  });

  server.connect(transport);
  return { server, transport };
}

function getWebhookUrls(): string[] {
  const urls: string[] = [];

  const singleUrl = process.env.GLASS_WEBHOOK_URL;
  if (singleUrl) {
    urls.push(singleUrl.trim());
  }

  const multipleUrls = process.env.GLASS_WEBHOOKS;
  if (multipleUrls) {
    const parsed = multipleUrls
      .split(",")
      .map((url) => url.trim())
      .filter((url) => url.length > 0);
    urls.push(...parsed);
  }

  return urls;
}

function sendWebhooks(actionRequest: ActionRequest): void {
  const webhookUrls = getWebhookUrls();

  if (webhookUrls.length === 0) {
    return;
  }

  const payload = JSON.stringify(actionRequest);

  for (const url of webhookUrls) {
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Glass-Webhook/1.0",
      },
      body: payload,
    })
      .then((res) => {
        log(
          `[Webhook] POST ${url} -> ${res.status} ${res.statusText}`
        );
      })
      .catch((err) => {
        console.error(`[Webhook] POST ${url} failed:`, (err as Error).message);
      });
  }

  log(
    `[Webhook] Fired ${webhookUrls.length} webhook(s) for session ${actionRequest.sessionId}`
  );
}

async function parseBody<T>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(JSON.stringify(data));
}

function sendError(res: ServerResponse, status: number, message: string): void {
  sendJson(res, status, { error: message });
}

function handleCors(res: ServerResponse): void {
  res.writeHead(204, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    "Access-Control-Max-Age": "86400",
  });
  res.end();
}

async function proxyToCloud(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string
): Promise<void> {
  const method = req.method || "GET";
  const cloudUrl = `${CLOUD_API_URL}${pathname}`;

  const headers: Record<string, string> = {
    "x-api-key": cloudApiKey!,
  };

  if (req.headers["content-type"]) {
    headers["Content-Type"] = req.headers["content-type"];
  }

  let body: string | undefined;
  if (method !== "GET" && method !== "HEAD") {
    body = await new Promise<string>((resolve, reject) => {
      let data = "";
      req.on("data", (chunk) => (data += chunk));
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });
  }

  try {
    const cloudRes = await fetch(cloudUrl, {
      method,
      headers,
      body,
    });

    if (cloudRes.headers.get("content-type")?.includes("text/event-stream")) {
      res.writeHead(cloudRes.status, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      });

      const reader = cloudRes.body?.getReader();
      if (reader) {
        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
          res.end();
        };
        pump().catch(() => res.end());

        req.on("close", () => {
          reader.cancel();
        });
      }
      return;
    }

    const data = await cloudRes.text();
    res.writeHead(cloudRes.status, {
      "Content-Type": cloudRes.headers.get("content-type") || "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end(data);
  } catch (err) {
    console.error("[Cloud Proxy] Error:", err);
    sendError(res, 502, `Cloud proxy error: ${(err as Error).message}`);
  }
}

type RouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  params: Record<string, string>
) => Promise<void>;

const createSessionHandler: RouteHandler = async (req, res) => {
  try {
    const body = await parseBody<{ url: string; projectId?: string }>(req);

    if (!body.url) {
      return sendError(res, 400, "url is required");
    }

    const session = createSession(body.url, body.projectId);
    sendJson(res, 201, session);
  } catch (err) {
    sendError(res, 400, (err as Error).message);
  }
};

const listSessionsHandler: RouteHandler = async (_req, res) => {
  const sessions = listSessions();
  sendJson(res, 200, sessions);
};

const getSessionHandler: RouteHandler = async (_req, res, params) => {
  const session = getSessionWithAnnotations(params.id);

  if (!session) {
    return sendError(res, 404, "Session not found");
  }

  sendJson(res, 200, session);
};

const addAnnotationHandler: RouteHandler = async (req, res, params) => {
  try {
    const body = await parseBody<Omit<Annotation, "id" | "sessionId" | "status" | "createdAt">>(req);

    if (!body.comment || !body.element || !body.elementPath) {
      return sendError(res, 400, "comment, element, and elementPath are required");
    }

    const annotation = addAnnotation(params.id, body);

    if (!annotation) {
      return sendError(res, 404, "Session not found");
    }

    sendJson(res, 201, annotation);
  } catch (err) {
    sendError(res, 400, (err as Error).message);
  }
};

const updateAnnotationHandler: RouteHandler = async (req, res, params) => {
  try {
    const body = await parseBody<Partial<Annotation>>(req);

    const existing = getAnnotation(params.id);
    if (!existing) {
      return sendError(res, 404, "Annotation not found");
    }

    const annotation = updateAnnotation(params.id, body);
    sendJson(res, 200, annotation);
  } catch (err) {
    sendError(res, 400, (err as Error).message);
  }
};

const getAnnotationHandler: RouteHandler = async (_req, res, params) => {
  const annotation = getAnnotation(params.id);

  if (!annotation) {
    return sendError(res, 404, "Annotation not found");
  }

  sendJson(res, 200, annotation);
};

const deleteAnnotationHandler: RouteHandler = async (_req, res, params) => {
  const annotation = deleteAnnotation(params.id);

  if (!annotation) {
    return sendError(res, 404, "Annotation not found");
  }

  sendJson(res, 200, { deleted: true, annotationId: params.id });
};

const getPendingHandler: RouteHandler = async (_req, res, params) => {
  const pending = getPendingAnnotations(params.id);
  sendJson(res, 200, { count: pending.length, annotations: pending });
};

const getAllPendingHandler: RouteHandler = async (_req, res) => {
  const sessions = listSessions();
  const allPending = sessions.flatMap((session) => getPendingAnnotations(session.id));
  sendJson(res, 200, { count: allPending.length, annotations: allPending });
};

const requestActionHandler: RouteHandler = async (req, res, params) => {
  try {
    const sessionId = params.id;
    const body = await parseBody<{ output: string }>(req);

    const session = getSessionWithAnnotations(sessionId);
    if (!session) {
      return sendError(res, 404, "Session not found");
    }

    if (!body.output) {
      return sendError(res, 400, "output is required");
    }

    const actionRequest: ActionRequest = {
      sessionId,
      annotations: session.annotations,
      output: body.output,
      timestamp: new Date().toISOString(),
    };

    eventBus.emit("action.requested", sessionId, actionRequest);

    const webhookUrls = getWebhookUrls();
    sendWebhooks(actionRequest);

    const agentListeners = agentConnections.size;
    const webhooks = webhookUrls.length;

    sendJson(res, 200, {
      success: true,
      annotationCount: session.annotations.length,
      delivered: {
        sseListeners: agentListeners,
        webhooks: webhooks,
        total: agentListeners + webhooks,
      },
    });
  } catch (err) {
    sendError(res, 400, (err as Error).message);
  }
};

const addThreadHandler: RouteHandler = async (req, res, params) => {
  try {
    const body = await parseBody<{ role: "human" | "agent"; content: string }>(req);

    if (!body.role || !body.content) {
      return sendError(res, 400, "role and content are required");
    }

    const annotation = addThreadMessage(params.id, body.role, body.content);

    if (!annotation) {
      return sendError(res, 404, "Annotation not found");
    }

    sendJson(res, 201, annotation);
  } catch (err) {
    sendError(res, 400, (err as Error).message);
  }
};

const sseHandler: RouteHandler = async (req, res, params) => {
  const sessionId = params.id;
  const url = new URL(req.url || "/", "http://localhost");
  const isAgent = url.searchParams.get("agent") === "true";

  const session = getSessionWithAnnotations(sessionId);
  if (!session) {
    return sendError(res, 404, "Session not found");
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": "*",
  });

  sseConnections.add(res);
  if (isAgent) {
    agentConnections.add(res);
  }

  res.write(": connected\n\n");

  const lastEventId = req.headers["last-event-id"];
  if (lastEventId) {
    const lastSequence = parseInt(lastEventId as string, 10);
    if (!isNaN(lastSequence)) {

      const missedEvents = getEventsSince(sessionId, lastSequence);
      for (const event of missedEvents) {
        sendSSEEvent(res, event);
      }
    }
  }

  const unsubscribe = eventBus.subscribeToSession(sessionId, (event: AFSEvent) => {
    sendSSEEvent(res, event);
  });

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 30000);

  req.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
    sseConnections.delete(res);
    agentConnections.delete(res);
  });
};

function sendSSEEvent(res: ServerResponse, event: AFSEvent): void {
  res.write(`event: ${event.type}\n`);
  res.write(`id: ${event.sequence}\n`);
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

const globalSseHandler: RouteHandler = async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const domain = url.searchParams.get("domain");
  const isAgent = url.searchParams.get("agent") === "true";

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": "*",
  });

  sseConnections.add(res);
  if (isAgent) {
    agentConnections.add(res);
  }

  res.write(`: connected${domain ? ` to domain ${domain}` : ""}\n\n`);

  if (isAgent) {
    let syncCount = 0;
    const sessions = listSessions();
    for (const session of sessions) {
      try {
        if (domain) {
          const sessionHost = new URL(session.url).host;
          if (sessionHost !== domain) continue;
        }
        const pending = getPendingAnnotations(session.id);
        for (const annotation of pending) {
          sendSSEEvent(res, {
            type: "annotation.created",
            sessionId: session.id,
            timestamp: annotation.createdAt || new Date().toISOString(),
            sequence: 0,
            payload: annotation,
          });
          syncCount++;
        }
      } catch {
      }
    }
    res.write(`event: sync.complete\ndata: ${JSON.stringify({ domain: domain ?? "all", count: syncCount, timestamp: new Date().toISOString() })}\n\n`);
  }

  const unsubscribe = eventBus.subscribe((event: AFSEvent) => {
    if (!domain) {

      sendSSEEvent(res, event);
      return;
    }
    const session = getSession(event.sessionId);
    if (session) {
      try {
        const sessionHost = new URL(session.url).host;
        if (sessionHost === domain) {
          sendSSEEvent(res, event);
        }
      } catch {
      }
    }
  });

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 30000);

  req.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
    sseConnections.delete(res);
    agentConnections.delete(res);
  });
};

async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method || "GET";
  const sessionId = req.headers["mcp-session-id"] as string | undefined;

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");

  if (method === "POST") {
    let transport: StreamableHTTPServerTransport;

    if (sessionId) {

      if (!mcpTransports.has(sessionId)) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Session not found. Please re-initialize." },
          id: null
        }));
        return;
      }
      transport = mcpTransports.get(sessionId)!;
    } else {

      const { transport: newTransport } = createMcpSession();
      transport = newTransport;
    }

    try {

      const body = await new Promise<string>((resolve, reject) => {
        let data = "";
        req.on("data", (chunk) => (data += chunk));
        req.on("end", () => resolve(data));
        req.on("error", reject);
      });

      const parsedBody = body ? JSON.parse(body) : undefined;

      await transport.handleRequest(req, res, parsedBody);

      const newSessionId = transport.sessionId;
      if (newSessionId && !mcpTransports.has(newSessionId)) {
        mcpTransports.set(newSessionId, transport);
        log(`[MCP HTTP] New session created: ${newSessionId}`);
      }
    } catch (err) {
      console.error("[MCP HTTP] Error handling request:", err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Internal server error" }));
      }
    }
    return;
  }

  if (method === "GET") {
    if (!sessionId || !mcpTransports.has(sessionId)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Missing or invalid Mcp-Session-Id" }));
      return;
    }

    const transport = mcpTransports.get(sessionId)!;

    try {

      await transport.handleRequest(req, res);
    } catch (err) {
      console.error("[MCP HTTP] Error handling SSE:", err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Internal server error" }));
      }
    }
    return;
  }

  if (method === "DELETE") {
    if (sessionId && mcpTransports.has(sessionId)) {
      const transport = mcpTransports.get(sessionId)!;
      await transport.close();
      mcpTransports.delete(sessionId);
      res.writeHead(204);
      res.end();
    } else {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Session not found" }));
    }
    return;
  }

  res.writeHead(405, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Method not allowed" }));
}

type Route = {
  method: string;
  pattern: RegExp;
  handler: RouteHandler;
  paramNames: string[];
};

const routes: Route[] = [
  {
    method: "GET",
    pattern: /^\/events$/,
    handler: globalSseHandler,
    paramNames: [],
  },
  {
    method: "GET",
    pattern: /^\/pending$/,
    handler: getAllPendingHandler,
    paramNames: [],
  },
  {
    method: "GET",
    pattern: /^\/sessions$/,
    handler: listSessionsHandler,
    paramNames: [],
  },
  {
    method: "POST",
    pattern: /^\/sessions$/,
    handler: createSessionHandler,
    paramNames: [],
  },
  {
    method: "GET",
    pattern: /^\/sessions\/([^/]+)$/,
    handler: getSessionHandler,
    paramNames: ["id"],
  },
  {
    method: "GET",
    pattern: /^\/sessions\/([^/]+)\/events$/,
    handler: sseHandler,
    paramNames: ["id"],
  },
  {
    method: "GET",
    pattern: /^\/sessions\/([^/]+)\/pending$/,
    handler: getPendingHandler,
    paramNames: ["id"],
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/action$/,
    handler: requestActionHandler,
    paramNames: ["id"],
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/annotations$/,
    handler: addAnnotationHandler,
    paramNames: ["id"],
  },
  {
    method: "PATCH",
    pattern: /^\/annotations\/([^/]+)$/,
    handler: updateAnnotationHandler,
    paramNames: ["id"],
  },
  {
    method: "GET",
    pattern: /^\/annotations\/([^/]+)$/,
    handler: getAnnotationHandler,
    paramNames: ["id"],
  },
  {
    method: "DELETE",
    pattern: /^\/annotations\/([^/]+)$/,
    handler: deleteAnnotationHandler,
    paramNames: ["id"],
  },
  {
    method: "POST",
    pattern: /^\/annotations\/([^/]+)\/thread$/,
    handler: addThreadHandler,
    paramNames: ["id"],
  },
];

function matchRoute(
  method: string,
  pathname: string
): { handler: RouteHandler; params: Record<string, string> } | null {
  for (const route of routes) {
    if (route.method !== method) continue;

    const match = pathname.match(route.pattern);
    if (match) {
      const params: Record<string, string> = {};
      route.paramNames.forEach((name, i) => {
        params[name] = match[i + 1];
      });
      return { handler: route.handler, params };
    }
  }
  return null;
}

export function startHttpServer(port: number, apiKey?: string): void {

  if (apiKey) {
    setCloudApiKey(apiKey);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://localhost:${port}`);
    const pathname = url.pathname;
    const method = req.method || "GET";

    if (method !== "OPTIONS" && pathname !== "/health") {
      log(`[HTTP] ${method} ${pathname}`);
    }

    if (method === "OPTIONS") {
      return handleCors(res);
    }

    if (pathname === "/health" && method === "GET") {
      return sendJson(res, 200, { status: "ok", mode: isCloudMode() ? "cloud" : "local" });
    }

    if (pathname === "/status" && method === "GET") {
      const webhookUrls = getWebhookUrls();
      return sendJson(res, 200, {
        mode: isCloudMode() ? "cloud" : "local",
        webhooksConfigured: webhookUrls.length > 0,
        webhookCount: webhookUrls.length,
        activeListeners: sseConnections.size,
        agentListeners: agentConnections.size,
      });
    }

    if (pathname === "/mcp") {
      return handleMcp(req, res);
    }

    if (isCloudMode()) {
      return proxyToCloud(req, res, pathname + url.search);
    }

    const match = matchRoute(method, pathname);
    if (!match) {
      return sendError(res, 404, "Not found");
    }

    try {
      await match.handler(req, res, match.params);
    } catch (err) {
      console.error("Request error:", err);
      sendError(res, 500, "Internal server error");
    }
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      log(`[HTTP] Port ${port} already in use — skipping HTTP server (MCP stdio still active)`);
    } else {
      log(`[HTTP] Server error: ${err.message}`);
    }
  });

  server.listen(port, () => {
    if (isCloudMode()) {
      log(`[HTTP] Glass server listening on http://localhost:${port} (cloud mode)`);
    } else {
      log(`[HTTP] Glass server listening on http://localhost:${port}`);
    }
  });
}
