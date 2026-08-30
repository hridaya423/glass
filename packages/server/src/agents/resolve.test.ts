
import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveBinary, describeSearch } from "./resolve.js";

function fakeBin(name = "agy"): string {
  const dir = mkdtempSync(join(tmpdir(), "glass-resolve-"));
  const p = join(dir, name);
  writeFileSync(p, "#!/bin/sh\nexit 0\n");
  chmodSync(p, 0o755);
  return p;
}

const ORIGINAL_PATH = process.env.PATH;
const ORIGINAL_HOME = process.env.HOME;

afterEach(() => {
  process.env.PATH = ORIGINAL_PATH;
  process.env.HOME = ORIGINAL_HOME;
  vi.restoreAllMocks();
});

describe("resolveBinary", () => {
  it("finds a binary on PATH", async () => {
    const bin = fakeBin();
    process.env.PATH = bin.slice(0, bin.lastIndexOf("/"));
    const r = await resolveBinary("agy");
    expect(r.path).toBe(bin);
  });

  it("finds a binary in ~/.local/bin when PATH does not have it", async () => {
    const home = mkdtempSync(join(tmpdir(), "glass-home-"));
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    const bin = join(home, ".local/bin/agy");
    writeFileSync(bin, "#!/bin/sh\nexit 0\n");
    chmodSync(bin, 0o755);

    process.env.HOME = home;
    process.env.PATH = "/nonexistent-bin";

    const r = await resolveBinary("agy");
    expect(r.path).toBe(bin);
  });

  it("returns null with a search list when nothing is found", async () => {
    process.env.PATH = "/nonexistent-bin";
    process.env.HOME = "/nonexistent-home";
    const r = await resolveBinary("definitely-not-a-real-binary-xyz");
    expect(r.path).toBeNull();
    expect(r.searched.length).toBeGreaterThan(0);
  });

  it("treats a command containing a slash as a literal path", async () => {
    const bin = fakeBin();
    const r = await resolveBinary(bin);
    expect(r.path).toBe(bin);
    expect(r.searched).toEqual([bin]);
  });

  it("does not return a directory that happens to be executable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "glass-dir-"));
    chmodSync(dir, 0o755);
    const r = await resolveBinary(dir);
    expect(r.path).toBeNull();
  });

  it("does not return a non-executable file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "glass-noexec-"));
    const name = "glass-noexec-probe";
    const p = join(dir, name);
    writeFileSync(p, "#!/bin/sh\n");
    chmodSync(p, 0o644);
    process.env.PATH = dir;
    process.env.HOME = "/nonexistent-home";
    const r = await resolveBinary(name);
    expect(r.path).toBeNull();
  });

  it("prefers PATH over the home fallback directories", async () => {
    const onPath = fakeBin();
    const home = mkdtempSync(join(tmpdir(), "glass-home2-"));
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    writeFileSync(join(home, ".local/bin/agy"), "#!/bin/sh\n", { mode: 0o755 });
    chmodSync(join(home, ".local/bin/agy"), 0o755);

    process.env.PATH = onPath.slice(0, onPath.lastIndexOf("/"));
    process.env.HOME = home;

    const r = await resolveBinary("agy");
    expect(r.path).toBe(onPath);
  });
});

describe("describeSearch", () => {
  it("names the binary and where we looked", () => {
    const msg = describeSearch("agy", ["/a/bin/agy", "/b/bin/agy"]);
    expect(msg).toContain("agy");
    expect(msg).toContain("/a/bin");
    expect(msg).toContain("/b/bin");
  });

  it("truncates a long search list instead of dumping it", () => {
    const many = Array.from({ length: 20 }, (_, i) => `/dir${i}/bin/agy`);
    const msg = describeSearch("agy", many);
    expect(msg).toContain("more");
  });
});
