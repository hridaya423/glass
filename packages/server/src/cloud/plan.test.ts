import { afterEach, describe, expect, it, vi } from "vitest";
import { requestCloudPlan } from "./plan.js";
import type { Annotation } from "../types.js";

const annotation: Annotation = {
  id: "annotation-1",
  x: 1,
  y: 2,
  comment: "The tooltip is clipped",
  element: ".tooltip",
  elementPath: "main > .tooltip",
  timestamp: 1,
  computedStyles: "overflow: hidden",
  sourceFile: "src/Tooltip.tsx",
  sourceConfidence: "fiber",
};

afterEach(() => vi.restoreAllMocks());

describe("requestCloudPlan", () => {
  it("sends the annotation context to the Cloud Run planner", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ plan: "Inspect Tooltip.tsx", model: "gemini-3.5-flash" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const result = await requestCloudPlan("https://planner.example.run.app", annotation);
    expect(result).toEqual({ plan: "Inspect Tooltip.tsx", model: "gemini-3.5-flash" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://planner.example.run.app/plan");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({
      taskId: "annotation-1",
      complaint: "The tooltip is clipped",
      annotation: {
        selector: ".tooltip",
        elementPath: "main > .tooltip",
        computedStyles: "overflow: hidden",
        sourceFile: "src/Tooltip.tsx",
        sourceConfidence: "fiber",
      },
    });
  });

  it("falls back when Cloud Run has no plan", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    await expect(requestCloudPlan("https://planner.example.run.app", annotation)).resolves.toBeUndefined();
  });

  it("falls back when Cloud Run returns an error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("busy", { status: 503 }));
    await expect(requestCloudPlan("https://planner.example.run.app", annotation)).resolves.toBeUndefined();
  });
});
