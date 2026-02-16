import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BLOCKED_GIT_ARGS = new Set([
  "push --force",
  "push -f",
  "merge",
  "rebase",
  "reset --hard",
  "clean -f"
]);

function runGit(args: string[], cwd: string): Promise<string> {
  if (!fs.existsSync(cwd)) {
    return Promise.reject(new Error(`Repo directory not found: ${cwd}`));
  }
  const gitDir = path.join(cwd, ".git");
  if (!fs.existsSync(gitDir)) {
    return Promise.reject(new Error(`Not a git repository: ${cwd}`));
  }

  const gitBinary = resolveGitBinary();
  const mergedPath = [process.env.PATH ?? "", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"]
    .filter((value, index, array) => value.length > 0 && array.indexOf(value) === index)
    .join(":");

  return new Promise((resolve, reject) => {
    execFile(gitBinary, args, { cwd, env: { ...process.env, PATH: mergedPath } }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function resolveGitBinary(): string {
  const candidates = ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "git";
}

export function assertSafeGitCommand(command: string): void {
  const normalized = command.trim().replace(/\s+/g, " ");
  if (BLOCKED_GIT_ARGS.has(normalized)) {
    throw new Error(`Blocked git command: ${command}`);
  }
}

export function isGitRepository(cwd: string): boolean {
  if (!fs.existsSync(cwd)) {
    return false;
  }
  return fs.existsSync(path.join(cwd, ".git"));
}

export async function ensureBranch(cwd: string, branch: string): Promise<void> {
  await runGit(["checkout", "-B", branch], cwd);
}

export interface CommitSummary {
  commit_hash: string;
  message: string;
  files_changed: number;
  created_at: string;
}

export async function listRecentCommits(cwd: string, branch: string, limit = 20): Promise<CommitSummary[]> {
  const format = "%H%x1f%s%x1f%aI";
  const output = await runGit(["log", branch, `--max-count=${limit}`, `--pretty=format:${format}`, "--name-only"], cwd);
  if (!output) {
    return [];
  }

  const lines = output.split("\n");
  const commits: CommitSummary[] = [];
  let current: CommitSummary | null = null;

  for (const line of lines) {
    if (line.includes("\u001f")) {
      if (current) {
        commits.push(current);
      }

      const [hash, message, createdAt] = line.split("\u001f");
      current = {
        commit_hash: hash,
        message,
        files_changed: 0,
        created_at: createdAt
      };
      continue;
    }

    if (current && line.trim().length > 0) {
      current.files_changed += 1;
    }
  }

  if (current) {
    commits.push(current);
  }

  return commits;
}
