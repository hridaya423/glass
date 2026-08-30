
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDaemon, type Daemon } from "../daemon.js";
import { isTerminal } from "../types.js";

const TOKEN = "test-token-0123456789abcdef0123456789abcdef";
const ORIGIN = "http://localhost:5173";

let daemon: Daemon;
let base = "";
let tmpDir = "";
let dbDir = "";

const ANNOTATION = {
  comment: "the tooltip is clipped",
  element: "div.tooltip",
  elementPath: "div.page > div.card > div.tooltip",
  x: 42,
  y: 120,
  timestamp: 1_700_000_000_000,
};

function url(path: string): string {
  return `${base}${path}`;
}

type Res = { status: number; body: any; headers: Headers };

async function req(
  path: string,
  init: RequestInit & { token?: boolean } = {}
): Promise<Res> {
  const headers = new Headers(init.headers);
  headers.set("Origin", ORIGIN);
  if (init.token) headers.set("Authorization", `Bearer ${TOKEN}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(url(path), { ...init, headers });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
  }
  return { status: res.status, body, headers: res.headers };
}

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "glass-http-"));

  dbDir = mkdtempSync(join(tmpdir(), "glass-http-db-"));
  daemon = createDaemon({
    port: 0,
    token: TOKEN,
    dbPath: join(dbDir, "test.db"),
    workspace: tmpDir,
    quiet: true,
    agent: "none",

    watch: false,
  });
  const port = await daemon.start();
  base = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  daemon.stop();
  rmSync(tmpDir, { recursive: true, force: true });
  rmSync(dbDir, { recursive: true, force: true });
});

async function newSession(url_ = "http://localhost:5173/") {
  const res = await req("/sessions", {
    method: "POST",
    body: JSON.stringify({ url: url_ }),
  });
  return res.body;
}

describe("upstream drop-in contract", () => {
  it("GET /health responds ok", async () => {
    const res = await req("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("GET /status reports local mode and listener counts", async () => {
    const res = await req("/status");
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("local");
    expect(typeof res.body.activeListeners).toBe("number");
  });

  it("POST /sessions creates a session", async () => {
    const res = await req("/sessions", {
      method: "POST",
      body: JSON.stringify({ url: "http://localhost:5173/" }),
    });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
    expect(res.body.url).toBe("http://localhost:5173/");
    expect(res.body.status).toBe("active");
    expect(res.body.createdAt).toBeTruthy();
  });

  it("POST /sessions rejects a missing url with 400", async () => {
    const res = await req("/sessions", { method: "POST", body: JSON.stringify({}) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/url is required/);
  });

  it("GET /sessions lists sessions", async () => {
    await newSession("http://localhost:5173/a");
    const res = await req("/sessions");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
  });

  it("GET /sessions/:id returns the session with an annotations array", async () => {
    const session = await newSession("http://localhost:5173/b");
    const res = await req(`/sessions/${session.id}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(session.id);
    expect(Array.isArray(res.body.annotations)).toBe(true);
    expect(res.body.annotations).toHaveLength(0);
  });

  it("GET /sessions/:id 404s for an unknown session", async () => {
    const res = await req("/sessions/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/Session not found/);
  });

  it("POST /sessions/:id/annotations creates an annotation", async () => {
    const session = await newSession("http://localhost:5173/c");
    const res = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
    expect(res.body.sessionId).toBe(session.id);
    expect(res.body.comment).toBe(ANNOTATION.comment);
    expect(res.body.status).toBe("pending");
  });

  it("POST /sessions/:id/annotations enforces upstream's required fields", async () => {
    const session = await newSession("http://localhost:5173/d");
    const res = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify({ comment: "no element here" }),
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/comment, element, and elementPath are required/);
  });

  it("POST /sessions/:id/annotations 404s for an unknown session", async () => {
    const res = await req("/sessions/nope/annotations", {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    expect(res.status).toBe(404);
  });

  it("GET /sessions/:id/pending returns upstream's {count, annotations} shape", async () => {
    const session = await newSession("http://localhost:5173/e");
    await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const res = await req(`/sessions/${session.id}/pending`);
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    expect(res.body.annotations).toHaveLength(1);
  });

  it("GET /pending aggregates across sessions", async () => {
    const session = await newSession("http://localhost:5173/f");
    await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const res = await req("/pending");
    expect(res.status).toBe(200);
    expect(res.body.count).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(res.body.annotations)).toBe(true);
  });

  it("PATCH /annotations/:id updates and clears it from pending", async () => {
    const session = await newSession("http://localhost:5173/g");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const id = created.body.id as string;

    const patched = await req(`/annotations/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "resolved" }),
    });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe("resolved");
    expect(patched.body.updatedAt).toBeTruthy();

    const pending = await req(`/sessions/${session.id}/pending`);
    expect(pending.body.count).toBe(0);
  });

  it("PATCH /annotations/:id 404s for an unknown annotation", async () => {
    const res = await req("/annotations/nope", {
      method: "PATCH",
      body: JSON.stringify({ status: "resolved" }),
    });
    expect(res.status).toBe(404);
  });

  it("GET /annotations/:id returns the annotation", async () => {
    const session = await newSession("http://localhost:5173/h");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const res = await req(`/annotations/${created.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(created.body.id);
  });

  it("POST /annotations/:id/thread appends to the thread", async () => {
    const session = await newSession("http://localhost:5173/i");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const id = created.body.id as string;

    const res = await req(`/annotations/${id}/thread`, {
      method: "POST",
      body: JSON.stringify({ role: "agent", content: "looking at it now" }),
    });
    expect(res.status).toBe(201);
    expect(res.body.thread).toHaveLength(1);
    expect(res.body.thread[0].content).toBe("looking at it now");
    expect(res.body.thread[0].role).toBe("agent");
  });

  it("POST /annotations/:id/thread rejects a bad role", async () => {
    const session = await newSession("http://localhost:5173/j");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const res = await req(`/annotations/${created.body.id}/thread`, {
      method: "POST",
      body: JSON.stringify({ role: "dog", content: "woof" }),
    });
    expect(res.status).toBe(400);
  });

  it("DELETE /annotations/:id deletes it", async () => {
    const session = await newSession("http://localhost:5173/k");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const id = created.body.id as string;

    const res = await req(`/annotations/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);
    expect(res.body.annotationId).toBe(id);

    const after = await req(`/annotations/${id}`);
    expect(after.status).toBe(404);
  });

  it("GET /sessions/:id/events is a text/event-stream", async () => {
    const session = await newSession("http://localhost:5173/l");
    const controller = new AbortController();
    const res = await fetch(url(`/sessions/${session.id}/events`), {
      headers: { Origin: ORIGIN, Accept: "text/event-stream" },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    controller.abort();
  });
});

describe("POST /sessions/:id/action", () => {
  it("requires the bearer token", async () => {
    const session = await newSession("http://localhost:5173/m");
    const res = await req(`/sessions/${session.id}/action`, {
      method: "POST",
      body: JSON.stringify({ output: "markdown" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects a wrong token", async () => {
    const session = await newSession("http://localhost:5173/n");
    const res = await fetch(url(`/sessions/${session.id}/action`), {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        Authorization: "Bearer wrong-token",
      },
      body: JSON.stringify({ output: "markdown" }),
    });
    expect(res.status).toBe(401);
  });

  it("keeps upstream's response shape and creates jobs", async () => {
    const session = await newSession("http://localhost:5173/o");
    await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });

    const res = await req(`/sessions/${session.id}/action`, {
      method: "POST",
      body: JSON.stringify({ output: "markdown" }),
      token: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.annotationCount).toBe(1);

    expect(res.body.delivered).toHaveProperty("sseListeners");
    expect(res.body.delivered).toHaveProperty("webhooks");
    expect(res.body.delivered).toHaveProperty("total");
    expect(Array.isArray(res.body.jobs)).toBe(true);
    expect(res.body.jobs).toHaveLength(1);
  });

  it("skips annotations with intent=question", async () => {
    const session = await newSession("http://localhost:5173/p");
    await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify({ ...ANNOTATION, intent: "question" }),
    });
    const res = await req(`/sessions/${session.id}/action`, {
      method: "POST",
      body: JSON.stringify({ output: "markdown" }),
      token: true,
    });
    expect(res.body.annotationCount).toBe(0);
    expect(res.body.jobs).toHaveLength(0);
  });
});

describe("CORS and origin policy", () => {
  it("echoes a loopback origin", async () => {
    const res = await fetch(url("/health"), { headers: { Origin: ORIGIN } });
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("echoes 127.0.0.1, which is a different origin from localhost", async () => {
    const res = await fetch(url("/health"), {
      headers: { Origin: "http://127.0.0.1:3000" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:3000");
  });

  it("does not echo a non-loopback origin", async () => {
    const res = await fetch(url("/health"), {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("refuses a cross-origin request outright", async () => {
    const res = await fetch(url("/sessions"), {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(res.status).toBe(403);
  });

  it("never returns a wildcard allow-origin", async () => {
    const res = await fetch(url("/health"), { headers: { Origin: ORIGIN } });
    expect(res.headers.get("access-control-allow-origin")).not.toBe("*");
  });

  it("answers preflight for loopback origins", async () => {
    const res = await fetch(url("/sessions"), {
      method: "OPTIONS",
      headers: {
        Origin: ORIGIN,
        "Access-Control-Request-Method": "POST",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });
});

describe("Glass additions", () => {
  it("GET /transcribe/providers reports configuration state", async () => {
    const res = await req("/transcribe/providers");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.providers)).toBe(true);
    expect(typeof res.body.configured).toBe("boolean");
  });

  it("POST /annotations/:id/fix requires the token", async () => {
    const session = await newSession("http://localhost:5173/q");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const res = await req(`/annotations/${created.body.id}/fix`, { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("POST /annotations/:id/fix creates a job", async () => {
    const session = await newSession("http://localhost:5173/r");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const res = await req(`/annotations/${created.body.id}/fix`, {
      method: "POST",
      token: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.annotationId).toBe(created.body.id);
    expect(res.body.workspacePath).toBe(tmpDir);
  });

  it("POST /annotations/:id/fix refuses an empty comment", async () => {
    const session = await newSession("http://localhost:5173/s");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify({ ...ANNOTATION, comment: "   " }),
    });
    const res = await req(`/annotations/${created.body.id}/fix`, {
      method: "POST",
      token: true,
    });
    expect(res.status).toBe(400);
  });

  it("GET /jobs lists jobs", async () => {
    const res = await req("/jobs");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.jobs)).toBe(true);
  });

  it("GET /jobs/:id returns a job", async () => {
    const session = await newSession("http://localhost:5173/t");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const job = await req(`/annotations/${created.body.id}/fix`, {
      method: "POST",
      token: true,
    });
    const res = await req(`/jobs/${job.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(job.body.id);
  });

  it("POST /jobs/:id/cancel requires the token", async () => {
    const session = await newSession("http://localhost:5173/u");
    const created = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const job = await req(`/annotations/${created.body.id}/fix`, {
      method: "POST",
      token: true,
    });
    const res = await req(`/jobs/${job.body.id}/cancel`, { method: "POST" });
    expect(res.status).toBe(401);
  });
});

describe("POST /jobs/:id/revert", () => {

  beforeAll(() => {
    execFileSync("git", ["init", "-q", "-b", "main", tmpDir]);
    execFileSync("git", ["-C", tmpDir, "config", "user.email", "t@example.com"]);
    execFileSync("git", ["-C", tmpDir, "config", "user.name", "Test"]);
    writeFileSync(join(tmpDir, "revert-me.css"), ".a { color: red; }\n");
    execFileSync("git", ["-C", tmpDir, "add", "-A"]);
    execFileSync("git", ["-C", tmpDir, "commit", "-qm", "initial"]);
  });

  async function settledJob(id: string): Promise<void> {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const { body } = await req(`/jobs/${id}`);
      if (isTerminal(body?.phase)) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`job ${id} never reached a terminal phase`);
  }

  async function jobWithChanges(changed: string[]) {
    const session = await newSession("http://localhost:5173/revert");
    const annotation = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const job = await req(`/annotations/${annotation.body.id}/fix`, {
      method: "POST",
      token: true,
    });

    await settledJob(job.body.id);
    daemon.store.updateJob(job.body.id, { changed });
    return job.body.id;
  }

  it("undoes exactly the files the job changed", async () => {
    const file = join(tmpDir, "revert-me.css");
    writeFileSync(file, ".a { color: blue; }\n");

    const jobId = await jobWithChanges(["revert-me.css"]);
    const res = await req(`/jobs/${jobId}/revert`, { method: "POST", token: true });

    expect(res.status).toBe(200);
    expect(res.body.reverted).toEqual(["revert-me.css"]);
    expect(res.body.failed).toHaveLength(0);
    expect(readFileSync(file, "utf8")).toBe(".a { color: red; }\n");
  });

  it("refuses a job that changed nothing", async () => {
    const session = await newSession("http://localhost:5173/revert-empty");
    const annotation = await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });
    const job = await req(`/annotations/${annotation.body.id}/fix`, {
      method: "POST",
      token: true,
    });
    const res = await req(`/jobs/${job.body.id}/revert`, {
      method: "POST",
      token: true,
    });
    expect(res.status).toBe(400);
  });

  it("requires the token", async () => {
    const jobId = await jobWithChanges(["revert-me.css"]);
    const res = await req(`/jobs/${jobId}/revert`, { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("returns 404 for an unknown job", async () => {
    const res = await req("/jobs/does-not-exist/revert", {
      method: "POST",
      token: true,
    });
    expect(res.status).toBe(404);
  });
});

describe("SSE delivery", () => {
  it("streams annotation.added to a session subscriber", async () => {
    const session = await newSession("http://localhost:5173/sse");
    const controller = new AbortController();
    const res = await fetch(url(`/sessions/${session.id}/events`), {
      headers: { Origin: ORIGIN, Accept: "text/event-stream" },
      signal: controller.signal,
    });

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    await new Promise((r) => setTimeout(r, 50));
    await req(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify(ANNOTATION),
    });

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !buffer.includes("annotation.added")) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
    }
    controller.abort();

    expect(buffer).toContain("event: annotation.added");
    expect(buffer).toContain(ANNOTATION.comment);
  });
});
