
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME_BIN_DIRS = [
  ".local/bin",
  ".gemini/antigravity-cli/bin",
  ".claude/local/bin",
  ".codex/bin",
  ".cursor/bin",
  ".cargo/bin",
  ".bun/bin",
  ".deno/bin",
  ".yarn/bin",
  ".volta/bin",
];

const SYSTEM_BIN_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];

async function isExecutableFile(p: string): Promise<boolean> {
  try {
    const s = await stat(p);
    if (!s.isFile()) return false;
    await access(p, 1 );
    return true;
  } catch {
    return false;
  }
}

export type ResolveResult = {
  path: string | null;
  searched: string[];
};

export async function resolveBinary(command: string): Promise<ResolveResult> {
  const searched: string[] = [];

  if (command.includes("/")) {
    return (await isExecutableFile(command))
      ? { path: command, searched: [command] }
      : { path: null, searched: [command] };
  }

  const candidates: string[] = [];
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (dir) candidates.push(join(dir, command));
  }
  const home = homedir();
  for (const d of HOME_BIN_DIRS) candidates.push(join(home, d, command));
  for (const d of SYSTEM_BIN_DIRS) candidates.push(join(d, command));

  for (const p of candidates) {
    searched.push(p);
    if (await isExecutableFile(p)) return { path: p, searched };
  }
  return { path: null, searched };
}

export function describeSearch(command: string, searched: string[]): string {
  const dirs = [...new Set(searched.map((p) => p.slice(0, p.lastIndexOf("/"))))];
  const shown = dirs.slice(0, 8).join(", ");
  const more = dirs.length > 8 ? ` and ${dirs.length - 8} more` : "";
  return `Could not find "${command}" on PATH or in its usual install locations (${shown}${more}).`;
}
