
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { headSha, statusPorcelain } from "./status.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
  });
  return (stdout ?? "").trim();
}

export type Checkpoint = {
  head: string;
  treeWasClean: boolean;
  stashRef?: string;
  dirtyPaths: string[];
};

export type RevertOutcome = {
  reverted: string[];
  failed: { path: string; reason: string }[];
};

export type RevertOptions = {
  expectedHead?: string;
  expectedHashes?: Record<string, string | null>;
};

function safeRelativePath(cwd: string, value: string): string {
  const root = resolve(cwd);
  const absolute = resolve(root, value);
  const rel = relative(root, absolute);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Unsafe workspace path: ${value}`);
  }
  return rel;
}

async function hashFile(cwd: string, value: string): Promise<string | null> {
  const rel = safeRelativePath(cwd, value);
  const abs = join(resolve(cwd), rel);
  if (!existsSync(abs) || statSync(abs).isDirectory()) return null;
  return git(cwd, ["hash-object", "--", rel]);
}

export async function hashFiles(
  cwd: string,
  paths: string[],
): Promise<Record<string, string | null>> {
  const hashes: Record<string, string | null> = {};
  for (const path of new Set(paths)) {
    const rel = safeRelativePath(cwd, path);
    hashes[rel] = await hashFile(cwd, rel);
  }
  return hashes;
}

export async function createCheckpoint(cwd: string, jobId: string): Promise<Checkpoint | null> {
  const head = await headSha(cwd);
  if (!head) return null;

  const dirtyPaths = await statusPorcelain(cwd);
  if (dirtyPaths.length === 0) {
    return { head, treeWasClean: true, dirtyPaths: [] };
  }

  const message = `glass: checkpoint for job ${jobId}`;
  await git(cwd, ["stash", "push", "--include-untracked", "--message", message]);

  const stashRef = await git(cwd, ["stash", "list", "--format=%gd %s"]).then((out) => {
    const line = out.split("\n").find((l) => l.includes(message));
    return line?.split(" ")[0];
  });

  return { head, treeWasClean: false, stashRef, dirtyPaths };
}

export async function revertChanges(
  cwd: string,
  changed: string[],
  options: RevertOptions = {},
): Promise<RevertOutcome> {
  const reverted: string[] = [];
  const failed: { path: string; reason: string }[] = [];

  if (options.expectedHead && (await headSha(cwd)) !== options.expectedHead) {
    return {
      reverted,
      failed: [...new Set(changed)].map((path) => ({
        path,
        reason: "The repository HEAD changed after this job; refusing to revert it.",
      })),
    };
  }

  for (const path of new Set(changed)) {
    try {
      const rel = safeRelativePath(cwd, path);
      const abs = join(resolve(cwd), rel);
      if (options.expectedHashes && Object.hasOwn(options.expectedHashes, rel)) {
        const currentHash = await hashFile(cwd, rel);
        if (currentHash !== options.expectedHashes[rel]) {
          throw new Error("The file changed after the agent finished; refusing to overwrite it.");
        }
      }

      let tracked = true;
      try {
        await git(cwd, ["cat-file", "-e", `HEAD:${rel}`]);
      } catch {
        tracked = false;
      }

      if (tracked) {
        await git(cwd, ["restore", "--source=HEAD", "--staged", "--worktree", "--", rel]);
      } else if (existsSync(abs)) {
        if (statSync(abs).isDirectory()) rmSync(abs, { recursive: true, force: true });
        else rmSync(abs, { force: true });
      }
      reverted.push(rel);
    } catch (err) {
      failed.push({ path, reason: (err as Error).message });
    }
  }

  return { reverted, failed };
}

export async function restoreStash(cwd: string, stashRef: string): Promise<void> {
  await git(cwd, ["stash", "pop", stashRef]);
}

export async function glassStashes(cwd: string): Promise<string[]> {

  const out = await git(cwd, ["stash", "list", "--format=%gd %s"]);
  return out.split("\n").filter((l) => l.includes("glass: checkpoint for job"));
}
