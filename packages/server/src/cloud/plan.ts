import type { Annotation } from "../types.js";

export type CloudPlan = {
  plan: string;
  model?: string;
  taskId?: string;
};

function endpoint(serviceUrl: string): string {
  const url = new URL(serviceUrl);
  url.pathname = `${url.pathname.replace(/\/$/, "")}/plan`;
  return url.toString();
}

function payload(annotation: Annotation): Record<string, unknown> {
  return {
    taskId: annotation.id,
    userId: annotation.authorId,
    complaint: annotation.comment,
    annotation: {
      selector: annotation.element,
      elementPath: annotation.elementPath,
      cssClasses: annotation.cssClasses,
      nearbyText: annotation.nearbyText,
      accessibility: annotation.accessibility,
      computedStyles: annotation.computedStyles,
      reactComponents: annotation.reactComponents,
      sourceFile: annotation.sourceFile,
      sourceConfidence: annotation.sourceConfidence,
    },
  };
}

export async function requestCloudPlan(
  serviceUrl: string,
  annotation: Annotation,
  signal?: AbortSignal
): Promise<CloudPlan | undefined> {
  const response = await fetch(endpoint(serviceUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload(annotation)),
    signal,
  });
  if (!response.ok) return undefined;
  const value: unknown = await response.json();
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as { plan?: unknown; model?: unknown; taskId?: unknown };
  if (typeof record.plan !== "string" || !record.plan.trim()) return undefined;
  const result: CloudPlan = { plan: record.plan.trim() };
  if (typeof record.model === "string") result.model = record.model;
  if (typeof record.taskId === "string") result.taskId = record.taskId;
  return result;
}
