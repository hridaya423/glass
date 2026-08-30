
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { createServer, type Server, type IncomingMessage } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AddressInfo } from "node:net";

import { handleTool, setHttpBaseUrl, setGlassToken, readGlassToken } from "./mcp.js";

async function withEnv<T>(
  vars: Record<string, string | undefined>,
  fn: () => T | Promise<T>,
): Promise<T> {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(vars)) {
    saved.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

type Recorded = {
  method: string;
  path: string;
  authorization?: string;
  body: unknown;
};

let server: Server;
let baseUrl = "";
let recorded: Recorded[] = [];

let responses = new Map<string, { status: number; body: unknown }>();

function reply(key: string, status: number, body: unknown) {
  responses.set(key, { status, body });
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const raw = await readBody(req);
    recorded.push({
      method: req.method ?? "",
      path: req.url ?? "",
      authorization: req.headers.authorization,
      body: raw ? JSON.parse(raw) : null,
    });

    const key = `${req.method} ${req.url}`;
    const hit = responses.get(key);
    if (!hit) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    res.writeHead(hit.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(hit.body));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setHttpBaseUrl(baseUrl);
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  recorded = [];
  responses = new Map();
  setGlassToken("test-token-abc");
});

afterEach(() => {
  setGlassToken(undefined);
});

function asJson(result: { content: Array<{ text: string }> }): any {
  return JSON.parse(result.content[0]!.text);
}

const QUEUED_JOB = {
  id: "job-1",
  sessionId: "sess-1",
  annotationId: "ann-1",
  phase: "queued",
  detail: "Queued",
  workspacePath: "/tmp/repo",
  agent: "agy",
  createdAt: "2026-08-29T00:00:00.000Z",
  updatedAt: "2026-08-29T00:00:00.000Z",
};

describe("readGlassToken", () => {
  it("prefers an explicit override", () => {
    setGlassToken("override");
    expect(readGlassToken()).toBe("override");
  });

  it("falls back to the GLASS_TOKEN environment variable", async () => {
    setGlassToken(undefined);
    await withEnv({ GLASS_TOKEN: "from-env" }, () => {
      expect(readGlassToken()).toBe("from-env");
    });
  });

  it("reads ~/.glass/token when no override or env var is set", async () => {
    setGlassToken(undefined);
    const fakeHome = mkdtempSync(join(tmpdir(), "glass-home-"));
    mkdirSync(join(fakeHome, ".glass"), { recursive: true });
    writeFileSync(join(fakeHome, ".glass", "token"), "from-file\n");

    await withEnv({ GLASS_TOKEN: undefined, HOME: fakeHome }, () => {
      expect(readGlassToken()).toBe("from-file");
    });

    rmSync(fakeHome, { recursive: true, force: true });
  });

  it("returns undefined rather than throwing when there is no token anywhere", async () => {
    setGlassToken(undefined);
    await withEnv(
      { GLASS_TOKEN: undefined, HOME: join(tmpdir(), "glass-no-such-home-xyz") },
      () => {
        expect(readGlassToken()).toBeUndefined();
      },
    );
  });
});

describe("glass_run_job", () => {
  it("posts to the daemon's fix route with the bearer token", async () => {
    reply("POST /annotations/ann-1/fix", 201, QUEUED_JOB);

    await handleTool("glass_run_job", { annotationId: "ann-1" });

    const call = recorded.find((r) => r.path === "/annotations/ann-1/fix");
    expect(call).toBeDefined();
    expect(call!.method).toBe("POST");
    expect(call!.authorization).toBe("Bearer test-token-abc");
  });

  it("does not claim the fix is done when the job has only just started", async () => {
    reply("POST /annotations/ann-1/fix", 201, QUEUED_JOB);

    const result = await handleTool("glass_run_job", { annotationId: "ann-1" });
    expect(result.isError).toBeFalsy();

    const payload = asJson(result);
    expect(payload.jobId).toBe("job-1");
    expect(payload.phase).toBe("queued");
    expect(payload.done).toBe(false);
  });

  it("forwards only the options the caller supplied", async () => {
    reply("POST /annotations/ann-1/fix", 201, QUEUED_JOB);

    await handleTool("glass_run_job", { annotationId: "ann-1" });
    expect(recorded[0]!.body).toEqual({});

    await handleTool("glass_run_job", {
      annotationId: "ann-1",
      workspacePath: "/tmp/other",
      agent: "claude",
    });
    expect(recorded[1]!.body).toEqual({
      workspacePath: "/tmp/other",
      agent: "claude",
    });
  });

  it("reports a daemon failure as a tool error rather than throwing", async () => {
    reply("POST /annotations/ann-1/fix", 401, { error: "unauthorized" });

    const result = await handleTool("glass_run_job", { annotationId: "ann-1" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("Could not start a job");
  });

  it("omits the header entirely when no token is available", async () => {
    setGlassToken(undefined);
    reply("POST /annotations/ann-1/fix", 201, QUEUED_JOB);
    await withEnv(
      { GLASS_TOKEN: undefined, HOME: join(tmpdir(), "glass-no-such-home-xyz") },
      async () => {
        await handleTool("glass_run_job", { annotationId: "ann-1" });
      },
    );
    const call = recorded.find((r) => r.path === "/annotations/ann-1/fix");
    expect(call!.authorization).toBeUndefined();
  });
});

describe("glass_job_status", () => {
  it("reports an in-progress job as not done", async () => {
    reply("GET /jobs/job-1", 200, { ...QUEUED_JOB, phase: "editing", detail: "Rewriting styles.css" });

    const payload = asJson(await handleTool("glass_job_status", { jobId: "job-1" }));
    expect(payload.phase).toBe("editing");
    expect(payload.done).toBe(false);
    expect(payload.outcome).toBe("in-progress");
    expect(payload.detail).toBe("Rewriting styles.css");
  });

  it("marks each terminal phase done, with its own outcome", async () => {
    const cases: Array<[string, string]> = [
      ["verified", "verified"],
      ["verification-failed", "verification-failed"],
      ["changed-unverified", "changed-unverified"],
      ["failed", "failed"],
      ["cancelled", "cancelled"],
    ];
    for (const [phase, outcome] of cases) {
      reply("GET /jobs/job-1", 200, { ...QUEUED_JOB, phase });
      const payload = asJson(await handleTool("glass_job_status", { jobId: "job-1" }));
      expect(payload.done).toBe(true);
      expect(payload.outcome).toBe(outcome);
    }
  });

  it("surfaces the verification reason, which is where 'why' lives", async () => {
    reply("GET /jobs/job-1", 200, {
      ...QUEUED_JOB,
      phase: "changed-unverified",
      verification: { passed: false, kind: "unchecked", reason: "no typecheck configured" },
    });

    const payload = asJson(await handleTool("glass_job_status", { jobId: "job-1" }));
    expect(payload.verdict).toBe("no typecheck configured");
  });

  it("defaults changed to an empty list rather than undefined", async () => {
    reply("GET /jobs/job-1", 200, QUEUED_JOB);
    const payload = asJson(await handleTool("glass_job_status", { jobId: "job-1" }));
    expect(payload.changed).toEqual([]);
  });

  it("says the job was not found instead of leaking an HTTP code", async () => {
    const result = await handleTool("glass_job_status", { jobId: "nope" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe("Job not found: nope");
  });

  it("does not send a token — status is an unauthenticated route", async () => {
    reply("GET /jobs/job-1", 200, QUEUED_JOB);
    await handleTool("glass_job_status", { jobId: "job-1" });
    expect(recorded[0]!.authorization).toBeUndefined();
  });
});

describe("glass_revert_job", () => {
  it("posts to the revert route with the bearer token", async () => {
    reply("POST /jobs/job-1/revert", 200, {
      job: { ...QUEUED_JOB, phase: "cancelled" },
      reverted: ["src/Card.css"],
      failed: [],
    });

    await handleTool("glass_revert_job", { jobId: "job-1" });
    const call = recorded.find((r) => r.path === "/jobs/job-1/revert");
    expect(call!.authorization).toBe("Bearer test-token-abc");
  });

  it("reports a clean revert as complete", async () => {
    reply("POST /jobs/job-1/revert", 200, {
      job: { ...QUEUED_JOB, phase: "cancelled" },
      reverted: ["src/Card.css", "src/Card.tsx"],
      failed: [],
    });

    const payload = asJson(await handleTool("glass_revert_job", { jobId: "job-1" }));
    expect(payload.reverted).toEqual(["src/Card.css", "src/Card.tsx"]);
    expect(payload.complete).toBe(true);
    expect(payload.failed).toEqual([]);
  });

  it("never lets a partial revert look like a clean one", async () => {
    reply("POST /jobs/job-1/revert", 200, {
      job: { ...QUEUED_JOB, phase: "cancelled" },
      reverted: ["src/Card.css"],
      failed: ["src/Locked.css"],
    });

    const payload = asJson(await handleTool("glass_revert_job", { jobId: "job-1" }));
    expect(payload.complete).toBe(false);
    expect(payload.failed).toEqual(["src/Locked.css"]);
  });

  it("passes the stash warning through when the user's own work could not be restored", async () => {
    reply("POST /jobs/job-1/revert", 200, {
      job: { ...QUEUED_JOB, phase: "cancelled" },
      reverted: ["src/Card.css"],
      failed: [],
      stashError: "Your earlier changes are still stashed as stash@{0}: conflict",
    });

    const payload = asJson(await handleTool("glass_revert_job", { jobId: "job-1" }));
    expect(payload.stashError).toContain("still stashed");
  });

  it("explains a 400 as 'nothing to revert'", async () => {
    reply("POST /jobs/job-1/revert", 400, {
      error: "This job changed no files, so there is nothing to revert.",
    });

    const result = await handleTool("glass_revert_job", { jobId: "job-1" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("changed no files");
  });

  it("says the job was not found", async () => {
    const result = await handleTool("glass_revert_job", { jobId: "nope" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe("Job not found: nope");
  });
});

describe("dispatch", () => {
  it("rejects an unknown tool name", async () => {
    const result = await handleTool("glass_do_everything", {});
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe("Unknown tool: glass_do_everything");
  });
});
