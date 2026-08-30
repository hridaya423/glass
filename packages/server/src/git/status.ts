
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ExecResult = { stdout: string; stderr: string };

async function git(cwd: string, args: string[]): Promise<ExecResult> {
  const { stdout, stderr } = await execFileAsync("git", args, {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { stdout: stdout ?? "", stderr: stderr ?? "" };
}

export function unquoteGitPath(raw: string): string {
  if (!raw.startsWith('"')) return raw;
  try {
    return JSON.parse(raw) as string;
  } catch {
    return raw.slice(1, -1);
  }
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  try {
    const { stdout } = await git(cwd, ["rev-parse", "--is-inside-work-tree"]);
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}

export async function gitRoot(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await git(cwd, ["rev-parse", "--show-toplevel"]);
    const root = stdout.trim();
    return root || null;
  } catch {
    return null;
  }
}

export async function statusPorcelain(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await git(cwd, ["status", "--porcelain", "--untracked-files=all"]);
    return stdout
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean)
      .map((line) => unquoteGitPath(line.slice(3).trim()))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function changedBetween(before: string[], after: string[]): string[] {
  const seen = new Set(before);
  return after.filter((p) => !seen.has(p));
}

export async function hasUncommittedChanges(cwd: string): Promise<boolean> {
  return (await statusPorcelain(cwd)).length > 0;
}

export async function headSha(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await git(cwd, ["rev-parse", "HEAD"]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}
