
import { createHash } from "crypto";
import type {
  Organization,
  User,
  UserRole,
  ApiKey,
  UserContext,
  Session,
  SessionWithAnnotations,
  Annotation,
} from "../types.js";

export type { TenantStore } from "./sqlite.js";

let _tenantStore: import("./sqlite.js").TenantStore | null = null;

export function getTenantStore(): import("./sqlite.js").TenantStore {
  if (!_tenantStore) {
    _tenantStore = initializeTenantStore();
  }
  return _tenantStore;
}

function initializeTenantStore(): import("./sqlite.js").TenantStore {
  try {
    const { createTenantStore } = require("./sqlite.js");
    const store = createTenantStore();
    process.stderr.write("[TenantStore] Initialized tenant store\n");
    return store;
  } catch (err) {
    console.error("[TenantStore] Failed to initialize:", (err as Error).message);
    throw err;
  }
}

export function resetTenantStore(): void {
  if (_tenantStore) {
    _tenantStore.close();
    _tenantStore = null;
  }
}

export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex");
}

export function isValidApiKeyFormat(key: string): boolean {
  return key.startsWith("sk_live_") && key.length > 20;
}

export function createUserContext(user: User): UserContext {
  return {
    userId: user.id,
    orgId: user.orgId,
    email: user.email,
    role: user.role,
  };
}

export function createOrganization(name: string): Organization {
  return getTenantStore().createOrganization(name);
}

export function getOrganization(id: string): Organization | undefined {
  return getTenantStore().getOrganization(id);
}

export function createUser(email: string, orgId: string, role?: UserRole): User {
  return getTenantStore().createUser(email, orgId, role);
}

export function getUser(id: string): User | undefined {
  return getTenantStore().getUser(id);
}

export function getUserByEmail(email: string): User | undefined {
  return getTenantStore().getUserByEmail(email);
}

export function getUsersByOrg(orgId: string): User[] {
  return getTenantStore().getUsersByOrg(orgId);
}

export function createApiKey(
  userId: string,
  name: string,
  expiresAt?: string
): { apiKey: ApiKey; rawKey: string } {
  return getTenantStore().createApiKey(userId, name, expiresAt);
}

export function getApiKeyByHash(hash: string): ApiKey | undefined {
  return getTenantStore().getApiKeyByHash(hash);
}

export function listApiKeys(userId: string): ApiKey[] {
  return getTenantStore().listApiKeys(userId);
}

export function deleteApiKey(id: string): boolean {
  return getTenantStore().deleteApiKey(id);
}

export function updateApiKeyLastUsed(id: string): void {
  return getTenantStore().updateApiKeyLastUsed(id);
}

export function createSessionForUser(
  userId: string,
  url: string,
  projectId?: string
): Session {
  return getTenantStore().createSessionForUser(userId, url, projectId);
}

export function listSessionsForUser(userId: string): Session[] {
  return getTenantStore().listSessionsForUser(userId);
}

export function getSessionForUser(
  userId: string,
  sessionId: string
): Session | undefined {
  return getTenantStore().getSessionForUser(userId, sessionId);
}

export function getSessionWithAnnotationsForUser(
  userId: string,
  sessionId: string
): SessionWithAnnotations | undefined {
  return getTenantStore().getSessionWithAnnotationsForUser(userId, sessionId);
}

export function getPendingAnnotationsForUser(
  userId: string,
  sessionId: string
): Annotation[] {
  return getTenantStore().getPendingAnnotationsForUser(userId, sessionId);
}

export function getAllPendingForUser(userId: string): Annotation[] {
  return getTenantStore().getAllPendingForUser(userId);
}
