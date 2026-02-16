import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { createDraftPrForAssignment } from "./pr-creator.js";

export interface RepoSummary {
  name: string;
  path: string;
  description: string | null;
}

export interface ParsedIssueContext {
  title: string;
  body: string;
  labels: string[];
  mentionedRepos: string[];
  snippets: string[];
}

function safeReadText(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

export function scanLocalRepos(projectsDir: string): RepoSummary[] {
  if (!projectsDir || !fs.existsSync(projectsDir)) {
    return [];
  }

  const dirs = fs
    .readdirSync(projectsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  return dirs.map((name) => {
    const repoPath = path.join(projectsDir, name);
    const packageJsonPath = path.join(repoPath, "package.json");
    const readmePath = path.join(repoPath, "README.md");

    let description: string | null = null;
    const packageJsonText = safeReadText(packageJsonPath);
    if (packageJsonText) {
      try {
        const parsed = JSON.parse(packageJsonText) as { description?: string };
        if (typeof parsed.description === "string" && parsed.description.trim().length > 0) {
          description = parsed.description.trim();
        }
      } catch {
        description = null;
      }
    }

    if (!description) {
      const readme = safeReadText(readmePath);
      if (readme) {
        const firstContentLine = readme
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line.length > 0 && !line.startsWith("#"));
        description = firstContentLine ? firstContentLine.slice(0, 200) : null;
      }
    }

    return { name, path: repoPath, description };
  });
}

export function readRepoFiles(repoPath: string, relativePaths: string[]): Record<string, string> {
  const repoRoot = path.resolve(repoPath);
  const output: Record<string, string> = {};

  for (const relPath of relativePaths) {
    const absolutePath = path.resolve(repoRoot, relPath);
    if (!absolutePath.startsWith(repoRoot)) {
      throw new Error(`Path escapes repo root: ${relPath}`);
    }

    if (!fs.existsSync(absolutePath) || fs.statSync(absolutePath).isDirectory()) {
      continue;
    }

    const content = safeReadText(absolutePath);
    if (content != null) {
      output[relPath] = content;
    }
  }

  return output;
}

export function parseIssueContext(input: {
  title: string;
  body: string;
  labels?: string[];
}): ParsedIssueContext {
  const mentionRegex = /\b([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\b/g;
  const inlineRepoRegex = /`([a-zA-Z0-9_.-]+)`/g;
  const codeBlockRegex = /```[\s\S]*?```/g;

  const mentions = new Set<string>();
  for (const match of input.body.matchAll(mentionRegex)) {
    mentions.add(match[1]);
  }

  for (const match of input.body.matchAll(inlineRepoRegex)) {
    const value = match[1];
    if (!value.includes("/")) {
      mentions.add(value);
    }
  }

  const snippets = Array.from(input.body.matchAll(codeBlockRegex)).map((match) => match[0]);

  return {
    title: input.title,
    body: input.body,
    labels: input.labels ?? [],
    mentionedRepos: Array.from(mentions),
    snippets
  };
}

export function resolveCrossRepoDirs(args: {
  targetRepo: string;
  projectsDir: string | null;
  issueBody: string;
}): string[] {
  if (!args.projectsDir) {
    return [];
  }

  const repos = scanLocalRepos(args.projectsDir);
  if (repos.length === 0) {
    return [];
  }

  const targetShort = args.targetRepo.split("/").pop() ?? args.targetRepo;
  const parsed = parseIssueContext({ title: "", body: args.issueBody });
  const mentions = new Set(parsed.mentionedRepos.map((value) => value.split("/").pop() ?? value));

  const matches = repos
    .filter((repo) => repo.name !== targetShort)
    .filter((repo) => mentions.has(repo.name))
    .map((repo) => repo.path);

  return Array.from(new Set(matches));
}

export interface CodingProgressSnapshot {
  assignment_id: number;
  status: string;
  recent_logs: Array<{ level: string; message: string; created_at: string }>;
  recent_commits: Array<{ commit_hash: string; message: string; created_at: string }>;
}

export function monitorCodingProgress(db: Database.Database, assignmentId: number): CodingProgressSnapshot {
  const assignment = db
    .prepare("SELECT id, status FROM assignments WHERE id = ?")
    .get(assignmentId) as { id: number; status: string } | undefined;
  if (!assignment) {
    throw new Error("Assignment not found");
  }

  const recentLogs = db
    .prepare("SELECT level, message, created_at FROM agent_logs WHERE assignment_id = ? ORDER BY id DESC LIMIT 25")
    .all(assignmentId) as Array<{ level: string; message: string; created_at: string }>;

  const recentCommits = db
    .prepare("SELECT commit_hash, message, created_at FROM agent_commits WHERE assignment_id = ? ORDER BY id DESC LIMIT 25")
    .all(assignmentId) as Array<{ commit_hash: string; message: string; created_at: string }>;

  return {
    assignment_id: assignmentId,
    status: assignment.status,
    recent_logs: recentLogs.reverse(),
    recent_commits: recentCommits.reverse()
  };
}

export async function createDraftPrTool(db: Database.Database, assignmentId: number): Promise<{ number: number; url: string }> {
  return await createDraftPrForAssignment(db, assignmentId);
}
