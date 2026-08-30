import { describe, it, expect, beforeEach, afterEach } from "vitest";

interface MockDebugSource {
  fileName: string;
  lineNumber: number;
  columnNumber?: number;
}

interface MockFiberNode {
  _debugSource?: MockDebugSource | null;
  _debugOwner?: MockFiberNode | null;
  return?: MockFiberNode | null;
  type?: string | Function | { displayName?: string; name?: string };
  elementType?: { displayName?: string; name?: string; $$typeof?: symbol };
  tag?: number;
}

const FiberTags = {
  FunctionComponent: 0,
  ClassComponent: 1,
  HostRoot: 3,
  HostComponent: 5,
  HostText: 6,
  ForwardRef: 11,
  MemoComponent: 14,
  SimpleMemoComponent: 15,
};

function createMockElement(): HTMLElement {
  return document.createElement("div");
}

function attachReact18Fiber(
  element: HTMLElement,
  fiber: MockFiberNode,
  randomSuffix = "abc123"
): void {
  (element as unknown as Record<string, unknown>)[`__reactFiber$${randomSuffix}`] = fiber;
}

function attachReact17Fiber(
  element: HTMLElement,
  fiber: MockFiberNode,
  randomSuffix = "abc123"
): void {

  (element as unknown as Record<string, unknown>)[`__reactInternalInstance$${randomSuffix}`] =
    fiber;
}

function createDebugSource(
  fileName: string,
  lineNumber: number,
  columnNumber?: number
): MockDebugSource {
  return {
    fileName,
    lineNumber,
    ...(columnNumber !== undefined && { columnNumber }),
  };
}

function createFunctionComponentFiber(
  name: string,
  debugSource?: MockDebugSource | null,
  parent?: MockFiberNode
): MockFiberNode {
  const Component = function () {};
  Object.defineProperty(Component, "name", { value: name });

  return {
    _debugSource: debugSource,
    _debugOwner: parent,
    return: parent,
    type: Component,
    tag: FiberTags.FunctionComponent,
  };
}

function createClassComponentFiber(
  name: string,
  debugSource?: MockDebugSource | null,
  parent?: MockFiberNode
): MockFiberNode {
  class Component {}
  Object.defineProperty(Component, "name", { value: name });

  return {
    _debugSource: debugSource,
    _debugOwner: parent,
    return: parent,
    type: Component,
    tag: FiberTags.ClassComponent,
  };
}

function createHostComponentFiber(
  tagName: string,
  parent?: MockFiberNode
): MockFiberNode {
  return {
    _debugSource: null,
    _debugOwner: parent,
    return: parent,
    type: tagName,
    tag: FiberTags.HostComponent,
  };
}

function createMemoFiber(
  innerFiber: MockFiberNode,
  debugSource?: MockDebugSource | null
): MockFiberNode {
  return {
    _debugSource: debugSource,
    _debugOwner: innerFiber._debugOwner,
    return: innerFiber.return,
    type: innerFiber.type,
    elementType: {
      $$typeof: Symbol.for("react.memo"),
      displayName: `Memo(${
        typeof innerFiber.type === "function" ? innerFiber.type.name : "Component"
      })`,
    },
    tag: FiberTags.MemoComponent,
  };
}

function createForwardRefFiber(
  name: string,
  debugSource?: MockDebugSource | null,
  parent?: MockFiberNode
): MockFiberNode {
  const Component = function () {};
  Object.defineProperty(Component, "name", { value: name });

  return {
    _debugSource: debugSource,
    _debugOwner: parent,
    return: parent,
    type: Component,
    elementType: {
      $$typeof: Symbol.for("react.forward_ref"),
      displayName: name,
    },
    tag: FiberTags.ForwardRef,
  };
}

interface SourceLocation {
  fileName: string;
  lineNumber: number;
  columnNumber?: number;
  componentName?: string;
}

function getFiberFromElement(element: HTMLElement): MockFiberNode | null {

  const react18Key = Object.keys(element).find((key) =>
    key.startsWith("__reactFiber$")
  );
  if (react18Key) {
    return (element as unknown as Record<string, unknown>)[react18Key] as MockFiberNode;
  }

  const react17Key = Object.keys(element).find((key) =>
    key.startsWith("__reactInternalInstance$")
  );
  if (react17Key) {
    return (element as unknown as Record<string, unknown>)[react17Key] as MockFiberNode;
  }

  return null;
}

function getComponentName(fiber: MockFiberNode): string | undefined {
  if (!fiber.type) return undefined;

  if (fiber.elementType?.displayName) {
    return fiber.elementType.displayName;
  }

  if (typeof fiber.type === "function") {
    const displayName = (fiber.type as { displayName?: string }).displayName;
    if (displayName) return displayName;

    const name = fiber.type.name;

    if (name && name.length > 0) return name;
    return undefined;
  }

  if (typeof fiber.type === "object" && fiber.type !== null) {
    const typed = fiber.type as { displayName?: string; name?: string };
    if (typed.displayName) return typed.displayName;
    if (typed.name && typed.name.length > 0) return typed.name;
    return undefined;
  }

  return undefined;
}

function findDebugSourceInFiberTree(fiber: MockFiberNode): {
  source: MockDebugSource;
  componentName?: string;
} | null {
  let current: MockFiberNode | null | undefined = fiber;
  let depth = 0;
  const maxDepth = 50;

  while (current && depth < maxDepth) {

    if (current._debugSource) {
      return {
        source: current._debugSource,
        componentName: getComponentName(current),
      };
    }

    current = current._debugOwner || current.return;
    depth++;
  }

  return null;
}

function getSourceLocation(element: HTMLElement): SourceLocation | null {
  const fiber = getFiberFromElement(element);

  if (!fiber) {
    return null;
  }

  const result = findDebugSourceInFiberTree(fiber);

  if (!result) {
    return null;
  }

  return {
    fileName: result.source.fileName,
    lineNumber: result.source.lineNumber,
    ...(result.source.columnNumber !== undefined && {
      columnNumber: result.source.columnNumber,
    }),
    ...(result.componentName && { componentName: result.componentName }),
  };
}

describe("Source Location Detection", () => {
  let testElement: HTMLElement;

  beforeEach(() => {
    testElement = createMockElement();
    document.body.appendChild(testElement);
  });

  afterEach(() => {
    document.body.removeChild(testElement);
  });

  describe("React 18 detection", () => {
    it("should detect source from element with __reactFiber$ and _debugSource", () => {
      const debugSource = createDebugSource(
        "/src/components/Button.tsx",
        42,
        10
      );
      const fiber = createFunctionComponentFiber("Button", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/Button.tsx");
      expect(result?.lineNumber).toBe(42);
      expect(result?.columnNumber).toBe(10);
      expect(result?.componentName).toBe("Button");
    });

    it("should handle React 18 fiber without column number", () => {
      const debugSource = createDebugSource("/src/App.tsx", 15);
      const fiber = createFunctionComponentFiber("App", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/App.tsx");
      expect(result?.lineNumber).toBe(15);
      expect(result?.columnNumber).toBeUndefined();
    });

    it("should handle different random suffixes for __reactFiber$", () => {
      const debugSource = createDebugSource("/src/Header.tsx", 8);
      const fiber = createFunctionComponentFiber("Header", debugSource);

      attachReact18Fiber(testElement, fiber, "xyz789differentSuffix");

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/Header.tsx");
    });
  });

  describe("React 17 detection", () => {
    it("should detect source from element with __reactInternalInstance$", () => {
      const debugSource = createDebugSource(
        "/src/components/LegacyButton.tsx",
        100
      );
      const fiber = createFunctionComponentFiber("LegacyButton", debugSource);

      attachReact17Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/LegacyButton.tsx");
      expect(result?.lineNumber).toBe(100);
      expect(result?.componentName).toBe("LegacyButton");
    });

    it("should handle React 17 class components", () => {
      const debugSource = createDebugSource(
        "/src/components/ClassComponent.tsx",
        25
      );
      const fiber = createClassComponentFiber("ClassComponent", debugSource);

      attachReact17Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/ClassComponent.tsx");
      expect(result?.componentName).toBe("ClassComponent");
    });
  });

  describe("React 19 detection", () => {
    it("should return null gracefully when fiber exists but no _debugSource", () => {

      const fiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: null,
        return: null,
        type: function MyComponent() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });

    it("should return null when entire fiber tree has no debug source", () => {
      const grandparentFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: null,
        return: null,
        type: function GrandparentComponent() {},
        tag: FiberTags.FunctionComponent,
      };

      const parentFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: grandparentFiber,
        return: grandparentFiber,
        type: function ParentComponent() {},
        tag: FiberTags.FunctionComponent,
      };

      const fiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: parentFiber,
        return: parentFiber,
        type: function ChildComponent() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });
  });

  describe("No React", () => {
    it("should return null for plain HTML element without React fiber", () => {

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });

    it("should return null for element with unrelated properties", () => {

      (testElement as unknown as Record<string, unknown>)["__someOtherLibrary$abc"] = {};
      (testElement as unknown as Record<string, unknown>)["data-testid"] = "test";

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });

    it("should return null for element with partial fiber-like property name", () => {

      (testElement as unknown as unknown as Record<string, unknown>)["__reactFibe"] = {};
      (testElement as unknown as unknown as Record<string, unknown>)["__reactInternalInstanc"] = {};

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });
  });

  describe("Production build", () => {
    it("should return null when fiber exists but _debugSource is undefined", () => {
      const fiber: MockFiberNode = {

        return: null,
        type: function Button() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });

    it("should return null for production fiber tree", () => {

      const rootFiber: MockFiberNode = {
        return: null,
        type: function App() {},
        tag: FiberTags.FunctionComponent,
      };

      const containerFiber: MockFiberNode = {
        return: rootFiber,
        type: "div",
        tag: FiberTags.HostComponent,
      };

      const buttonFiber: MockFiberNode = {
        return: containerFiber,
        type: function Button() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, buttonFiber);

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });

    it("should handle minified component names gracefully", () => {

      const fiber: MockFiberNode = {
        _debugSource: null,
        return: null,
        type: function t() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });
  });

  describe("Nested components", () => {
    it("should walk up fiber tree via _debugOwner to find source", () => {
      const parentDebugSource = createDebugSource(
        "/src/components/Card.tsx",
        30
      );
      const parentFiber = createFunctionComponentFiber("Card", parentDebugSource);

      const childFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: parentFiber,
        return: parentFiber,
        type: function CardContent() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, childFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/Card.tsx");
      expect(result?.lineNumber).toBe(30);
      expect(result?.componentName).toBe("Card");
    });

    it("should walk up multiple levels to find source", () => {
      const appDebugSource = createDebugSource("/src/App.tsx", 10);
      const appFiber = createFunctionComponentFiber("App", appDebugSource);

      const layoutFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: appFiber,
        return: appFiber,
        type: function Layout() {},
        tag: FiberTags.FunctionComponent,
      };

      const sidebarFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: layoutFiber,
        return: layoutFiber,
        type: function Sidebar() {},
        tag: FiberTags.FunctionComponent,
      };

      const menuItemFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: sidebarFiber,
        return: sidebarFiber,
        type: function MenuItem() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, menuItemFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/App.tsx");
      expect(result?.componentName).toBe("App");
    });

    it("should prefer closer ancestor with debug source", () => {
      const appDebugSource = createDebugSource("/src/App.tsx", 10);
      const appFiber = createFunctionComponentFiber("App", appDebugSource);

      const cardDebugSource = createDebugSource(
        "/src/components/Card.tsx",
        50
      );
      const cardFiber: MockFiberNode = {
        _debugSource: cardDebugSource,
        _debugOwner: appFiber,
        return: appFiber,
        type: function Card() {},
        tag: FiberTags.FunctionComponent,
      };
      Object.defineProperty(cardFiber.type, "name", { value: "Card" });

      const childFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: cardFiber,
        return: cardFiber,
        type: function CardBody() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, childFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();

      expect(result?.fileName).toBe("/src/components/Card.tsx");
      expect(result?.lineNumber).toBe(50);
    });

    it("should handle host components (DOM elements) in the tree", () => {
      const buttonDebugSource = createDebugSource(
        "/src/components/Button.tsx",
        15
      );
      const buttonFiber = createFunctionComponentFiber("Button", buttonDebugSource);

      const spanFiber = createHostComponentFiber("span", buttonFiber);

      attachReact18Fiber(testElement, spanFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/Button.tsx");
      expect(result?.componentName).toBe("Button");
    });

    it("should prevent infinite loops with circular references", () => {

      const fiber1: MockFiberNode = {
        _debugSource: null,
        type: function ComponentA() {},
        tag: FiberTags.FunctionComponent,
      };

      const fiber2: MockFiberNode = {
        _debugSource: null,
        _debugOwner: fiber1,
        return: fiber1,
        type: function ComponentB() {},
        tag: FiberTags.FunctionComponent,
      };

      fiber1._debugOwner = fiber2;
      fiber1.return = fiber2;

      attachReact18Fiber(testElement, fiber2);

      const result = getSourceLocation(testElement);

      expect(result).toBeNull();
    });
  });

  describe("Third-party components", () => {
    it("should detect source from node_modules component", () => {
      const debugSource = createDebugSource(
        "/node_modules/@chakra-ui/react/dist/Button.js",
        234
      );
      const fiber = createFunctionComponentFiber("ChakraButton", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe(
        "/node_modules/@chakra-ui/react/dist/Button.js"
      );
      expect(result?.lineNumber).toBe(234);
    });

    it("should handle deeply nested node_modules paths", () => {
      const debugSource = createDebugSource(
        "/node_modules/@radix-ui/react-dialog/node_modules/@radix-ui/react-primitive/dist/Primitive.js",
        56
      );
      const fiber = createFunctionComponentFiber("Primitive", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toContain("node_modules");
      expect(result?.fileName).toContain("Primitive.js");
    });

    it("should walk up from third-party to find user code source", () => {
      const userDebugSource = createDebugSource(
        "/src/components/Dialog.tsx",
        45
      );
      const userFiber = createFunctionComponentFiber(
        "CustomDialog",
        userDebugSource
      );

      const radixFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: userFiber,
        return: userFiber,
        type: function DialogPrimitive() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, radixFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/Dialog.tsx");
      expect(result?.componentName).toBe("CustomDialog");
    });

    it("should handle scoped package names", () => {
      const debugSource = createDebugSource(
        "/node_modules/@tanstack/react-query/build/lib/useQuery.js",
        100
      );
      const fiber = createFunctionComponentFiber("QueryClientProvider", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toContain("@tanstack/react-query");
    });
  });

  describe("Class vs function components", () => {
    it("should detect source from function component", () => {
      const debugSource = createDebugSource(
        "/src/components/FunctionButton.tsx",
        20
      );
      const fiber = createFunctionComponentFiber("FunctionButton", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/FunctionButton.tsx");
      expect(result?.componentName).toBe("FunctionButton");
    });

    it("should detect source from class component", () => {
      const debugSource = createDebugSource(
        "/src/components/ClassButton.tsx",
        35
      );
      const fiber = createClassComponentFiber("ClassButton", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/ClassButton.tsx");
      expect(result?.componentName).toBe("ClassButton");
    });

    it("should handle arrow function components", () => {
      const debugSource = createDebugSource(
        "/src/components/ArrowButton.tsx",
        5
      );

      const ArrowButton = () => {};
      const fiber: MockFiberNode = {
        _debugSource: debugSource,
        _debugOwner: null,
        return: null,
        type: ArrowButton,
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/ArrowButton.tsx");
      expect(result?.componentName).toBe("ArrowButton");
    });

    it("should handle anonymous function components", () => {
      const debugSource = createDebugSource(
        "/src/components/Anonymous.tsx",
        1
      );

      const anonymousFunc = (() => {
        const obj: Record<string, Function> = {};
        obj[""] = function () {};
        return obj[""];
      })();

      const fiber: MockFiberNode = {
        _debugSource: debugSource,
        _debugOwner: null,
        return: null,
        type: anonymousFunc,
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/Anonymous.tsx");

      expect(result?.componentName === undefined || result?.componentName === "").toBe(true);
    });
  });

  describe("Memo/forwardRef wrapped", () => {
    it("should find source from React.memo wrapped component", () => {
      const debugSource = createDebugSource(
        "/src/components/MemoizedList.tsx",
        88
      );
      const innerFiber = createFunctionComponentFiber("MemoizedList", debugSource);
      const memoFiber = createMemoFiber(innerFiber, debugSource);

      attachReact18Fiber(testElement, memoFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/MemoizedList.tsx");
      expect(result?.lineNumber).toBe(88);
    });

    it("should find source from forwardRef wrapped component", () => {
      const debugSource = createDebugSource(
        "/src/components/FancyInput.tsx",
        12
      );
      const fiber = createForwardRefFiber("FancyInput", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/FancyInput.tsx");
      expect(result?.componentName).toBe("FancyInput");
    });

    it("should handle nested memo(forwardRef()) pattern", () => {
      const debugSource = createDebugSource(
        "/src/components/ComplexInput.tsx",
        22
      );

      const forwardRefFiber = createForwardRefFiber(
        "ComplexInput",
        debugSource
      );

      const memoFiber: MockFiberNode = {
        _debugSource: debugSource,
        _debugOwner: null,
        return: null,
        type: forwardRefFiber.type,
        elementType: {
          $$typeof: Symbol.for("react.memo"),
          displayName: "Memo(ComplexInput)",
        },
        tag: FiberTags.MemoComponent,
      };

      attachReact18Fiber(testElement, memoFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/ComplexInput.tsx");
    });

    it("should walk up tree when memo wrapper has no debug source", () => {
      const parentDebugSource = createDebugSource(
        "/src/components/Parent.tsx",
        77
      );
      const parentFiber = createFunctionComponentFiber("Parent", parentDebugSource);

      const memoFiber: MockFiberNode = {
        _debugSource: null,
        _debugOwner: parentFiber,
        return: parentFiber,
        type: function MemoChild() {},
        elementType: {
          $$typeof: Symbol.for("react.memo"),
          displayName: "Memo(MemoChild)",
        },
        tag: FiberTags.MemoComponent,
      };

      attachReact18Fiber(testElement, memoFiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/Parent.tsx");
      expect(result?.componentName).toBe("Parent");
    });

    it("should handle SimpleMemoComponent (functional memo)", () => {
      const debugSource = createDebugSource(
        "/src/components/SimpleList.tsx",
        33
      );

      const fiber: MockFiberNode = {
        _debugSource: debugSource,
        _debugOwner: null,
        return: null,
        type: function SimpleList() {},
        tag: FiberTags.SimpleMemoComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/SimpleList.tsx");
    });
  });

  describe("Server-rendered HTML", () => {
    it("should return null for SSR HTML before hydration", () => {

      const ssrElement = document.createElement("div");
      ssrElement.setAttribute("data-reactroot", "");
      ssrElement.innerHTML = "<span>Server rendered content</span>";
      document.body.appendChild(ssrElement);

      const result = getSourceLocation(ssrElement);

      expect(result).toBeNull();

      document.body.removeChild(ssrElement);
    });

    it("should return null for elements with React root marker but no fiber", () => {
      const rootElement = document.createElement("div");
      rootElement.id = "root";
      rootElement.setAttribute("data-reactroot", "");
      document.body.appendChild(rootElement);

      const result = getSourceLocation(rootElement);

      expect(result).toBeNull();

      document.body.removeChild(rootElement);
    });

    it("should return null for streaming SSR content", () => {

      const streamedElement = document.createElement("div");
      streamedElement.innerHTML = `
        <!--$-->
        <div>Streamed content</div>
        <!--/$-->
      `;
      document.body.appendChild(streamedElement);

      const child = streamedElement.querySelector("div") as HTMLElement;
      const result = getSourceLocation(child);

      expect(result).toBeNull();

      document.body.removeChild(streamedElement);
    });

    it("should return null for RSC payload markers", () => {

      const rscElement = document.createElement("script");
      rscElement.type = "application/json";
      rscElement.id = "__NEXT_DATA__";
      document.body.appendChild(rscElement);

      const container = document.createElement("div");
      container.setAttribute("data-rsc", "");
      document.body.appendChild(container);

      const result = getSourceLocation(container);

      expect(result).toBeNull();

      document.body.removeChild(rscElement);
      document.body.removeChild(container);
    });
  });

  describe("Edge cases", () => {
    it("should handle null element type gracefully", () => {
      const debugSource = createDebugSource("/src/test.tsx", 1);
      const fiber: MockFiberNode = {
        _debugSource: debugSource,
        _debugOwner: null,
        return: null,
        type: null as unknown as string,
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/test.tsx");
      expect(result?.componentName).toBeUndefined();
    });

    it("should handle string type (host component)", () => {
      const debugSource = createDebugSource("/src/components/List.tsx", 55);
      const fiber: MockFiberNode = {
        _debugSource: debugSource,
        _debugOwner: null,
        return: null,
        type: "div",
        tag: FiberTags.HostComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/List.tsx");
      expect(result?.componentName).toBeUndefined();
    });

    it("should handle components with displayName", () => {
      const debugSource = createDebugSource(
        "/src/components/HOCComponent.tsx",
        99
      );
      const Component = function OriginalName() {};
      (Component as { displayName?: string }).displayName =
        "withAuth(OriginalName)";

      const fiber: MockFiberNode = {
        _debugSource: debugSource,
        _debugOwner: null,
        return: null,
        type: Component,
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.componentName).toBe("withAuth(OriginalName)");
    });

    it("should handle very deep component trees", () => {
      let currentFiber: MockFiberNode | null = null;

      for (let i = 99; i >= 0; i--) {
        const newFiber: MockFiberNode = {
          _debugSource: i === 0 ? createDebugSource("/src/Root.tsx", 1) : null,
          _debugOwner: currentFiber,
          return: currentFiber,
          type: function () {},
          tag: FiberTags.FunctionComponent,
        };
        Object.defineProperty(newFiber.type, "name", {
          value: `Component${i}`,
        });
        currentFiber = newFiber;
      }

      attachReact18Fiber(testElement, currentFiber!);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/Root.tsx");
    });

    it("should handle fiber with only return (no _debugOwner)", () => {
      const parentDebugSource = createDebugSource(
        "/src/components/OnlyReturn.tsx",
        15
      );
      const parentFiber = createFunctionComponentFiber(
        "OnlyReturn",
        parentDebugSource
      );

      const fiber: MockFiberNode = {
        _debugSource: null,

        return: parentFiber,
        type: function Child() {},
        tag: FiberTags.FunctionComponent,
      };

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe("/src/components/OnlyReturn.tsx");
    });

    it("should handle Windows-style file paths", () => {
      const debugSource = createDebugSource(
        "C:\\Users\\dev\\project\\src\\Button.tsx",
        42
      );
      const fiber = createFunctionComponentFiber("Button", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toBe(
        "C:\\Users\\dev\\project\\src\\Button.tsx"
      );
    });

    it("should handle webpack-transformed paths", () => {
      const debugSource = createDebugSource(
        "webpack:///./src/components/Button.tsx?abc123",
        42
      );
      const fiber = createFunctionComponentFiber("Button", debugSource);

      attachReact18Fiber(testElement, fiber);

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();
      expect(result?.fileName).toContain("Button.tsx");
    });

    it("should prefer React 18 fiber over React 17 if both exist", () => {
      const react18Source = createDebugSource("/src/React18.tsx", 18);
      const react18Fiber = createFunctionComponentFiber("React18", react18Source);

      const react17Source = createDebugSource("/src/React17.tsx", 17);
      const react17Fiber = createFunctionComponentFiber("React17", react17Source);

      attachReact18Fiber(testElement, react18Fiber, "suffix18");
      attachReact17Fiber(testElement, react17Fiber, "suffix17");

      const result = getSourceLocation(testElement);

      expect(result).not.toBeNull();

      expect(result?.fileName).toBe("/src/React18.tsx");
    });
  });
});
