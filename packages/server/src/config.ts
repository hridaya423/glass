
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const DEFAULT_PORT = 4747;

export function glassHome(): string {
  return join(homedir(), ".glass");
}

export function tokenPath(): string {
  return join(glassHome(), "token");
}

export function dbPath(): string {
  return join(glassHome(), "store.db");
}

export function ensureGlassHome(): void {
  const dir = glassHome();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

export function readOrCreateToken(): string {
  ensureGlassHome();
  const p = tokenPath();
  if (existsSync(p)) {
    const existing = readFileSync(p, "utf8").trim();
    if (existing) return existing;
  }
  const token = randomBytes(32).toString("hex");
  writeFileSync(p, token, { mode: 0o600 });
  try {
    chmodSync(p, 0o600);
  } catch {
  }
  return token;
}

export type AgentPermissionMode = "skip" | "accept-edits";

export type ServerConfig = {
  port: number;
  host: string;
  token: string;
  workspace: string;
  agent: string;
  agentPermissions: AgentPermissionMode;
  transcribe: string;
  verify: boolean;
  cloudPlanUrl?: string;
};

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const perms = overrides.agentPermissions ?? process.env.GLASS_AGY_PERMISSIONS ?? "skip";
  const cloudPlanUrl = overrides.cloudPlanUrl ?? process.env.GLASS_CLOUD_RUN_URL;
  return {
    port: overrides.port ?? Number(process.env.GLASS_PORT ?? DEFAULT_PORT),
    host: "127.0.0.1",
    token: overrides.token ?? process.env.GLASS_TOKEN ?? readOrCreateToken(),
    workspace: resolve(overrides.workspace ?? process.env.GLASS_WORKSPACE ?? process.cwd()),
    agent: overrides.agent ?? process.env.GLASS_AGENT ?? "agy",
    agentPermissions: perms === "accept-edits" ? "accept-edits" : "skip",
    transcribe: overrides.transcribe ?? process.env.GLASS_TRANSCRIBE ?? "auto",
    verify: overrides.verify ?? process.env.GLASS_VERIFY !== "0",
    cloudPlanUrl: cloudPlanUrl?.trim() || undefined,
  };
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host === "::1" ||
      host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}
