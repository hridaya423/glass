import { randomUUID } from "node:crypto";
import {
  InMemorySessionService,
  LlmAgent,
  Runner,
  isFinalResponse,
  stringifyContent,
  type Event,
} from "@google/adk";
import { buildPlanningPrompt } from "./prompt.js";
import type { PlanRequest, PlanResponse, Planner } from "./types.js";

const DEFAULT_MODEL = "gemini-3.5-flash";
const DEFAULT_APP_NAME = "glass-cloud-planner";

export type AdkPlannerOptions = {
  model?: string;
  appName?: string;
};

export function createAdkPlanner(options: AdkPlannerOptions = {}): Planner {
  const model = options.model ?? process.env.GLASS_CLOUD_MODEL ?? DEFAULT_MODEL;
  const appName = options.appName ?? DEFAULT_APP_NAME;
  const sessionService = new InMemorySessionService();
  const agent = new LlmAgent({
    name: "glass_intent_planner",
    model,
    description: "Plans the smallest local code change for a Glass UI annotation.",
    instruction:
      "Produce a short implementation plan from the user complaint and browser evidence. " +
      "Do not claim that you edited files or ran verification.",
  });
  const runner = new Runner({ appName, agent, sessionService });

  return async (request: PlanRequest, signal?: AbortSignal): Promise<PlanResponse> => {
    const taskId = request.taskId ?? randomUUID();
    const sessionId = randomUUID();
    const userId = request.userId ?? "glass-user";
    await sessionService.createSession({ appName, userId, sessionId });

    try {
      const message = {
        role: "user" as const,
        parts: [{ text: buildPlanningPrompt(request) }],
      };
      let plan = "";
      let lastText = "";
      for await (const event of runner.runAsync({
        userId,
        sessionId,
        newMessage: message,
        abortSignal: signal,
      })) {
        if (event.errorMessage) {
          throw new Error(event.errorMessage);
        }
        const text = stringifyContent(event as Event);
        if (text) {
          lastText = text;
          if (isFinalResponse(event as Event)) plan = text;
        }
      }

      plan ||= lastText;
      if (!plan.trim()) throw new Error("The Google ADK planner returned no plan");
      return { plan: plan.trim(), model, taskId };
    } finally {
      await sessionService.deleteSession({ appName, userId, sessionId });
    }
  };
}

export { DEFAULT_MODEL };
