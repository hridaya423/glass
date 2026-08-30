
import type { Annotation, Job, JobPhase } from "../types.js";

export type AgentRunContext = {
  job: Job;
  annotation: Annotation;
  workspace: string;
  onPhase: (phase: JobPhase, detail?: string) => void;
  onLog: (line: string) => void;
  signal: AbortSignal;
};

export type AgentRunResult = {
  changed: string[];
  summary: string;
  error?: string;
};

export interface AgentRunner {
  id: string;
  label: string;
  isAvailable: () => Promise<boolean>;
  run: (ctx: AgentRunContext) => Promise<AgentRunResult>;
}

const registry = new Map<string, AgentRunner>();

export function registerRunner(runner: AgentRunner): void {
  registry.set(runner.id, runner);
}

export function getRunner(id: string): AgentRunner | undefined {
  return registry.get(id);
}

export function listRunners(): AgentRunner[] {
  return [...registry.values()];
}

export const missingRunner = (id: string): AgentRunner => ({
  id,
  label: `${id} (not installed)`,
  isAvailable: async () => false,
  run: async () => ({
    changed: [],
    summary: "",
    error:
      `No agent runner is registered for "${id}". ` +
      `Run \`glass doctor\` to see which agents Glass found on your PATH.`,
  }),
});
