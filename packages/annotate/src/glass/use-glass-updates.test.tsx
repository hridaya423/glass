
import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { GlassClient } from "./api.js";
import { useGlassUpdates } from "./use-glass-updates.js";
import type { GlassEvent } from "./types.js";

type Listener = (event: GlassEvent) => void;

function fakeClient() {
  const client = new GlassClient({ baseUrl: "http://127.0.0.1:1" });
  let listener: Listener | null = null;
  vi.spyOn(client, "subscribe").mockImplementation((onEvent) => {
    listener = onEvent as Listener;
    return () => {
      listener = null;
    };
  });
  return Object.assign(client, {
    emit(event: GlassEvent) {
      listener?.(event);
    },
  });
}

describe("useGlassUpdates", () => {
  it("reloads when the agent's change lands, on a page without HMR", async () => {
    const client = fakeClient();
    const reload = vi.fn();

    const { result } = renderHook(() =>
      useGlassUpdates(client, { reload, hasHmr: false, settleMs: 20 })
    );

    expect(result.current.mode).toBe("reload");

    await act(async () => {
      client.emit({ type: "job.changed", jobId: "j1", files: ["src/Card.css"] });
    });

    expect(result.current.applying).toBe(true);
    expect(result.current.changedFiles).toEqual(["src/Card.css"]);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.applying).toBe(false));
  });

  it("does not reload when Vite's HMR is present", async () => {
    const client = fakeClient();
    const reload = vi.fn();

    const { result } = renderHook(() =>
      useGlassUpdates(client, { reload, hasHmr: true, settleMs: 20 })
    );

    expect(result.current.mode).toBe("hmr");

    await act(async () => {
      client.emit({ type: "job.changed", jobId: "j1", files: ["src/Card.css"] });
    });
    expect(result.current.applying).toBe(true);

    await waitFor(() => expect(result.current.applying).toBe(false));
    expect(reload).not.toHaveBeenCalled();
  });

  it("ignores ordinary file writes", async () => {
    const client = fakeClient();
    const reload = vi.fn();

    const { result } = renderHook(() =>
      useGlassUpdates(client, { reload, hasHmr: false, settleMs: 20 })
    );

    await act(async () => {
      client.emit({ type: "files.changed", paths: ["src/Card.css"] });
    });

    expect(result.current.applying).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reacts to a revert the same way as a change", async () => {
    const client = fakeClient();
    const reload = vi.fn();

    const { result } = renderHook(() =>
      useGlassUpdates(client, { reload, hasHmr: false, settleMs: 20 })
    );

    await act(async () => {
      client.emit({ type: "job.reverted", jobId: "j1", files: ["src/Card.css"] });
    });

    expect(result.current.applying).toBe(true);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("narrates without ever reloading when autoApply is off", async () => {
    const client = fakeClient();
    const reload = vi.fn();

    const { result } = renderHook(() =>
      useGlassUpdates(client, { reload, autoApply: false, settleMs: 20 })
    );

    expect(result.current.mode).toBe("off");

    await act(async () => {
      client.emit({ type: "job.changed", jobId: "j1", files: ["src/Card.css"] });
    });

    expect(result.current.changedFiles).toEqual(["src/Card.css"]);
    expect(result.current.applying).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("unsubscribes on unmount and does not reload afterwards", async () => {
    const client = fakeClient();
    const unsubscribe = vi.fn();
    const spy = vi.spyOn(client, "subscribe").mockImplementation(() => {
      return unsubscribe;
    });

    const { unmount } = renderHook(() =>
      useGlassUpdates(client, { reload: () => {}, hasHmr: false, settleMs: 20 })
    );
    unmount();
    expect(spy).toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
