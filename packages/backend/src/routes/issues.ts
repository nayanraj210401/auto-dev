import type { IssueRef } from "@auto-dev/shared/types";
import { parseIntegerParam, readJsonBody, sendError, sendJson, type RouteContext } from "./_http.js";

interface IssuePayload {
  id: number;
  repo: string;
  title: string;
  body?: string;
  labels?: string[];
  assignees?: string[];
  status?: string;
}

interface PatchIssuePayload {
  title?: string;
  body?: string;
  labels?: string[];
  assignees?: string[];
  status?: string;
}

function parseJsonArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((item) => typeof item === "string");
  } catch {
    return [];
  }
}

function mapIssueRow(row: Record<string, unknown>): IssueRef {
  return {
    id: Number(row.id),
    repo: String(row.repo),
    title: String(row.title),
    body: String(row.body),
    labels: parseJsonArray(String(row.labels ?? "[]")),
    assignees: parseJsonArray(String(row.assignees ?? "[]")),
    status: String(row.status),
    created_at: String(row.created_at),
    last_viewed: String(row.last_viewed)
  };
}

export async function listIssuesRoute(context: RouteContext): Promise<void> {
  const rows = context.db
    .prepare("SELECT * FROM issues ORDER BY last_viewed DESC LIMIT 200")
    .all() as Array<Record<string, unknown>>;

  sendJson(context.res, 200, rows.map(mapIssueRow));
}

export async function getIssueRoute(context: RouteContext): Promise<void> {
  const repo = decodeURIComponent(context.params.repo ?? "");
  const issueId = parseIntegerParam(context.params.id);

  if (!repo || issueId == null) {
    sendError(context.res, 400, "Invalid repo or issue id", "INVALID_ISSUE_PATH");
    return;
  }

  const issue = context.db
    .prepare("SELECT * FROM issues WHERE repo = ? AND id = ?")
    .get(repo, issueId) as Record<string, unknown> | undefined;

  if (!issue) {
    sendError(context.res, 404, "Issue not found", "ISSUE_NOT_FOUND");
    return;
  }

  const assignment = context.db
    .prepare("SELECT * FROM assignments WHERE repo = ? AND issue_id = ? ORDER BY id DESC LIMIT 1")
    .get(repo, issueId) as Record<string, unknown> | undefined;

  let plan: Record<string, unknown> | null = null;
  if (assignment) {
    plan =
      (context.db
        .prepare("SELECT * FROM plans WHERE assignment_id = ? ORDER BY version DESC LIMIT 1")
        .get(Number(assignment.id)) as Record<string, unknown> | undefined) ?? null;
  }

  sendJson(context.res, 200, {
    issue: mapIssueRow(issue),
    assignment: assignment ?? null,
    plan
  });
}

export async function upsertIssueRoute(context: RouteContext): Promise<void> {
  try {
    const payload = await readJsonBody<IssuePayload>(context.req);

    if (!payload.id || !payload.repo || !payload.title) {
      sendError(context.res, 400, "id, repo and title are required", "INVALID_ISSUE_PAYLOAD");
      return;
    }

    const stmt = context.db.prepare(`
      INSERT INTO issues (id, repo, title, body, labels, assignees, status, created_at, last_viewed)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT(id, repo) DO UPDATE SET
        title = excluded.title,
        body = excluded.body,
        labels = excluded.labels,
        assignees = excluded.assignees,
        status = excluded.status,
        last_viewed = datetime('now')
    `);

    stmt.run(
      payload.id,
      payload.repo,
      payload.title,
      payload.body ?? "",
      JSON.stringify(payload.labels ?? []),
      JSON.stringify(payload.assignees ?? []),
      payload.status ?? "open"
    );

    const row = context.db
      .prepare("SELECT * FROM issues WHERE id = ? AND repo = ?")
      .get(payload.id, payload.repo) as Record<string, unknown>;

    sendJson(context.res, 200, mapIssueRow(row));
  } catch (error) {
    sendError(context.res, 400, (error as Error).message, "ISSUE_UPSERT_FAILED");
  }
}

export async function patchIssueRoute(context: RouteContext): Promise<void> {
  try {
    const repo = decodeURIComponent(context.params.repo ?? "");
    const issueId = parseIntegerParam(context.params.id);

    if (!repo || issueId == null) {
      sendError(context.res, 400, "Invalid repo or issue id", "INVALID_ISSUE_PATH");
      return;
    }

    const existing = context.db
      .prepare("SELECT * FROM issues WHERE repo = ? AND id = ?")
      .get(repo, issueId) as Record<string, unknown> | undefined;

    if (!existing) {
      sendError(context.res, 404, "Issue not found", "ISSUE_NOT_FOUND");
      return;
    }

    const payload = await readJsonBody<PatchIssuePayload>(context.req);
    const next = {
      title: payload.title ?? String(existing.title),
      body: payload.body ?? String(existing.body),
      labels: payload.labels ?? parseJsonArray(String(existing.labels ?? "[]")),
      assignees: payload.assignees ?? parseJsonArray(String(existing.assignees ?? "[]")),
      status: payload.status ?? String(existing.status)
    };

    context.db
      .prepare(
        `UPDATE issues
         SET title = ?, body = ?, labels = ?, assignees = ?, status = ?, last_viewed = datetime('now')
         WHERE repo = ? AND id = ?`
      )
      .run(
        next.title,
        next.body,
        JSON.stringify(next.labels),
        JSON.stringify(next.assignees),
        next.status,
        repo,
        issueId
      );

    const row = context.db
      .prepare("SELECT * FROM issues WHERE repo = ? AND id = ?")
      .get(repo, issueId) as Record<string, unknown>;

    sendJson(context.res, 200, mapIssueRow(row));
  } catch (error) {
    sendError(context.res, 400, (error as Error).message, "ISSUE_PATCH_FAILED");
  }
}
