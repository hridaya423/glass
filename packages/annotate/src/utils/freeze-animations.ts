
const EXCLUDE_ATTRS = [
  "data-feedback-toolbar",
  "data-annotation-popup",
  "data-annotation-marker",
];
const NOT_SELECTORS = EXCLUDE_ATTRS
  .flatMap((a) => [`:not([${a}])`, `:not([${a}] *)`])
  .join("");

const STYLE_ID = "feedback-freeze-styles";
const STATE_KEY = "__agentation_freeze";

type DomTimer = (handler: TimerHandler, timeout?: number, ...args: unknown[]) => number;

interface FreezeState {
  frozen: boolean;
  installed: boolean;
  origSetTimeout: DomTimer;
  origSetInterval: DomTimer;
  origRAF: typeof requestAnimationFrame;

  pausedAnimations: Animation[];
  frozenTimeoutQueue: Array<() => void>;
  frozenRAFQueue: FrameRequestCallback[];
}

type PatchableWindow = Window & {
  [STATE_KEY]?: FreezeState;
  setTimeout: DomTimer;
  setInterval: DomTimer;
};

function getState(): FreezeState {
  if (typeof window === "undefined") {

    return {
      frozen: false,
      installed: true,
      origSetTimeout: setTimeout as unknown as DomTimer,
      origSetInterval: setInterval as unknown as DomTimer,
      origRAF: (_callback: FrameRequestCallback) => 0,
      pausedAnimations: [],
      frozenTimeoutQueue: [],
      frozenRAFQueue: [],
    };
  }
  const w = window as PatchableWindow;
  if (!w[STATE_KEY]) {
    w[STATE_KEY] = {
      frozen: false,
      installed: false,
      origSetTimeout: window.setTimeout.bind(window),
      origSetInterval: window.setInterval.bind(window),
      origRAF: window.requestAnimationFrame.bind(window),
      pausedAnimations: [],
      frozenTimeoutQueue: [],
      frozenRAFQueue: [],
    };
  }
  return w[STATE_KEY]!;
}

const _s = getState();

if (typeof window !== "undefined" && !_s.installed) {

  _s.origSetTimeout = window.setTimeout.bind(window);
  _s.origSetInterval = window.setInterval.bind(window);
  _s.origRAF = window.requestAnimationFrame.bind(window);

  const patchedWindow = window as PatchableWindow;
  patchedWindow.setTimeout = (
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): number => {
    if (typeof handler === "string") {
      return _s.origSetTimeout(handler, timeout);
    }
    const callback = handler as (...args: unknown[]) => void;
    return _s.origSetTimeout(
      (...a: unknown[]) => {
        if (_s.frozen) {
          _s.frozenTimeoutQueue.push(() => callback(...a));
        } else {
          callback(...a);
        }
      },
      timeout,
      ...args,
    );
  };

  patchedWindow.setInterval = (
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): number => {
    if (typeof handler === "string") {
      return _s.origSetInterval(handler, timeout);
    }
    const callback = handler as (...args: unknown[]) => void;
    return _s.origSetInterval(
      (...a: unknown[]) => {
        if (!_s.frozen) callback(...a);
      },
      timeout,
      ...args,
    );
  };

  patchedWindow.requestAnimationFrame = (
    callback: FrameRequestCallback,
  ): number => {
    return _s.origRAF((timestamp: number) => {
      if (_s.frozen) {
        _s.frozenRAFQueue.push(callback);
      } else {
        callback(timestamp);
      }
    });
  };

  _s.installed = true;
}

export const originalSetTimeout = _s.origSetTimeout;
export const originalSetInterval = _s.origSetInterval;
export const originalRequestAnimationFrame = _s.origRAF;

function isAgentationElement(el: Element | null): boolean {
  if (!el) return false;
  return EXCLUDE_ATTRS.some((attr) => !!el.closest?.(`[${attr}]`));
}

export function freeze(): void {
  if (typeof document === "undefined") return;
  if (_s.frozen) return;
  _s.frozen = true;
  _s.frozenTimeoutQueue = [];
  _s.frozenRAFQueue = [];

  let style = document.getElementById(STYLE_ID);
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
  }
  style.textContent = `
    *${NOT_SELECTORS},
    *${NOT_SELECTORS}::before,
    *${NOT_SELECTORS}::after {
      animation-play-state: paused !important;
      transition: none !important;
    }
  `;
  document.head.appendChild(style);

  _s.pausedAnimations = [];
  if (typeof document.getAnimations === "function") {
    document.getAnimations().forEach((anim) => {
      if (anim.playState !== "running") return;
      const target = (anim.effect as KeyframeEffect)?.target as Element | null;
      if (!isAgentationElement(target)) {
        anim.pause();
        _s.pausedAnimations.push(anim);
      }
    });
  }

  document.querySelectorAll("video").forEach((video) => {
    if (!video.paused) {
      video.dataset.wasPaused = "false";
      video.pause();
    }
  });
}

export function unfreeze(): void {
  if (typeof document === "undefined") return;
  if (!_s.frozen) return;
  _s.frozen = false;

  const timeoutQueue = _s.frozenTimeoutQueue;
  _s.frozenTimeoutQueue = [];
  for (const cb of timeoutQueue) {
    _s.origSetTimeout(() => {
      if (_s.frozen) {
        _s.frozenTimeoutQueue.push(cb);
        return;
      }
      try {
        cb();
      } catch (e) {
        console.warn("[agentation] Error replaying queued timeout:", e);
      }
    }, 0);
  }

  const rafQueue = _s.frozenRAFQueue;
  _s.frozenRAFQueue = [];
  for (const cb of rafQueue) {
    _s.origRAF((ts: number) => {
      if (_s.frozen) {
        _s.frozenRAFQueue.push(cb);
        return;
      }
      cb(ts);
    });
  }

  for (const anim of _s.pausedAnimations) {
    try {
      anim.play();
    } catch (e) {
      console.warn("[agentation] Error resuming animation:", e);
    }
  }
  _s.pausedAnimations = [];

  document.getElementById(STYLE_ID)?.remove();

  document.querySelectorAll("video").forEach((video) => {
    if (video.dataset.wasPaused === "false") {
      video.play().catch(() => {});
      delete video.dataset.wasPaused;
    }
  });
}
