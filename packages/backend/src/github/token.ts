import crypto from "node:crypto";
import os from "node:os";
import type Database from "better-sqlite3";
import { config } from "../config.js";

function encryptionKey(): Buffer {
  const base =
    config.encryptionSecret.trim().length > 0
      ? config.encryptionSecret.trim()
      : `${os.hostname()}:${os.userInfo().username}:auto-dev`;
  return crypto.scryptSync(base, "auto-dev-config", 32);
}

function encrypt(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decrypt(value: string): string {
  if (!value.startsWith("enc:v1:")) {
    return value;
  }

  const parts = value.split(":");
  if (parts.length !== 5) {
    throw new Error("Invalid encrypted token format");
  }

  const iv = Buffer.from(parts[2], "base64");
  const tag = Buffer.from(parts[3], "base64");
  const ciphertext = Buffer.from(parts[4], "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function setGithubToken(db: Database.Database, token: string): void {
  db.prepare(
    "INSERT INTO config (key, value) VALUES ('github_pat', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(encrypt(token));
}

export function getGithubToken(db: Database.Database): string | null {
  const row = db.prepare("SELECT value FROM config WHERE key = 'github_pat'").get() as { value: string } | undefined;
  if (!row || !row.value) {
    return null;
  }

  return decrypt(row.value);
}
