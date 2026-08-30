
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWatcher } from "./watcher.js";

let dirs: string[] = [];

function workspace(): string {
  const d = mkdtempSync(join(tmpdir(), "glass-watch-"));
  dirs.push(d);
  return d;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(
  predicate: () => boolean,
  label: string,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error(`timed out after ${timeoutMs}ms waiting for: ${label}`);
}

const SETTLE_MS = 600;

afterEach(async () => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

describe("createWatcher", () => {
  beforeEach(() => {
    dirs = [];
  });

  it("reports changed files as workspace-relative paths", async () => {
    const d = workspace();
    writeFileSync(join(d, "a.css"), ".a {}");

    const seen: string[][] = [];
    const w = createWatcher({
      workspace: d,
      onChange: (e) => seen.push(e.paths),
      debounceMs: 50,
    });
    await w.start();
    expect(w.ready).toBe(true);

    writeFileSync(join(d, "b.css"), ".b {}");
    await waitFor(() => seen.length > 0, "the new file to be announced");

    expect(seen[0]).toContain("b.css");

    for (const p of seen[0]!) expect(p.startsWith("/")).toBe(false);

    await w.stop();
  });

  it("does not announce files that already existed when it started", async () => {
    const d = workspace();
    mkdirSync(join(d, "src"), { recursive: true });
    writeFileSync(join(d, "src/existing.css"), ".existing {}");
    writeFileSync(join(d, "existing.css"), ".e {}");

    const seen: string[][] = [];
    const w = createWatcher({
      workspace: d,
      onChange: (e) => seen.push(e.paths),
      debounceMs: 50,
    });
    await w.start();

    writeFileSync(join(d, "control.css"), ".c {}");
    await waitFor(
      () => seen.some((paths) => paths.includes("control.css")),
      "the control file to prove the watcher is live",
    );

    const announced = seen.flat();
    expect(announced).not.toContain("existing.css");
    expect(announced).not.toContain(join("src", "existing.css"));

    await w.stop();
  });

  it("batches a burst of writes into one announcement", async () => {
    const d = workspace();
    const seen: string[][] = [];
    const w = createWatcher({
      workspace: d,
      onChange: (e) => seen.push(e.paths),
      debounceMs: 120,
    });
    await w.start();

    writeFileSync(join(d, "one.css"), ".one {}");
    writeFileSync(join(d, "two.css"), ".two {}");
    writeFileSync(join(d, "three.css"), ".three {}");

    await waitFor(() => seen.length > 0, "the burst to be announced");

    await sleep(SETTLE_MS);

    expect(seen).toHaveLength(1);
    expect(seen[0]!.sort()).toEqual(["one.css", "three.css", "two.css"]);

    await w.stop();
  });

  it("ignores node_modules and .git", async () => {
    const d = workspace();
    mkdirSync(join(d, "node_modules/pkg"), { recursive: true });
    mkdirSync(join(d, ".git"), { recursive: true });

    const seen: string[][] = [];
    const w = createWatcher({
      workspace: d,
      onChange: (e) => seen.push(e.paths),
      debounceMs: 50,
    });
    await w.start();

    writeFileSync(join(d, ".git/HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(d, "node_modules/pkg/index.js"), "module.exports = 1;");
    writeFileSync(join(d, "control.css"), ".c {}");

    await waitFor(
      () => seen.some((paths) => paths.includes("control.css")),
      "the control file to prove the watcher is live",
    );
    await sleep(SETTLE_MS);

    const announced = seen.flat();
    expect(announced).toContain("control.css");
    for (const p of announced) {
      expect(p.startsWith(".git")).toBe(false);
      expect(p.startsWith("node_modules")).toBe(false);
    }

    await w.stop();
  });

  it("stops cleanly and reports nothing afterwards", async () => {
    const d = workspace();
    const seen: string[][] = [];
    const w = createWatcher({
      workspace: d,
      onChange: (e) => seen.push(e.paths),
      debounceMs: 50,
    });
    await w.start();
    await w.stop();
    expect(w.ready).toBe(false);

    writeFileSync(join(d, "after-stop.css"), ".a {}");
    await sleep(SETTLE_MS);

    expect(seen).toHaveLength(0);
  });
});
