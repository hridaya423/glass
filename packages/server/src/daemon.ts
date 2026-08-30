
import { createServer } from "node:http";
import { loadConfig, type AgentPermissionMode, type ServerConfig } from "./config.js";
import { openStore, type Store } from "./store.js";
import { SSEHub } from "./bridge/sse.js";
import { createGlassServer } from "./bridge/http.js";
import { JobExecutor } from "./jobs/executor.js";
import { createWatcher, type WorkspaceWatcher } from "./watch/watcher.js";
import { createVerifier } from "./verify/index.js";
import { transcribeAnnotation, availableProviders } from "./transcribe/index.js";
import { getRunner, registerRunner, type AgentRunner } from "./agents/runner.js";
import { createAgyRunner } from "./agents/agy.js";
import type { Annotation } from "./types.js";

let registeredAgy: AgentRunner | undefined;

export function registerBuiltinRunners(
  permissionMode: AgentPermissionMode = "skip",
  cloudPlanUrl?: string
): void {
  const existing = getRunner("agy");
  if (!existing || existing === registeredAgy) {
    registeredAgy = createAgyRunner({ permissionMode, cloudPlanUrl });
    registerRunner(registeredAgy);
  }
}

export type Daemon = {
  config: ServerConfig;
  store: Store;
  hub: SSEHub;
  executor: JobExecutor;
  watcher: WorkspaceWatcher;
  server: ReturnType<typeof createServer>;
  start: () => Promise<number>;
  close: () => Promise<void>;
  stop: () => void;
};

export type DaemonOptions = Partial<ServerConfig> & {
  dbPath?: string;
  quiet?: boolean;
  watch?: boolean;
  verify?: boolean;
};

async function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

export function createDaemon(options: DaemonOptions = {}): Daemon {
  const config = loadConfig(options);
  registerBuiltinRunners(config.agentPermissions, config.cloudPlanUrl);
  const store = openStore(options.dbPath ?? undefined);
  const hub = new SSEHub();

  const verify = createVerifier({
    complaint: (job) => store.getAnnotation(job.annotationId)?.comment ?? "",
  });

  const executor = new JobExecutor({
    store,
    hub,
    verify: options.verify === false ? undefined : verify,
  });

  const watcher = createWatcher({
    workspace: config.workspace,
    onChange: ({ paths }) => {
      const event = { type: "files.changed" as const, paths };
      const sequence = store.recordEvent(event);
      hub.publish(event, undefined, sequence);
    },
    onError: (error) => {
      process.stderr.write(`[glass] workspace watcher error: ${error.message}\n`);
    },
  });

  const server = createGlassServer({
    store,
    hub,
    config,
    launch: (job) => executor.enqueue(job),
    cancel: (jobId) => executor.cancel(jobId),
    transcribeProviders: () => availableProviders(),
    transcribe: async (audio, mime, annotation: Annotation) =>
      transcribeAnnotation(audio, mime, annotation, config.transcribe),
  });

  const start = () =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        const address = server.address();
        const port =
          typeof address === "object" && address ? address.port : config.port;
        hub.start();
        if (options.watch !== false) {
          void watcher.start().catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            process.stderr.write(`[glass] workspace watcher failed to start: ${message}\n`);
          });
        }
        if (!options.quiet) {
          const perms =
            config.agentPermissions === "skip"
              ? "agent runs with --dangerously-skip-permissions; git checkpoint + revert is the undo"
              : "agent prompts for permission; writes will be auto-denied headless";
          process.stderr.write(
            `\n  Glass daemon\n` +
              `  listening  http://127.0.0.1:${port}\n` +
              `  workspace  ${config.workspace}\n` +
              `  agent      ${config.agent}  (${perms})\n` +
              `  transcribe ${availableProviders().join(", ") || "none configured"}\n` +
              `  token      ${config.token}\n\n`
          );
        }
        resolve(port);
      });
    });

  const close = async () => {
    hub.stop();
    await watcher.stop();
    await closeServer(server);
    await executor.close();
    store.close();
  };

  const stop = () => {
    void close();
  };

  return { config, store, hub, executor, watcher, server, start, close, stop };
}
