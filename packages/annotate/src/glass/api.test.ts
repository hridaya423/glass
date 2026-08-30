import { describe, it, expect, vi, beforeEach } from "vitest";
import { GlassClient, GlassError, DEFAULT_BASE_URL } from "./api.js";

type Captured = { url: string; init: RequestInit };

function mockFetch(handler: (c: Captured) => { status?: number; body?: unknown } = () => ({})) {
  const calls: Captured[] = [];
  const impl = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const { status = 200, body = {} } = handler({ url: String(url), init });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
    } as unknown as Response;
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const TOKEN = "client-test-token";

beforeEach(() => vi.clearAllMocks());

describe("GlassClient basics", () => {
  it("defaults to the upstream agentation port", () => {
    expect(DEFAULT_BASE_URL).toBe("http://127.0.0.1:4747");
    expect(new GlassClient().baseUrl).toBe("http://127.0.0.1:4747");
  });

  it("strips trailing slashes from a custom base url", () => {
    expect(new GlassClient({ baseUrl: "http://127.0.0.1:9000///" }).baseUrl).toBe(
      "http://127.0.0.1:9000"
    );
  });

  it("surfaces the server's error message", async () => {
    const { impl } = mockFetch(() => ({ status: 400, body: { error: "url is required" } }));
    const client = new GlassClient({ fetchImpl: impl });
    await expect(client.createSession("")).rejects.toThrow("url is required");
  });

  it("reports the status code on GlassError", async () => {
    const { impl } = mockFetch(() => ({ status: 401, body: { error: "Unauthorized" } }));
    const client = new GlassClient({ fetchImpl: impl });
    const err = await client.fix("ann_1").catch((e) => e);
    expect(err).toBeInstanceOf(GlassError);
    expect(err.status).toBe(401);
  });

  it("falls back to a generic message when the body is not JSON", async () => {
    const { impl } = mockFetch(() => ({ status: 502, body: undefined }));
    const client = new GlassClient({ fetchImpl: impl });
    await expect(client.health()).rejects.toThrow(/HTTP 502/);
  });
});

describe("GlassClient requests", () => {
  it("creates a session", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { id: "s1", url: "http://x/" } }));
    const client = new GlassClient({ fetchImpl: impl });
    await client.createSession("http://localhost:5173/");
    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/sessions");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({
      url: "http://localhost:5173/",
    });
  });

  it("adds an annotation", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { id: "a1" } }));
    const client = new GlassClient({ fetchImpl: impl });
    await client.addAnnotation("s1", { comment: "clipped", element: "div", elementPath: "div" });
    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/sessions/s1/annotations");
  });

  it("patches an annotation", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { id: "a1" } }));
    const client = new GlassClient({ fetchImpl: impl });
    await client.updateAnnotation("a1", { comment: "still clipped" });
    expect(calls[0]!.init.method).toBe("PATCH");
    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/annotations/a1");
  });

  it("uploads audio as the raw body with the negotiated mime type", async () => {
    const { impl, calls } = mockFetch(() => ({
      body: { text: "make overflow hidden", raw: "make overflow and hidden", provider: "groq", corrections: [], lexicon: [] },
    }));
    const client = new GlassClient({ fetchImpl: impl, token: TOKEN });
    const blob = new Blob(["pretend-audio"], { type: "audio/webm;codecs=opus" });
    const result = await client.transcribe("a1", blob, "audio/webm;codecs=opus");

    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/annotations/a1/voice");
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("Content-Type")).toBe("audio/webm;codecs=opus");
    expect(headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]!.init.body).toBe(blob);
    expect(result.text).toBe("make overflow hidden");
  });

  it("launches a job with the token", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { id: "j1", phase: "queued" } }));
    const client = new GlassClient({ fetchImpl: impl, token: TOKEN });
    const job = await client.fix("a1");
    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/annotations/a1/fix");
    expect(new Headers(calls[0]!.init.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(job.id).toBe("j1");
  });

  it("cancels a job", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { id: "j1", phase: "cancelled" } }));
    const client = new GlassClient({ fetchImpl: impl, token: TOKEN });
    const job = await client.cancelJob("j1");
    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/jobs/j1/cancel");
    expect(job.phase).toBe("cancelled");
  });

  it("omits the auth header when no token is set", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { id: "j1" } }));
    const client = new GlassClient({ fetchImpl: impl });
    await client.fix("a1");
    expect(new Headers(calls[0]!.init.headers).get("Authorization")).toBeNull();
  });

  it("lets the token be set after construction", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { id: "j1" } }));
    const client = new GlassClient({ fetchImpl: impl });
    client.setToken(TOKEN);
    await client.fix("a1");
    expect(new Headers(calls[0]!.init.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("filters jobs by session via the query string", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { jobs: [] } }));
    const client = new GlassClient({ fetchImpl: impl });
    await client.listJobs("s1");
    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/jobs?sessionId=s1");
  });

  it("URL-encodes session ids", async () => {
    const { impl, calls } = mockFetch(() => ({ body: { jobs: [] } }));
    const client = new GlassClient({ fetchImpl: impl });
    await client.listJobs("a b&c");
    expect(calls[0]!.url).toBe("http://127.0.0.1:4747/jobs?sessionId=a%20b%26c");
  });
});

describe("GlassClient.subscribe", () => {
  it("does not put the token in the EventSource URL", () => {
    const seen: string[] = [];
    const listeners: Record<string, EventListener> = {};

    class FakeEventSource {
      constructor(public url: string) {
        seen.push(url);
      }
      addEventListener(name: string, fn: EventListener) {
        listeners[name] = fn;
      }
      close() {}
    }
    (globalThis as Record<string, unknown>)["EventSource"] = FakeEventSource;

    const client = new GlassClient({ token: TOKEN });
    const received: unknown[] = [];
    const unsubscribe = client.subscribe((e) => received.push(e), { sessionId: "s1" });

    expect(seen[0]).toBe("http://127.0.0.1:4747/sessions/s1/events");
    expect(seen[0]).not.toContain(TOKEN);

    listeners["job.phase"]!({
      data: JSON.stringify({ type: "job.phase", jobId: "j1", phase: "running" }),
    } as unknown as Event);
    expect(received).toHaveLength(1);

    unsubscribe();
    delete (globalThis as Record<string, unknown>)["EventSource"];
  });

  it("subscribes globally when no session is given", () => {
    const seen: string[] = [];
    class FakeEventSource {
      constructor(public url: string) {
        seen.push(url);
      }
      addEventListener() {}
      close() {}
    }
    (globalThis as Record<string, unknown>)["EventSource"] = FakeEventSource;

    new GlassClient().subscribe(() => {});
    expect(seen[0]).toBe("http://127.0.0.1:4747/events");

    delete (globalThis as Record<string, unknown>)["EventSource"];
  });

  it("ignores a malformed frame instead of tearing down the stream", () => {
    const listeners: Record<string, EventListener> = {};
    class FakeEventSource {
      constructor() {}
      addEventListener(name: string, fn: EventListener) {
        listeners[name] = fn;
      }
      close() {}
    }
    (globalThis as Record<string, unknown>)["EventSource"] = FakeEventSource;

    const received: unknown[] = [];
    new GlassClient().subscribe((e) => received.push(e));
    listeners["job.log"]!({ data: "{not json" } as unknown as Event);
    expect(received).toHaveLength(0);

    delete (globalThis as Record<string, unknown>)["EventSource"];
  });

  it("is a no-op when EventSource is unavailable", () => {
    const original = (globalThis as Record<string, unknown>)["EventSource"];
    delete (globalThis as Record<string, unknown>)["EventSource"];
    const client = new GlassClient();
    expect(() => client.subscribe(() => {})).not.toThrow();
    (globalThis as Record<string, unknown>)["EventSource"] = original;
  });
});
