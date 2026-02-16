import fs from "node:fs";
import path from "node:path";

export function resolveRepoDir(projectsDir: string | null, repo: string): string {
  if (!projectsDir) {
    return process.cwd();
  }

  const shortName = repo.split("/").pop() ?? repo;
  const candidates = [
    path.resolve(projectsDir, repo),
    path.resolve(projectsDir, shortName)
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[1];
}

