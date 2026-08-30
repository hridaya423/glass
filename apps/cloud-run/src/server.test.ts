import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createCloudRunServer } from "./server.js";
import type { PlanRequest } from "./types.js";

const servers: Server[] = [];

async function start(
  planner: (request: PlanRequest) => Promise<{ plan: string; model: string; taskId: string }>
) {
  const server = createCloudRunServer({ planner, model: "test-model" });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    )
  );
});

describe("Cloud Run HTTP service", () => {
  it("reports a health payload without calling Gemini", async () => {
    const url = await start(async () => ({ plan: "unused", model: "test-model", taskId: "unused" }));
    const response = await fetch(`${url}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      service: "glass-cloud-run",
      agent: "glass-intent-planner",
      model: "test-model",
    });
  });

  it("validates the complaint before invoking the planner", async () => {
    let called = false;
    const url = await start(async () => {
      called = true;
      return { plan: "unused", model: "test-model", taskId: "unused" };
    });
    const response = await fetch(`${url}/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ annotation: { selector: ".button" } }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "complaint is required" });
    expect(called).toBe(false);
  });

  it("passes selected evidence to the planner and returns its plan", async () => {
    let received: PlanRequest | undefined;
    const url = await start(async (request) => {
      received = request;
      return { plan: "Inspect the button overflow rule.", model: "test-model", taskId: "task-1" };
    });
    const response = await fetch(`${url}/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        taskId: "task-1",
        complaint: "The button is clipped",
        annotation: { selector: ".button", computedStyles: "overflow: hidden" },
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      plan: "Inspect the button overflow rule.",
      model: "test-model",
      taskId: "task-1",
    });
    expect(received).toEqual({
      taskId: "task-1",
      userId: undefined,
      complaint: "The button is clipped",
      annotation: {
        selector: ".button",
        elementPath: undefined,
        cssClasses: undefined,
        nearbyText: undefined,
        accessibility: undefined,
        computedStyles: "overflow: hidden",
        reactComponents: undefined,
        sourceFile: undefined,
        sourceConfidence: undefined,
      },
    });
  });

  it("maps planner failures to a retryable upstream error", async () => {
    const url = await start(async () => {
      throw new Error("Gemini is unavailable");
    });
    const response = await fetch(`${url}/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ complaint: "The card is too narrow" }),
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Cloud planner unavailable" });
  });
});
