import { afterEach, describe, it, expect, vi } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drainLines } from "./agy.js";
import { createAgyRunner } from "./agy.js";

const temporaryDirectories: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("drainLines", () => {
  it("emits a complete line and keeps nothing behind", () => {
    const seen: string[] = [];
    const rest = drainLines('{"a":1}\n', (l) => seen.push(l));
    expect(seen).toEqual(['{"a":1}']);
    expect(rest).toBe("");
  });

  it("emits several lines from one chunk", () => {
    const seen: string[] = [];
    const rest = drainLines('{"a":1}\n{"b":2}\n{"c":3}\n', (l) => seen.push(l));
    expect(seen).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
    expect(rest).toBe("");
  });

  it("holds back a partial line until the newline arrives", () => {
    const seen: string[] = [];
    let buf = drainLines('{"a":1}\n{"b":', (l) => seen.push(l));
    expect(seen).toEqual(['{"a":1}']);
    expect(buf).toBe('{"b":');

    buf = drainLines(buf + "2}\n", (l) => seen.push(l));
    expect(seen).toEqual(['{"a":1}', '{"b":2}']);
    expect(buf).toBe("");
  });

  it("reassembles an event split across three chunks", () => {
    const seen: string[] = [];
    let buf = "";
    for (const chunk of ['{"event":"res', 'ult","result":{"status":"SUC', 'CESS"}}\n']) {
      buf = drainLines(buf + chunk, (l) => seen.push(l));
    }
    expect(seen).toHaveLength(1);
    expect(JSON.parse(seen[0]!).result.status).toBe("SUCCESS");
  });

  it("skips blank lines rather than emitting empty strings", () => {
    const seen: string[] = [];
    drainLines('{"a":1}\n\n\n{"b":2}\n', (l) => seen.push(l));
    expect(seen).toEqual(['{"a":1}', '{"b":2}']);
  });

  it("trims whitespace around lines", () => {
    const seen: string[] = [];
    drainLines('  {"a":1}  \n', (l) => seen.push(l));
    expect(seen).toEqual(['{"a":1}']);
  });

  it("handles an empty buffer", () => {
    const seen: string[] = [];
    expect(drainLines("", (l) => seen.push(l))).toBe("");
    expect(seen).toEqual([]);
  });

  it("handles CRLF line endings", () => {
    const seen: string[] = [];
    const rest = drainLines('{"a":1}\r\n{"b":2}\r\n', (l) => seen.push(l));
    expect(seen).toEqual(['{"a":1}', '{"b":2}']);
    expect(rest).toBe("");
  });
});

describe("Cloud Run planning", () => {
  it("adds the returned plan to the local AGY prompt", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "glass-agy-cloud-"));
    const support = mkdtempSync(join(tmpdir(), "glass-agy-cloud-support-"));
    temporaryDirectories.push(workspace, support);
    execFileSync("git", ["init", "-q", "-b", "main", workspace]);
    execFileSync("git", ["-C", workspace, "config", "user.email", "glass@example.com"]);
    execFileSync("git", ["-C", workspace, "config", "user.name", "Glass"]);
    writeFileSync(join(workspace, "a.txt"), "before\n");
    execFileSync("git", ["-C", workspace, "add", "a.txt"]);
    execFileSync("git", ["-C", workspace, "commit", "-qm", "initial"]);

    const promptPath = join(support, "prompt.txt");
    const commandPath = join(support, "agy");
    writeFileSync(
      commandPath,
      `#!/usr/bin/env node
const prompt = process.argv.find((value) => value.startsWith("--print=")) ?? "";
require("node:fs").writeFileSync(${JSON.stringify(promptPath)}, prompt.slice(8));
require("node:fs").writeFileSync("a.txt", "after\\n");
process.stdout.write(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "fixed" } }) + "\\n");
`
    );
    chmodSync(commandPath, 0o755);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ plan: "Inspect a.txt before changing the layout.", model: "test-model" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const runner = createAgyRunner({
      command: commandPath,
      cloudPlanUrl: "https://planner.example.run.app",
    });
    const result = await runner.run({
      job: {
        id: "task-1",
        sessionId: "session-1",
        annotationId: "annotation-1",
        phase: "running",
        workspacePath: workspace,
        agent: "agy",
        createdAt: "now",
        updatedAt: "now",
      },
      annotation: {
        id: "annotation-1",
        x: 1,
        y: 2,
        comment: "The text is clipped",
        element: ".text",
        elementPath: "main > .text",
        timestamp: 1,
      },
      workspace,
      onPhase: () => undefined,
      onLog: () => undefined,
      signal: new AbortController().signal,
    });

    expect(result.changed).toEqual(["a.txt"]);
    expect(readFileSync(promptPath, "utf8")).toContain("Inspect a.txt before changing the layout.");
    const [, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(JSON.parse(String(init?.body)).complaint).toBe("The text is clipped");
  });
});
