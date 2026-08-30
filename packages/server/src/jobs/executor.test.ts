
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JobExecutor } from "./executor.js";
import { openStore, type Store } from "../store.js";
import { SSEHub } from "../bridge/sse.js";
import { registerRunner, type AgentRunner, type AgentRunResult } from "../agents/runner.js";
import { isTerminal, type Job, type VerificationResult } from "../types.js";

let dirs: string[] = [];
let dbDirs: string[] = [];
let stores: Store[] = [];

function repo(): string {
  const d = mkdtempSync(join(tmpdir(), "glass-exec-repo-"));
  dirs.push(d);
  execFileSync("git", ["init", "-q", "-b", "main", d]);
  execFileSync("git", ["-C", d, "config", "user.email", "t@example.com"]);
  execFileSync("git", ["-C", d, "config", "user.name", "t"]);
  writeFileSync(join(d, "a.txt"), "hello\n");
  execFileSync("git", ["-C", d, "add", "-A"]);
  execFileSync("git", ["-C", d, "commit", "-qm", "initial"]);
  return d;
}

function plainDir(): string {
  const d = mkdtempSync(join(tmpdir(), "glass-exec-plain-"));
  dirs.push(d);
  return d;
}

function store(): Store {
  const d = mkdtempSync(join(tmpdir(), "glass-exec-db-"));
  dbDirs.push(d);
  const s = openStore(join(d, "store.db"));
  stores.push(s);
  return s;
}

function fakeAgent(id: string, result: AgentRunResult | (() => Promise<AgentRunResult>)): void {
  const runner: AgentRunner = {
    id,
    label: `Fake ${id}`,
    isAvailable: async () => true,
    run: async () => (typeof result === "function" ? await result() : result),
  };
  registerRunner(runner);
}

function makeJob(store_: Store, workspacePath: string, agent = "fake"): Job {
  const session = store_.createSession("http://localhost:5173/", undefined, workspacePath);
  const annotation = store_.addAnnotation(session.id, { comment: "the tooltip is clipped" })!;
  return store_.createJob({
    sessionId: session.id,
    annotationId: annotation.id,
    workspacePath,
    agent,
  });
}

async function settle(store_: Store, job: Job, timeoutMs = 5000): Promise<Job> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cur = store_.getJob(job.id);
    if (cur && isTerminal(cur.phase)) return cur;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`job never settled (stuck in ${store_.getJob(job.id)?.phase})`);
}

afterEach(() => {
  for (const s of stores) {
    try {
      s.close();
    } catch {
    }
  }
  stores = [];
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
  for (const d of dbDirs) rmSync(d, { recursive: true, force: true });
  dbDirs = [];
});

describe("JobExecutor", () => {
  beforeEach(() => {
    fakeAgent("fake", { changed: ["a.txt"], summary: "fixed it" });
  });

  it("runs a job to a terminal phase", async () => {
    const s = store();
    const job = makeJob(s, repo());
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);
    expect(isTerminal(done.phase)).toBe(true);
    expect(done.changed).toEqual(["a.txt"]);
    expect(done.summary).toBe("fixed it");
  });

  it("settles as changed-unverified when nothing can verify", async () => {

    const s = store();
    const job = makeJob(s, repo());
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("changed-unverified");
    expect(done.detail).toMatch(/No verification is configured/);
  });

  it("settles as verified when the verifier passes", async () => {
    const s = store();
    const job = makeJob(s, repo());
    new JobExecutor({
      store: s,
      hub: new SSEHub(),
      verify: async () => ({ passed: true, kind: "verified", reason: "typecheck passed" }),
    }).enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("verified");
    expect(done.verification?.kind).toBe("verified");
  });

  it("settles as verification-failed when the verifier proves it broken", async () => {
    const s = store();
    const job = makeJob(s, repo());
    new JobExecutor({
      store: s,
      hub: new SSEHub(),
      verify: async () => ({
        passed: false,
        kind: "failed",
        reason: "typecheck failed in a.txt",
      }),
    }).enqueue(job);
    const done = await settle(s, job);

    expect(done.phase).toBe("verification-failed");
    expect(done.phase).not.toBe("changed-unverified");

    expect(done.changed).toEqual(["a.txt"]);
  });

  it("does not fail the job when the verifier throws", async () => {

    const s = store();
    const job = makeJob(s, repo());
    new JobExecutor({
      store: s,
      hub: new SSEHub(),
      verify: async () => {
        throw new Error("verifier exploded");
      },
    }).enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("changed-unverified");
    expect(done.detail).toMatch(/could not run/i);
    expect(done.changed).toEqual(["a.txt"]);
  });

  it("passes the changed files to the verifier", async () => {
    const s = store();
    const job = makeJob(s, repo());
    let seen: string[] = [];
    new JobExecutor({
      store: s,
      hub: new SSEHub(),
      verify: async (_j, changed) => {
        seen = changed;
        return { passed: true, kind: "verified", reason: "ok" } as VerificationResult;
      },
    }).enqueue(job);
    await settle(s, job);
    expect(seen).toEqual(["a.txt"]);
  });

  it("fails the job when the agent reports no changes", async () => {

    fakeAgent("nochange", { changed: [], summary: "" });
    const s = store();
    const job = makeJob(s, repo(), "nochange");
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/no changes/i);
  });

  it("fails the job when the agent returns an error", async () => {
    fakeAgent("broker", { changed: [], summary: "", error: "permission denied" });
    const s = store();
    const job = makeJob(s, repo(), "broker");
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/permission denied/);
  });

  it("refuses to run in a directory that is not a git repo", async () => {

    const s = store();
    const job = makeJob(s, plainDir());
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/Not a git repository/);
  });

  it("checkpoints a dirty tree before the agent runs", async () => {
    const s = store();
    const dir = repo();

    writeFileSync(join(dir, "a.txt"), "user work in progress\n");
    const job = makeJob(s, dir);

    const phases: string[] = [];
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);

    expect(done.phase).not.toBe("failed");
    expect(done.treeWasClean).toBe(false);
    expect(done.checkpointStash).toBeTruthy();

    const list = execFileSync("git", ["-C", dir, "stash", "list"]).toString();
    expect(list).toContain("glass: checkpoint for job");

    const recorded = s
      .getEventsSince(job.sessionId, 0)
      .filter((e) => e.type === "job.phase")
      .map((e) => (e.payload as { phase: string }).phase);
    expect(recorded[0]).toBe("checkpoint");
    expect(recorded).toContain("running");
    phases.push(...recorded);
    expect(phases.indexOf("checkpoint")).toBeLessThan(phases.indexOf("running"));
  });

  it("records a clean tree as clean and stashes nothing", async () => {
    const s = store();
    const job = makeJob(s, repo());
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);
    expect(done.treeWasClean).toBe(true);
    expect(done.checkpointStash ?? "").toBe("");
  });

  it("cancels a job that was cancelled before it started", async () => {
    const s = store();
    const job = makeJob(s, repo());
    const ex = new JobExecutor({ store: s, hub: new SSEHub() });
    ex.cancel(job.id);
    ex.enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("cancelled");
  });

  it("does not enqueue a job that is already terminal", async () => {
    const s = store();
    const job = makeJob(s, repo());
    const ex = new JobExecutor({ store: s, hub: new SSEHub() });
    s.updateJob(job.id, { phase: "verified" });
    ex.enqueue(s.getJob(job.id)!);
    expect(ex.pending).toBe(0);
  });

  it("runs jobs one at a time", async () => {
    const s = store();
    const dir = repo();
    const order: string[] = [];

    fakeAgent("serial", async () => {
      order.push("start");
      await new Promise((r) => setTimeout(r, 60));
      order.push("end");
      return { changed: ["a.txt"], summary: "done" };
    });

    const a = makeJob(s, dir, "serial");
    const b = makeJob(s, dir, "serial");
    const ex = new JobExecutor({ store: s, hub: new SSEHub() });
    ex.enqueue(a);
    ex.enqueue(b);

    await settle(s, b);
    await settle(s, a);

    expect(order).toEqual(["start", "end", "start", "end"]);
  });

  it("fails the job when the annotation disappears mid-flight", async () => {
    const s = store();
    const job = makeJob(s, repo());
    s.deleteAnnotation(job.annotationId);
    new JobExecutor({ store: s, hub: new SSEHub() }).enqueue(job);
    const done = await settle(s, job);
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/no longer exists/);
  });
});
