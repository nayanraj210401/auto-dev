import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "../config.js";

let db: Database.Database | null = null;

function ensureDbDirectory(filePath: string): void {
  const dbDir = path.dirname(filePath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
}

function runMigrations(database: Database.Database): void {
  const schemaPath = path.resolve(process.cwd(), "packages/backend/src/db/schema.sql");
  const schemaSql = fs.readFileSync(schemaPath, "utf8");
  database.exec(schemaSql);

  const assignmentColumns = database
    .prepare("PRAGMA table_info(assignments)")
    .all() as Array<{ name: string }>;
  const hasSessionId = assignmentColumns.some((column) => column.name === "session_id");
  if (!hasSessionId) {
    database.exec("ALTER TABLE assignments ADD COLUMN session_id TEXT");
  }
}

export function getDb(): Database.Database {
  if (db) {
    return db;
  }

  ensureDbDirectory(config.dbPath);
  db = new Database(config.dbPath);
  db.pragma("foreign_keys = ON");

  runMigrations(db);
  return db;
}

export function closeDb(): void {
  if (!db) {
    return;
  }

  db.close();
  db = null;
}
