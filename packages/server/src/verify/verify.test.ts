
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  chmodSync,
  existsSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createVerifier,
  detectBuild,
  detectPackageManager,
  detectTypecheck,
  implicate,
  runCheck,
  type CheckPlan,
} from "./index.js";
import type { Job } from "../types.js";

let dirs: string[] = [];

function workspace(): string {
  const d = mkdtempSync(join(tmpdir(), "glass-verify-"));
  dirs.push(d);
  return d;
}

function stub(dir: string, name: string, body: string): string {
  const binDir = join(dir, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  const path = join(binDir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function tsProject(dir: string): void {
  writeFileSync(join(dir, "tsconfig.json"), '{ "compilerOptions": {} }\n');
}

function job(workspacePath: string): Job {
  return {
    id: "job-1",
    sessionId: "session-1",
    annotationId: "ann-1",
    phase: "changed",
    workspacePath,
    agent: "agy",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    summary: "removed the clipping rule",
  };
}

afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

describe("detectPackageManager", () => {
  const cases: Array<[string, string]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["pnpm-workspace.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
    ["package-lock.json", "npm"],
  ];

  it.each(cases)("picks %s -> %s", (file, expected) => {
    const d = workspace();
    writeFileSync(join(d, file), "");
    expect(detectPackageManager(d)).toBe(expected);
  });

  it("falls back to npm when there is no lockfile", () => {
    expect(detectPackageManager(workspace())).toBe("npm");
  });
});

describe("detectTypecheck", () => {
  it("returns null without a tsconfig", () => {
    const d = workspace();
    stub(d, "tsc", "exit 0");
    expect(detectTypecheck(d, 1000)).toBeNull();
  });

  it("returns null when no compiler is installed", () => {
    const d = workspace();
    tsProject(d);

    expect(detectTypecheck(d, 1000)).toBeNull();
  });

  it("finds the local compiler when one is installed", () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "exit 0");
    const plan = detectTypecheck(d, 1000);
    expect(plan?.label).toBe("typecheck");
    expect(plan?.bin).toBe(join(d, "node_modules", ".bin", "tsc"));
    expect(plan?.args).toEqual(["--noEmit"]);
    expect(plan?.cwd).toBe(d);
  });
});

describe("detectBuild", () => {
  it("returns null without a build script", () => {
    const d = workspace();
    writeFileSync(join(d, "package.json"), '{ "name": "x" }');
    stub(d, "npm", "exit 0");
    expect(detectBuild(d, 1000)).toBeNull();
  });

  it("returns null when the package manager is not installed", () => {
    const d = workspace();
    writeFileSync(join(d, "package.json"), '{ "scripts": { "build": "tsc" } }');
    expect(detectBuild(d, 1000)).toBeNull();
  });

  it("uses the lockfile's package manager", () => {
    const d = workspace();
    writeFileSync(join(d, "package.json"), '{ "scripts": { "build": "tsc" } }');
    writeFileSync(join(d, "pnpm-lock.yaml"), "");
    stub(d, "pnpm", "exit 0");
    const plan = detectBuild(d, 1000);
    expect(plan?.label).toBe("build");
    expect(plan?.args).toEqual(["run", "build"]);
    expect(plan?.bin).toBe(join(d, "node_modules", ".bin", "pnpm"));
  });
});

describe("implicate", () => {
  it("matches a full relative path", () => {
    expect(implicate("src/Card.tsx(12,5): error TS2322: nope", ["src/Card.tsx"])).toEqual([
      "src/Card.tsx",
    ]);
  });

  it("matches a basename bounded by a path separator", () => {
    expect(implicate("error in ./src/Card.tsx: boom", ["src/Card.tsx"])).toEqual([
      "src/Card.tsx",
    ]);
  });

  it("does not match a bare basename with no path context", () => {

    expect(implicate("index.ts is fine", ["src/deep/index.ts"])).toEqual([]);
  });

  it("returns only the files actually named", () => {
    const out = "src/Card.tsx(1,1): error";
    expect(implicate(out, ["src/Card.tsx", "src/Other.tsx"])).toEqual(["src/Card.tsx"]);
  });

  it("returns nothing for empty output", () => {
    expect(implicate("   ", ["src/Card.tsx"])).toEqual([]);
  });
});

describe("runCheck", () => {
  it("reports ok on a clean exit", async () => {
    const d = workspace();
    const bin = stub(d, "tsc", "exit 0");
    const plan: CheckPlan = { label: "typecheck", bin, args: [], cwd: d, timeoutMs: 5000 };
    const out = await runCheck(plan, ["src/Card.tsx"]);
    expect(out.ok).toBe(true);
    expect(out.implicated).toEqual([]);
  });

  it("captures stdout and stderr together", async () => {
    const d = workspace();
    const bin = stub(d, "tsc", "echo out; echo err 1>&2; exit 1");
    const plan: CheckPlan = { label: "typecheck", bin, args: [], cwd: d, timeoutMs: 5000 };
    const out = await runCheck(plan, []);
    expect(out.ok).toBe(false);
    expect(out.output).toContain("out");
    expect(out.output).toContain("err");
  });

  it("treats a timeout as skipped, not failed", async () => {
    const d = workspace();
    const bin = stub(d, "tsc", "sleep 5");
    const plan: CheckPlan = { label: "typecheck", bin, args: [], cwd: d, timeoutMs: 300 };
    const out = await runCheck(plan, ["src/Card.tsx"]);
    expect(out.ok).toBe(false);
    expect(out.skipped).toBe(true);
    expect(out.reason).toMatch(/timed out/);

    expect(out.implicated).toEqual([]);
  });

  it("reports a dangling symlink as skipped, not as a failure", async () => {

    const d = workspace();
    const binDir = join(d, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    symlinkSync(join(d, "does", "not", "exist"), join(binDir, "tsc"));

    const plan: CheckPlan = {
      label: "typecheck",
      bin: join(binDir, "tsc"),
      args: [],
      cwd: d,
      timeoutMs: 5000,
    };
    const out = await runCheck(plan, ["src/Card.css"]);
    expect(out.skipped).toBe(true);

    expect(out.reason).toMatch(/is missing/);
    expect(out.implicated).toEqual([]);
  });

  it("reports a non-executable file as skipped", async () => {
    const d = workspace();
    const binDir = join(d, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    const bin = join(binDir, "tsc");
    writeFileSync(bin, "#!/bin/sh\nexit 0\n");
    const plan: CheckPlan = { label: "typecheck", bin, args: [], cwd: d, timeoutMs: 5000 };
    expect((await runCheck(plan, [])).skipped).toBe(true);
  });

  it("reports a missing binary as skipped", async () => {
    const d = workspace();
    const plan: CheckPlan = {
      label: "build",
      bin: join(d, "node_modules", ".bin", "definitely-not-here"),
      args: [],
      cwd: d,
      timeoutMs: 5000,
    };
    const out = await runCheck(plan, []);
    expect(out.skipped).toBe(true);
    expect(out.reason).toMatch(/missing/);
  });
});

describe("createVerifier", () => {
  it("verifies when typecheck passes", async () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "exit 0");
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("verified");
    expect(v.passed).toBe(true);
    expect(v.typecheck?.passed).toBe(true);
    expect(v.reason).toMatch(/typecheck passed/);
  });

  it("fails when the error names a file the change touched", async () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "echo 'src/Card.css(4,3): error TS2322: bad' ; exit 1");
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("failed");
    expect(v.passed).toBe(false);
    expect(v.reason).toMatch(/files this change touched/);
    expect(v.reason).toMatch(/src\/Card\.css/);
  });

  it("does not blame the change for a pre-existing failure", async () => {
    const d = workspace();
    tsProject(d);

    stub(d, "tsc", "echo 'src/Unrelated.tsx(9,1): error TS2322: old' ; exit 1");
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("unchecked");
    expect(v.passed).toBe(false);
    expect(v.reason).toMatch(/pre-existing/);
  });

  it("runs the build tier when there is no typecheck", async () => {
    const d = workspace();
    writeFileSync(join(d, "package.json"), '{ "scripts": { "build": "vite build" } }');
    stub(d, "npm", "exit 0");
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("verified");
    expect(v.build?.passed).toBe(true);
  });

  it("fails on a build error in a changed file", async () => {
    const d = workspace();
    writeFileSync(join(d, "package.json"), '{ "scripts": { "build": "vite build" } }');
    stub(d, "npm", "echo 'error during build: src/Card.css: unexpected token' ; exit 1");
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("failed");
    expect(v.build?.passed).toBe(false);
  });

  it("stops at the first tier that proves the change bad", async () => {
    const d = workspace();
    tsProject(d);
    writeFileSync(join(d, "package.json"), '{ "scripts": { "build": "vite build" } }');
    stub(d, "tsc", "echo 'src/Card.css(1,1): error TS2322: bad' ; exit 1");
    stub(d, "npm", "exit 0");
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("failed");

    expect(v.build).toBeUndefined();
  });

  it("is unchecked when the workspace has nothing to run", async () => {
    const d = workspace();
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("unchecked");
    expect(v.reason).toMatch(/No typecheck or build command/);
  });

  it("does not claim verification when the only check timed out", async () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "sleep 5");
    const v = await createVerifier({ typecheckTimeoutMs: 300 })(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("unchecked");
    expect(v.reason).toMatch(/timed out/);
  });

  it("says so when no visual check is configured", async () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "exit 0");
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("verified");
    expect(v.reason).toMatch(/no visual check configured/);
    expect(v.vision).toBeUndefined();
  });

  it("lets a failing visual judge fail the job", async () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "exit 0");
    const v = await createVerifier({
      vision: async () => ({ passed: false, reason: "tooltip still clipped" }),
    })(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("failed");
    expect(v.vision?.passed).toBe(false);
    expect(v.reason).toMatch(/still clipped/);
  });

  it("uses the user's complaint, not the agent's summary, for the visual judge", async () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "exit 0");
    let seen = "";
    await createVerifier({
      vision: async ({ complaint }) => {
        seen = complaint;
        return { passed: true, reason: "looks fixed" };
      },
      complaint: () => "the tooltip is cut off",
    })(job(d), ["src/Card.css"]);
    expect(seen).toBe("the tooltip is cut off");
  });

  it("does not fail the job when the visual judge throws", async () => {
    const d = workspace();
    tsProject(d);
    stub(d, "tsc", "exit 0");
    const v = await createVerifier({
      vision: async () => {
        throw new Error("vision key rejected");
      },
    })(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("verified");
    expect(v.reason).toMatch(/could not run/);
  });

  it("honours the workspace cwd", async () => {
    const d = workspace();
    tsProject(d);

    stub(d, "tsc", `test "$PWD" = "${realpathSync(d)}" && exit 0 || exit 1`);
    const v = await createVerifier()(job(d), ["src/Card.css"]);
    expect(v.kind).toBe("verified");
  });

  it("leaves the stub binaries in place for inspection on failure", () => {
    const d = workspace();
    stub(d, "tsc", "exit 0");
    expect(existsSync(join(d, "node_modules", ".bin", "tsc"))).toBe(true);
  });
});
