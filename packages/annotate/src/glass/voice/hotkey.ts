
export type HotkeySpec = {
  code: string;
  alt?: boolean;
  meta?: boolean;
  ctrl?: boolean;
  shift?: boolean;
};

export const DEFAULT_HOTKEY: HotkeySpec = { code: "Space", alt: true };

export const GLASS_VOICE_ATTR = "data-glass-voice";

export type KeyLike = {
  code: string;
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
};

export function matchesHotkey(event: KeyLike, spec: HotkeySpec = DEFAULT_HOTKEY): boolean {
  if (event.code !== spec.code) return false;
  const alt = spec.alt ?? false;
  const meta = spec.meta ?? false;
  const ctrl = spec.ctrl ?? false;
  const shift = spec.shift ?? false;
  return (
    !!event.altKey === alt &&
    !!event.metaKey === meta &&
    !!event.ctrlKey === ctrl &&
    !!event.shiftKey === shift
  );
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  if (EDITABLE_TAGS.has(el.tagName)) return true;
  const ce = el.getAttribute?.("contenteditable");
  return ce !== null && ce !== "false";
}

export function allowsHotkey(target: Element | null, doc: Document | null = null): boolean {
  if (!isEditableElement(target)) return true;
  const root = doc ?? (target?.ownerDocument ?? null);
  if (!target || !root) return false;
  return target.closest(`[${GLASS_VOICE_ATTR}]`) !== null;
}

export type HotkeyHandlers = {
  onStart: () => void;
  onStop: () => void;

  onToggleLock?: () => void;

  tapThresholdMs?: number;
  spec?: HotkeySpec;

  target?: EventTarget;
  doc?: Document;
};

const TAP_THRESHOLD_MS = 300;

export function attachHotkey(handlers: HotkeyHandlers): () => void {
  const {
    onStart,
    onStop,
    onToggleLock,
    tapThresholdMs = TAP_THRESHOLD_MS,
    spec = DEFAULT_HOTKEY,
    target,
    doc,
  } = handlers;

  const el = target ?? (typeof window !== "undefined" ? window : undefined);
  if (!el) return () => {};

  let pressedAt = 0;
  let locked = false;
  let holding = false;

  const onKeyDown = (event: Event) => {
    const key = event as unknown as KeyboardEvent & KeyLike;
    if (key.repeat) return;
    if (!matchesHotkey(key, spec)) return;

    const dome = event as Event;
    const active = (doc ?? (dome.target as Element)?.ownerDocument ?? null) as Document | null;
    if (!allowsHotkey((dome.target as Element) ?? null, active)) return;

    key.preventDefault?.();

    key.stopPropagation?.();

    if (locked) {
      locked = false;
      holding = false;
      onStop();
      return;
    }

    if (holding) return;
    holding = true;
    pressedAt = Date.now();
    onStart();
  };

  const onKeyUp = (event: Event) => {
    const key = event as unknown as KeyboardEvent & KeyLike;
    if (!matchesHotkey(key, spec)) return;
    if (!holding) return;
    holding = false;

    const held = Date.now() - pressedAt;
    if (held < tapThresholdMs) {

      locked = true;
      onToggleLock?.();
      return;
    }
    onStop();
  };

  const onBlur = () => {

    if (holding) {
      holding = false;
      onStop();
    }
    if (locked) {
      locked = false;
      onStop();
    }
  };

  el.addEventListener("keydown", onKeyDown as EventListener);
  el.addEventListener("keyup", onKeyUp as EventListener);
  if (typeof window !== "undefined") {
    window.addEventListener("blur", onBlur);
  }

  return () => {
    el.removeEventListener("keydown", onKeyDown as EventListener);
    el.removeEventListener("keyup", onKeyUp as EventListener);
    if (typeof window !== "undefined") {
      window.removeEventListener("blur", onBlur);
    }
  };
}
