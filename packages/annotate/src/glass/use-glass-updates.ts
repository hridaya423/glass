
import { useCallback, useEffect, useRef, useState } from "react";
import type { GlassClient } from "./api.js";
import type { GlassEvent } from "./types.js";

export const SETTLE_MS = 400;

export type UpdateMode = "hmr" | "reload" | "off";

export type UpdateState = {
  changedFiles: string[];
  applying: boolean;
  mode: UpdateMode;
};

export type UpdateOptions = {
  reload?: () => void;
  hasHmr?: boolean;
  settleMs?: number;
  autoApply?: boolean;
};

function detectHmr(): boolean {
  try {
    const meta = import.meta as ImportMeta & { hot?: unknown };
    return typeof meta.hot !== "undefined";
  } catch {
    return false;
  }
}

export function useGlassUpdates(
  client: GlassClient,
  options: UpdateOptions = {}
): UpdateState {
  const settleMs = options.settleMs ?? SETTLE_MS;
  const autoApply = options.autoApply !== false;

  const [changedFiles, setChangedFiles] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);
  const [mode] = useState<UpdateMode>(() => {
    if (!autoApply) return "off";
    const hmr = options.hasHmr ?? detectHmr();
    return hmr ? "hmr" : "reload";
  });

  const timer = useRef<number | null>(null);
  const reloadRef = useRef(options.reload);
  reloadRef.current = options.reload;

  const schedule = useCallback(
    (files: string[]) => {
      setChangedFiles(files);
      if (!autoApply) return;
      setApplying(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        if (mode === "reload") {
          const reload = reloadRef.current ?? (() => window.location.reload());
          reload();
          if (reloadRef.current) setApplying(false);
        } else {
          setApplying(false);
        }
      }, settleMs);
    },
    [autoApply, mode, settleMs]
  );

  useEffect(() => {
    const off = client.subscribe((event: GlassEvent) => {
      if (event.type === "job.changed" || event.type === "job.reverted") {
        schedule(event.files);
      }
    });
    return () => {
      off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [client, schedule]);

  return { changedFiles, applying, mode };
}
