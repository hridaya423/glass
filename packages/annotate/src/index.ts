
export { PageFeedbackToolbarCSS as GlassToolbar } from "./components/page-toolbar-css";
export { PageFeedbackToolbarCSS } from "./components/page-toolbar-css";
export type { DemoAnnotation, GlassToolbarProps } from "./components/page-toolbar-css";

export { AnnotationPopupCSS } from "./components/annotation-popup-css";
export type {
  AnnotationPopupCSSProps,
  AnnotationPopupCSSHandle,
} from "./components/annotation-popup-css";

export * from "./components/icons";

export {
  identifyElement,
  identifyAnimationElement,
  getElementPath,
  getNearbyText,
  getElementClasses,
  isInShadowDOM,
  getShadowHost,
  closestCrossingShadow,
} from "./utils/element-identification";

export {
  loadAnnotations,
  saveAnnotations,
  getStorageKey,
} from "./utils/storage";

export type { Annotation } from "./types";

export * as Glass from "./glass/index.js";

export {
  GlassClient,
  GlassError,
  useGlassVoice,
  useGlassUpdates,
  TranscriptChip,
  VoiceRecorder,
  attachHotkey,
  matchesHotkey,
  allowsHotkey,
  pickMimeType,
  DEFAULT_HOTKEY,
  DEFAULT_BASE_URL,
  UNDO_WINDOW_MS,
} from "./glass/index.js";
