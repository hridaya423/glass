"use client";

import { useState, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

import {
  AnnotationPopupCSS,
  AnnotationPopupCSSHandle,
} from "../annotation-popup-css";
import {
  IconListSparkle,
  IconGear,
  IconCopyAnimated,
  IconSendArrow,
  IconTrashAlt,
  IconEyeAnimated,
  IconPausePlayAnimated,
  IconXmarkLarge,
  IconEdit,
  IconChevronLeft,
  IconChevronRight,
  IconLayout,
} from "../icons";
import { HelpTooltip } from "../help-tooltip";
import { DesignMode } from "../design-mode";
import { DesignPalette } from "../design-mode/palette";
import designStyles from "../design-mode/styles.module.scss";
import { RearrangeOverlay } from "../design-mode/rearrange";
import { generateDesignOutput, generateRearrangeOutput } from "../design-mode/output";
import { detectPageSections } from "../design-mode/section-detection";
import { DEFAULT_SIZES, type DesignPlacement, type ComponentType as DesignComponentType, type RearrangeState } from "../design-mode/types";
import {
  identifyElement,
  getNearbyText,
  getElementClasses,
  getDetailedComputedStyles,
  getForensicComputedStyles,
  parseComputedStylesString,
  getFullElementPath,
  getAccessibilityInfo,
  getNearbyElements,
  closestCrossingShadow,
} from "../../utils/element-identification";
import {
  loadAnnotations,
  loadAllAnnotations,
  saveAnnotations,
  getStorageKey,
  loadSessionId,
  saveSessionId,
  clearSessionId,
  saveAnnotationsWithSyncMarker,
  loadDesignPlacements,
  saveDesignPlacements,
  clearDesignPlacements,
  loadRearrangeState,
  saveRearrangeState,
  clearRearrangeState,
  loadWireframeState,
  saveWireframeState,
  clearWireframeState,
  loadToolbarHidden,
  saveToolbarHidden,
} from "../../utils/storage";
import {
  createSession,
  getSession,
  syncAnnotation,
  updateAnnotation as updateAnnotationOnServer,
  deleteAnnotation as deleteAnnotationFromServer,
} from "../../utils/sync";
import { getReactComponentName } from "../../utils/react-detection";
import {
  getSourceLocation,
  findNearestComponentSource,
  formatSourceLocation,
} from "../../utils/source-location";
import {
  freeze as freezeAll,
  unfreeze as unfreezeAll,
  originalSetTimeout,
  originalSetInterval,
  originalRequestAnimationFrame,
} from "../../utils/freeze-animations";

import type { Annotation } from "../../types";
import styles from "./styles.module.scss";
import { generateOutput } from "../../utils/generate-output";
import { AnnotationMarker, ExitingMarker, PendingMarker } from "./annotation-marker";
import { SettingsPanel } from "./settings-panel";

function identifyElementWithReact(
  element: HTMLElement,
  reactMode: ReactComponentMode = "filtered",
): {
  name: string;
  elementName: string;
  path: string;
  reactComponents: string | null;
} {
  const { name: elementName, path } = identifyElement(element);

  if (reactMode === "off") {
    return { name: elementName, elementName, path, reactComponents: null };
  }

  const reactInfo = getReactComponentName(element, { mode: reactMode });

  return {
    name: reactInfo.path ? `${reactInfo.path} ${elementName}` : elementName,
    elementName,
    path,
    reactComponents: reactInfo.path,
  };
}

let hasPlayedEntranceAnimation = false;

type HoverInfo = {
  element: string;
  elementName: string;
  elementPath: string;
  rect: DOMRect | null;
  reactComponents?: string | null;
};

export type OutputDetailLevel = "compact" | "standard" | "detailed" | "forensic";

export type ReactComponentMode = "smart" | "filtered" | "all" | "off";
type MarkerClickBehavior = "edit" | "delete";

export type ToolbarSettings = {
  outputDetail: OutputDetailLevel;
  autoClearAfterCopy: boolean;
  annotationColorId: string;
  blockInteractions: boolean;
  reactEnabled: boolean;
  markerClickBehavior: MarkerClickBehavior;
  webhookUrl: string;
  webhooksEnabled: boolean;
};

const DEFAULT_SETTINGS: ToolbarSettings = {
  outputDetail: "standard",
  autoClearAfterCopy: false,
  annotationColorId: "blue",
  blockInteractions: true,
  reactEnabled: true,
  markerClickBehavior: "edit",
  webhookUrl: "",
  webhooksEnabled: true,
};

const isValidUrl = (url: string): boolean => {
  if (!url || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const OUTPUT_TO_REACT_MODE: Record<OutputDetailLevel, ReactComponentMode> = {
  compact: "off",
  standard: "filtered",
  detailed: "smart",
  forensic: "all",
};

export const COLOR_OPTIONS = [
  { id: "indigo",  label: "Indigo",  srgb: "#6155F5", p3: "color(display-p3 0.38 0.33 0.96)" },
  { id: "blue",    label: "Blue",    srgb: "#0088FF", p3: "color(display-p3 0.00 0.53 1.00)" },
  { id: "cyan",    label: "Cyan",    srgb: "#00C3D0", p3: "color(display-p3 0.00 0.76 0.82)" },
  { id: "green",   label: "Green",   srgb: "#34C759", p3: "color(display-p3 0.20 0.78 0.35)" },
  { id: "yellow",  label: "Yellow",  srgb: "#FFCC00", p3: "color(display-p3 1.00 0.80 0.00)" },
  { id: "orange",  label: "Orange",  srgb: "#FF8D28", p3: "color(display-p3 1.00 0.55 0.16)" },
  { id: "red",     label: "Red",     srgb: "#FF383C", p3: "color(display-p3 1.00 0.22 0.24)" },
];

const injectAgentationColorTokens = () => {
  if (typeof document === "undefined") return;
  if (document.getElementById("agentation-color-tokens")) return;
  const style = document.createElement("style");
  style.id = "agentation-color-tokens";
  style.textContent = [
    ...COLOR_OPTIONS.map(c => `
      [data-agentation-accent="${c.id}"] {
        --agentation-color-accent: ${c.srgb};
      }

      @supports (color: color(display-p3 0 0 0)) {
        [data-agentation-accent="${c.id}"] {
          --agentation-color-accent: ${c.p3};
        }
      }
    `),
    `:root {
      ${COLOR_OPTIONS.map(c => `--agentation-color-${c.id}: ${c.srgb};`).join("\n")}
    }`,
    `@supports (color: color(display-p3 0 0 0)) {
      :root {
        ${COLOR_OPTIONS.map(c => `--agentation-color-${c.id}: ${c.p3};`).join("\n")}
      }
    }`,
  ].join("");
  document.head.appendChild(style);
}

injectAgentationColorTokens();

function deepElementFromPoint(x: number, y: number): HTMLElement | null {
  let element = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!element) return null;

  while (element?.shadowRoot) {
    const deeper = element.shadowRoot.elementFromPoint(x, y) as HTMLElement | null;
    if (!deeper || deeper === element) break;
    element = deeper;
  }

  return element;
}

function isElementFixed(element: HTMLElement): boolean {
  let current: HTMLElement | null = element;
  while (current && current !== document.body) {
    const style = window.getComputedStyle(current);
    const position = style.position;
    if (position === "fixed" || position === "sticky") {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function isRenderableAnnotation(annotation: Annotation): boolean {
  return annotation.status !== "resolved" && annotation.status !== "dismissed";
}

function detectSourceFile(element: Element): string | undefined {
  const result = getSourceLocation(element as HTMLElement);
  const loc = result.found ? result : findNearestComponentSource(element as HTMLElement);
  if (loc.found && loc.source) {
    return formatSourceLocation(loc.source, "path");
  }
  return undefined;
}

export type DemoAnnotation = {
  selector: string;
  comment: string;
  selectedText?: string;
};

export type PageFeedbackToolbarCSSProps = {
  demoAnnotations?: DemoAnnotation[];
  demoDelay?: number;
  enableDemoMode?: boolean;
  onAnnotationAdd?: (annotation: Annotation) => void;
  onAnnotationSynced?: (annotation: Annotation) => void;
  onAnnotationDelete?: (annotation: Annotation) => void;
  onAnnotationUpdate?: (annotation: Annotation) => void;
  onAnnotationsClear?: (annotations: Annotation[]) => void;
  onCopy?: (markdown: string) => void;
  onSubmit?: (output: string, annotations: Annotation[]) => void;
  copyToClipboard?: boolean;
  endpoint?: string;
  sessionId?: string;
  onSessionCreated?: (sessionId: string) => void;
  onSessionReady?: (sessionId: string) => void;
  webhookUrl?: string;
  className?: string;
};

export type GlassToolbarProps = PageFeedbackToolbarCSSProps;

export function PageFeedbackToolbarCSS({
  demoAnnotations,
  demoDelay = 1000,
  enableDemoMode = false,
  onAnnotationAdd,
  onAnnotationSynced,
  onAnnotationDelete,
  onAnnotationUpdate,
  onAnnotationsClear,
  onCopy,
  onSubmit,
  copyToClipboard = true,
  endpoint,
  sessionId: initialSessionId,
  onSessionCreated,
  onSessionReady,
  webhookUrl,
  className: userClassName,
}: PageFeedbackToolbarCSSProps = {}) {
  const [isActive, setIsActive] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [showMarkers, setShowMarkers] = useState(true);
  const [isToolbarHidden, setIsToolbarHidden] = useState(() => loadToolbarHidden());
  const [isToolbarHiding, setIsToolbarHiding] = useState(false);

  const portalWrapperRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stop = (e: Event) => {
      const wrapper = portalWrapperRef.current;
      if (wrapper && wrapper.contains(e.target as Node)) {
        e.stopPropagation();
      }
    };
    const events = ["mousedown", "click", "pointerdown"] as const;
    events.forEach((evt) => document.body.addEventListener(evt, stop));
    return () => {
      events.forEach((evt) => document.body.removeEventListener(evt, stop));
    };
  }, []);

  const [markersVisible, setMarkersVisible] = useState(false);
  const [markersExiting, setMarkersExiting] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [hoverPosition, setHoverPosition] = useState({ x: 0, y: 0 });
  const [pendingAnnotation, setPendingAnnotation] = useState<{
    x: number;
    y: number;
    clientY: number;
    element: string;
    elementPath: string;
    selectedText?: string;
    boundingBox?: { x: number; y: number; width: number; height: number };
    nearbyText?: string;
    cssClasses?: string;
    isMultiSelect?: boolean;
    isFixed?: boolean;
    fullPath?: string;
    accessibility?: string;
    computedStyles?: string;
    computedStylesObj?: Record<string, string>;
    nearbyElements?: string;
    reactComponents?: string;
    sourceFile?: string;
    elementBoundingBoxes?: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    multiSelectElements?: HTMLElement[];
    targetElement?: HTMLElement;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [sendState, setSendState] = useState<
    "idle" | "sending" | "sent" | "failed"
  >("idle");
  const [cleared, setCleared] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [hoveredMarkerId, setHoveredMarkerId] = useState<string | null>(null);
  const [hoveredTargetElement, setHoveredTargetElement] =
    useState<HTMLElement | null>(null);
  const [hoveredTargetElements, setHoveredTargetElements] = useState<
    HTMLElement[]
  >([]);
  const [deletingMarkerId, setDeletingMarkerId] = useState<string | null>(null);
  const [renumberFrom, setRenumberFrom] = useState<number | null>(null);
  const [editingAnnotation, setEditingAnnotation] = useState<Annotation | null>(
    null,
  );
  const [editingTargetElement, setEditingTargetElement] =
    useState<HTMLElement | null>(null);
  const [editingTargetElements, setEditingTargetElements] = useState<
    HTMLElement[]
  >([]);
  const [scrollY, setScrollY] = useState(0);
  const [isScrolling, setIsScrolling] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [isFrozen, setIsFrozen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSettingsVisible, setShowSettingsVisible] = useState(false);
  const [settingsPage, setSettingsPage] = useState<"main" | "automations">(
    "main",
  );
  const [tooltipsHidden, setTooltipsHidden] = useState(false);

  const [isDesignMode, setIsDesignMode] = useState(false);
  const [designOverlayExiting, setDesignOverlayExiting] = useState(false);
  const [designPlacements, setDesignPlacements] = useState<DesignPlacement[]>([]);
  const [activeDesignComponent, setActiveDesignComponent] = useState<DesignComponentType | null>(null);
  const designPlacementsLoaded = useRef(false);
  const [blankCanvas, setBlankCanvas] = useState(false);
  const [canvasReady, setCanvasReady] = useState(false);
  const [canvasOpacity, setCanvasOpacity] = useState(1);
  const [canvasPurpose, setCanvasPurpose] = useState<import("../design-mode/types").CanvasPurpose>("new-page");
  const [wireframePurpose, setWireframePurpose] = useState("");
  const [designInteracting, setDesignInteracting] = useState(false);
  const [rearrangeState, setRearrangeState] = useState<RearrangeState | null>(null);
  const rearrangeLoaded = useRef(false);
  const exploreStashRef = useRef<{ rearrange: RearrangeState | null; placements: DesignPlacement[] }>({ rearrange: null, placements: [] });
  const wireframeStashRef = useRef<{ rearrange: RearrangeState | null; placements: DesignPlacement[] }>({ rearrange: null, placements: [] });
  const [designDeselectSignal, setDesignDeselectSignal] = useState(0);
  const [rearrangeDeselectSignal, setRearrangeDeselectSignal] = useState(0);
  const [designClearSignal, setDesignClearSignal] = useState(0);
  const [rearrangeClearSignal, setRearrangeClearSignal] = useState(0);
  const designSelectedIdsRef = useRef<Set<string>>(new Set());
  const rearrangeSelectedIdsRef = useRef<Set<string>>(new Set());
  const crossDragStartRef = useRef<Map<string, { x: number; y: number }> | null>(null);
  const designExitTimer = useRef<ReturnType<typeof originalSetTimeout>>();

  const canvasShouldBeVisible = isDesignMode && isActive && !designOverlayExiting && blankCanvas;
  useEffect(() => {
    if (canvasShouldBeVisible) {
      setCanvasReady(false);
      const raf = originalRequestAnimationFrame(() => {
        setCanvasReady(true);
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setCanvasReady(false);
    }
  }, [canvasShouldBeVisible]);

  const placementAnnotationMap = useRef(new Map<string, string>());
  const rearrangeAnnotationMap = useRef(new Map<string, string>());
  const rearrangeDebounceTimer = useRef<ReturnType<typeof originalSetTimeout>>();

  const [isDrawMode, setIsDrawMode] = useState(false);
  const [drawStrokes, setDrawStrokes] = useState<Array<{ id: string; points: Array<{x: number, y: number}>; color: string; fixed: boolean }>>([]);
  const drawStrokesRef = useRef(drawStrokes);
  drawStrokesRef.current = drawStrokes;
  const [hoveredDrawingIdx, setHoveredDrawingIdx] = useState<number | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const currentStrokeRef = useRef<Array<{x: number, y: number}>>([]);
  const dimAmountRef = useRef(0);
  const visualHighlightRef = useRef<number | null>(null);
  const exitingStrokeIdRef = useRef<string | null>(null);
  const exitingAlphaRef = useRef(1);

  const [tooltipSessionActive, setTooltipSessionActive] = useState(false);
  const tooltipSessionTimerRef = useRef<ReturnType<typeof originalSetTimeout> | null>(
    null,
  );

  const [pendingMultiSelectElements, setPendingMultiSelectElements] = useState<
    Array<{
      element: HTMLElement;
      rect: DOMRect;
      name: string;
      path: string;
      reactComponents?: string;
    }>
  >([]);
  const modifiersHeldRef = useRef({ cmd: false, shift: false });

  const hideTooltipsUntilMouseLeave = () => {
    setTooltipsHidden(true);
  };

  const showTooltipsAgain = () => {
    setTooltipsHidden(false);
  };

  const handleControlsMouseEnter = () => {
    if (!tooltipSessionActive) {
      tooltipSessionTimerRef.current = originalSetTimeout(
        () => setTooltipSessionActive(true),
        850,
      );
    }
  };

  const handleControlsMouseLeave = () => {
    if (tooltipSessionTimerRef.current) {
      clearTimeout(tooltipSessionTimerRef.current);
      tooltipSessionTimerRef.current = null;
    }
    setTooltipSessionActive(false);
    showTooltipsAgain();
  };

  useEffect(() => {
    return () => {
      if (tooltipSessionTimerRef.current)
        clearTimeout(tooltipSessionTimerRef.current);
    };
  }, []);

const [settings, setSettings] = useState<ToolbarSettings>(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("feedback-toolbar-settings") ?? "");
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      annotationColorId: COLOR_OPTIONS.find(c => c.id === saved.annotationColorId)
        ? saved.annotationColorId
        : DEFAULT_SETTINGS.annotationColorId,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
});
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [showEntranceAnimation, setShowEntranceAnimation] = useState(false);

  const toggleTheme = () => {
    portalWrapperRef.current?.classList.add(styles.disableTransitions);
    setIsDarkMode((previous) => !previous);
    originalRequestAnimationFrame(() => {
      portalWrapperRef.current?.classList.remove(styles.disableTransitions);
    });
  }

  const isDevMode = process.env.NODE_ENV === "development";

  const effectiveReactMode: ReactComponentMode =
    isDevMode && settings.reactEnabled
      ? OUTPUT_TO_REACT_MODE[settings.outputDetail]
      : "off";

  const [currentSessionId, setCurrentSessionId] = useState<string | null>(
    initialSessionId ?? null,
  );
  const sessionInitializedRef = useRef(false);
  const [connectionStatus, setConnectionStatus] = useState<
    "disconnected" | "connecting" | "connected"
  >(endpoint ? "connecting" : "disconnected");

  const [toolbarPosition, setToolbarPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [isDraggingToolbar, setIsDraggingToolbar] = useState(false);
  const [dragStartPos, setDragStartPos] = useState<{
    x: number;
    y: number;
    toolbarX: number;
    toolbarY: number;
  } | null>(null);
  const justFinishedToolbarDragRef = useRef(false);

  const [animatedMarkers, setAnimatedMarkers] = useState<Set<string>>(
    new Set(),
  );
  const [exitingMarkers, setExitingMarkers] = useState<Set<string>>(new Set());
  const [pendingExiting, setPendingExiting] = useState(false);
  const [editExiting, setEditExiting] = useState(false);

  const [isDragging, setIsDragging] = useState(false);
  const mouseDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const dragRectRef = useRef<HTMLDivElement | null>(null);
  const highlightsContainerRef = useRef<HTMLDivElement | null>(null);
  const justFinishedDragRef = useRef(false);
  const lastElementUpdateRef = useRef(0);
  const recentlyAddedIdRef = useRef<string | null>(null);
  const prevConnectionStatusRef = useRef<typeof connectionStatus | null>(null);
  const DRAG_THRESHOLD = 8;
  const ELEMENT_UPDATE_THROTTLE = 50;

  const popupRef = useRef<AnnotationPopupCSSHandle>(null);
  const editPopupRef = useRef<AnnotationPopupCSSHandle>(null);
  const annotationSyncsRef = useRef(new Map<string, Promise<Annotation>>());
  const scrollTimeoutRef = useRef<ReturnType<typeof originalSetTimeout> | null>(null);

  const pathname =
    typeof window !== "undefined" ? window.location.pathname : "/";

  useEffect(() => {
    if (showSettings) {
      setShowSettingsVisible(true);
    } else {
      setTooltipsHidden(false);
      setSettingsPage("main");
      const timer = originalSetTimeout(() => setShowSettingsVisible(false), 0);
      return () => clearTimeout(timer);
    }
  }, [showSettings]);

  const shouldShowMarkers = isActive && showMarkers && !isDesignMode;
  useEffect(() => {
    if (shouldShowMarkers) {
      setMarkersExiting(false);
      setMarkersVisible(true);
      setAnimatedMarkers(new Set());
      const timer = originalSetTimeout(() => {
        setAnimatedMarkers((prev) => {
          const newSet = new Set(prev);
          annotations.forEach((a) => newSet.add(a.id));
          return newSet;
        });
      }, 350);
      return () => clearTimeout(timer);
    } else if (markersVisible) {
      setMarkersExiting(true);
      const timer = originalSetTimeout(() => {
        setMarkersVisible(false);
        setMarkersExiting(false);
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [shouldShowMarkers]);

  useEffect(() => {
    setMounted(true);
    setScrollY(window.scrollY);
    const stored = loadAnnotations<Annotation>(pathname);
    setAnnotations(stored.filter(isRenderableAnnotation));

    if (!hasPlayedEntranceAnimation) {
      setShowEntranceAnimation(true);
      hasPlayedEntranceAnimation = true;
      originalSetTimeout(() => setShowEntranceAnimation(false), 750);
    }

    try {
      const savedTheme = localStorage.getItem("feedback-toolbar-theme");
      if (savedTheme !== null) {
        setIsDarkMode(savedTheme === "dark");
      }
    } catch (e) {
    }

    try {
      const savedPosition = localStorage.getItem("feedback-toolbar-position");
      if (savedPosition) {
        const pos = JSON.parse(savedPosition);
        if (typeof pos.x === "number" && typeof pos.y === "number") {
          setToolbarPosition(pos);
        }
      }
    } catch (e) {
    }
  }, [pathname]);

  useEffect(() => {
    if (mounted) {
      try {
        localStorage.setItem(
          "feedback-toolbar-settings",
          JSON.stringify(settings),
        );
      } catch {}
    }
  }, [settings, mounted]);

  useEffect(() => {
    if (mounted) {
      try {
        localStorage.setItem(
          "feedback-toolbar-theme",
          isDarkMode ? "dark" : "light",
        );
      } catch {}
    }
  }, [isDarkMode, mounted]);

  const prevDraggingRef = useRef(false);
  useEffect(() => {
    const wasDragging = prevDraggingRef.current;
    prevDraggingRef.current = isDraggingToolbar;

    if (wasDragging && !isDraggingToolbar && toolbarPosition && mounted) {
      try {
        localStorage.setItem(
          "feedback-toolbar-position",
          JSON.stringify(toolbarPosition),
        );
      } catch {}
    }
  }, [isDraggingToolbar, toolbarPosition, mounted]);

  useEffect(() => {
    if (!endpoint || !mounted || sessionInitializedRef.current) return;
    sessionInitializedRef.current = true;
    setConnectionStatus("connecting");

    const initSession = async () => {
      try {
        const storedSessionId = loadSessionId(pathname);
        const sessionIdToJoin = initialSessionId || storedSessionId;
        let sessionEstablished = false;

        if (sessionIdToJoin) {
          try {
            const session = await getSession(endpoint, sessionIdToJoin);
            setCurrentSessionId(session.id);
            setConnectionStatus("connected");
            saveSessionId(pathname, session.id);
            onSessionReady?.(session.id);
            sessionEstablished = true;

            const allLocalAnnotations = loadAnnotations<Annotation>(pathname);
            const serverIds = new Set(session.annotations.map((a) => a.id));
            const localToMerge = allLocalAnnotations.filter((a) => {
              if (serverIds.has(a.id)) return false;
              return true;
            });

            if (localToMerge.length > 0) {
              const baseUrl =
                typeof window !== "undefined" ? window.location.origin : "";
              const pageUrl = `${baseUrl}${pathname}`;

              const results = await Promise.allSettled(
                localToMerge.map((annotation) =>
                  syncAnnotation(endpoint, session.id, {
                    ...annotation,
                    sessionId: session.id,
                    url: pageUrl,
                  }),
                ),
              );

              const syncedAnnotations = results.map((result, i) => {
                if (result.status === "fulfilled") {
                  return result.value;
                }
                console.warn(
                  "[Glass] Failed to sync annotation:",
                  result.reason,
                );
                return localToMerge[i];
              });

              const allAnnotations = [
                ...session.annotations,
                ...syncedAnnotations,
              ];
              setAnnotations(allAnnotations.filter(isRenderableAnnotation));
              saveAnnotationsWithSyncMarker(
                pathname,
                allAnnotations.filter(isRenderableAnnotation),
                session.id,
              );
            } else {
              setAnnotations(
                session.annotations.filter(isRenderableAnnotation),
              );
              saveAnnotationsWithSyncMarker(
                pathname,
                session.annotations.filter(isRenderableAnnotation),
                session.id,
              );
            }
          } catch (joinError) {

            console.warn(
              "[Glass] Could not join session, creating new:",
              joinError,
            );

            clearSessionId(pathname);
          }
        }

        if (!sessionEstablished) {

          const currentUrl =
            typeof window !== "undefined" ? window.location.href : "/";
          const session = await createSession(endpoint, currentUrl);
          setCurrentSessionId(session.id);
          setConnectionStatus("connected");
          saveSessionId(pathname, session.id);
          onSessionReady?.(session.id);
          onSessionCreated?.(session.id);

          const allAnnotations = loadAllAnnotations<Annotation>();
          const baseUrl =
            typeof window !== "undefined" ? window.location.origin : "";

          const syncPromises: Promise<void>[] = [];
          for (const [pagePath, annotations] of allAnnotations) {

            const unsyncedAnnotations = annotations.filter(
              (a) => !(a as Annotation & { _syncedTo?: string })._syncedTo,
            );
            if (unsyncedAnnotations.length === 0) continue;

            const pageUrl = `${baseUrl}${pagePath}`;
            const isCurrentPage = pagePath === pathname;

            syncPromises.push(
              (async () => {
                try {

                  const targetSession = isCurrentPage
                    ? session
                    : await createSession(endpoint, pageUrl);

                  const results = await Promise.allSettled(
                    unsyncedAnnotations.map((annotation) =>
                      syncAnnotation(endpoint, targetSession.id, {
                        ...annotation,
                        sessionId: targetSession.id,
                        url: pageUrl,
                      }),
                    ),
                  );

                  const syncedAnnotations = results.map((result, i) => {
                    if (result.status === "fulfilled") {
                      return result.value;
                    }
                    console.warn(
                      "[Glass] Failed to sync annotation:",
                      result.reason,
                    );
                    return unsyncedAnnotations[i];
                  });

                  const renderableSyncedAnnotations = syncedAnnotations.filter(
                    isRenderableAnnotation,
                  );

                  saveAnnotationsWithSyncMarker(
                    pagePath,
                    renderableSyncedAnnotations,
                    targetSession.id,
                  );

                  if (isCurrentPage) {
                    const originalIds = new Set(
                      unsyncedAnnotations.map((a) => a.id),
                    );
                    setAnnotations((prev) => {
                      const newDuringSync = prev.filter(
                        (a) => !originalIds.has(a.id),
                      );
                      return [...renderableSyncedAnnotations, ...newDuringSync];
                    });
                  }
                } catch (err) {
                  console.warn(
                    `[Glass] Failed to sync annotations for ${pagePath}:`,
                    err,
                  );
                }
              })(),
            );
          }

          await Promise.allSettled(syncPromises);
        }
      } catch (error) {

        setConnectionStatus("disconnected");
        console.warn(
          "[Glass] Failed to initialize session, using local storage:",
          error,
        );
      }
    };

    initSession();
  }, [endpoint, initialSessionId, mounted, onSessionCreated, onSessionReady, pathname]);

  useEffect(() => {
    if (!endpoint || !mounted) return;

    const checkHealth = async () => {
      try {
        const response = await fetch(`${endpoint}/health`);
        if (response.ok) {
          setConnectionStatus("connected");
        } else {
          setConnectionStatus("disconnected");
        }
      } catch {
        setConnectionStatus("disconnected");
      }
    };

    checkHealth();
    const interval = originalSetInterval(checkHealth, 10000);
    return () => clearInterval(interval);
  }, [endpoint, mounted]);

  useEffect(() => {
    if (!endpoint || !mounted || !currentSessionId) return;

    const eventSource = new EventSource(
      `${endpoint}/sessions/${currentSessionId}/events`
    );

    const removedStatuses = ["resolved", "dismissed"];

    const handler = (e: MessageEvent) => {
      try {
        const event = JSON.parse(e.data);
        const annotation = event.payload as Annotation | undefined;
        if (!annotation?.id) return;
        if (removedStatuses.includes(annotation.status ?? "")) {
          const id = annotation.id;
          const kind = event.payload.kind as string | undefined;

          if (kind === "placement") {

            for (const [placementId, annotationId] of placementAnnotationMap.current) {
              if (annotationId === id) {
                placementAnnotationMap.current.delete(placementId);
                setDesignPlacements((prev) => prev.filter((p) => p.id !== placementId));
                break;
              }
            }
          } else if (kind === "rearrange") {

            for (const [sectionId, annotationId] of rearrangeAnnotationMap.current) {
              if (annotationId === id) {
                rearrangeAnnotationMap.current.delete(sectionId);
                setRearrangeState((prev) => {
                  if (!prev) return null;
                  const remaining = prev.sections.filter((s) => s.id !== sectionId);
                  if (remaining.length === 0) return null;
                  return { ...prev, sections: remaining };
                });
                break;
              }
            }
          } else {

            setExitingMarkers((prev) => new Set(prev).add(id));
            originalSetTimeout(() => {
              setAnnotations((prev) => prev.filter((a) => a.id !== id));
              setExitingMarkers((prev) => {
                const next = new Set(prev);
                next.delete(id);
                return next;
              });
            }, 150);
          }
        } else if (event.type === "annotation.added") {
          setAnnotations((prev) =>
            prev.some((a) => a.id === annotation.id)
              ? prev.map((a) => (a.id === annotation.id ? { ...a, ...annotation } : a))
              : [...prev, annotation].filter(isRenderableAnnotation),
          );
        } else if (event.type === "annotation.updated") {
          setAnnotations((prev) =>
            prev.map((a) => (a.id === annotation.id ? { ...a, ...annotation } : a)),
          );
        }
      } catch {
      }
    };

    eventSource.addEventListener("annotation.added", handler);
    eventSource.addEventListener("annotation.updated", handler);

    return () => {
      eventSource.removeEventListener("annotation.added", handler);
      eventSource.removeEventListener("annotation.updated", handler);
      eventSource.close();
    };
  }, [endpoint, mounted, currentSessionId]);

  useEffect(() => {
    if (!endpoint || !mounted) return;

    const wasDisconnected = prevConnectionStatusRef.current === "disconnected";
    const isNowConnected = connectionStatus === "connected";
    prevConnectionStatusRef.current = connectionStatus;

    if (wasDisconnected && isNowConnected) {

      const syncLocalAnnotations = async () => {
        try {
          const localAnnotations = loadAnnotations<Annotation>(pathname);
          if (localAnnotations.length === 0) return;

          const baseUrl = typeof window !== "undefined" ? window.location.origin : "";
          const pageUrl = `${baseUrl}${pathname}`;

          let sessionId = currentSessionId;
          let serverAnnotations: Annotation[] = [];

          if (sessionId) {

            try {
              const session = await getSession(endpoint, sessionId);
              serverAnnotations = session.annotations;
            } catch {

              sessionId = null;
            }
          }

          if (!sessionId) {

            const newSession = await createSession(endpoint, pageUrl);
            sessionId = newSession.id;
            setCurrentSessionId(sessionId);
            saveSessionId(pathname, sessionId);
          }

          const serverIds = new Set(serverAnnotations.map((a) => a.id));
          const unsyncedLocal = localAnnotations.filter((a) => !serverIds.has(a.id));

          if (unsyncedLocal.length > 0) {
            const results = await Promise.allSettled(
              unsyncedLocal.map((annotation) =>
                syncAnnotation(endpoint, sessionId!, {
                  ...annotation,
                  sessionId: sessionId!,
                  url: pageUrl,
                })
              )
            );

            const syncedAnnotations = results.map((result, i) => {
              if (result.status === "fulfilled") {
                return result.value;
              }
              console.warn("[Glass] Failed to sync annotation on reconnect:", result.reason);
              return unsyncedLocal[i];
            });

            const allAnnotations = [...serverAnnotations, ...syncedAnnotations];
            const renderableAnnotations = allAnnotations.filter(
              isRenderableAnnotation,
            );
            setAnnotations(renderableAnnotations);
            saveAnnotationsWithSyncMarker(
              pathname,
              renderableAnnotations,
              sessionId!,
            );
          }
        } catch (err) {
          console.warn("[Glass] Failed to sync on reconnect:", err);
        }
      };

      syncLocalAnnotations();
    }
  }, [connectionStatus, endpoint, mounted, currentSessionId, pathname]);

  const hideToolbarTemporarily = useCallback(() => {
    if (isToolbarHiding) return;
    setIsToolbarHiding(true);
    setShowSettings(false);
    setIsActive(false);
    originalSetTimeout(() => {
      saveToolbarHidden(true);
      setIsToolbarHidden(true);
      setIsToolbarHiding(false);
    }, 400);
  }, [isToolbarHiding]);

  useEffect(() => {
    if (!enableDemoMode) return;
    if (!mounted || !demoAnnotations || demoAnnotations.length === 0) return;
    if (annotations.length > 0) return;

    const timeoutIds: ReturnType<typeof originalSetTimeout>[] = [];

    timeoutIds.push(
      originalSetTimeout(() => {
        setIsActive(true);
      }, demoDelay - 200),
    );

    demoAnnotations.forEach((demo, index) => {
      const annotationDelay = demoDelay + index * 300;

      timeoutIds.push(
        originalSetTimeout(() => {
          const element = document.querySelector(demo.selector) as HTMLElement;
          if (!element) return;

          const rect = element.getBoundingClientRect();
          const { name, path } = identifyElement(element);

          const newAnnotation: Annotation = {
            id: `demo-${Date.now()}-${index}`,
            x: ((rect.left + rect.width / 2) / window.innerWidth) * 100,
            y: rect.top + rect.height / 2 + window.scrollY,
            comment: demo.comment,
            element: name,
            elementPath: path,
            timestamp: Date.now(),
            selectedText: demo.selectedText,
            boundingBox: {
              x: rect.left,
              y: rect.top + window.scrollY,
              width: rect.width,
              height: rect.height,
            },
            nearbyText: getNearbyText(element),
            cssClasses: getElementClasses(element),
          };

          setAnnotations((prev) => [...prev, newAnnotation]);
        }, annotationDelay),
      );
    });

    return () => {
      timeoutIds.forEach(clearTimeout);
    };
  }, [enableDemoMode, mounted, demoAnnotations, demoDelay]);

  useEffect(() => {
    const handleScroll = () => {
      setScrollY(window.scrollY);
      setIsScrolling(true);

      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }

      scrollTimeoutRef.current = originalSetTimeout(() => {
        setIsScrolling(false);
      }, 150);
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (mounted && annotations.length > 0) {
      if (currentSessionId) {

        saveAnnotationsWithSyncMarker(pathname, annotations, currentSessionId);
      } else {

        saveAnnotations(pathname, annotations);
      }
    } else if (mounted && annotations.length === 0) {
      try {
        localStorage.removeItem(getStorageKey(pathname));
      } catch {}
    }
  }, [annotations, pathname, mounted, currentSessionId]);

  useEffect(() => {
    if (mounted && !designPlacementsLoaded.current) {
      designPlacementsLoaded.current = true;
      const stored = loadDesignPlacements<DesignPlacement>(pathname);
      if (stored.length > 0) setDesignPlacements(stored);
    }
  }, [mounted, pathname]);

  useEffect(() => {
    if (mounted && designPlacementsLoaded.current && !blankCanvas) {
      if (designPlacements.length > 0) {
        saveDesignPlacements(pathname, designPlacements);
      } else {
        clearDesignPlacements(pathname);
      }
    }
  }, [designPlacements, pathname, mounted, blankCanvas]);

  useEffect(() => {
    if (mounted && !rearrangeLoaded.current) {
      rearrangeLoaded.current = true;
      const stored = loadRearrangeState<RearrangeState>(pathname);
      if (stored) {

        const migrated = {
          ...stored,
          sections: stored.sections.map(s => ({
            ...s,
            currentRect: s.currentRect ?? { ...s.originalRect },
          })),
        };
        setRearrangeState(migrated);
      }
    }
  }, [mounted, pathname]);

  useEffect(() => {
    if (mounted && rearrangeLoaded.current && !blankCanvas) {
      if (rearrangeState) {
        saveRearrangeState(pathname, rearrangeState);
      } else {
        clearRearrangeState(pathname);
      }
    }
  }, [rearrangeState, pathname, mounted, blankCanvas]);

  const wireframeLoaded = useRef(false);
  useEffect(() => {
    if (mounted && !wireframeLoaded.current) {
      wireframeLoaded.current = true;
      const stored = loadWireframeState<RearrangeState>(pathname);
      if (stored) {
        wireframeStashRef.current = {
          rearrange: stored.rearrange,
          placements: (stored.placements || []) as DesignPlacement[],
        };
        if (stored.purpose) setWireframePurpose(stored.purpose);
      }
    }
  }, [mounted, pathname]);

  useEffect(() => {
    if (!mounted || !wireframeLoaded.current) return;
    const stash = wireframeStashRef.current;

    if (blankCanvas) {

      const hasContent = (rearrangeState?.sections?.length ?? 0) > 0 || designPlacements.length > 0 || wireframePurpose;
      if (hasContent) {
        saveWireframeState(pathname, { rearrange: rearrangeState, placements: designPlacements, purpose: wireframePurpose });
      } else {
        clearWireframeState(pathname);
      }
    } else {

      const hasContent = (stash.rearrange?.sections?.length ?? 0) > 0 || stash.placements.length > 0 || wireframePurpose;
      if (hasContent) {
        saveWireframeState(pathname, { rearrange: stash.rearrange, placements: stash.placements, purpose: wireframePurpose });
      } else {
        clearWireframeState(pathname);
      }
    }
  }, [rearrangeState, designPlacements, wireframePurpose, blankCanvas, pathname, mounted]);

  useEffect(() => {
    if (isDesignMode && !rearrangeState) {
      setRearrangeState({
        sections: [],
        originalOrder: [],
        detectedAt: Date.now(),
      });
    }
  }, [isDesignMode, rearrangeState]);

  useEffect(() => {
    if (!endpoint || !currentSessionId) return;

    const currentMap = placementAnnotationMap.current;
    const currentIds = new Set(designPlacements.map((p) => p.id));

    for (const p of designPlacements) {
      if (currentMap.has(p.id)) continue;

      currentMap.set(p.id, "");

      const pageUrl =
        typeof window !== "undefined"
          ? window.location.pathname + window.location.search + window.location.hash
          : pathname;

      syncAnnotation(endpoint, currentSessionId, {
        id: p.id,
        x: (p.x / window.innerWidth) * 100,
        y: p.y,
        comment: `Place ${p.type} at (${Math.round(p.x)}, ${Math.round(p.y)}), ${p.width}×${p.height}px${p.text ? ` — "${p.text}"` : ""}`,
        element: `[design:${p.type}]`,
        elementPath: "[placement]",
        timestamp: p.timestamp,
        url: pageUrl,
        intent: "change",
        severity: "important",
        kind: "placement",
        placement: {
          componentType: p.type,
          width: p.width,
          height: p.height,
          scrollY: p.scrollY,
          text: p.text,
        },
      } as Annotation)
        .then((serverAnnotation) => {

          if (currentMap.has(p.id)) {
            currentMap.set(p.id, serverAnnotation.id);
          }
        })
        .catch((err) => {
          console.warn("[Glass] Failed to sync placement annotation:", err);
          currentMap.delete(p.id);
        });
    }

    for (const [placementId, annotationId] of currentMap) {
      if (!currentIds.has(placementId)) {
        currentMap.delete(placementId);
        if (annotationId) {
          deleteAnnotationFromServer(endpoint, annotationId).catch(() => {});
        }
      }
    }
  }, [designPlacements, endpoint, currentSessionId, pathname]);

  useEffect(() => {
    if (!endpoint || !currentSessionId) return;

    if (rearrangeDebounceTimer.current) {
      clearTimeout(rearrangeDebounceTimer.current);
    }

    rearrangeDebounceTimer.current = originalSetTimeout(() => {
      const currentMap = rearrangeAnnotationMap.current;

      if (!rearrangeState || rearrangeState.sections.length === 0) {

        for (const [, annotationId] of currentMap) {
          if (annotationId) {
            deleteAnnotationFromServer(endpoint, annotationId).catch(() => {});
          }
        }
        currentMap.clear();
        return;
      }

      const currentIds = new Set(rearrangeState.sections.map((s) => s.id));
      const pageUrl =
        typeof window !== "undefined"
          ? window.location.pathname + window.location.search + window.location.hash
          : pathname;

      for (const section of rearrangeState.sections) {
        const orig = section.originalRect;
        const curr = section.currentRect;
        const hasMoved =
          Math.abs(orig.x - curr.x) > 1 ||
          Math.abs(orig.y - curr.y) > 1 ||
          Math.abs(orig.width - curr.width) > 1 ||
          Math.abs(orig.height - curr.height) > 1;

        if (!hasMoved) {

          const existingId = currentMap.get(section.id);
          if (existingId) {
            currentMap.delete(section.id);
            deleteAnnotationFromServer(endpoint, existingId).catch(() => {});
          }
          continue;
        }

        const existingAnnotationId = currentMap.get(section.id);
        if (existingAnnotationId) {

          updateAnnotationOnServer(endpoint, existingAnnotationId, {
            comment: `Move ${section.label} section (${section.tagName}) — from (${Math.round(orig.x)},${Math.round(orig.y)}) ${Math.round(orig.width)}×${Math.round(orig.height)} to (${Math.round(curr.x)},${Math.round(curr.y)}) ${Math.round(curr.width)}×${Math.round(curr.height)}`,
          }).catch((err) => {
            console.warn("[Glass] Failed to update rearrange annotation:", err);
          });
        } else {

          currentMap.set(section.id, "");

          syncAnnotation(endpoint, currentSessionId, {
            id: section.id,
            x: (curr.x / window.innerWidth) * 100,
            y: curr.y,
            comment: `Move ${section.label} section (${section.tagName}) — from (${Math.round(orig.x)},${Math.round(orig.y)}) ${Math.round(orig.width)}×${Math.round(orig.height)} to (${Math.round(curr.x)},${Math.round(curr.y)}) ${Math.round(curr.width)}×${Math.round(curr.height)}`,
            element: section.selector,
            elementPath: "[rearrange]",
            timestamp: Date.now(),
            url: pageUrl,
            intent: "change",
            severity: "important",
            kind: "rearrange",
            rearrange: {
              selector: section.selector,
              label: section.label,
              tagName: section.tagName,
              originalRect: orig,
              currentRect: curr,
            },
          } as Annotation)
            .then((serverAnnotation) => {
              if (currentMap.has(section.id)) {
                currentMap.set(section.id, serverAnnotation.id);
              }
            })
            .catch((err) => {
              console.warn("[Glass] Failed to sync rearrange annotation:", err);
              currentMap.delete(section.id);
            });
        }
      }

      for (const [sectionId, annotationId] of currentMap) {
        if (!currentIds.has(sectionId)) {
          currentMap.delete(sectionId);
          if (annotationId) {
            deleteAnnotationFromServer(endpoint, annotationId).catch(() => {});
          }
        }
      }
    }, 300);

    return () => {
      if (rearrangeDebounceTimer.current) {
        clearTimeout(rearrangeDebounceTimer.current);
      }
    };
  }, [rearrangeState, endpoint, currentSessionId, pathname]);

  type MovedEntry = {
    el: HTMLElement;
    origStyles: { transform: string; transformOrigin: string; opacity: string; position: string; zIndex: string; display: string };
    ancestors: { el: HTMLElement; overflow: string }[];
  };
  const rearrangeMovedEls = useRef<Map<string, MovedEntry>>(new Map());
  useLayoutEffect(() => {
    const sections = rearrangeState?.sections ?? [];
    const active = new Set<string>();

    if ((isDesignMode || designOverlayExiting) && isActive) {
      for (const s of sections) {
        active.add(s.id);
        try {
          const el = document.querySelector(s.selector) as HTMLElement | null;
          if (!el) continue;

          if (!rearrangeMovedEls.current.has(s.id)) {
            const origStyles = {
              transform: el.style.transform,
              transformOrigin: el.style.transformOrigin,
              opacity: el.style.opacity,
              position: el.style.position,
              zIndex: el.style.zIndex,
              display: el.style.display,
            };

            const ancestors: { el: HTMLElement; overflow: string }[] = [];
            let parent = el.parentElement;
            while (parent && parent !== document.body) {
              const cs = getComputedStyle(parent);
              if (cs.overflow !== "visible" || cs.overflowX !== "visible" || cs.overflowY !== "visible") {
                ancestors.push({ el: parent, overflow: parent.style.overflow });
                parent.style.overflow = "visible";
              }
              parent = parent.parentElement;
            }

            const computed = getComputedStyle(el);
            if (computed.display === "inline") {
              el.style.display = "inline-block";
            }

            rearrangeMovedEls.current.set(s.id, { el, origStyles, ancestors });
            el.style.transformOrigin = "top left";
            el.style.zIndex = "9999";
          }

        } catch {}
      }
    }

    for (const [id, entry] of rearrangeMovedEls.current) {
      if (!active.has(id)) {
        const { el, origStyles, ancestors } = entry;
        el.style.transition = "transform 0.4s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.4s cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.transform = origStyles.transform;
        el.style.transformOrigin = origStyles.transformOrigin;
        el.style.opacity = origStyles.opacity;
        el.style.position = origStyles.position;
        el.style.zIndex = origStyles.zIndex;
        rearrangeMovedEls.current.delete(id);
        originalSetTimeout(() => {
          el.style.transition = "";
          el.style.display = origStyles.display;
          for (const a of ancestors) {
            a.el.style.overflow = a.overflow;
          }
        }, 450);
      }
    }
  }, [rearrangeState, isDesignMode, designOverlayExiting, isActive]);

  useEffect(() => {
    return () => {
      for (const [, entry] of rearrangeMovedEls.current) {
        const { el, origStyles, ancestors } = entry;
        el.style.transition = "transform 0.4s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.4s cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.transform = origStyles.transform;
        el.style.transformOrigin = origStyles.transformOrigin;
        el.style.opacity = origStyles.opacity;
        el.style.position = origStyles.position;
        el.style.zIndex = origStyles.zIndex;

        originalSetTimeout(() => {
          el.style.transition = "";
          el.style.display = origStyles.display;
          for (const a of ancestors) {
            a.el.style.overflow = a.overflow;
          }
        }, 450);
      }
      rearrangeMovedEls.current.clear();
    };
  }, []);

  const closeDesignMode = useCallback(() => {
    setDesignOverlayExiting(true);
    setIsDesignMode(false);
    setActiveDesignComponent(null);

    clearTimeout(designExitTimer.current);
    designExitTimer.current = originalSetTimeout(() => {
      setDesignOverlayExiting(false);
    }, 300);
  }, []);

  const deactivate = useCallback(() => {
    if (isDesignMode) {
      setDesignOverlayExiting(true);
      setIsDesignMode(false);
      setActiveDesignComponent(null);
      clearTimeout(designExitTimer.current);
      designExitTimer.current = originalSetTimeout(() => {
        setDesignOverlayExiting(false);
      }, 300);
    }
    setIsActive(false);
  }, [isDesignMode]);

  const freezeAnimations = useCallback(() => {
    if (isFrozen) return;
    freezeAll();
    setIsFrozen(true);
  }, [isFrozen]);

  const unfreezeAnimations = useCallback(() => {
    if (!isFrozen) return;
    unfreezeAll();
    setIsFrozen(false);
  }, [isFrozen]);

  const toggleFreeze = useCallback(() => {
    if (isFrozen) {
      unfreezeAnimations();
    } else {
      freezeAnimations();
    }
  }, [isFrozen, freezeAnimations, unfreezeAnimations]);

  const createMultiSelectPendingAnnotation = useCallback(() => {
    if (pendingMultiSelectElements.length === 0) return;

    const firstItem = pendingMultiSelectElements[0];
    const firstEl = firstItem.element;
    const isMulti = pendingMultiSelectElements.length > 1;

    const freshRects = pendingMultiSelectElements.map((item) =>
      item.element.getBoundingClientRect(),
    );

    if (!isMulti) {

      const rect = freshRects[0];
      const isFixed = isElementFixed(firstEl);

      setPendingAnnotation({
        x: (rect.left / window.innerWidth) * 100,
        y: isFixed ? rect.top : rect.top + window.scrollY,
        clientY: rect.top,
        element: firstItem.name,
        elementPath: firstItem.path,
        boundingBox: {
          x: rect.left,
          y: isFixed ? rect.top : rect.top + window.scrollY,
          width: rect.width,
          height: rect.height,
        },
        isFixed,
        fullPath: getFullElementPath(firstEl),
        accessibility: getAccessibilityInfo(firstEl),
        computedStyles: getForensicComputedStyles(firstEl),
        computedStylesObj: getDetailedComputedStyles(firstEl),
        nearbyElements: getNearbyElements(firstEl),
        cssClasses: getElementClasses(firstEl),
        nearbyText: getNearbyText(firstEl),
        reactComponents: firstItem.reactComponents,
        sourceFile: detectSourceFile(firstEl),
      });
    } else {

      const bounds = {
        left: Math.min(...freshRects.map((r) => r.left)),
        top: Math.min(...freshRects.map((r) => r.top)),
        right: Math.max(...freshRects.map((r) => r.right)),
        bottom: Math.max(...freshRects.map((r) => r.bottom)),
      };

      const names = pendingMultiSelectElements
        .slice(0, 5)
        .map((item) => item.name)
        .join(", ");
      const suffix =
        pendingMultiSelectElements.length > 5
          ? ` +${pendingMultiSelectElements.length - 5} more`
          : "";

      const elementBoundingBoxes = freshRects.map((rect) => ({
        x: rect.left,
        y: rect.top + window.scrollY,
        width: rect.width,
        height: rect.height,
      }));

      const lastItem = pendingMultiSelectElements[pendingMultiSelectElements.length - 1];
      const lastEl = lastItem.element;
      const lastRect = freshRects[freshRects.length - 1];
      const lastCenterX = lastRect.left + lastRect.width / 2;
      const lastCenterY = lastRect.top + lastRect.height / 2;
      const lastIsFixed = isElementFixed(lastEl);

      setPendingAnnotation({
        x: (lastCenterX / window.innerWidth) * 100,
        y: lastIsFixed ? lastCenterY : lastCenterY + window.scrollY,
        clientY: lastCenterY,
        element: `${pendingMultiSelectElements.length} elements: ${names}${suffix}`,
        elementPath: "multi-select",
        boundingBox: {
          x: bounds.left,
          y: bounds.top + window.scrollY,
          width: bounds.right - bounds.left,
          height: bounds.bottom - bounds.top,
        },
        isMultiSelect: true,
        isFixed: lastIsFixed,
        elementBoundingBoxes,
        multiSelectElements: pendingMultiSelectElements.map((item) => item.element),
        targetElement: lastEl,
        fullPath: getFullElementPath(firstEl),
        accessibility: getAccessibilityInfo(firstEl),
        computedStyles: getForensicComputedStyles(firstEl),
        computedStylesObj: getDetailedComputedStyles(firstEl),
        nearbyElements: getNearbyElements(firstEl),
        cssClasses: getElementClasses(firstEl),
        nearbyText: getNearbyText(firstEl),
        sourceFile: detectSourceFile(firstEl),
      });
    }

    setPendingMultiSelectElements([]);
    setHoverInfo(null);
  }, [pendingMultiSelectElements]);

  useEffect(() => {
    if (!isActive) {
      setPendingAnnotation(null);
      setEditingAnnotation(null);
      setEditingTargetElement(null);
      setEditingTargetElements([]);
      setHoverInfo(null);
      setShowSettings(false);
      setPendingMultiSelectElements([]);
      modifiersHeldRef.current = { cmd: false, shift: false };
      if (isFrozen) {
        unfreezeAnimations();
      }
    }
  }, [isActive, isFrozen, unfreezeAnimations]);

  useEffect(() => {
    return () => {
      unfreezeAll();
    };
  }, []);

  useEffect(() => {
    if (!isActive) return;

    const textElementsSelector = [
      "p", "span", "h1", "h2", "h3", "h4", "h5", "h6",
      "li", "td", "th", "label", "blockquote", "figcaption",
      "caption", "legend", "dt", "dd", "pre", "code",
      "em", "strong", "b", "i", "u", "s", "a",
      "time", "address", "cite", "q", "abbr", "dfn",
      "mark", "small", "sub", "sup", "[contenteditable]"
    ].join(", ");

    const notAgentationSelector = `:not([data-agentation-root]):not([data-agentation-root] *)`;

    const style = document.createElement("style");
    style.id = "feedback-cursor-styles";

    style.textContent = `
      body ${notAgentationSelector} {
        cursor: crosshair !important;
      }

      body :is(${textElementsSelector})${notAgentationSelector} {
        cursor: text !important;
      }
    `;
    document.head.appendChild(style);

    return () => {
      const existingStyle = document.getElementById("feedback-cursor-styles");
      if (existingStyle) existingStyle.remove();
    };
  }, [isActive]);

  useEffect(() => {
    if (hoveredDrawingIdx !== null && isActive) {
      document.documentElement.setAttribute("data-drawing-hover", "");
      return () => document.documentElement.removeAttribute("data-drawing-hover");
    }
  }, [hoveredDrawingIdx, isActive]);

  useEffect(() => {
    if (!isActive || pendingAnnotation || isDrawMode || isDesignMode) return;

    const handleMouseMove = (e: MouseEvent) => {

      const target = (e.composedPath()[0] || e.target) as HTMLElement;
      if (closestCrossingShadow(target, "[data-feedback-toolbar]")) {
        setHoverInfo(null);
        return;
      }

      const elementUnder = deepElementFromPoint(e.clientX, e.clientY);
      if (
        !elementUnder ||
        closestCrossingShadow(elementUnder, "[data-feedback-toolbar]")
      ) {
        setHoverInfo(null);
        return;
      }

      const { name, elementName, path, reactComponents } =
        identifyElementWithReact(elementUnder, effectiveReactMode);
      const rect = elementUnder.getBoundingClientRect();

      setHoverInfo({
        element: name,
        elementName,
        elementPath: path,
        rect,
        reactComponents,
      });
      setHoverPosition({ x: e.clientX, y: e.clientY });
    };

    document.addEventListener("mousemove", handleMouseMove);
    return () => document.removeEventListener("mousemove", handleMouseMove);
  }, [isActive, pendingAnnotation, isDrawMode, isDesignMode, effectiveReactMode, drawStrokes]);

  const startEditAnnotation = useCallback((annotation: Annotation) => {
    setEditingAnnotation(annotation);
    setHoveredMarkerId(null);
    setHoveredTargetElement(null);
    setHoveredTargetElements([]);

    if (annotation.elementBoundingBoxes?.length) {

      const elements: HTMLElement[] = [];
      for (const bb of annotation.elementBoundingBoxes) {
        const centerX = bb.x + bb.width / 2;
        const centerY = bb.y + bb.height / 2 - window.scrollY;
        const el = deepElementFromPoint(centerX, centerY);
        if (el) elements.push(el);
      }
      setEditingTargetElements(elements);
      setEditingTargetElement(null);
    } else if (annotation.boundingBox) {

      const bb = annotation.boundingBox;
      const centerX = bb.x + bb.width / 2;

      const centerY = annotation.isFixed
        ? bb.y + bb.height / 2
        : bb.y + bb.height / 2 - window.scrollY;
      const el = deepElementFromPoint(centerX, centerY);

      if (el) {
        const elRect = el.getBoundingClientRect();
        const widthRatio = elRect.width / bb.width;
        const heightRatio = elRect.height / bb.height;
        if (widthRatio < 0.5 || heightRatio < 0.5) {
          setEditingTargetElement(null);
        } else {
          setEditingTargetElement(el);
        }
      } else {
        setEditingTargetElement(null);
      }
      setEditingTargetElements([]);
    } else {
      setEditingTargetElement(null);
      setEditingTargetElements([]);
    }
  }, []);

  useEffect(() => {
    if (!isActive || isDrawMode || isDesignMode) return;

    const handleClick = (e: MouseEvent) => {
      if (justFinishedDragRef.current) {
        justFinishedDragRef.current = false;
        return;
      }

      const target = (e.composedPath()[0] || e.target) as HTMLElement;

      if (closestCrossingShadow(target, "[data-feedback-toolbar]")) return;
      if (closestCrossingShadow(target, "[data-annotation-popup]")) return;
      if (closestCrossingShadow(target, "[data-annotation-marker]")) return;

      if (e.metaKey && e.shiftKey && !pendingAnnotation && !editingAnnotation) {
        e.preventDefault();
        e.stopPropagation();

        const elementUnder = deepElementFromPoint(e.clientX, e.clientY);
        if (!elementUnder) return;

        const rect = elementUnder.getBoundingClientRect();
        const { name, path, reactComponents } = identifyElementWithReact(
          elementUnder,
          effectiveReactMode,
        );

        const existingIndex = pendingMultiSelectElements.findIndex(
          (item) => item.element === elementUnder,
        );

        if (existingIndex >= 0) {

          setPendingMultiSelectElements((prev) =>
            prev.filter((_, i) => i !== existingIndex),
          );
        } else {

          setPendingMultiSelectElements((prev) => [
            ...prev,
            {
              element: elementUnder,
              rect,
              name,
              path,
              reactComponents: reactComponents ?? undefined,
            },
          ]);
        }
        return;
      }

      const isInteractive = closestCrossingShadow(
        target,
        "button, a, input, select, textarea, [role='button'], [onclick]",
      );

      if (settings.blockInteractions && isInteractive) {
        e.preventDefault();
        e.stopPropagation();
      }

      if (pendingAnnotation) {
        if (isInteractive && !settings.blockInteractions) {
          return;
        }
        e.preventDefault();
        popupRef.current?.shake();
        return;
      }

      if (editingAnnotation) {
        if (isInteractive && !settings.blockInteractions) {
          return;
        }
        e.preventDefault();
        editPopupRef.current?.shake();
        return;
      }

      e.preventDefault();

      const elementUnder = deepElementFromPoint(e.clientX, e.clientY);
      if (!elementUnder) return;

      const { name, path, reactComponents } = identifyElementWithReact(
        elementUnder,
        effectiveReactMode,
      );
      const rect = elementUnder.getBoundingClientRect();
      const x = (e.clientX / window.innerWidth) * 100;

      const isFixed = isElementFixed(elementUnder);
      const y = isFixed ? e.clientY : e.clientY + window.scrollY;

      const selection = window.getSelection();
      let selectedText: string | undefined;
      if (selection && selection.toString().trim().length > 0) {
        selectedText = selection.toString().trim().slice(0, 500);
      }

      const computedStylesObj = getDetailedComputedStyles(elementUnder);
      const computedStylesStr = getForensicComputedStyles(elementUnder);

      setPendingAnnotation({
        x,
        y,
        clientY: e.clientY,
        element: name,
        elementPath: path,
        selectedText,
        boundingBox: {
          x: rect.left,
          y: isFixed ? rect.top : rect.top + window.scrollY,
          width: rect.width,
          height: rect.height,
        },
        nearbyText: getNearbyText(elementUnder),
        cssClasses: getElementClasses(elementUnder),
        isFixed,
        fullPath: getFullElementPath(elementUnder),
        accessibility: getAccessibilityInfo(elementUnder),
        computedStyles: computedStylesStr,
        computedStylesObj,
        nearbyElements: getNearbyElements(elementUnder),
        reactComponents: reactComponents ?? undefined,
        sourceFile: detectSourceFile(elementUnder),
        targetElement: elementUnder,
      });
      setHoverInfo(null);
    };

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [
    isActive,
    isDrawMode,
    isDesignMode,
    pendingAnnotation,
    editingAnnotation,
    settings.blockInteractions,
    effectiveReactMode,
    pendingMultiSelectElements,
  ]);

  useEffect(() => {
    if (!isActive) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Meta") modifiersHeldRef.current.cmd = true;
      if (e.key === "Shift") modifiersHeldRef.current.shift = true;
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const wasHoldingBoth =
        modifiersHeldRef.current.cmd && modifiersHeldRef.current.shift;

      if (e.key === "Meta") modifiersHeldRef.current.cmd = false;
      if (e.key === "Shift") modifiersHeldRef.current.shift = false;

      const nowHoldingBoth =
        modifiersHeldRef.current.cmd && modifiersHeldRef.current.shift;

      if (
        wasHoldingBoth &&
        !nowHoldingBoth &&
        pendingMultiSelectElements.length > 0
      ) {
        createMultiSelectPendingAnnotation();
      }
    };

    const handleBlur = () => {
      modifiersHeldRef.current = { cmd: false, shift: false };
      setPendingMultiSelectElements([]);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [isActive, pendingMultiSelectElements, createMultiSelectPendingAnnotation]);

  useEffect(() => {
    if (!isActive || pendingAnnotation || isDrawMode || isDesignMode) return;

    const handleMouseDown = (e: MouseEvent) => {

      const target = (e.composedPath()[0] || e.target) as HTMLElement;

      if (closestCrossingShadow(target, "[data-feedback-toolbar]")) return;
      if (closestCrossingShadow(target, "[data-annotation-marker]")) return;
      if (closestCrossingShadow(target, "[data-annotation-popup]")) return;

      const textTags = new Set([
        "P",
        "SPAN",
        "H1",
        "H2",
        "H3",
        "H4",
        "H5",
        "H6",
        "LI",
        "TD",
        "TH",
        "LABEL",
        "BLOCKQUOTE",
        "FIGCAPTION",
        "CAPTION",
        "LEGEND",
        "DT",
        "DD",
        "PRE",
        "CODE",
        "EM",
        "STRONG",
        "B",
        "I",
        "U",
        "S",
        "A",
        "TIME",
        "ADDRESS",
        "CITE",
        "Q",
        "ABBR",
        "DFN",
        "MARK",
        "SMALL",
        "SUB",
        "SUP",
      ]);

      if (textTags.has(target.tagName) || target.isContentEditable) {
        return;
      }

      e.preventDefault();
      mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
    };

    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [isActive, pendingAnnotation, isDrawMode, isDesignMode]);

  useEffect(() => {
    if (!isActive || pendingAnnotation) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!mouseDownPosRef.current) return;

      const dx = e.clientX - mouseDownPosRef.current.x;
      const dy = e.clientY - mouseDownPosRef.current.y;
      const distance = dx * dx + dy * dy;
      const thresholdSq = DRAG_THRESHOLD * DRAG_THRESHOLD;

      if (!isDragging && distance >= thresholdSq) {
        dragStartRef.current = mouseDownPosRef.current;
        setIsDragging(true);
        e.preventDefault();
      }

      if ((isDragging || distance >= thresholdSq) && dragStartRef.current) {

        if (dragRectRef.current) {
          const left = Math.min(dragStartRef.current.x, e.clientX);
          const top = Math.min(dragStartRef.current.y, e.clientY);
          const width = Math.abs(e.clientX - dragStartRef.current.x);
          const height = Math.abs(e.clientY - dragStartRef.current.y);
          dragRectRef.current.style.transform = `translate(${left}px, ${top}px)`;
          dragRectRef.current.style.width = `${width}px`;
          dragRectRef.current.style.height = `${height}px`;
        }

        const now = Date.now();
        if (now - lastElementUpdateRef.current < ELEMENT_UPDATE_THROTTLE) {
          return;
        }
        lastElementUpdateRef.current = now;

        const startX = dragStartRef.current.x;
        const startY = dragStartRef.current.y;
        const left = Math.min(startX, e.clientX);
        const top = Math.min(startY, e.clientY);
        const right = Math.max(startX, e.clientX);
        const bottom = Math.max(startY, e.clientY);
        const midX = (left + right) / 2;
        const midY = (top + bottom) / 2;

        const candidateElements = new Set<HTMLElement>();
        const points = [
          [left, top],
          [right, top],
          [left, bottom],
          [right, bottom],
          [midX, midY],
          [midX, top],
          [midX, bottom],
          [left, midY],
          [right, midY],
        ];

        for (const [x, y] of points) {
          const elements = document.elementsFromPoint(x, y);
          for (const el of elements) {
            if (el instanceof HTMLElement) candidateElements.add(el);
          }
        }

        const nearbyElements = document.querySelectorAll(
          "button, a, input, img, p, h1, h2, h3, h4, h5, h6, li, label, td, th, div, span, section, article, aside, nav",
        );
        for (const el of nearbyElements) {
          if (el instanceof HTMLElement) {
            const rect = el.getBoundingClientRect();

            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const centerInside =
              centerX >= left &&
              centerX <= right &&
              centerY >= top &&
              centerY <= bottom;

            const overlapX =
              Math.min(rect.right, right) - Math.max(rect.left, left);
            const overlapY =
              Math.min(rect.bottom, bottom) - Math.max(rect.top, top);
            const overlapArea =
              overlapX > 0 && overlapY > 0 ? overlapX * overlapY : 0;
            const elementArea = rect.width * rect.height;
            const overlapRatio =
              elementArea > 0 ? overlapArea / elementArea : 0;

            if (centerInside || overlapRatio > 0.5) {
              candidateElements.add(el);
            }
          }
        }

        const allMatching: DOMRect[] = [];
        const meaningfulTags = new Set([
          "BUTTON",
          "A",
          "INPUT",
          "IMG",
          "P",
          "H1",
          "H2",
          "H3",
          "H4",
          "H5",
          "H6",
          "LI",
          "LABEL",
          "TD",
          "TH",
          "SECTION",
          "ARTICLE",
          "ASIDE",
          "NAV",
        ]);

        for (const el of candidateElements) {
          if (
            closestCrossingShadow(el, "[data-feedback-toolbar]") ||
            closestCrossingShadow(el, "[data-annotation-marker]")
          )
            continue;

          const rect = el.getBoundingClientRect();
          if (
            rect.width > window.innerWidth * 0.8 &&
            rect.height > window.innerHeight * 0.5
          )
            continue;
          if (rect.width < 10 || rect.height < 10) continue;

          if (
            rect.left < right &&
            rect.right > left &&
            rect.top < bottom &&
            rect.bottom > top
          ) {
            const tagName = el.tagName;
            let shouldInclude = meaningfulTags.has(tagName);

            if (!shouldInclude && (tagName === "DIV" || tagName === "SPAN")) {
              const hasText =
                el.textContent && el.textContent.trim().length > 0;
              const isInteractive =
                el.onclick !== null ||
                el.getAttribute("role") === "button" ||
                el.getAttribute("role") === "link" ||
                el.classList.contains("clickable") ||
                el.hasAttribute("data-clickable");

              if (
                (hasText || isInteractive) &&
                !el.querySelector("p, h1, h2, h3, h4, h5, h6, button, a")
              ) {
                shouldInclude = true;
              }
            }

            if (shouldInclude) {

              let dominated = false;
              for (const existingRect of allMatching) {
                if (
                  existingRect.left <= rect.left &&
                  existingRect.right >= rect.right &&
                  existingRect.top <= rect.top &&
                  existingRect.bottom >= rect.bottom
                ) {

                  dominated = true;
                  break;
                }
              }
              if (!dominated) allMatching.push(rect);
            }
          }
        }

        if (highlightsContainerRef.current) {
          const container = highlightsContainerRef.current;

          while (container.children.length > allMatching.length) {
            container.removeChild(container.lastChild!);
          }
          allMatching.forEach((rect, i) => {
            let div = container.children[i] as HTMLDivElement;
            if (!div) {
              div = document.createElement("div");
              div.className = styles.selectedElementHighlight;
              container.appendChild(div);
            }
            div.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
            div.style.width = `${rect.width}px`;
            div.style.height = `${rect.height}px`;
          });
        }
      }
    };

    document.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => document.removeEventListener("mousemove", handleMouseMove);
  }, [isActive, pendingAnnotation, isDragging, DRAG_THRESHOLD]);

  useEffect(() => {
    if (!isActive) return;

    const handleMouseUp = (e: MouseEvent) => {
      const wasDragging = isDragging;
      const dragStart = dragStartRef.current;

      if (isDragging && dragStart) {
        justFinishedDragRef.current = true;

        const left = Math.min(dragStart.x, e.clientX);
        const top = Math.min(dragStart.y, e.clientY);
        const right = Math.max(dragStart.x, e.clientX);
        const bottom = Math.max(dragStart.y, e.clientY);

        const allMatching: { element: HTMLElement; rect: DOMRect }[] = [];
        const selector =
          "button, a, input, img, p, h1, h2, h3, h4, h5, h6, li, label, td, th";

        document.querySelectorAll(selector).forEach((el) => {
          if (!(el instanceof HTMLElement)) return;
          if (
            closestCrossingShadow(el, "[data-feedback-toolbar]") ||
            closestCrossingShadow(el, "[data-annotation-marker]")
          )
            return;

          const rect = el.getBoundingClientRect();
          if (
            rect.width > window.innerWidth * 0.8 &&
            rect.height > window.innerHeight * 0.5
          )
            return;
          if (rect.width < 10 || rect.height < 10) return;

          if (
            rect.left < right &&
            rect.right > left &&
            rect.top < bottom &&
            rect.bottom > top
          ) {
            allMatching.push({ element: el, rect });
          }
        });

        const finalElements = allMatching.filter(
          ({ element: el }) =>
            !allMatching.some(
              ({ element: other }) => other !== el && el.contains(other),
            ),
        );

        const x = (e.clientX / window.innerWidth) * 100;
        const y = e.clientY + window.scrollY;

        if (finalElements.length > 0) {
          const bounds = finalElements.reduce(
            (acc, { rect }) => ({
              left: Math.min(acc.left, rect.left),
              top: Math.min(acc.top, rect.top),
              right: Math.max(acc.right, rect.right),
              bottom: Math.max(acc.bottom, rect.bottom),
            }),
            {
              left: Infinity,
              top: Infinity,
              right: -Infinity,
              bottom: -Infinity,
            },
          );

          const elementNames = finalElements
            .slice(0, 5)
            .map(({ element }) => identifyElement(element).name)
            .join(", ");
          const suffix =
            finalElements.length > 5
              ? ` +${finalElements.length - 5} more`
              : "";

          const firstElement = finalElements[0].element;
          const firstElementComputedStyles =
            getDetailedComputedStyles(firstElement);
          const firstElementComputedStylesStr =
            getForensicComputedStyles(firstElement);

          setPendingAnnotation({
            x,
            y,
            clientY: e.clientY,
            element: `${finalElements.length} elements: ${elementNames}${suffix}`,
            elementPath: "multi-select",
            boundingBox: {
              x: bounds.left,
              y: bounds.top + window.scrollY,
              width: bounds.right - bounds.left,
              height: bounds.bottom - bounds.top,
            },
            isMultiSelect: true,

            fullPath: getFullElementPath(firstElement),
            accessibility: getAccessibilityInfo(firstElement),
            computedStyles: firstElementComputedStylesStr,
            computedStylesObj: firstElementComputedStyles,
            nearbyElements: getNearbyElements(firstElement),
            cssClasses: getElementClasses(firstElement),
            nearbyText: getNearbyText(firstElement),
            sourceFile: detectSourceFile(firstElement),
          });
        } else {

          const width = Math.abs(right - left);
          const height = Math.abs(bottom - top);

          if (width > 20 && height > 20) {
            setPendingAnnotation({
              x,
              y,
              clientY: e.clientY,
              element: "Area selection",
              elementPath: `region at (${Math.round(left)}, ${Math.round(top)})`,
              boundingBox: {
                x: left,
                y: top + window.scrollY,
                width,
                height,
              },
              isMultiSelect: true,
            });
          }
        }
        setHoverInfo(null);
      } else if (wasDragging) {
        justFinishedDragRef.current = true;
      }

      mouseDownPosRef.current = null;
      dragStartRef.current = null;
      setIsDragging(false);

      if (highlightsContainerRef.current) {
        highlightsContainerRef.current.innerHTML = "";
      }
    };

    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, [isActive, isDragging]);

  const fireWebhook = useCallback(
    async (
      event: string,
      payload: Record<string, unknown>,
      force?: boolean,
    ): Promise<boolean> => {

      const targetUrl = settings.webhookUrl || webhookUrl;

      if (!targetUrl || (!settings.webhooksEnabled && !force)) return false;

      try {
        const response = await fetch(targetUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            event,
            timestamp: Date.now(),
            url:
              typeof window !== "undefined" ? window.location.href : undefined,
            ...payload,
          }),
        });
        return response.ok;
      } catch (error) {
        console.warn("[Glass] Webhook failed:", error);
        return false;
      }
    },
    [webhookUrl, settings.webhookUrl, settings.webhooksEnabled],
  );

  const addAnnotation = useCallback(
    (comment: string) => {
      if (!pendingAnnotation) return;

      const newAnnotation: Annotation = {
        id: Date.now().toString(),
        x: pendingAnnotation.x,
        y: pendingAnnotation.y,
        comment,
        element: pendingAnnotation.element,
        elementPath: pendingAnnotation.elementPath,
        timestamp: Date.now(),
        selectedText: pendingAnnotation.selectedText,
        boundingBox: pendingAnnotation.boundingBox,
        nearbyText: pendingAnnotation.nearbyText,
        cssClasses: pendingAnnotation.cssClasses,
        isMultiSelect: pendingAnnotation.isMultiSelect,
        isFixed: pendingAnnotation.isFixed,
        fullPath: pendingAnnotation.fullPath,
        accessibility: pendingAnnotation.accessibility,
        computedStyles: pendingAnnotation.computedStyles,
        nearbyElements: pendingAnnotation.nearbyElements,
        reactComponents: pendingAnnotation.reactComponents,
        sourceFile: pendingAnnotation.sourceFile,
        elementBoundingBoxes: pendingAnnotation.elementBoundingBoxes,

        ...(endpoint && currentSessionId
          ? {
              sessionId: currentSessionId,
              url:
                typeof window !== "undefined"
                  ? window.location.href
                  : undefined,
              status: "pending" as const,
            }
          : {}),
      };

      setAnnotations((prev) => [...prev, newAnnotation]);

      recentlyAddedIdRef.current = newAnnotation.id;
      originalSetTimeout(() => {
        recentlyAddedIdRef.current = null;
      }, 300);

      originalSetTimeout(() => {
        setAnimatedMarkers((prev) => new Set(prev).add(newAnnotation.id));
      }, 250);

      onAnnotationAdd?.(newAnnotation);
      fireWebhook("annotation.add", { annotation: newAnnotation });

      setPendingExiting(true);
      originalSetTimeout(() => {
        setPendingAnnotation(null);
        setPendingExiting(false);
      }, 150);

      window.getSelection()?.removeAllRanges();

      if (endpoint && currentSessionId) {
        const sync = syncAnnotation(endpoint, currentSessionId, newAnnotation);
        annotationSyncsRef.current.set(newAnnotation.id, sync);
        sync
          .then((serverAnnotation) => {
            onAnnotationSynced?.(serverAnnotation);

            if (serverAnnotation.id !== newAnnotation.id) {
              setAnnotations((prev) =>
                prev.map((a) =>
                  a.id === newAnnotation.id
                    ? { ...a, id: serverAnnotation.id }
                    : a,
                ),
              );

              setAnimatedMarkers((prev) => {
                const next = new Set(prev);
                next.delete(newAnnotation.id);
                next.add(serverAnnotation.id);
                return next;
              });
            }
          })
          .catch((error) => {
            console.warn("[Glass] Failed to sync annotation:", error);
          })
          .finally(() => {
            annotationSyncsRef.current.delete(newAnnotation.id);
          });
      }
    },
    [
      pendingAnnotation,
      onAnnotationAdd,
      onAnnotationSynced,
      fireWebhook,
      endpoint,
      currentSessionId,
    ],
  );

  const cancelAnnotation = useCallback(() => {
    setPendingExiting(true);
    originalSetTimeout(() => {
      setPendingAnnotation(null);
      setPendingExiting(false);
    }, 150);
  }, []);

  const deleteAnnotation = useCallback(
    (id: string) => {
      const deletedIndex = annotations.findIndex((a) => a.id === id);
      const deletedAnnotation = annotations[deletedIndex];

      if (editingAnnotation?.id === id) {
        setEditExiting(true);
        originalSetTimeout(() => {
          setEditingAnnotation(null);
          setEditingTargetElement(null);
          setEditingTargetElements([]);
          setEditExiting(false);
        }, 150);
      }

      setDeletingMarkerId(id);
      setExitingMarkers((prev) => new Set(prev).add(id));

      if (deletedAnnotation) {
        onAnnotationDelete?.(deletedAnnotation);
        fireWebhook("annotation.delete", { annotation: deletedAnnotation });
      }

      if (endpoint) {
        deleteAnnotationFromServer(endpoint, id).catch((error) => {
          console.warn(
            "[Glass] Failed to delete annotation from server:",
            error,
          );
        });
      }

      originalSetTimeout(() => {
        setAnnotations((prev) => prev.filter((a) => a.id !== id));
        setExitingMarkers((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setDeletingMarkerId(null);

        if (deletedIndex < annotations.length - 1) {
          setRenumberFrom(deletedIndex);
          originalSetTimeout(() => setRenumberFrom(null), 200);
        }
      }, 150);
    },
    [annotations, editingAnnotation, onAnnotationDelete, fireWebhook, endpoint],
  );

  const handleMarkerHover = useCallback(
    (annotation: Annotation | null) => {
      if (!annotation) {
        setHoveredMarkerId(null);
        setHoveredTargetElement(null);
        setHoveredTargetElements([]);
        return;
      }

      setHoveredMarkerId(annotation.id);

      if (annotation.elementBoundingBoxes?.length) {

        const elements: HTMLElement[] = [];
        for (const bb of annotation.elementBoundingBoxes) {
          const centerX = bb.x + bb.width / 2;
          const centerY = bb.y + bb.height / 2 - window.scrollY;

          const allEls = document.elementsFromPoint(centerX, centerY);
          const el = allEls.find(
            (e) => !e.closest('[data-annotation-marker]') && !e.closest('[data-agentation-root]'),
          ) as HTMLElement | undefined;
          if (el) elements.push(el);
        }
        setHoveredTargetElements(elements);
        setHoveredTargetElement(null);
      } else if (annotation.boundingBox) {

        const bb = annotation.boundingBox;
        const centerX = bb.x + bb.width / 2;
        const centerY = annotation.isFixed
          ? bb.y + bb.height / 2
          : bb.y + bb.height / 2 - window.scrollY;
        const el = deepElementFromPoint(centerX, centerY);

        if (el) {
          const elRect = el.getBoundingClientRect();
          const widthRatio = elRect.width / bb.width;
          const heightRatio = elRect.height / bb.height;

          if (widthRatio < 0.5 || heightRatio < 0.5) {
            setHoveredTargetElement(null);
          } else {
            setHoveredTargetElement(el);
          }
        } else {
          setHoveredTargetElement(null);
        }
        setHoveredTargetElements([]);
      } else {
        setHoveredTargetElement(null);
        setHoveredTargetElements([]);
      }
    },
    [],
  );

  const updateAnnotation = useCallback(
    (newComment: string) => {
      if (!editingAnnotation) return;

      const updatedAnnotation = { ...editingAnnotation, comment: newComment };

      setAnnotations((prev) =>
        prev.map((a) =>
          a.id === editingAnnotation.id ? updatedAnnotation : a,
        ),
      );

      onAnnotationUpdate?.(updatedAnnotation);
      fireWebhook("annotation.update", { annotation: updatedAnnotation });

      if (endpoint) {
        updateAnnotationOnServer(endpoint, editingAnnotation.id, {
          comment: newComment,
        }).catch((error) => {
          console.warn(
            "[Glass] Failed to update annotation on server:",
            error,
          );
        });
      }

      setEditExiting(true);
      originalSetTimeout(() => {
        setEditingAnnotation(null);
        setEditingTargetElement(null);
        setEditingTargetElements([]);
        setEditExiting(false);
      }, 150);
    },
    [editingAnnotation, onAnnotationUpdate, fireWebhook, endpoint],
  );

  const cancelEditAnnotation = useCallback(() => {
    setEditExiting(true);
    originalSetTimeout(() => {
      setEditingAnnotation(null);
      setEditingTargetElement(null);
      setEditingTargetElements([]);
      setEditExiting(false);
    }, 150);
  }, []);

  const clearAll = useCallback(() => {
    const count = annotations.length;
    const hasDesign = designPlacements.length > 0 || !!rearrangeState;
    if (count === 0 && drawStrokes.length === 0 && !hasDesign) return;

    onAnnotationsClear?.(annotations);
    fireWebhook("annotations.clear", { annotations });

    if (endpoint) {
      Promise.all(
        annotations.map((a) =>
          deleteAnnotationFromServer(endpoint, a.id).catch((error) => {
            console.warn(
              "[Glass] Failed to delete annotation from server:",
              error,
            );
          }),
        ),
      );

      for (const [, annotationId] of placementAnnotationMap.current) {
        if (annotationId) {
          deleteAnnotationFromServer(endpoint, annotationId).catch(() => {});
        }
      }
      placementAnnotationMap.current.clear();

      for (const [, annotationId] of rearrangeAnnotationMap.current) {
        if (annotationId) {
          deleteAnnotationFromServer(endpoint, annotationId).catch(() => {});
        }
      }
      rearrangeAnnotationMap.current.clear();
    }

    setIsClearing(true);
    setCleared(true);

    setDrawStrokes([]);
    const canvas = drawCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    if (designPlacements.length > 0 || rearrangeState) {
      setDesignClearSignal(n => n + 1);
      setRearrangeClearSignal(n => n + 1);
      originalSetTimeout(() => {
        setDesignPlacements([]);
        setRearrangeState(null);
      }, 200);
    }
    if (blankCanvas) setBlankCanvas(false);
    if (wireframePurpose) setWireframePurpose("");
    wireframeStashRef.current = { rearrange: null, placements: [] };
    clearWireframeState(pathname);

    const totalAnimationTime = count * 30 + 200;
    originalSetTimeout(() => {
      setAnnotations([]);
      setAnimatedMarkers(new Set());
      try {
        localStorage.removeItem(getStorageKey(pathname));
      } catch {}
      setIsClearing(false);
    }, totalAnimationTime);

    originalSetTimeout(() => setCleared(false), 1500);
  }, [pathname, annotations, drawStrokes, designPlacements, rearrangeState, blankCanvas, wireframePurpose, onAnnotationsClear, fireWebhook, endpoint]);

  const copyOutput = useCallback(async () => {
    const displayUrl =
      typeof window !== "undefined"
        ? window.location.pathname +
          window.location.search +
          window.location.hash
        : pathname;
    const wireframeOnly = isDesignMode && blankCanvas;

    let output: string;
    if (wireframeOnly) {

      if (designPlacements.length === 0 && !rearrangeState && !wireframePurpose) return;
      output = "";
    } else {
      output = generateOutput(
        annotations,
        displayUrl,
        settings.outputDetail,
      );
      if (!output && drawStrokes.length === 0 && designPlacements.length === 0 && !rearrangeState) return;
      if (!output) output = `## Page Feedback: ${displayUrl}\n`;
    }

    if (!wireframeOnly && drawStrokes.length > 0) {

      const linkedDrawingIndices = new Set<number>();
      for (const a of annotations) {
        if (a.drawingIndex != null) linkedDrawingIndices.add(a.drawingIndex);
      }

      const canvas = drawCanvasRef.current;
      if (canvas) canvas.style.visibility = "hidden";

      const strokeDescriptions: string[] = [];
      const scrollY = window.scrollY;
      for (let strokeIdx = 0; strokeIdx < drawStrokes.length; strokeIdx++) {

        if (linkedDrawingIndices.has(strokeIdx)) continue;
        const stroke = drawStrokes[strokeIdx];
        if (stroke.points.length < 2) continue;

        const viewportPoints = stroke.fixed
          ? stroke.points
          : stroke.points.map(p => ({ x: p.x, y: p.y - scrollY }));

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of viewportPoints) {
          minX = Math.min(minX, p.x);
          minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x);
          maxY = Math.max(maxY, p.y);
        }
        const bboxW = maxX - minX;
        const bboxH = maxY - minY;
        const bboxDiag = Math.hypot(bboxW, bboxH);

        const start = viewportPoints[0];
        const end = viewportPoints[viewportPoints.length - 1];
        const startEndDist = Math.hypot(end.x - start.x, end.y - start.y);

        let gesture: "circle" | "box" | "underline" | "arrow" | "drawing";
        const closedLoop = startEndDist < bboxDiag * 0.35;
        const aspectRatio = bboxW / Math.max(bboxH, 1);

        if (closedLoop && bboxDiag > 20) {

          const edgeThreshold = Math.max(bboxW, bboxH) * 0.15;
          let edgePoints = 0;
          for (const p of viewportPoints) {
            const nearLeft = p.x - minX < edgeThreshold;
            const nearRight = maxX - p.x < edgeThreshold;
            const nearTop = p.y - minY < edgeThreshold;
            const nearBottom = maxY - p.y < edgeThreshold;
            if ((nearLeft || nearRight) && (nearTop || nearBottom)) edgePoints++;
          }

          gesture = edgePoints > viewportPoints.length * 0.15 ? "box" : "circle";
        } else if (aspectRatio > 3 && bboxH < 40) {
          gesture = "underline";
        } else if (startEndDist > bboxDiag * 0.5) {
          gesture = "arrow";
        } else {
          gesture = "drawing";
        }

        const sampleCount = Math.min(10, viewportPoints.length);
        const step = Math.max(1, Math.floor(viewportPoints.length / sampleCount));
        const seenElements = new Set<HTMLElement>();
        const elementNames: string[] = [];

        const samplePoints = [start];
        for (let i = step; i < viewportPoints.length - 1; i += step) {
          samplePoints.push(viewportPoints[i]);
        }
        samplePoints.push(end);

        for (const p of samplePoints) {
          const el = deepElementFromPoint(p.x, p.y);
          if (!el || seenElements.has(el)) continue;
          if (closestCrossingShadow(el, "[data-feedback-toolbar]")) continue;
          seenElements.add(el);
          const { name } = identifyElement(el);
          if (!elementNames.includes(name)) {
            elementNames.push(name);
          }
        }

        const region = `${Math.round(minX)},${Math.round(minY)} → ${Math.round(maxX)},${Math.round(maxY)}`;
        let desc: string;

        if ((gesture === "circle" || gesture === "box") && elementNames.length > 0) {
          const verb = gesture === "box" ? "Boxed" : "Circled";
          desc = `${verb} **${elementNames[0]}**${elementNames.length > 1 ? ` (and ${elementNames.slice(1).join(", ")})` : ""} (region: ${region})`;
        } else if (gesture === "underline" && elementNames.length > 0) {
          desc = `Underlined **${elementNames[0]}** (${region})`;
        } else if (gesture === "arrow" && elementNames.length >= 2) {
          desc = `Arrow from **${elementNames[0]}** to **${elementNames[elementNames.length - 1]}** (${Math.round(start.x)},${Math.round(start.y)} → ${Math.round(end.x)},${Math.round(end.y)})`;
        } else if (elementNames.length > 0) {
          desc = `${gesture === "arrow" ? "Arrow" : "Drawing"} near **${elementNames.join("**, **")}** (region: ${region})`;
        } else {
          desc = `Drawing at ${region}`;
        }
        strokeDescriptions.push(desc);
      }

      if (canvas) canvas.style.visibility = "";

      if (strokeDescriptions.length > 0) {
        output += `\n**Drawings:**\n`;
        strokeDescriptions.forEach((d, i) => {
          output += `${i + 1}. ${d}\n`;
        });
      }
    }

    if (designPlacements.length > 0 || (wireframeOnly && wireframePurpose)) {
      output += "\n" + generateDesignOutput(designPlacements, {
        width: window.innerWidth,
        height: window.innerHeight,
      }, { blankCanvas, wireframePurpose: wireframePurpose || undefined }, settings.outputDetail);
    }

    if (rearrangeState) {
      const rearrangeOutput = generateRearrangeOutput(rearrangeState, settings.outputDetail, {
        width: window.innerWidth,
        height: window.innerHeight,
      });
      if (rearrangeOutput) {
        output += "\n" + rearrangeOutput;
      }
    }

    if (copyToClipboard) {
      try {
        await navigator.clipboard.writeText(output);
      } catch {
      }
    }

    onCopy?.(output);

    setCopied(true);
    originalSetTimeout(() => setCopied(false), 2000);

    if (settings.autoClearAfterCopy) {
      originalSetTimeout(() => clearAll(), 500);
    }
  }, [
    annotations,
    drawStrokes,
    designPlacements,
    rearrangeState,
    blankCanvas,
    isDesignMode,
    canvasPurpose,
    wireframePurpose,
    pathname,
    settings.outputDetail,
    effectiveReactMode,
    settings.autoClearAfterCopy,
    clearAll,
    copyToClipboard,
    onCopy,
  ]);

  const sendToWebhook = useCallback(async () => {
    const displayUrl =
      typeof window !== "undefined"
        ? window.location.pathname +
          window.location.search +
          window.location.hash
        : pathname;
    let output = generateOutput(
      annotations,
      displayUrl,
      settings.outputDetail,
    );
    if (!output && designPlacements.length === 0 && !rearrangeState) return;
    if (!output) output = `## Page Feedback: ${displayUrl}\n`;

    if (designPlacements.length > 0) {
      output += "\n" + generateDesignOutput(designPlacements, {
        width: window.innerWidth,
        height: window.innerHeight,
      }, { blankCanvas, wireframePurpose: wireframePurpose || undefined }, settings.outputDetail);
    }

    if (rearrangeState) {
      const rearrangeOutput = generateRearrangeOutput(rearrangeState, settings.outputDetail, {
        width: window.innerWidth,
        height: window.innerHeight,
      });
      if (rearrangeOutput) {
        output += "\n" + rearrangeOutput;
      }
    }

    setSendState("sending");

    await new Promise((resolve) => originalSetTimeout(resolve, 150));

    const pendingSyncs = annotations
      .map((annotation) => annotationSyncsRef.current.get(annotation.id))
      .filter((sync): sync is Promise<Annotation> => Boolean(sync));
    const syncResults = await Promise.allSettled(pendingSyncs);
    if (syncResults.some((result) => result.status === "rejected")) {
      setSendState("failed");
      originalSetTimeout(() => setSendState("idle"), 2500);
      return;
    }

    if (onSubmit) {
      onSubmit(output, annotations);
    }

    const success = await fireWebhook("submit", { output, annotations }, true);

    setSendState(success ? "sent" : "failed");
    originalSetTimeout(() => setSendState("idle"), 2500);

    if (success && settings.autoClearAfterCopy) {
      originalSetTimeout(() => clearAll(), 500);
    }
  }, [
    onSubmit,
    fireWebhook,
    annotations,
    designPlacements,
    rearrangeState,
    blankCanvas,
    canvasPurpose,
    pathname,
    settings.outputDetail,
    effectiveReactMode,
    settings.autoClearAfterCopy,
    clearAll,
  ]);

  useEffect(() => {
    if (!dragStartPos) return;

    const DRAG_THRESHOLD = 10;

    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - dragStartPos.x;
      const deltaY = e.clientY - dragStartPos.y;
      const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

      if (!isDraggingToolbar && distance > DRAG_THRESHOLD) {
        setIsDraggingToolbar(true);
      }

      if (isDraggingToolbar || distance > DRAG_THRESHOLD) {

        let newX = dragStartPos.toolbarX + deltaX;
        let newY = dragStartPos.toolbarY + deltaY;

        const padding = 20;
        const wrapperWidth = 337;
        const toolbarHeight = 44;

        const contentWidth = isActive
          ? connectionStatus === "connected"
            ? 297
            : 257
          : 44;

        const contentOffset = wrapperWidth - contentWidth;

        const minX = padding - contentOffset;

        const maxX = window.innerWidth - padding - wrapperWidth;

        newX = Math.max(minX, Math.min(maxX, newX));
        newY = Math.max(
          padding,
          Math.min(window.innerHeight - toolbarHeight - padding, newY),
        );

        setToolbarPosition({ x: newX, y: newY });
      }
    };

    const handleMouseUp = () => {

      if (isDraggingToolbar) {
        justFinishedToolbarDragRef.current = true;
      }
      setIsDraggingToolbar(false);
      setDragStartPos(null);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [dragStartPos, isDraggingToolbar, isActive, connectionStatus]);

  const handleToolbarMouseDown = useCallback(
    (e: React.MouseEvent) => {

      if (
        (e.target as HTMLElement).closest("button") ||
        (e.target as HTMLElement).closest('[data-agentation-settings-panel]')
      ) {
        return;
      }

      const toolbarParent = (e.currentTarget as HTMLElement).parentElement;
      if (!toolbarParent) return;

      const rect = toolbarParent.getBoundingClientRect();
      const currentX = toolbarPosition?.x ?? rect.left;
      const currentY = toolbarPosition?.y ?? rect.top;

      setDragStartPos({
        x: e.clientX,
        y: e.clientY,
        toolbarX: currentX,
        toolbarY: currentY,
      });
    },
    [toolbarPosition],
  );

  useEffect(() => {
    if (!toolbarPosition) return;

    const constrainPosition = () => {
      const padding = 20;
      const wrapperWidth = 337;
      const toolbarHeight = 44;

      let newX = toolbarPosition.x;
      let newY = toolbarPosition.y;

      const contentWidth = isActive
        ? connectionStatus === "connected"
          ? 297
          : 257
        : 44;

      const contentOffset = wrapperWidth - contentWidth;

      const minX = padding - contentOffset;

      const maxX = window.innerWidth - padding - wrapperWidth;

      newX = Math.max(minX, Math.min(maxX, newX));
      newY = Math.max(
        padding,
        Math.min(window.innerHeight - toolbarHeight - padding, newY),
      );

      if (newX !== toolbarPosition.x || newY !== toolbarPosition.y) {
        setToolbarPosition({ x: newX, y: newY });
      }
    };

    constrainPosition();

    window.addEventListener("resize", constrainPosition);
    return () => window.removeEventListener("resize", constrainPosition);
  }, [toolbarPosition, isActive, connectionStatus]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {

      const target = e.target as HTMLElement;
      const isTyping =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable;

      if (e.key === "Escape") {

        if (isDesignMode) {
          if (activeDesignComponent) {
            setActiveDesignComponent(null);
          } else {
            closeDesignMode();
          }
          return;
        }

        if (isDrawMode) {
          setIsDrawMode(false);
          return;
        }

        if (pendingMultiSelectElements.length > 0) {
          setPendingMultiSelectElements([]);
          return;
        }
        if (pendingAnnotation) {
        } else if (isActive) {
          hideTooltipsUntilMouseLeave();
          setIsActive(false);
        }
      }

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        hideTooltipsUntilMouseLeave();
        if (isActive) {
          deactivate();
        } else {
          setIsActive(true);
        }
        return;
      }

      if (isTyping || e.metaKey || e.ctrlKey) return;

      if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        hideTooltipsUntilMouseLeave();
        toggleFreeze();
      }

      if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        hideTooltipsUntilMouseLeave();
        if (isDrawMode) setIsDrawMode(false);
        if (showSettings) setShowSettings(false);
        if (pendingAnnotation) cancelAnnotation();
        if (isDesignMode) {
          closeDesignMode();
        } else {
          setIsDesignMode(true);
        }
      }

      if (e.key === "h" || e.key === "H") {
        if (annotations.length > 0) {
          e.preventDefault();
          hideTooltipsUntilMouseLeave();
          setShowMarkers((prev) => !prev);
        }
      }

      if (e.key === "c" || e.key === "C") {
        if (annotations.length > 0 || designPlacements.length > 0 || rearrangeState) {
          e.preventDefault();
          hideTooltipsUntilMouseLeave();
          copyOutput();
        }
      }

      if (e.key === "x" || e.key === "X") {
        if (annotations.length > 0 || designPlacements.length > 0 || rearrangeState) {
          e.preventDefault();
          hideTooltipsUntilMouseLeave();
          clearAll();
          if (designPlacements.length > 0) setDesignPlacements([]);
          if (rearrangeState) setRearrangeState(null);
        }
      }

      if (e.key === "s" || e.key === "S") {
        const hasValidWebhook =
          isValidUrl(settings.webhookUrl) || isValidUrl(webhookUrl || "");
        if (
          annotations.length > 0 &&
          hasValidWebhook &&
          sendState === "idle"
        ) {
          e.preventDefault();
          hideTooltipsUntilMouseLeave();
          sendToWebhook();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    isActive,
    isDrawMode,
    isDesignMode,
    activeDesignComponent,
    designPlacements,
    rearrangeState,
    pendingAnnotation,
    annotations.length,
    settings.webhookUrl,
    webhookUrl,
    sendState,
    sendToWebhook,
    toggleFreeze,
    copyOutput,
    clearAll,
    pendingMultiSelectElements,
  ]);

  if (!mounted) return null;
  if (isToolbarHidden) return null;

  const hasAnnotations = annotations.length > 0;

  const visibleAnnotations = annotations.filter(
    (a) => !exitingMarkers.has(a.id) && a.kind !== "placement" && a.kind !== "rearrange",
  );
  const hasVisibleAnnotations = visibleAnnotations.length > 0;
  const exitingAnnotationsList = annotations.filter((a) =>
    exitingMarkers.has(a.id),
  );

  const getTooltipPosition = (annotation: Annotation): React.CSSProperties => {

    const tooltipMaxWidth = 200;
    const tooltipEstimatedHeight = 80;
    const markerSize = 22;
    const gap = 10;

    const markerX = (annotation.x / 100) * window.innerWidth;
    const markerY =
      typeof annotation.y === "string"
        ? parseFloat(annotation.y)
        : annotation.y;

    const styles: React.CSSProperties = {};

    const spaceBelow = window.innerHeight - markerY - markerSize - gap;
    if (spaceBelow < tooltipEstimatedHeight) {

      styles.top = "auto";
      styles.bottom = `calc(100% + ${gap}px)`;
    }

    const centerX = markerX - tooltipMaxWidth / 2;
    const edgePadding = 10;

    if (centerX < edgePadding) {

      const offset = edgePadding - centerX;
      styles.left = `calc(50% + ${offset}px)`;
    } else if (centerX + tooltipMaxWidth > window.innerWidth - edgePadding) {

      const overflow =
        centerX + tooltipMaxWidth - (window.innerWidth - edgePadding);
      styles.left = `calc(50% - ${overflow}px)`;
    }

    return styles;
  };

  return createPortal(
    <div ref={portalWrapperRef} style={{ display: "contents" }} data-agentation-theme={isDarkMode ? "dark" : "light"} data-agentation-accent={settings.annotationColorId} data-agentation-root="">

      <div
        className={`${styles.toolbar}${userClassName ? ` ${userClassName}` : ""}`}
        data-feedback-toolbar
        data-agentation-toolbar
        style={
          toolbarPosition
            ? {
                left: toolbarPosition.x,
                top: toolbarPosition.y,
                right: "auto",
                bottom: "auto",
              }
            : undefined
        }
      >
        {}
        <div
          className={`${styles.toolbarContainer} ${isActive ? styles.expanded : styles.collapsed} ${showEntranceAnimation ? styles.entrance : ""} ${isToolbarHiding ? styles.hiding : ""} ${!settings.webhooksEnabled && (isValidUrl(settings.webhookUrl) || isValidUrl(webhookUrl || "")) ? styles.serverConnected : ""}`}
          onClick={
            !isActive
              ? (e) => {

                  if (justFinishedToolbarDragRef.current) {
                    justFinishedToolbarDragRef.current = false;
                    e.preventDefault();
                    return;
                  }
                  setIsActive(true);
                }
              : undefined
          }
          onMouseDown={handleToolbarMouseDown}
          role={!isActive ? "button" : undefined}
          tabIndex={!isActive ? 0 : -1}
          title={!isActive ? "Start feedback mode" : undefined}
        >

          <div
            className={`${styles.toggleContent} ${!isActive ? styles.visible : styles.hidden}`}
          >
            <IconListSparkle size={24} />
            {hasVisibleAnnotations && (
              <span
                className={`${styles.badge} ${isActive ? styles.fadeOut : ""} ${showEntranceAnimation ? styles.entrance : ""}`}
              >
                {visibleAnnotations.length}
              </span>
            )}
          </div>

          <div
            className={`${styles.controlsContent} ${isActive ? styles.visible : styles.hidden} ${
              toolbarPosition && toolbarPosition.y < 100
                ? styles.tooltipBelow
                : ""
            } ${tooltipsHidden || showSettings ? styles.tooltipsHidden : ""} ${tooltipSessionActive ? styles.tooltipsInSession : ""}`}
            onMouseEnter={handleControlsMouseEnter}
            onMouseLeave={handleControlsMouseLeave}
          >
            <div
              className={`${styles.buttonWrapper} ${
                toolbarPosition && toolbarPosition.x < 120
                  ? styles.buttonWrapperAlignLeft
                  : ""
              }`}
            >
              <button
                className={styles.controlButton}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  toggleFreeze();
                }}
                data-active={isFrozen}
              >
                <IconPausePlayAnimated size={24} isPaused={isFrozen} />
              </button>
              <span className={styles.buttonTooltip}>
                {isFrozen ? "Resume animations" : "Pause animations"}
                <span className={styles.shortcut}>P</span>
              </span>
            </div>

            <div className={styles.buttonWrapper}>
              <button
                className={`${styles.controlButton} ${!isDarkMode ? styles.light : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  if (isDrawMode) setIsDrawMode(false);
                  if (showSettings) setShowSettings(false);
                  if (pendingAnnotation) cancelAnnotation();
                  if (isDesignMode) {
                    closeDesignMode();
                  } else {
                    setIsDesignMode(true);
                  }
                }}
                data-active={isDesignMode}
                style={isDesignMode && blankCanvas ? { color: '#f97316', background: 'rgba(249, 115, 22, 0.25)' } : undefined}
              >
                <IconLayout size={21} />
              </button>
              <span className={styles.buttonTooltip}>
                {isDesignMode ? "Exit layout mode" : "Layout mode"}
                <span className={styles.shortcut}>L</span>
              </span>
            </div>

            <div className={styles.buttonWrapper}>
              <button
                className={styles.controlButton}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  setShowMarkers(!showMarkers);
                }}
                disabled={!hasAnnotations || isDesignMode}
              >
                <IconEyeAnimated size={24} isOpen={showMarkers} />
              </button>
              <span className={styles.buttonTooltip}>
                {showMarkers ? "Hide markers" : "Show markers"}
                <span className={styles.shortcut}>H</span>
              </span>
            </div>

            <div className={styles.buttonWrapper}>
              <button
                className={`${styles.controlButton} ${copied ? styles.statusShowing : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  copyOutput();
                }}
                disabled={isDesignMode && blankCanvas
                  ? designPlacements.length === 0 && !(rearrangeState?.sections?.length)
                  : !hasAnnotations && drawStrokes.length === 0 && designPlacements.length === 0 && !(rearrangeState?.sections?.length)}
                data-active={copied}
              >
                <IconCopyAnimated size={24} copied={copied} tint={isDesignMode && blankCanvas && (designPlacements.length > 0 || !!(rearrangeState?.sections?.length)) ? "#f97316" : undefined} />
              </button>
              <span className={styles.buttonTooltip}>
                {isDesignMode && blankCanvas ? "Copy layout" : "Copy feedback"}
                <span className={styles.shortcut}>C</span>
              </span>
            </div>

            <div
              className={`${styles.buttonWrapper} ${styles.sendButtonWrapper} ${isActive && !settings.webhooksEnabled && (isValidUrl(settings.webhookUrl) || isValidUrl(webhookUrl || "")) ? styles.sendButtonVisible : ""}`}
            >
              <button
                className={`${styles.controlButton} ${sendState === "sent" || sendState === "failed" ? styles.statusShowing : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  sendToWebhook();
                }}
                disabled={
                  !hasAnnotations ||
                  (!isValidUrl(settings.webhookUrl) &&
                    !isValidUrl(webhookUrl || "")) ||
                  sendState === "sending"
                }
                data-no-hover={sendState === "sent" || sendState === "failed"}
                tabIndex={
                  isValidUrl(settings.webhookUrl) ||
                  isValidUrl(webhookUrl || "")
                    ? 0
                    : -1
                }
              >
                <IconSendArrow size={24} state={sendState} />
                {hasAnnotations && sendState === "idle" && (
                  <span
                    className={styles.buttonBadge}
                  >
                    {annotations.length}
                  </span>
                )}
              </button>
              <span className={styles.buttonTooltip}>
                Send Annotations
                <span className={styles.shortcut}>S</span>
              </span>
            </div>

            <div className={styles.buttonWrapper}>
              <button
                className={styles.controlButton}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  clearAll();
                }}
                disabled={!hasAnnotations && drawStrokes.length === 0 && designPlacements.length === 0 && !(rearrangeState?.sections?.length)}
                data-danger
              >
                <IconTrashAlt size={24} />
              </button>
              <span className={styles.buttonTooltip}>
                Clear all
                <span className={styles.shortcut}>X</span>
              </span>
            </div>

            <div className={styles.buttonWrapper}>
              <button
                className={styles.controlButton}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  if (isDesignMode) closeDesignMode();
                  setShowSettings(!showSettings);
                }}
              >
                <IconGear size={24} />
              </button>
              {endpoint && connectionStatus !== "disconnected" && (
                <span
                  className={`${styles.mcpIndicator} ${styles[connectionStatus]} ${showSettings ? styles.hidden : ""}`}
                  title={
                    connectionStatus === "connected"
                      ? "MCP Connected"
                      : "MCP Connecting..."
                  }
                />
              )}
              <span className={styles.buttonTooltip}>Settings</span>
            </div>

            <div
              className={styles.divider}
            />

            <div
              className={`${styles.buttonWrapper} ${
                toolbarPosition &&
                typeof window !== "undefined" &&
                toolbarPosition.x > window.innerWidth - 120
                  ? styles.buttonWrapperAlignRight
                  : ""
              }`}
            >
              <button
                className={styles.controlButton}
                onClick={(e) => {
                  e.stopPropagation();
                  hideTooltipsUntilMouseLeave();
                  deactivate();
                }}
              >
                <IconXmarkLarge size={24} />
              </button>
              <span className={styles.buttonTooltip}>
                Exit
                <span className={styles.shortcut}>Esc</span>
              </span>
            </div>
          </div>

            <DesignPalette
              visible={isDesignMode && isActive}
              activeType={activeDesignComponent}
              onSelect={(type) => {
                setActiveDesignComponent(activeDesignComponent === type ? null : type);
              }}
              isDarkMode={isDarkMode}
              sectionCount={rearrangeState?.sections.length ?? 0}
              onDetectSections={() => {
                const sections = detectPageSections();
                const existing = rearrangeState?.sections ?? [];
                const existingSelectors = new Set(existing.map(s => s.selector));
                const newSections = sections.filter(s => !existingSelectors.has(s.selector));
                const merged = [...existing, ...newSections];
                const mergedOrder = [...(rearrangeState?.originalOrder ?? []), ...newSections.map(s => s.id)];
                setRearrangeState({
                  sections: merged,
                  originalOrder: mergedOrder,
                  detectedAt: Date.now(),
                });
              }}
              placementCount={designPlacements.length}
              onClearPlacements={() => {

                setDesignClearSignal(n => n + 1);
                setRearrangeClearSignal(n => n + 1);
                originalSetTimeout(() => {
                  setRearrangeState({
                    sections: [],
                    originalOrder: [],
                    detectedAt: Date.now(),
                  });
                }, 200);
              }}
              blankCanvas={blankCanvas}
              onBlankCanvasChange={(on) => {
                const emptyRearrange = { sections: [], originalOrder: [], detectedAt: Date.now() };
                if (on) {

                  exploreStashRef.current = { rearrange: rearrangeState, placements: designPlacements };
                  setRearrangeState(wireframeStashRef.current.rearrange || emptyRearrange);
                  setDesignPlacements(wireframeStashRef.current.placements);
                  setActiveDesignComponent(null);
                } else {

                  wireframeStashRef.current = { rearrange: rearrangeState, placements: designPlacements };
                  setRearrangeState(exploreStashRef.current.rearrange || emptyRearrange);
                  setDesignPlacements(exploreStashRef.current.placements);
                }
                setBlankCanvas(on);
              }}
              wireframePurpose={wireframePurpose}
              onWireframePurposeChange={setWireframePurpose}
              Tooltip={HelpTooltip}
              onDragStart={(type, e) => {
                e.preventDefault();
                const def = DEFAULT_SIZES[type];
                let preview: HTMLDivElement | null = null;
                let didDrag = false;
                const startX = e.clientX;
                const startY = e.clientY;

                const toolbar = (e.target as HTMLElement).closest("[data-feedback-toolbar]");
                const toolbarTop = toolbar?.getBoundingClientRect().top ?? window.innerHeight;

                const onMove = (ev: MouseEvent) => {
                  const dx = ev.clientX - startX;
                  const dy = ev.clientY - startY;

                  if (!didDrag && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
                    didDrag = true;
                    preview = document.createElement("div");
                    preview.className = `${designStyles.dragPreview}${blankCanvas ? ` ${designStyles.dragPreviewWireframe}` : ""}`;
                    document.body.appendChild(preview);
                  }

                  if (!preview) return;

                  const dist = Math.max(0, toolbarTop - ev.clientY);
                  const progress = Math.min(1, dist / 180);
                  const eased = 1 - Math.pow(1 - progress, 2);

                  const minW = 28;
                  const minH = 20;
                  const maxW = Math.min(140, def.width * 0.18);
                  const maxH = Math.min(90, def.height * 0.18);
                  const w = minW + (maxW - minW) * eased;
                  const h = minH + (maxH - minH) * eased;

                  preview.style.width = `${w}px`;
                  preview.style.height = `${h}px`;
                  preview.style.left = `${ev.clientX - w / 2}px`;
                  preview.style.top = `${ev.clientY - h / 2}px`;
                  preview.style.opacity = `${0.5 + 0.5 * eased}`;
                  preview.textContent = eased > 0.25 ? type : "";
                };

                const onUp = (ev: MouseEvent) => {
                  window.removeEventListener("mousemove", onMove);
                  window.removeEventListener("mouseup", onUp);
                  if (preview) document.body.removeChild(preview);

                  if (didDrag) {
                    const w = def.width;
                    const h = def.height;
                    const scrollY = window.scrollY;
                    const x = Math.max(0, ev.clientX - w / 2);
                    const y = Math.max(0, ev.clientY + scrollY - h / 2);
                    const placement: DesignPlacement = {
                      id: `dp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                      type,
                      x,
                      y,
                      width: w,
                      height: h,
                      scrollY,
                      timestamp: Date.now(),
                    };
                    setDesignPlacements((prev) => [...prev, placement]);
                    setActiveDesignComponent(null);

                    designSelectedIdsRef.current = new Set();
                    setDesignDeselectSignal(n => n + 1);
                  }
                };

                window.addEventListener("mousemove", onMove);
                window.addEventListener("mouseup", onUp);
              }}
            />

          <SettingsPanel
            settings={settings}
            onSettingsChange={(patch) => setSettings((s) => ({ ...s, ...patch }))}
            isDarkMode={isDarkMode}
            onToggleTheme={toggleTheme}
            isDevMode={isDevMode}
            connectionStatus={connectionStatus}
            endpoint={endpoint}
            isVisible={showSettingsVisible}
            toolbarNearBottom={!!toolbarPosition && toolbarPosition.y < 230}
            settingsPage={settingsPage}
            onSettingsPageChange={setSettingsPage}
            onHideToolbar={hideToolbarTemporarily}
          />
        </div>
      </div>

      {(isDesignMode || designOverlayExiting) && (
        <div
          className={`${designStyles.blankCanvas} ${canvasReady ? designStyles.visible : ""} ${designInteracting ? designStyles.gridActive : ""}`}
          style={{ '--canvas-opacity': canvasOpacity } as React.CSSProperties}
          data-feedback-toolbar
        />
      )}

      {isDesignMode && blankCanvas && canvasReady && (
        <div className={designStyles.wireframeNotice} data-feedback-toolbar>
          <div className={designStyles.wireframeOpacityRow}>
            <span className={designStyles.wireframeOpacityLabel}>Toggle Opacity</span>
            <input
              type="range"
              className={designStyles.wireframeOpacitySlider}
              min={0}
              max={1}
              step={0.01}
              value={canvasOpacity}
              onChange={(e) => setCanvasOpacity(Number(e.target.value))}
            />
          </div>
          <div className={designStyles.wireframeNoticeTitleRow}>
            <span className={designStyles.wireframeNoticeTitle}>Wireframe Mode</span>
            <span className={designStyles.wireframeNoticeDivider} />
            <button
              className={designStyles.wireframeStartOver}
              onClick={() => {
                setDesignClearSignal(n => n + 1);
                setRearrangeState({ sections: [], originalOrder: [], detectedAt: Date.now() });
                wireframeStashRef.current = { rearrange: null, placements: [] };
                setWireframePurpose("");
                clearWireframeState(pathname);
              }}
            >
              Start Over
            </button>
          </div>
          Drag components onto the canvas.<br />Copied output will only include the wireframed layout.
        </div>
      )}

      {(isDesignMode || designOverlayExiting) && (
        <DesignMode
          placements={designPlacements}
          onChange={setDesignPlacements}
          activeComponent={designOverlayExiting ? null : activeDesignComponent}
          onActiveComponentChange={setActiveDesignComponent}
          isDarkMode={isDarkMode}
          exiting={designOverlayExiting}
          onInteractionChange={setDesignInteracting}
          passthrough={!activeDesignComponent}
          extraSnapRects={rearrangeState?.sections.map(s => s.currentRect)}
          deselectSignal={designDeselectSignal}
          clearSignal={designClearSignal}
          wireframe={blankCanvas}
          onSelectionChange={(ids, isShift) => {
            designSelectedIdsRef.current = ids;
            if (!isShift) {
              rearrangeSelectedIdsRef.current = new Set();
              setRearrangeDeselectSignal(n => n + 1);
            }
          }}
          onDragMove={(dx, dy) => {

            const selIds = rearrangeSelectedIdsRef.current;
            if (!selIds.size || !rearrangeState) return;

            if (!crossDragStartRef.current) {
              crossDragStartRef.current = new Map();
              for (const s of rearrangeState.sections) {
                if (selIds.has(s.id)) {
                  crossDragStartRef.current.set(s.id, { x: s.currentRect.x, y: s.currentRect.y });
                }
              }
            }
            for (const s of rearrangeState.sections) {
              if (!selIds.has(s.id)) continue;
              const start = crossDragStartRef.current.get(s.id);
              if (!start) continue;
              const outlineEl = document.querySelector(`[data-rearrange-section="${s.id}"]`) as HTMLElement | null;
              if (outlineEl) outlineEl.style.transform = `translate(${dx}px, ${dy}px)`;
            }
          }}
          onDragEnd={(dx, dy, committed) => {
            const selIds = rearrangeSelectedIdsRef.current;
            const starts = crossDragStartRef.current;
            crossDragStartRef.current = null;
            if (!selIds.size || !rearrangeState || !starts) return;

            for (const id of selIds) {
              const el = document.querySelector(`[data-rearrange-section="${id}"]`) as HTMLElement | null;
              if (el) el.style.transform = "";
            }
            if (committed) {
              setRearrangeState(prev => {
                if (!prev) return prev;
                return {
                  ...prev,
                  sections: prev.sections.map(s => {
                    const start = starts.get(s.id);
                    if (!start) return s;
                    return { ...s, currentRect: { ...s.currentRect, x: Math.max(0, start.x + dx), y: Math.max(0, start.y + dy) } };
                  }),
                };
              });
            }
          }}
        />
      )}

      {(isDesignMode || designOverlayExiting) && rearrangeState && (
        <RearrangeOverlay
          rearrangeState={rearrangeState}
          onChange={setRearrangeState}
          isDarkMode={isDarkMode}
          exiting={designOverlayExiting}
          blankCanvas={blankCanvas}
          extraSnapRects={designPlacements.map(p => ({ x: p.x, y: p.y, width: p.width, height: p.height }))}
          clearSignal={rearrangeClearSignal}
          deselectSignal={rearrangeDeselectSignal}
          onSelectionChange={(ids, isShift) => {
            rearrangeSelectedIdsRef.current = ids;
            if (!isShift) {
              designSelectedIdsRef.current = new Set();
              setDesignDeselectSignal(n => n + 1);
            }
          }}
          onDragMove={(dx, dy) => {

            const selIds = designSelectedIdsRef.current;
            if (!selIds.size) return;

            if (!crossDragStartRef.current) {
              crossDragStartRef.current = new Map();
              for (const p of designPlacements) {
                if (selIds.has(p.id)) {
                  crossDragStartRef.current.set(p.id, { x: p.x, y: p.y });
                }
              }
            }

            for (const id of selIds) {
              const el = document.querySelector(`[data-design-placement="${id}"]`) as HTMLElement | null;
              if (el) el.style.transform = `translate(${dx}px, ${dy}px)`;
            }
          }}
          onDragEnd={(dx, dy, committed) => {
            const selIds = designSelectedIdsRef.current;
            const starts = crossDragStartRef.current;
            crossDragStartRef.current = null;
            if (!selIds.size || !starts) return;

            for (const id of selIds) {
              const el = document.querySelector(`[data-design-placement="${id}"]`) as HTMLElement | null;
              if (el) el.style.transform = "";
            }
            if (committed) {
              setDesignPlacements(prev => prev.map(p => {
                const start = starts.get(p.id);
                if (!start) return p;
                return { ...p, x: Math.max(0, start.x + dx), y: Math.max(0, start.y + dy) };
              }));
            }
          }}
        />
      )}

      <canvas
        ref={drawCanvasRef}
        className={`${styles.drawCanvas} ${isDrawMode ? styles.active : ""}`}
        style={{ opacity: shouldShowMarkers ? 1 : 0, transition: "opacity 0.15s ease" }}
        data-feedback-toolbar
      />

      <div className={styles.markersLayer} data-feedback-toolbar>
        {markersVisible &&
          visibleAnnotations
            .filter((a) => !a.isFixed)
            .map((annotation, layerIndex, arr) => (
              <AnnotationMarker
                key={annotation.id}
                annotation={annotation}
                globalIndex={visibleAnnotations.findIndex((a) => a.id === annotation.id)}
                layerIndex={layerIndex}
                layerSize={arr.length}
                isExiting={markersExiting}
                isClearing={isClearing}
                isAnimated={animatedMarkers.has(annotation.id)}
                isHovered={!markersExiting && hoveredMarkerId === annotation.id}
                isDeleting={deletingMarkerId === annotation.id}
                isEditingAny={!!editingAnnotation}
                renumberFrom={renumberFrom}
                markerClickBehavior={settings.markerClickBehavior}
                tooltipStyle={getTooltipPosition(annotation)}
                onHoverEnter={(a) =>
                  !markersExiting &&
                  a.id !== recentlyAddedIdRef.current &&
                  handleMarkerHover(a)
                }
                onHoverLeave={() => handleMarkerHover(null)}
                onClick={(a) =>
                  settings.markerClickBehavior === "delete"
                    ? deleteAnnotation(a.id)
                    : startEditAnnotation(a)
                }
                onContextMenu={startEditAnnotation}
              />
            ))}
        {markersVisible &&
          !markersExiting &&
          exitingAnnotationsList
            .filter((a) => !a.isFixed)
            .map((a) => <ExitingMarker key={a.id} annotation={a} />)}
      </div>

      <div className={styles.fixedMarkersLayer} data-feedback-toolbar>
        {markersVisible &&
          visibleAnnotations
            .filter((a) => a.isFixed)
            .map((annotation, layerIndex, arr) => (
              <AnnotationMarker
                key={annotation.id}
                annotation={annotation}
                globalIndex={visibleAnnotations.findIndex((a) => a.id === annotation.id)}
                layerIndex={layerIndex}
                layerSize={arr.length}
                isExiting={markersExiting}
                isClearing={isClearing}
                isAnimated={animatedMarkers.has(annotation.id)}
                isHovered={!markersExiting && hoveredMarkerId === annotation.id}
                isDeleting={deletingMarkerId === annotation.id}
                isEditingAny={!!editingAnnotation}
                renumberFrom={renumberFrom}
                markerClickBehavior={settings.markerClickBehavior}
                tooltipStyle={getTooltipPosition(annotation)}
                onHoverEnter={(a) =>
                  !markersExiting &&
                  a.id !== recentlyAddedIdRef.current &&
                  handleMarkerHover(a)
                }
                onHoverLeave={() => handleMarkerHover(null)}
                onClick={(a) =>
                  settings.markerClickBehavior === "delete"
                    ? deleteAnnotation(a.id)
                    : startEditAnnotation(a)
                }
                onContextMenu={startEditAnnotation}
              />
            ))}
        {markersVisible &&
          !markersExiting &&
          exitingAnnotationsList
            .filter((a) => a.isFixed)
            .map((a) => <ExitingMarker key={a.id} annotation={a} fixed />)}
      </div>

      {isActive && (
        <div
          className={styles.overlay}
          data-feedback-toolbar
          style={
            pendingAnnotation || editingAnnotation
              ? { zIndex: 99999 }
              : undefined
          }
        >

          {hoverInfo?.rect &&
            !pendingAnnotation &&
            !isScrolling &&
            !isDragging && (
              <div
                className={`${styles.hoverHighlight} ${styles.enter}`}
                style={{
                  left: hoverInfo.rect.left,
                  top: hoverInfo.rect.top,
                  width: hoverInfo.rect.width,
                  height: hoverInfo.rect.height,
                  borderColor: "color-mix(in srgb, var(--agentation-color-accent) 50%, transparent)",
                  backgroundColor: "color-mix(in srgb, var(--agentation-color-accent) 4%, transparent)",
                }}
              />
            )}

          {pendingMultiSelectElements
            .filter((item) => document.contains(item.element))
            .map((item, index) => {
              const rect = item.element.getBoundingClientRect();

              const isMulti = pendingMultiSelectElements.length > 1;
              return (
                <div
                  key={index}
                  className={
                    isMulti
                      ? styles.multiSelectOutline
                      : styles.singleSelectOutline
                  }
                  style={{
                    position: "fixed",
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                    ...(isMulti
                      ? {}
                      : {
                          borderColor: "color-mix(in srgb, var(--agentation-color-accent) 60%, transparent)",
                          backgroundColor: "color-mix(in srgb, var(--agentation-color-accent) 5%, transparent)",
                        }),
                  }}
                />
              );
            })}

          {hoveredMarkerId &&
            !pendingAnnotation &&
            (() => {
              const hoveredAnnotation = annotations.find(
                (a) => a.id === hoveredMarkerId,
              );
              if (!hoveredAnnotation?.boundingBox) return null;

              if (hoveredAnnotation.elementBoundingBoxes?.length) {

                if (hoveredTargetElements.length > 0) {
                  return hoveredTargetElements
                    .filter((el) => document.contains(el))
                    .map((el, index) => {
                      const rect = el.getBoundingClientRect();
                      return (
                        <div
                          key={`hover-outline-live-${index}`}
                          className={`${styles.multiSelectOutline} ${styles.enter}`}
                          style={{
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                          }}
                        />
                      );
                    });
                }

                return hoveredAnnotation.elementBoundingBoxes.map(
                  (bb, index) => (
                    <div
                      key={`hover-outline-${index}`}
                      className={`${styles.multiSelectOutline} ${styles.enter}`}
                      style={{
                        left: bb.x,
                        top: bb.y - scrollY,
                        width: bb.width,
                        height: bb.height,
                      }}
                    />
                  ),
                );
              }

              const rect =
                hoveredTargetElement && document.contains(hoveredTargetElement)
                  ? hoveredTargetElement.getBoundingClientRect()
                  : null;

              const bb = rect
                ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
                : {
                    x: hoveredAnnotation.boundingBox.x,
                    y: hoveredAnnotation.isFixed
                      ? hoveredAnnotation.boundingBox.y
                      : hoveredAnnotation.boundingBox.y - scrollY,
                    width: hoveredAnnotation.boundingBox.width,
                    height: hoveredAnnotation.boundingBox.height,
                  };

              const isMulti = hoveredAnnotation.isMultiSelect;
              return (
                <div
                  className={`${isMulti ? styles.multiSelectOutline : styles.singleSelectOutline} ${styles.enter}`}
                  style={{
                    left: bb.x,
                    top: bb.y,
                    width: bb.width,
                    height: bb.height,
                    ...(isMulti
                      ? {}
                      : {
                          borderColor: "color-mix(in srgb, var(--agentation-color-accent) 60%, transparent)",
                          backgroundColor: "color-mix(in srgb, var(--agentation-color-accent) 5%, transparent)",
                        }),
                  }}
                />
              );
            })()}

          {hoverInfo && !pendingAnnotation && !isScrolling && !isDragging && (
            <div
              className={`${styles.hoverTooltip} ${styles.enter}`}
              style={{
                left: Math.max(
                  8,
                  Math.min(hoverPosition.x, window.innerWidth - 100),
                ),
                top: Math.max(
                  hoverPosition.y - (hoverInfo.reactComponents ? 48 : 32),
                  8,
                ),
              }}
            >
              {hoverInfo.reactComponents && (
                <div className={styles.hoverReactPath}>
                  {hoverInfo.reactComponents}
                </div>
              )}
              <div className={styles.hoverElementName}>
                {hoverInfo.elementName}
              </div>
            </div>
          )}

          {pendingAnnotation && (
            <>

              {pendingAnnotation.multiSelectElements?.length
                ?
                  pendingAnnotation.multiSelectElements
                    .filter((el) => document.contains(el))
                    .map((el, index) => {
                      const rect = el.getBoundingClientRect();
                      return (
                        <div
                          key={`pending-multi-${index}`}
                          className={`${styles.multiSelectOutline} ${pendingExiting ? styles.exit : styles.enter}`}
                          style={{
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                          }}
                        />
                      );
                    })
                :
                  pendingAnnotation.targetElement &&
                  document.contains(pendingAnnotation.targetElement)
                    ?
                      (() => {
                        const rect =
                          pendingAnnotation.targetElement!.getBoundingClientRect();
                        return (
                          <div
                            className={`${styles.singleSelectOutline} ${pendingExiting ? styles.exit : styles.enter}`}
                            style={{
                              left: rect.left,
                              top: rect.top,
                              width: rect.width,
                              height: rect.height,
                              borderColor: "color-mix(in srgb, var(--agentation-color-accent) 60%, transparent)",
                              backgroundColor: "color-mix(in srgb, var(--agentation-color-accent) 5%, transparent)",
                            }}
                          />
                        );
                      })()
                    :
                      pendingAnnotation.boundingBox && (
                        <div
                          className={`${pendingAnnotation.isMultiSelect ? styles.multiSelectOutline : styles.singleSelectOutline} ${pendingExiting ? styles.exit : styles.enter}`}
                          style={{
                            left: pendingAnnotation.boundingBox.x,
                            top: pendingAnnotation.boundingBox.y - scrollY,
                            width: pendingAnnotation.boundingBox.width,
                            height: pendingAnnotation.boundingBox.height,
                            ...(pendingAnnotation.isMultiSelect
                              ? {}
                              : {
                                  borderColor: "color-mix(in srgb, var(--agentation-color-accent) 60%, transparent)",
                                  backgroundColor: "color-mix(in srgb, var(--agentation-color-accent) 5%, transparent)",
                                }),
                          }}
                        />
                      )}

              {(() => {

                const markerX = pendingAnnotation.x;
                const markerY = pendingAnnotation.isFixed
                  ? pendingAnnotation.y
                  : pendingAnnotation.y - scrollY;

                return (
                  <>
                    <PendingMarker
                      x={markerX}
                      y={markerY}
                      isMultiSelect={pendingAnnotation.isMultiSelect}
                      isExiting={pendingExiting}
                    />

                    <AnnotationPopupCSS
                      ref={popupRef}
                      element={pendingAnnotation.element}
                      selectedText={pendingAnnotation.selectedText}
                      computedStyles={pendingAnnotation.computedStylesObj}
                      placeholder={
                        pendingAnnotation.element === "Area selection"
                          ? "What should change in this area?"
                          : pendingAnnotation.isMultiSelect
                            ? "Feedback for this group of elements..."
                            : "What should change?"
                      }
                      onSubmit={addAnnotation}
                      onCancel={cancelAnnotation}
                      isExiting={pendingExiting}
                      lightMode={!isDarkMode}
                      accentColor={
                        pendingAnnotation.isMultiSelect
                          ? "var(--agentation-color-green)"
                          : "var(--agentation-color-accent)"
                      }
                      style={{

                        left: Math.max(
                          160,
                          Math.min(
                            window.innerWidth - 160,
                            (markerX / 100) * window.innerWidth,
                          ),
                        ),

                        ...(markerY > window.innerHeight - 290
                          ? { bottom: window.innerHeight - markerY + 20 }
                          : { top: markerY + 20 }),
                      }}
                    />
                  </>
                );
              })()}
            </>
          )}

          {editingAnnotation && (
            <>

              {editingAnnotation.elementBoundingBoxes?.length
                ?
                  (() => {

                    if (editingTargetElements.length > 0) {
                      return editingTargetElements
                        .filter((el) => document.contains(el))
                        .map((el, index) => {
                          const rect = el.getBoundingClientRect();
                          return (
                            <div
                              key={`edit-multi-live-${index}`}
                              className={`${styles.multiSelectOutline} ${styles.enter}`}
                              style={{
                                left: rect.left,
                                top: rect.top,
                                width: rect.width,
                                height: rect.height,
                              }}
                            />
                          );
                        });
                    }

                    return editingAnnotation.elementBoundingBoxes!.map(
                      (bb, index) => (
                        <div
                          key={`edit-multi-${index}`}
                          className={`${styles.multiSelectOutline} ${styles.enter}`}
                          style={{
                            left: bb.x,
                            top: bb.y - scrollY,
                            width: bb.width,
                            height: bb.height,
                          }}
                        />
                      ),
                    );
                  })()
                :
                  (() => {

                    const rect =
                      editingTargetElement &&
                      document.contains(editingTargetElement)
                        ? editingTargetElement.getBoundingClientRect()
                        : null;

                    const bb = rect
                      ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
                      : editingAnnotation.boundingBox
                        ? {
                            x: editingAnnotation.boundingBox.x,
                            y: editingAnnotation.isFixed
                              ? editingAnnotation.boundingBox.y
                              : editingAnnotation.boundingBox.y - scrollY,
                            width: editingAnnotation.boundingBox.width,
                            height: editingAnnotation.boundingBox.height,
                          }
                        : null;

                    if (!bb) return null;

                    return (
                      <div
                        className={`${editingAnnotation.isMultiSelect ? styles.multiSelectOutline : styles.singleSelectOutline} ${styles.enter}`}
                        style={{
                          left: bb.x,
                          top: bb.y,
                          width: bb.width,
                          height: bb.height,
                          ...(editingAnnotation.isMultiSelect
                            ? {}
                            : {
                                borderColor: "color-mix(in srgb, var(--agentation-color-accent) 60%, transparent)",
                                backgroundColor: "color-mix(in srgb, var(--agentation-color-accent) 5%, transparent)",
                              }),
                        }}
                      />
                    );
                  })()}

              <AnnotationPopupCSS
                ref={editPopupRef}
                element={editingAnnotation.element}
                selectedText={editingAnnotation.selectedText}
                computedStyles={parseComputedStylesString(
                  editingAnnotation.computedStyles,
                )}
                placeholder="Edit your feedback..."
                initialValue={editingAnnotation.comment}
                submitLabel="Save"
                onSubmit={updateAnnotation}
                onCancel={cancelEditAnnotation}
                onDelete={() => deleteAnnotation(editingAnnotation.id)}
                isExiting={editExiting}
                lightMode={!isDarkMode}
                accentColor={
                  editingAnnotation.isMultiSelect
                    ? "var(--agentation-color-green)"
                    : "var(--agentation-color-accent)"
                }
                style={(() => {
                  const markerY = editingAnnotation.isFixed
                    ? editingAnnotation.y
                    : editingAnnotation.y - scrollY;
                  return {

                    left: Math.max(
                      160,
                      Math.min(
                        window.innerWidth - 160,
                        (editingAnnotation.x / 100) * window.innerWidth,
                      ),
                    ),

                    ...(markerY > window.innerHeight - 290
                      ? { bottom: window.innerHeight - markerY + 20 }
                      : { top: markerY + 20 }),
                  };
                })()}
              />
            </>
          )}

          {isDragging && (
            <>
              <div ref={dragRectRef} className={styles.dragSelection} />
              <div
                ref={highlightsContainerRef}
                className={styles.highlightsContainer}
              />
            </>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}

export default PageFeedbackToolbarCSS;
