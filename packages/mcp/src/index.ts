
export { startHttpServer, startMcpServer } from "./server/index.js";

export {
  getStore,
  store,
  createSession,
  getSession,
  getSessionWithAnnotations,
  updateSessionStatus,
  listSessions,
  addAnnotation,
  getAnnotation,
  updateAnnotation,
  updateAnnotationStatus,
  addThreadMessage,
  getPendingAnnotations,
  getSessionAnnotations,
  deleteAnnotation,
  getEventsSince,
  clearAll,
} from "./server/store.js";

export { eventBus, userEventBus } from "./server/events.js";

export {
  getTenantStore,
  resetTenantStore,
  hashApiKey,
  isValidApiKeyFormat,
  createUserContext,
  createOrganization,
  getOrganization,
  createUser,
  getUser,
  getUserByEmail,
  getUsersByOrg,
  createApiKey,
  getApiKeyByHash,
  listApiKeys,
  deleteApiKey,
  updateApiKeyLastUsed,
  createSessionForUser,
  listSessionsForUser,
  getSessionForUser,
  getSessionWithAnnotationsForUser,
  getPendingAnnotationsForUser,
  getAllPendingForUser,
} from "./server/tenant-store.js";
export type { TenantStore } from "./server/tenant-store.js";

export type {
  Annotation,
  AnnotationIntent,
  AnnotationSeverity,
  AnnotationStatus,
  Session,
  SessionStatus,
  SessionWithAnnotations,
  ThreadMessage,
  AFSEventType,
  ActionRequest,
  AFSEvent,
  AFSStore,
  Organization,
  User,
  UserRole,
  ApiKey,
  UserContext,
} from "./types.js";
