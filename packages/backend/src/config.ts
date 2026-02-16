import dotenv from "dotenv";
import path from "node:path";

dotenv.config();

export interface BackendConfig {
  host: string;
  port: number;
  dbPath: string;
  encryptionSecret: string;
  logLevel: "debug" | "info" | "warn" | "error";
  plannerTimeoutMs: number;
  coderTimeoutMs: number;
}

const defaultDbPath = path.resolve(process.cwd(), "auto-dev.sqlite");

export const config: BackendConfig = {
  host: process.env.BACKEND_HOST ?? "127.0.0.1",
  port: Number.parseInt(process.env.BACKEND_PORT ?? "8787", 10),
  dbPath: process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : defaultDbPath,
  encryptionSecret: process.env.ENCRYPTION_SECRET ?? "",
  logLevel:
    process.env.BACKEND_LOG_LEVEL === "debug" ||
    process.env.BACKEND_LOG_LEVEL === "info" ||
    process.env.BACKEND_LOG_LEVEL === "warn" ||
    process.env.BACKEND_LOG_LEVEL === "error"
      ? process.env.BACKEND_LOG_LEVEL
      : "info",
  plannerTimeoutMs: Number.parseInt(process.env.PLANNER_TIMEOUT_MS ?? "900000", 10), // 15m
  coderTimeoutMs: Number.parseInt(process.env.CODER_TIMEOUT_MS ?? "5400000", 10) // 90m
};
