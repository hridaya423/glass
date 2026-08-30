
import { execFile } from "node:child_process";
import { access, constants, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";

import type { Job, VerificationResult } from "../types.js";

const execFileAsync = promisify(execFile);

export type CheckPlan = {
  label: "typecheck" | "build";
  bin: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
};

export type CheckOutcome = {
  label: "typecheck" | "build";
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  output: string;
  implicated: string[];
};

export type VisionJudge = (input: {
  complaint: string;
  element?: string;
}) => Promise<{ passed: boolean; reason: string }>;

export type VerifyOptions = {
  typecheckTimeoutMs?: number;
  buildTimeoutMs?: number;
  vision?: VisionJudge;
  complaint?: (job: Job) => Promise<string> | string;
};

const DEFAULT_TYPECHECK_TIMEOUT_MS = 120_000;
const DEFAULT_BUILD_TIMEOUT_MS = 300_000;

type PackageJson = {
  scripts?: Record<string, string>;
};

function readJson(path: string): unknown | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}

export function detectPackageManager(workspace: string): string {
  const lockfiles: Array<[string, string]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["pnpm-workspace.yaml", "pnpm"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
    ["yarn.lock", "yarn"],
    ["package-lock.json", "npm"],
  ];
  for (const [file, pm] of lockfiles) {
    if (existsSync(join(workspace, file))) return pm;
  }
  return "npm";
}

function localBin(workspace: string, name: string): string | null {
  const candidates = [
    join(workspace, "node_modules", ".bin", name),
    join(workspace, "..", "node_modules", ".bin", name),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

export function detectTypecheck(workspace: string, timeoutMs: number): CheckPlan | null {
  const configs = ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"];
  if (!configs.some((c) => existsSync(join(workspace, c)))) return null;

  const bin =
    localBin(workspace, "tsc") ??
    (existsSync(join(workspace, "node_modules", "typescript"))
      ? join(workspace, "node_modules", "typescript", "bin", "tsc")
      : null);

  if (!bin) return null;

  return { label: "typecheck", bin, args: ["--noEmit"], cwd: workspace, timeoutMs };
}

export function detectBuild(workspace: string, timeoutMs: number): CheckPlan | null {
  const pkgPath = join(workspace, "package.json");
  if (!existsSync(pkgPath)) return null;

  const pkg = readJson(pkgPath) as PackageJson | null;
  if (!pkg?.scripts?.build) return null;

  const pm = detectPackageManager(workspace);
  const bin = localBin(workspace, pm);
  if (!bin) return null;

  return { label: "build", bin, args: ["run", "build"], cwd: workspace, timeoutMs };
}

export function implicate(output: string, changed: string[]): string[] {
  if (!output.trim()) return [];
  const hit = (needle: string): boolean => output.includes(needle);

  return changed.filter((file) => {
    if (hit(file)) return true;
    const base = basename(file);
    return (
      hit(`/${base}`) ||
      hit(`"${base}`) ||
      hit(`'${base}`) ||
      hit(`${base}(`) ||
      hit(`${base}:`)
    );
  });
}

async function binaryProblem(
  path: string
): Promise<"missing" | "not executable" | "not a file" | null> {
  let st;
  try {
    st = await stat(path);
  } catch {
    return "missing";
  }
  if (!st.isFile()) return "not a file";
  try {
    await access(path, constants.X_OK);
  } catch {
    return "not executable";
  }
  return null;
}

export async function runCheck(plan: CheckPlan, changed: string[]): Promise<CheckOutcome> {

  const problem = await binaryProblem(plan.bin);
  if (problem) {
    return {
      label: plan.label,
      ok: false,
      skipped: true,
      reason: `${plan.label} could not run: ${plan.bin} is ${problem}`,
      output: "",
      implicated: [],
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(plan.bin, plan.args, {
      cwd: plan.cwd,
      timeout: plan.timeoutMs,
      killSignal: "SIGKILL" as NodeJS.Signals,
      maxBuffer: 8 * 1024 * 1024,

      env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
    });
    return {
      label: plan.label,
      ok: true,
      output: `${stdout ?? ""}${stderr ?? ""}`.trim(),
      implicated: [],
    };
  } catch (err) {
    const e = err as Error & { code?: string; stdout?: string; stderr?: string; killed?: boolean };

    if (e.killed || e.code === "ETIMEDOUT") {
      return {
        label: plan.label,
        ok: false,
        skipped: true,
        reason: `${plan.label} timed out after ${Math.round(plan.timeoutMs / 1000)}s`,
        output: `${e.stdout ?? ""}${e.stderr ?? ""}`.trim(),
        implicated: [],
      };
    }
    if (e.code === "ENOENT") {
      return {
        label: plan.label,
        ok: false,
        skipped: true,
        reason: `${plan.label} could not run: ${plan.bin} is missing`,
        output: "",
        implicated: [],
      };
    }

    const output = `${e.stdout ?? ""}${e.stderr ?? ""}`.trim();
    return {
      label: plan.label,
      ok: false,
      output,
      implicated: implicate(output, changed),
    };
  }
}

function result(partial: Partial<VerificationResult> & Pick<VerificationResult, "kind" | "reason">): VerificationResult {

  return { ...partial, passed: partial.kind === "verified" };
}

export function createVerifier(options: VerifyOptions = {}) {
  const typecheckTimeoutMs = options.typecheckTimeoutMs ?? DEFAULT_TYPECHECK_TIMEOUT_MS;
  const buildTimeoutMs = options.buildTimeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS;

  return async function verify(job: Job, changed: string[]): Promise<VerificationResult> {
    const workspace = job.workspacePath;
    const plans = [
      detectTypecheck(workspace, typecheckTimeoutMs),
      detectBuild(workspace, buildTimeoutMs),
    ].filter((p): p is CheckPlan => p !== null);

    if (plans.length === 0) {
      return result({
        kind: "unchecked",
        reason: "No typecheck or build command found in this workspace.",
      });
    }

    const notes: string[] = [];
    const out: VerificationResult = { passed: false, kind: "unchecked", reason: "" };

    for (const plan of plans) {
      const check = await runCheck(plan, changed);

      if (plan.label === "typecheck") {
        out.typecheck = { passed: check.ok, output: check.output };
      } else {
        out.build = { passed: check.ok, output: check.output };
      }

      if (check.ok) {
        notes.push(`${plan.label} passed`);
        continue;
      }

      if (check.skipped) {
        notes.push(check.reason ?? `${plan.label} was skipped`);
        continue;
      }

      if (check.implicated.length > 0) {

        return result({
          ...out,
          kind: "failed",
          reason: `${plan.label} failed in files this change touched: ${check.implicated.join(", ")}`,
        });
      }

      notes.push(`${plan.label} fails, but not in any file this change touched (pre-existing)`);
    }

    if (options.vision) {
      try {
        const v = await options.vision({
          complaint: (options.complaint ? await options.complaint(job) : "") || job.summary || "",
        });
        out.vision = { passed: v.passed, reason: v.reason };
        if (!v.passed) {
          return result({ ...out, kind: "failed", reason: `Visual check: ${v.reason}` });
        }
        notes.push(`visual check passed (${v.reason})`);
      } catch (err) {
        notes.push(`visual check could not run: ${(err as Error).message}`);
      }
    } else {
      notes.push("no visual check configured");
    }

    const anyPassed = (out.typecheck?.passed || out.build?.passed || out.vision?.passed) ?? false;

    return result({
      ...out,
      kind: anyPassed ? "verified" : "unchecked",
      reason: anyPassed
        ? `Verified: ${notes.join("; ")}`
        : `Unverified: ${notes.join("; ")}`,
    });
  };
}
