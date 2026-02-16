import type Database from "better-sqlite3";
import { createDraftPullRequest } from "../github/api.js";
import { getGithubToken } from "../github/token.js";

function parseRepo(repo: string): { owner: string; name: string } {
  const [owner, name] = repo.split("/");
  if (!owner || !name) {
    throw new Error(`Invalid repo format: ${repo}`);
  }
  return { owner, name };
}

export async function createDraftPrForAssignment(db: Database.Database, assignmentId: number): Promise<{ url: string; number: number }> {
  const assignment = db
    .prepare("SELECT id, issue_id, repo, branch FROM assignments WHERE id = ?")
    .get(assignmentId) as { id: number; issue_id: number; repo: string; branch: string } | undefined;

  if (!assignment) {
    throw new Error("Assignment not found");
  }

  const issue = db
    .prepare("SELECT title FROM issues WHERE repo = ? AND id = ?")
    .get(assignment.repo, assignment.issue_id) as { title: string } | undefined;

  if (!issue) {
    throw new Error("Issue not found");
  }

  const token = getGithubToken(db);
  if (!token) {
    throw new Error("GitHub token not configured");
  }

  const { owner, name } = parseRepo(assignment.repo);

  const result = await createDraftPullRequest({
    token,
    owner,
    repo: name,
    title: `[Auto-Dev] ${issue.title}`,
    head: assignment.branch,
    base: "main",
    body: `Closes #${assignment.issue_id}`
  });

  return result;
}
