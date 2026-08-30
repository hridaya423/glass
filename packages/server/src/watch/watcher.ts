
import { watch, type FSWatcher } from "chokidar";
import { statSync } from "node:fs";
import { join, relative } from "node:path";

const IGNORED_DIRS = [
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  ".svelte-kit",
  "dist",
  "build",
  ".turbo",
  ".cache",
  "coverage",
  ".glass",
];

const IGNORED_SUFFIXES = [".log", ".DS_Store"];

function isIgnored(path: string): boolean {
  const parts = path.split("/");
  if (parts.some((p) => IGNORED_DIRS.includes(p))) return true;
  return IGNORED_SUFFIXES.some((s) => path.endsWith(s));
}

const DEBOUNCE_MS = 120;
const READY_SETTLE_MS = 50;

export type WatchEvent = {
  paths: string[];
};

export type WatcherOptions = {
  workspace: string;
  onChange: (event: WatchEvent) => void;
  onError?: (error: Error) => void;
  debounceMs?: number;
};

export interface WorkspaceWatcher {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  ready: boolean;
}

export function createWatcher(options: WatcherOptions): WorkspaceWatcher {
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
  let watcher: FSWatcher | null = null;
  let timer: NodeJS.Timeout | null = null;
  let pending = new Set<string>();
  let isReady = false;
  let initialFiles = new Map<string, { mtimeMs: number; size: number }>();

  const flush = () => {
    timer = null;
    if (pending.size === 0) return;
    const paths = [...pending].sort();
    pending = new Set();
    options.onChange({ paths });
  };

  const record = (abs: string, kind: "add" | "change" | "unlink") => {
    if (!isReady) return;
    const initial = initialFiles.get(abs);
    if (kind === "add" && initial) return;
    if (kind === "change" && initial) {
      try {
        const current = statSync(abs);
        if (current.mtimeMs === initial.mtimeMs && current.size === initial.size) return;
      } catch {}
    }
    const rel = relative(options.workspace, abs);
    if (!rel || rel.startsWith("..")) return;
    pending.add(rel);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  };

  return {
    get ready() {
      return isReady;
    },

    async start() {
      if (watcher) return;
      initialFiles = new Map();
      watcher = watch(options.workspace, {
        ignored: isIgnored,
        ignoreInitial: true,
        depth: 12,
      });

      watcher.on("add", (path) => record(path, "add"));
      watcher.on("change", (path) => record(path, "change"));
      watcher.on("unlink", (path) => record(path, "unlink"));
      const current = watcher;
      let startupSettled = false;
      const ready = new Promise<void>((resolve, reject) => {
        current.on("error", (error) => {
          const failure = error instanceof Error ? error : new Error(String(error));
          options.onError?.(failure);
          if (!startupSettled) {
            startupSettled = true;
            reject(failure);
          }
        });
        current.on("ready", () => {
          if (startupSettled) return;
          for (const [directory, names] of Object.entries(current.getWatched())) {
            for (const name of names) {
              const path = join(directory, name);
              try {
                const stats = statSync(path);
                if (stats.isFile()) {
                  initialFiles.set(path, { mtimeMs: stats.mtimeMs, size: stats.size });
                }
              } catch {}
            }
          }
          startupSettled = true;
          isReady = true;
          resolve();
        });
      });
      try {
        await ready;
        await new Promise<void>((resolve) => setTimeout(resolve, READY_SETTLE_MS));
      } catch (error) {
        await current.close();
        if (watcher === current) watcher = null;
        throw error;
      }
    },

    async stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = new Set();
      initialFiles = new Map();
      isReady = false;
      if (watcher) {
        await watcher.close();
        watcher = null;
      }
    },
  };
}
