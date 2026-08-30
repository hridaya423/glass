
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCheckpoint,
  revertChanges,
  restoreStash,
  glassStashes,
} from "./checkpoint.js";
import { statusPorcelain } from "./status.js";

let dirs: string[] = [];

function repo(): string {
  const d = mkdtempSync(join(tmpdir(), "glass-git-"));
  dirs.push(d);
  execFileSync("git", ["init", "-q", "-b", "main", d]);
  execFileSync("git", ["-C", d, "config", "user.email", "t@example.com"]);
  execFileSync("git", ["-C", d, "config", "user.name", "Test"]);
  return d;
}

function commitAll(d: string, message = "initial"): void {
  execFileSync("git", ["-C", d, "add", "-A"]);
  execFileSync("git", ["-C", d, "commit", "-qm", message, "--allow-empty"]);
}

function write(d: string, rel: string, contents: string): void {
  const p = join(d, rel);
  mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true });
  writeFileSync(p, contents);
}

afterEach(() => {
  dirs = [];
});

describe("createCheckpoint", () => {
  beforeEach(() => {
    dirs = [];
  });

  it("reports a clean tree and creates no stash when nothing is dirty", async () => {
    const d = repo();
    write(d, "a.txt", "hello\n");
    commitAll(d);

    const cp = await createCheckpoint(d, "job-1");
    expect(cp).not.toBeNull();
    expect(cp!.treeWasClean).toBe(true);
    expect(cp!.stashRef).toBeUndefined();
    expect(await glassStashes(d)).toHaveLength(0);
  });

  it("stashes uncommitted work so the agent starts from a clean tree", async () => {
    const d = repo();
    write(d, "a.txt", "committed\n");
    commitAll(d);

    write(d, "a.txt", "work in progress\n");
    write(d, "new.txt", "untracked\n");
    expect(await statusPorcelain(d)).not.toHaveLength(0);

    const cp = await createCheckpoint(d, "job-2");
    expect(cp!.treeWasClean).toBe(false);
    expect(cp!.dirtyPaths.length).toBeGreaterThan(0);
    expect(cp!.stashRef).toBeTruthy();

    expect(await statusPorcelain(d)).toHaveLength(0);
    expect(await glassStashes(d)).toHaveLength(1);
  });

  it("returns null outside a git repo, so callers refuse to run", async () => {
    const d = mkdtempSync(join(tmpdir(), "glass-notgit-"));
    dirs.push(d);
    const cp = await createCheckpoint(d, "job-3");
    expect(cp).toBeNull();
  });
});

describe("revertChanges", () => {
  beforeEach(() => {
    dirs = [];
  });

  it("restores a tracked file the agent modified", async () => {
    const d = repo();
    write(d, "src/a.css", ".a { color: red; }\n");
    commitAll(d);

    write(d, "src/a.css", ".a { color: blue; }\n");
    const outcome = await revertChanges(d, ["src/a.css"]);

    expect(outcome.reverted).toEqual(["src/a.css"]);
    expect(outcome.failed).toHaveLength(0);
    expect(readFileSync(join(d, "src/a.css"), "utf8")).toBe(".a { color: red; }\n");
  });

  it("deletes a file the agent created", async () => {
    const d = repo();
    write(d, "a.txt", "hi\n");
    commitAll(d);

    write(d, "brand-new.css", ".x {}\n");
    expect(existsSync(join(d, "brand-new.css"))).toBe(true);

    const outcome = await revertChanges(d, ["brand-new.css"]);
    expect(outcome.reverted).toEqual(["brand-new.css"]);
    expect(existsSync(join(d, "brand-new.css"))).toBe(false);
  });

  it("leaves untouched files alone, including uncommitted work", async () => {
    const d = repo();
    write(d, "agent-touches.css", ".a {}\n");
    write(d, "user-wip.css", ".b {}\n");
    commitAll(d);

    write(d, "agent-touches.css", ".a { changed: yes; }\n");
    write(d, "user-wip.css", ".b { my work in progress }\n");

    await revertChanges(d, ["agent-touches.css"]);

    expect(readFileSync(join(d, "agent-touches.css"), "utf8")).toBe(".a {}\n");
    expect(readFileSync(join(d, "user-wip.css"), "utf8")).toBe(
      ".b { my work in progress }\n"
    );
  });

  it("reports failures instead of throwing when a path cannot be reverted", async () => {
    const d = repo();
    write(d, "a.txt", "hi\n");
    commitAll(d);

    const outcome = await revertChanges(d, ["ghost/file.txt"]);
    expect(existsSync(join(d, "ghost/file.txt"))).toBe(false);
    expect(outcome.failed.length + outcome.reverted.length).toBe(1);
  });
});

describe("the full round trip", () => {
  beforeEach(() => {
    dirs = [];
  });

  it("restores the user's uncommitted work after reverting an agent edit", async () => {
    const d = repo();
    write(d, "src/card.css", ".card {}\n");
    write(d, "src/other.css", ".other {}\n");
    commitAll(d);

    write(d, "src/card.css", ".card { padding: 4px; }\n");
    write(d, "src/wip.css", ".wip { half written }\n");

    const cp = await createCheckpoint(d, "job-round-trip");
    expect(cp!.treeWasClean).toBe(false);

    write(d, "src/card.css", ".card { overflow: visible; }\n");
    write(d, "src/other.css", ".other { color: blue; }\n");
    write(d, "src/generated.css", ".generated {}\n");

    const changed = ["src/card.css", "src/other.css", "src/generated.css"];
    await revertChanges(d, changed);
    await restoreStash(d, cp!.stashRef!);

    expect(readFileSync(join(d, "src/card.css"), "utf8")).toBe(
      ".card { padding: 4px; }\n"
    );
    expect(readFileSync(join(d, "src/wip.css"), "utf8")).toBe(
      ".wip { half written }\n"
    );
    expect(readFileSync(join(d, "src/other.css"), "utf8")).toBe(".other {}\n");
    expect(existsSync(join(d, "src/generated.css"))).toBe(false);
  });
});
