import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  matchesHotkey,
  allowsHotkey,
  attachHotkey,
  DEFAULT_HOTKEY,
  GLASS_VOICE_ATTR,
} from "./hotkey.js";

describe("matchesHotkey", () => {
  it("matches Alt+Space", () => {
    expect(matchesHotkey({ code: "Space", altKey: true })).toBe(true);
  });

  it("rejects a bare Space", () => {
    expect(matchesHotkey({ code: "Space" })).toBe(false);
  });

  it("rejects the wrong key", () => {
    expect(matchesHotkey({ code: "KeyV", altKey: true })).toBe(false);
  });

  it("rejects extra modifiers that were not asked for", () => {
    expect(matchesHotkey({ code: "Space", altKey: true, shiftKey: true })).toBe(false);
    expect(matchesHotkey({ code: "Space", altKey: true, metaKey: true })).toBe(false);
  });

  it("is layout independent because it matches on code", () => {
    expect(matchesHotkey({ code: "Space", altKey: true }, { code: "Space", alt: true })).toBe(true);
  });

  it("supports a custom spec", () => {
    const spec = { code: "KeyG", meta: true, shift: true };
    expect(matchesHotkey({ code: "KeyG", metaKey: true, shiftKey: true }, spec)).toBe(true);
    expect(matchesHotkey({ code: "KeyG", metaKey: true }, spec)).toBe(false);
  });
});

describe("allowsHotkey", () => {
  it("allows the hotkey on ordinary page content", () => {
    const div = document.createElement("div");
    expect(allowsHotkey(div, document)).toBe(true);
  });

  it("blocks the hotkey in a page text input", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    expect(allowsHotkey(input, document)).toBe(false);
    input.remove();
  });

  it("blocks the hotkey in a page textarea", () => {
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    expect(allowsHotkey(ta, document)).toBe(false);
    ta.remove();
  });

  it("blocks the hotkey in a contenteditable", () => {
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "true");
    document.body.appendChild(el);
    expect(allowsHotkey(el, document)).toBe(false);
    el.remove();
  });

  it("treats contenteditable=false as ordinary content", () => {
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "false");
    document.body.appendChild(el);
    expect(allowsHotkey(el, document)).toBe(true);
    el.remove();
  });

  it("ALLOWS the hotkey inside our own transcript editor", () => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute(GLASS_VOICE_ATTR, "");
    const input = document.createElement("input");
    wrapper.appendChild(input);
    document.body.appendChild(wrapper);

    expect(allowsHotkey(input, document)).toBe(true);
    wrapper.remove();
  });

  it("handles a null target", () => {
    expect(allowsHotkey(null, document)).toBe(true);
  });
});

describe("attachHotkey", () => {
  let target: HTMLDivElement;
  let handlers: {
    onStart: ReturnType<typeof vi.fn>;
    onStop: ReturnType<typeof vi.fn>;
    onToggleLock: ReturnType<typeof vi.fn>;
  };
  let detach: () => void;

  function key(type: "keydown" | "keyup", init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent(type, {
      code: "Space",
      altKey: true,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  }

  beforeEach(() => {
    target = document.createElement("div");
    document.body.appendChild(target);
    handlers = { onStart: vi.fn(), onStop: vi.fn(), onToggleLock: vi.fn() };
  });

  afterEach(() => {
    detach?.();
    target.remove();
  });

  it("starts on keydown and stops on keyup after a hold", () => {
    vi.useFakeTimers();
    detach = attachHotkey({ ...handlers, target });

    key("keydown");
    expect(handlers.onStart).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(500);
    key("keyup");
    vi.useRealTimers();

    expect(handlers.onStop).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleLock).not.toHaveBeenCalled();
  });

  it("treats a quick tap as toggle-lock rather than stop", () => {
    detach = attachHotkey({ ...handlers, target });

    key("keydown");
    key("keyup");
    key("keyup");

    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleLock).toHaveBeenCalledTimes(1);
    expect(handlers.onStop).not.toHaveBeenCalled();
  });

  it("stops on the second press once locked", () => {
    vi.useFakeTimers();
    detach = attachHotkey({ ...handlers, target });

    key("keydown");
    key("keyup");
    vi.advanceTimersByTime(1000);
    key("keydown");
    vi.useRealTimers();

    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onStop).toHaveBeenCalledTimes(1);
  });

  it("ignores auto-repeat keydowns", () => {
    detach = attachHotkey({ ...handlers, target });
    key("keydown", { repeat: true });
    expect(handlers.onStart).not.toHaveBeenCalled();
  });

  it("ignores keys that do not match the spec", () => {
    detach = attachHotkey({ ...handlers, target });
    key("keydown", { code: "KeyJ", altKey: true });
    expect(handlers.onStart).not.toHaveBeenCalled();
  });

  it("prevents default so Space does not scroll the page", () => {
    detach = attachHotkey({ ...handlers, target });
    const event = key("keydown");
    expect(event.defaultPrevented).toBe(true);
  });

  it("stops recording if the window loses focus mid-hold", () => {
    detach = attachHotkey({ ...handlers, target });
    key("keydown");
    window.dispatchEvent(new Event("blur"));
    expect(handlers.onStop).toHaveBeenCalledTimes(1);
  });

  it("does not fire after detach", () => {
    detach = attachHotkey({ ...handlers, target });
    detach();
    key("keydown");
    expect(handlers.onStart).not.toHaveBeenCalled();
  });

  it("honours a custom tap threshold", () => {
    vi.useFakeTimers();
    detach = attachHotkey({ ...handlers, target, tapThresholdMs: 100 });

    key("keydown");
    vi.advanceTimersByTime(50);
    key("keyup");
    vi.useRealTimers();

    expect(handlers.onToggleLock).toHaveBeenCalledTimes(1);
    expect(handlers.onStop).not.toHaveBeenCalled();
  });

  it("honours a custom spec", () => {
    detach = attachHotkey({ ...handlers, target, spec: { code: "KeyK", meta: true } });
    key("keydown");
    expect(handlers.onStart).not.toHaveBeenCalled();

    target.dispatchEvent(
      new KeyboardEvent("keydown", { code: "KeyK", metaKey: true, bubbles: true, cancelable: true })
    );
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
  });
});
