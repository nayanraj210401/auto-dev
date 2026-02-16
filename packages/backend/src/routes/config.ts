import crypto from "node:crypto";
import os from "node:os";
import { config } from "../config.js";
import type { LlmProvider, ConfigState } from "@auto-dev/shared/types";
import { readJsonBody, sendError, sendJson, type RouteContext } from "./_http.js";

interface ConfigPutPayload {
  github_username?: string | null;
  github_pat?: string | null;
  projects_dir?: string | null;
  llm_provider?: LlmProvider | null;
  llm_model?: string | null;
  llm_api_key?: string | null;
  ollama_base_url?: string | null;
}

const CONFIG_KEYS = [
  "github_username",
  "github_pat",
  "projects_dir",
  "llm_provider",
  "llm_model",
  "llm_api_key",
  "ollama_base_url",
  "setup_complete"
] as const;

function normalizeSecret(): string {
  if (config.encryptionSecret.trim().length > 0) {
    return config.encryptionSecret.trim();
  }

  const user = os.userInfo().username;
  return `${os.hostname()}:${user}:auto-dev`;
}

function getEncryptionKey(): Buffer {
  return crypto.scryptSync(normalizeSecret(), "auto-dev-config", 32);
}

function encryptValue(value: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `enc:v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decryptValue(value: string): string {
  if (!value.startsWith("enc:v1:")) {
    return value;
  }

  const parts = value.split(":");
  if (parts.length !== 5) {
    throw new Error("Invalid encrypted format");
  }

  const [, , ivB64, tagB64, cipherB64] = parts;
  const key = getEncryptionKey();
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const encrypted = Buffer.from(cipherB64, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

function parseBoolean(value: string | undefined): boolean {
  return value === "true";
}

function emptyToNull(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readConfig(context: RouteContext): ConfigState {
  const { db } = context;
  const stmt = db.prepare("SELECT key, value FROM config WHERE key IN (?, ?, ?, ?, ?, ?, ?, ?)");
  const rows = stmt.all(...CONFIG_KEYS) as Array<{ key: string; value: string }>;

  const valueMap = new Map<string, string>();
  for (const row of rows) {
    valueMap.set(row.key, row.value);
  }

  const encryptedLlmKey = valueMap.get("llm_api_key");
  const encryptedGithubPat = valueMap.get("github_pat");

  return {
    github_username: emptyToNull(valueMap.get("github_username")),
    github_pat: encryptedGithubPat ? decryptValue(encryptedGithubPat) : null,
    projects_dir: emptyToNull(valueMap.get("projects_dir")),
    llm_provider: (emptyToNull(valueMap.get("llm_provider")) as LlmProvider | null) ?? null,
    llm_model: emptyToNull(valueMap.get("llm_model")),
    llm_api_key: encryptedLlmKey ? decryptValue(encryptedLlmKey) : null,
    ollama_base_url: emptyToNull(valueMap.get("ollama_base_url")),
    setup_complete: parseBoolean(valueMap.get("setup_complete"))
  };
}

function writeConfig(context: RouteContext, nextState: ConfigState): void {
  const { db } = context;
  const upsert = db.prepare(`
    INSERT INTO config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const tx = db.transaction(() => {
    upsert.run("github_username", nextState.github_username ?? "");
    upsert.run("github_pat", nextState.github_pat ? encryptValue(nextState.github_pat) : "");
    upsert.run("projects_dir", nextState.projects_dir ?? "");
    upsert.run("llm_provider", nextState.llm_provider ?? "");
    upsert.run("llm_model", nextState.llm_model ?? "");
    upsert.run("llm_api_key", nextState.llm_api_key ? encryptValue(nextState.llm_api_key) : "");
    upsert.run("ollama_base_url", nextState.ollama_base_url ?? "");
    upsert.run("setup_complete", String(nextState.setup_complete));
  });

  tx();
}

function normalizeString(value: string | null | undefined): string | null {
  if (value == null) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function computeSetupComplete(state: ConfigState): boolean {
  if (!state.github_username || !state.projects_dir || !state.llm_provider) {
    return false;
  }

  if (state.llm_provider === "ollama") {
    return Boolean(state.llm_model);
  }

  if (state.llm_provider === "openrouter") {
    return Boolean(state.llm_api_key && state.llm_model);
  }

  return Boolean(state.llm_api_key);
}

export async function getConfigRoute(context: RouteContext): Promise<void> {
  try {
    const state = readConfig(context);
    sendJson(context.res, 200, state);
  } catch (error) {
    sendError(context.res, 500, (error as Error).message, "CONFIG_READ_FAILED");
  }
}

export async function putConfigRoute(context: RouteContext): Promise<void> {
  try {
    const payload = await readJsonBody<ConfigPutPayload>(context.req);
    const current = readConfig(context);

    const nextState: ConfigState = {
      github_username: payload.github_username !== undefined ? normalizeString(payload.github_username) : current.github_username,
      github_pat: payload.github_pat !== undefined ? normalizeString(payload.github_pat) : current.github_pat,
      projects_dir: payload.projects_dir !== undefined ? normalizeString(payload.projects_dir) : current.projects_dir,
      llm_provider: payload.llm_provider !== undefined ? payload.llm_provider : current.llm_provider,
      llm_model: payload.llm_model !== undefined ? normalizeString(payload.llm_model) : current.llm_model,
      llm_api_key: payload.llm_api_key !== undefined ? normalizeString(payload.llm_api_key) : current.llm_api_key,
      ollama_base_url: payload.ollama_base_url !== undefined ? normalizeString(payload.ollama_base_url) : current.ollama_base_url,
      setup_complete: false
    };

    nextState.setup_complete = computeSetupComplete(nextState);
    writeConfig(context, nextState);

    sendJson(context.res, 200, nextState);
  } catch (error) {
    sendError(context.res, 400, (error as Error).message, "CONFIG_WRITE_FAILED");
  }
}
