
interface ReactFiber {
  tag: number;
  type: ComponentType | string | null;
  elementType: ComponentType | null;
  return: ReactFiber | null;
}

interface ComponentType {
  name?: string;
  displayName?: string;
  render?: { name?: string; displayName?: string };
  type?: ComponentType;
  _context?: { displayName?: string };
  _status?: number;
  _result?: ComponentType;
  $$typeof?: symbol;
}

const FiberTags = {
  FunctionComponent: 0,
  ClassComponent: 1,
  IndeterminateComponent: 2,
  HostRoot: 3,
  HostPortal: 4,
  HostComponent: 5,
  HostText: 6,
  Fragment: 7,
  Mode: 8,
  ContextConsumer: 9,
  ContextProvider: 10,
  ForwardRef: 11,
  Profiler: 12,
  SuspenseComponent: 13,
  MemoComponent: 14,
  SimpleMemoComponent: 15,
  LazyComponent: 16,
  IncompleteClassComponent: 17,
  DehydratedFragment: 18,
  SuspenseListComponent: 19,
  ScopeComponent: 21,
  OffscreenComponent: 22,
  LegacyHiddenComponent: 23,
  CacheComponent: 24,
  TracingMarkerComponent: 25,
  HostHoistable: 26,
  HostSingleton: 27,
  IncompleteFunctionComponent: 28,
  Throw: 29,
  ViewTransitionComponent: 30,
  ActivityComponent: 31,
} as const;

export const DEFAULT_SKIP_EXACT = new Set([
  "Component",
  "PureComponent",
  "Fragment",
  "Suspense",
  "Profiler",
  "StrictMode",
  "Routes",
  "Route",
  "Outlet",
  "Root",
  "ErrorBoundaryHandler",
  "HotReload",
  "Hot",
]);

export const DEFAULT_SKIP_PATTERNS: RegExp[] = [
  /Boundary$/,
  /BoundaryHandler$/,
  /Provider$/,
  /Consumer$/,
  /^(Inner|Outer)/,
  /Router$/,
  /^Client(Page|Segment|Root)/,
  /^Segment(ViewNode|Node)$/,
  /^LayoutSegment/,
  /^Server(Root|Component|Render)/,
  /^RSC/,
  /Context$/,
  /^Hot(Reload)?$/,
  /^(Dev|React)(Overlay|Tools|Root)/,
  /Overlay$/,
  /Handler$/,
  /^With[A-Z]/,
  /Wrapper$/,
  /^Root$/,
];

const DEFAULT_USER_PATTERNS: RegExp[] = [
  /Page$/,
  /View$/,
  /Screen$/,
  /Section$/,
  /Card$/,
  /List$/,
  /Item$/,
  /Form$/,
  /Modal$/,
  /Dialog$/,
  /Button$/,
  /Nav$/,
  /Header$/,
  /Footer$/,
  /Layout$/,
  /Panel$/,
  /Tab$/,
  /Menu$/,
];

export type ReactDetectionMode = "all" | "filtered" | "smart";

export interface ReactDetectionConfig {
  maxComponents?: number;

  maxDepth?: number;

  mode?: ReactDetectionMode;

  skipExact?: Set<string> | string[];

  skipPatterns?: RegExp[];

  userPatterns?: RegExp[];

  filter?: (name: string, depth: number) => boolean;
}

interface ResolvedConfig {
  maxComponents: number;
  maxDepth: number;
  mode: ReactDetectionMode;
  skipExact: Set<string>;
  skipPatterns: RegExp[];
  userPatterns: RegExp[];
  filter?: (name: string, depth: number) => boolean;
}

function resolveConfig(config?: ReactDetectionConfig): ResolvedConfig {
  const mode = config?.mode ?? "filtered";

  let skipExact = DEFAULT_SKIP_EXACT;
  if (config?.skipExact) {
    const additional =
      config.skipExact instanceof Set
        ? config.skipExact
        : new Set(config.skipExact);
    skipExact = new Set([...DEFAULT_SKIP_EXACT, ...additional]);
  }

  return {
    maxComponents: config?.maxComponents ?? 6,
    maxDepth: config?.maxDepth ?? 30,
    mode,
    skipExact,
    skipPatterns: config?.skipPatterns
      ? [...DEFAULT_SKIP_PATTERNS, ...config.skipPatterns]
      : DEFAULT_SKIP_PATTERNS,
    userPatterns: config?.userPatterns ?? DEFAULT_USER_PATTERNS,
    filter: config?.filter,
  };
}

function normalizeComponentName(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

function getAncestorClasses(element: HTMLElement, maxDepth = 10): Set<string> {
  const classes = new Set<string>();
  let current: HTMLElement | null = element;
  let depth = 0;

  while (current && depth < maxDepth) {
    if (current.className && typeof current.className === "string") {
      current.className.split(/\s+/).forEach((cls) => {
        if (cls.length > 1) {
          const normalized = cls
            .replace(/[_][a-zA-Z0-9]{5,}.*$/, "")
            .toLowerCase();
          if (normalized.length > 1) {
            classes.add(normalized);
          }
        }
      });
    }
    current = current.parentElement;
    depth++;
  }

  return classes;
}

function componentCorrelatesWithDOM(
  componentName: string,
  domClasses: Set<string>,
): boolean {
  const normalized = normalizeComponentName(componentName);

  for (const cls of domClasses) {
    if (cls === normalized) return true;

    const componentWords = normalized.split("-").filter((w) => w.length > 2);
    const classWords = cls.split("-").filter((w) => w.length > 2);

    for (const cWord of componentWords) {
      for (const dWord of classWords) {
        if (cWord === dWord || cWord.includes(dWord) || dWord.includes(cWord)) {
          return true;
        }
      }
    }
  }

  return false;
}

function shouldIncludeComponent(
  name: string,
  depth: number,
  config: ResolvedConfig,
  domClasses?: Set<string>,
): boolean {
  if (config.filter) {
    return config.filter(name, depth);
  }

  switch (config.mode) {
    case "all":
      return true;

    case "filtered":
      if (config.skipExact.has(name)) {
        return false;
      }
      if (config.skipPatterns.some((p) => p.test(name))) {
        return false;
      }
      return true;

    case "smart":
      if (config.skipExact.has(name)) {
        return false;
      }
      if (config.skipPatterns.some((p) => p.test(name))) {
        return false;
      }
      if (domClasses && componentCorrelatesWithDOM(name, domClasses)) {
        return true;
      }
      if (config.userPatterns.some((p) => p.test(name))) {
        return true;
      }
      return false;

    default:
      return true;
  }
}

let reactDetectionCache: boolean | null = null;

const componentCacheAll = new WeakMap<HTMLElement, ReactComponentInfo>();

function hasReactFiber(element: Element): boolean {
  return Object.keys(element).some(
    (key) =>
      key.startsWith("__reactFiber$") ||
      key.startsWith("__reactInternalInstance$") ||
      key.startsWith("__reactProps$"),
  );
}

export function isReactPage(): boolean {
  if (reactDetectionCache !== null) {
    return reactDetectionCache;
  }

  if (typeof document === "undefined") {
    return false;
  }

  if (document.body && hasReactFiber(document.body)) {
    reactDetectionCache = true;
    return true;
  }

  const commonRoots = ["#root", "#app", "#__next", "[data-reactroot]"];
  for (const selector of commonRoots) {
    const el = document.querySelector(selector);
    if (el && hasReactFiber(el)) {
      reactDetectionCache = true;
      return true;
    }
  }

  if (document.body) {
    for (const child of document.body.children) {
      if (hasReactFiber(child)) {
        reactDetectionCache = true;
        return true;
      }
    }
  }

  reactDetectionCache = false;
  return false;
}

let componentCacheAllRef = { map: componentCacheAll };

export function clearReactDetectionCache(): void {
  reactDetectionCache = null;
  componentCacheAllRef.map = new WeakMap<HTMLElement, ReactComponentInfo>();
}

function getReactFiberKey(element: HTMLElement): string | null {
  const keys = Object.keys(element);
  return (
    keys.find(
      (key) =>
        key.startsWith("__reactFiber$") ||
        key.startsWith("__reactInternalInstance$"),
    ) || null
  );
}

function getFiberFromElement(element: HTMLElement): ReactFiber | null {
  const key = getReactFiberKey(element);
  if (!key) return null;
  return (element as unknown as Record<string, unknown>)[
    key
  ] as ReactFiber | null;
}

function getComponentNameFromType(type: ComponentType | null): string | null {
  if (!type) return null;
  if (type.displayName) return type.displayName;
  if (type.name) return type.name;
  return null;
}

function getComponentNameFromFiber(fiber: ReactFiber): string | null {
  const { tag, type, elementType } = fiber;

  if (
    tag === FiberTags.HostComponent ||
    tag === FiberTags.HostText ||
    tag === FiberTags.HostHoistable ||
    tag === FiberTags.HostSingleton
  ) {
    return null;
  }

  if (
    tag === FiberTags.Fragment ||
    tag === FiberTags.Mode ||
    tag === FiberTags.Profiler ||
    tag === FiberTags.DehydratedFragment
  ) {
    return null;
  }

  if (
    tag === FiberTags.HostRoot ||
    tag === FiberTags.HostPortal ||
    tag === FiberTags.ScopeComponent ||
    tag === FiberTags.OffscreenComponent ||
    tag === FiberTags.LegacyHiddenComponent ||
    tag === FiberTags.CacheComponent ||
    tag === FiberTags.TracingMarkerComponent ||
    tag === FiberTags.Throw ||
    tag === FiberTags.ViewTransitionComponent ||
    tag === FiberTags.ActivityComponent
  ) {
    return null;
  }

  if (tag === FiberTags.ForwardRef) {
    const elType = elementType as ComponentType | null;
    if (elType?.render) {
      const innerName = getComponentNameFromType(elType.render);
      if (innerName) return innerName;
    }
    if (elType?.displayName) return elType.displayName;
    return getComponentNameFromType(type as ComponentType);
  }

  if (
    tag === FiberTags.MemoComponent ||
    tag === FiberTags.SimpleMemoComponent
  ) {
    const elType = elementType as ComponentType | null;
    if (elType?.type) {
      const innerName = getComponentNameFromType(elType.type);
      if (innerName) return innerName;
    }
    if (elType?.displayName) return elType.displayName;
    return getComponentNameFromType(type as ComponentType);
  }

  if (tag === FiberTags.ContextProvider) {
    const elType = type as ComponentType | null;
    if (elType?._context?.displayName) {
      return `${elType._context.displayName}.Provider`;
    }
    return null;
  }

  if (tag === FiberTags.ContextConsumer) {
    const elType = type as ComponentType | null;
    if (elType?.displayName) {
      return `${elType.displayName}.Consumer`;
    }
    return null;
  }

  if (tag === FiberTags.LazyComponent) {
    const elType = elementType as ComponentType | null;
    if (elType?._status === 1 && elType._result) {
      return getComponentNameFromType(elType._result);
    }
    return null;
  }

  if (
    tag === FiberTags.SuspenseComponent ||
    tag === FiberTags.SuspenseListComponent
  ) {
    return null;
  }

  if (
    tag === FiberTags.IncompleteClassComponent ||
    tag === FiberTags.IncompleteFunctionComponent
  ) {

    return getComponentNameFromType(type as ComponentType);
  }

  if (
    tag === FiberTags.FunctionComponent ||
    tag === FiberTags.ClassComponent ||
    tag === FiberTags.IndeterminateComponent
  ) {
    return getComponentNameFromType(type as ComponentType);
  }

  return null;
}

export interface ReactComponentInfo {

  path: string | null;

  components: string[];
}

function isMinifiedName(name: string): boolean {

  if (name.length <= 2) return true;

  if (name.length <= 3 && name === name.toLowerCase()) return true;
  return false;
}

export function getReactComponentName(
  element: HTMLElement,
  config?: ReactDetectionConfig,
): ReactComponentInfo {
  const resolved = resolveConfig(config);

  const useCache = resolved.mode === "all";

  if (useCache) {
    const cached = componentCacheAllRef.map.get(element);
    if (cached !== undefined) {
      return cached;
    }
  }

  if (!isReactPage()) {
    const result: ReactComponentInfo = { path: null, components: [] };
    if (useCache) {
      componentCacheAllRef.map.set(element, result);
    }
    return result;
  }

  const domClasses =
    resolved.mode === "smart" ? getAncestorClasses(element) : undefined;

  const components: string[] = [];

  try {
    let fiber = getFiberFromElement(element);
    let depth = 0;

    while (
      fiber &&
      depth < resolved.maxDepth &&
      components.length < resolved.maxComponents
    ) {
      const name = getComponentNameFromFiber(fiber);

      if (
        name &&
        !isMinifiedName(name) &&
        shouldIncludeComponent(name, depth, resolved, domClasses)
      ) {
        components.push(name);
      }

      fiber = fiber.return;
      depth++;
    }
  } catch {

    const result: ReactComponentInfo = { path: null, components: [] };
    if (useCache) {
      componentCacheAllRef.map.set(element, result);
    }
    return result;
  }

  if (components.length === 0) {
    const result: ReactComponentInfo = { path: null, components: [] };
    if (useCache) {
      componentCacheAllRef.map.set(element, result);
    }
    return result;
  }

  const path = components
    .slice()
    .reverse()
    .map((c) => `<${c}>`)
    .join(" ");

  const result: ReactComponentInfo = { path, components };
  if (useCache) {
    componentCacheAllRef.map.set(element, result);
  }
  return result;
}
