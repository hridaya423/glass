import { afterEach, describe, expect, it, vi } from "vitest";
import { transcribeAnnotation } from "./index.js";

afterEach(() => {
  delete process.env.ELEVENLABS_API_KEY;
  vi.unstubAllGlobals();
});

describe("ElevenLabs transcription", () => {
  it("sends audio and key terms to Scribe v2", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const form = init?.body as FormData;
      expect(init?.headers).toEqual({ "xi-api-key": "test-key" });
      expect(form.get("model_id")).toBe("scribe_v2");
      expect(form.getAll("keyterms")).toContain("RevenueChart");
      return new Response(JSON.stringify({ text: "Fix RevenueChart overflow" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await transcribeAnnotation(
      Buffer.from("audio"),
      "audio/webm",
      { sourceFile: "src/components/RevenueChart.tsx" },
      "elevenlabs"
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.elevenlabs.io/v1/speech-to-text",
      expect.objectContaining({ method: "POST" })
    );
    expect(outcome.provider).toBe("elevenlabs+normalized");
    expect(outcome.raw).toBe("Fix RevenueChart overflow");
  });

  it("surfaces the upstream status and response", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("quota exceeded", { status: 429 })));

    await expect(
      transcribeAnnotation(Buffer.from("audio"), "audio/webm", {}, "elevenlabs")
    ).rejects.toThrow("elevenlabs transcription failed (429): quota exceeded");
  });
});
