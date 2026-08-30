import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AnnotationContext, PlanRequest, Planner } from "./types.js";

const MAX_BODY_BYTES = 256 * 1024;

export type CloudRunServerOptions = {
  planner: Planner;
  model: string;
};

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseRequest(value: unknown): PlanRequest {
  if (!isRecord(value)) throw new RequestError(400, "Request body must be an object");
  const complaint = optionalString(value.complaint);
  if (!complaint) throw new RequestError(400, "complaint is required");

  const rawAnnotation = isRecord(value.annotation) ? value.annotation : undefined;
  const sourceConfidence: AnnotationContext["sourceConfidence"] =
    rawAnnotation?.sourceConfidence === "fiber" ||
    rawAnnotation?.sourceConfidence === "grep" ||
    rawAnnotation?.sourceConfidence === "none"
      ? rawAnnotation.sourceConfidence
      : undefined;
  const annotation: AnnotationContext | undefined = rawAnnotation
    ? {
        selector: optionalString(rawAnnotation.selector),
        elementPath: optionalString(rawAnnotation.elementPath),
        cssClasses: optionalString(rawAnnotation.cssClasses),
        nearbyText: optionalString(rawAnnotation.nearbyText),
        accessibility: optionalString(rawAnnotation.accessibility),
        computedStyles: optionalString(rawAnnotation.computedStyles),
        reactComponents: optionalString(rawAnnotation.reactComponents),
        sourceFile: optionalString(rawAnnotation.sourceFile),
        sourceConfidence,
      }
    : undefined;

  return {
    taskId: optionalString(value.taskId),
    userId: optionalString(value.userId),
    complaint,
    annotation,
  };
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        reject(new RequestError(413, "Request body is too large"));
        req.destroy();
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function body(req: IncomingMessage): Promise<unknown> {
  const raw = await readBody(req);
  if (!raw.length) throw new RequestError(400, "Request body is required");
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new RequestError(400, "Request body must be valid JSON");
  }
}

export function createCloudRunServer(options: CloudRunServerOptions): Server {
  return createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

    if (req.method === "GET" && pathname === "/health") {
      return json(res, 200, {
        status: "ok",
        service: "glass-cloud-run",
        agent: "glass-intent-planner",
        model: options.model,
      });
    }

    if (req.method !== "POST" || pathname !== "/plan") {
      return json(res, 404, { error: "Not found" });
    }

    try {
      const request = parseRequest(await body(req));
      const abort = new AbortController();
      req.once("aborted", () => abort.abort());
      res.once("close", () => {
        if (!res.writableEnded) abort.abort();
      });
      const plan = await options.planner(request, abort.signal);
      return json(res, 200, plan);
    } catch (error) {
      if (error instanceof RequestError) return json(res, error.status, { error: error.message });
      process.stderr.write(`[glass-cloud-run] planner failed: ${(error as Error).message}\n`);
      return json(res, 502, { error: "Cloud planner unavailable" });
    }
  });
}
