
import { spawn } from "node:child_process";
import type { AgentRunContext, AgentRunResult, AgentRunner } from "./runner.js";
import { buildFixPrompt } from "./prompt.js";
import { resolveBinary, describeSearch } from "./resolve.js";
import { statusPorcelain, changedBetween, isGitRepo } from "../git/status.js";
import { requestCloudPlan } from "../cloud/plan.js";

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const CLOUD_PLAN_TIMEOUT_MS = 30 * 1000;

export type AgyPermissionMode = "skip" | "accept-edits";

export type AgyRunnerOptions = {
  command?: string;
  timeoutMs?: number;
  model?: string;
  effort?: "low" | "medium" | "high";
  permissionMode?: AgyPermissionMode;
  cloudPlanUrl?: string;
};

type AgyStep = {
  step_index?: number;
  state?: string;
  step_type?: string;
  tool_name?: string;
  tool_info?: {
    name?: string;
    parameters?: Record<string, unknown>;
    output?: string;
    error?: { type?: string; message?: string };
  };
  duration_seconds?: number;
};

type AgyResult = {
  status?: string;
  response?: string;
  error?: string;
  duration_seconds?: number;
  num_turns?: number;
};

export function drainLines(buffer: string, onLine: (line: string) => void): string {
  let start = 0;
  for (;;) {
    const nl = buffer.indexOf("\n", start);
    if (nl === -1) break;
    const line = buffer.slice(start, nl).trim();
    start = nl + 1;
    if (line) onLine(line);
  }
  return buffer.slice(start);
}

const READ_TOOLS = new Set([
  "view_file", "list_dir", "find_by_name", "grep_search", "read_url_content", "search_web",
]);

const WRITE_TOOLS = new Set([
  "replace_file_content", "multi_replace_file_content", "write_to_file", "sed_file",
]);

function rel(path: string, workspace: string): string {
  return path.startsWith(workspace + "/") ? path.slice(workspace.length + 1) : path;
}

export function createAgyRunner(options: AgyRunnerOptions = {}): AgentRunner {
  const command = options.command ?? "agy";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const permissionMode = options.permissionMode ?? "skip";

  return {
    id: "agy",
    label: "AGY (Antigravity)",

    async isAvailable() {
      return (await resolveBinary(command)).path !== null;
    },

    async run(ctx: AgentRunContext): Promise<AgentRunResult> {
      const { annotation, workspace, onPhase, onLog, signal } = ctx;

      if (!(await isGitRepo(workspace))) {
        return {
          changed: [],
          summary: "",
          error: `Not a git repository: ${workspace}. Glass will not let an agent edit it.`,
        };
      }

      const found = await resolveBinary(command);
      if (!found.path) {
        return {
          changed: [],
          summary: "",
          error: describeSearch(command, found.searched),
        };
      }
      const bin = found.path;

      const before = await statusPorcelain(workspace);
      let prompt = buildFixPrompt(annotation);

      if (options.cloudPlanUrl) {
        onPhase("planning", "Asking Cloud Run for a plan");
        const cloudAbort = new AbortController();
        const abortCloud = () => cloudAbort.abort();
        const cloudTimer = setTimeout(abortCloud, CLOUD_PLAN_TIMEOUT_MS);
        signal.addEventListener("abort", abortCloud, { once: true });
        try {
          const cloudPlan = await requestCloudPlan(
            options.cloudPlanUrl,
            annotation,
            cloudAbort.signal
          );
          if (cloudPlan) {
            prompt +=
              "\n\nCloud Run planning note (advisory; verify it against the repository):\n" +
              cloudPlan.plan;
            onLog(
              `Cloud Run plan received${cloudPlan.model ? ` from ${cloudPlan.model}` : ""}`
            );
          } else {
            onLog("Cloud Run planner returned no plan; continuing locally");
          }
        } catch (error) {
          if (signal.aborted) return { changed: [], summary: "", error: "Cancelled" };
          onLog(`Cloud Run planner unavailable; continuing locally: ${(error as Error).message}`);
        } finally {
          clearTimeout(cloudTimer);
          signal.removeEventListener("abort", abortCloud);
        }
      }
      if (signal.aborted) return { changed: [], summary: "", error: "Cancelled" };

      onPhase("planning", "Reading the code");
      onLog(
        `$ ${bin} --add-dir ${workspace} --print=… ` +
          (permissionMode === "skip" ? "--dangerously-skip-permissions" : "--mode accept-edits")
      );

      const args = [

        "--add-dir",
        workspace,
        `--print=${prompt}`,
        "--print-timeout",
        `${Math.max(1, Math.round(timeoutMs / 60000))}m`,
        "--output-format",
        "stream-json",
      ];
      if (permissionMode === "skip") {
        args.push("--dangerously-skip-permissions");
      } else {
        args.push("--mode", "accept-edits");
      }
      if (options.model) args.push("--model", options.model);
      if (options.effort) args.push("--effort", options.effort);

      return new Promise<AgentRunResult>((resolve) => {
        let settled = false;
        let stderr = "";
        let stdoutBuffer = "";

        let denied: string | null = null;

        const writes: string[] = [];
        let result: AgyResult | null = null;
        let timedOut = false;
        let sawAgentResponse = false;

        const finish = (outcome: AgentRunResult) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(outcome);
        };

        const child = spawn(bin, args, {
          cwd: workspace,

          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env },
        });

        const kill = () => {
          child.kill("SIGTERM");

          setTimeout(() => child.kill("SIGKILL"), 5000).unref();
        };

        const timer = setTimeout(() => {
          timedOut = true;
          kill();
        }, timeoutMs);

        const onCancel = () => kill();
        signal.addEventListener("abort", onCancel, { once: true });

        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          stdoutBuffer = drainLines(stdoutBuffer + chunk, (line) => {
            let event: {
              event?: string;
              step_update?: AgyStep;
              result?: AgyResult;
            };
            try {
              event = JSON.parse(line);
            } catch {

              onLog(line.slice(0, 500));
              return;
            }

            if (event.event === "step_update" && event.step_update) {
              const step = event.step_update;
              const name = step.tool_name ?? step.tool_info?.name;
              const params = step.tool_info?.parameters ?? {};
              const errMsg = step.tool_info?.error?.message;

              if (step.step_type === "tool" && name) {

                const target =
                  (params.TargetFile as string) ??
                  (params.AbsolutePath as string) ??
                  (params.FilePath as string) ??
                  (params.SearchDirectory as string);
                const where = target ? ` ${rel(String(target), workspace)}` : "";

                if (step.state === "ACTIVE") {
                  if (WRITE_TOOLS.has(name)) {
                    writes.push(name);
                    onPhase("editing", `Editing${where}`);
                  } else if (READ_TOOLS.has(name)) {
                    if (!writes.length) onPhase("planning", `Reading${where}`);
                  } else {
                    onPhase(writes.length ? "editing" : "planning", `${name}${where}`);
                  }
                  onLog(`tool: ${name}${where}`);
                }

                if (errMsg) {
                  onLog(`${name} failed: ${errMsg.slice(0, 300)}`);

                  if (/permission|denied/i.test(errMsg) && !denied) denied = errMsg;
                }
                return;
              }

              if (step.step_type === "agent_response" && step.state === "DONE") {
                sawAgentResponse = true;
                onPhase(writes.length ? "editing" : "planning", "Reasoned about the change");
              }
              return;
            }

            if (event.event === "result" && event.result) {
              result = event.result;
              return;
            }

            if (event.event === "init") {
              onPhase("planning", "Session opened");
            }
          });
        });

        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (chunk: string) => {
          stderr += chunk;
          for (const line of chunk.split("\n")) {
            if (line.trim()) onLog(line.trim().slice(0, 500));
          }
        });

        child.on("error", (err) => {
          finish({
            changed: [],
            summary: "",
            error: `Could not start ${command}: ${err.message}`,
          });
        });

        child.on("close", async (code) => {
          signal.removeEventListener("abort", onCancel);

          if (signal.aborted) {
            return finish({ changed: [], summary: "", error: "Cancelled" });
          }
          if (timedOut) {
            return finish({
              changed: [],
              summary: "",
              error: `Agent timed out after ${Math.round(timeoutMs / 1000)}s`,
            });
          }

          const changed = changedBetween(before, await statusPorcelain(workspace));
          const summary = (result?.response ?? "").trim();

          if (changed.length === 0) {
            if (denied) {
              return finish({
                changed: [],
                summary,
                error:
                  permissionMode === "accept-edits"
                    ? `Agent was blocked before it could write: ${denied.trim()}\n\n` +
                      "Headless agents cannot answer agy's permission prompt, so the write " +
                      "was auto-denied. Set GLASS_AGY_PERMISSIONS=skip (the default) to let " +
                      "Glass run agy with --dangerously-skip-permissions."
                    : `Agent was blocked before it could write: ${denied.trim()}`,
              });
            }

            if (result?.status === "ERROR" || (code !== 0 && !sawAgentResponse)) {
              const detail =
                result?.error ||
                stderr.trim().split("\n").slice(-3).join(" ") ||
                `exit ${code}`;
              return finish({ changed, summary, error: `Agent failed: ${detail}` });
            }

            if (stderr.trim()) {
              const firstLine = stderr.trim().split("\n")[0] ?? "";
              return finish({
                changed: [],
                summary,
                error: `Agent made no changes. ${command} said: ${firstLine.slice(0, 300)}`,
              });
            }

            return finish({
              changed: [],
              summary,
              error: summary
                ? `Agent made no changes. It said: ${summary.slice(0, 400)}`
                : "Agent made no changes and gave no explanation.",
            });
          }

          finish({ changed, summary: summary || `Changed ${changed.length} file(s)` });
        });
      });
    },
  };
}
