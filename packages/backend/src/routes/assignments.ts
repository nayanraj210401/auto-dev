import type { AssignmentStatus } from "@auto-dev/shared/types";
import { getLifecycle } from "../agents/lifecycle.js";
import { createDraftPrForAssignment } from "../orchestrator/pr-creator.js";
import { parseIntegerParam, readJsonBody, sendError, sendJson, type RouteContext } from "./_http.js";

interface AssignmentPayload {
  agent_id: string;
  issue_id: number;
  repo: string;
  branch?: string;
}

function defaultBranch(issueId: number): string {
  return `feature/issue-${issueId}`;
}

const ACTIVE_STATUSES: AssignmentStatus[] = ["planning", "awaiting_approval", "coding"];

export async function createAssignmentRoute(context: RouteContext): Promise<void> {
  try {
    const payload = await readJsonBody<AssignmentPayload>(context.req);

    if (!payload.agent_id || !payload.issue_id || !payload.repo) {
      sendError(context.res, 400, "agent_id, issue_id and repo are required", "INVALID_ASSIGNMENT_PAYLOAD");
      return;
    }

    const existingActive = context.db
      .prepare(
        `SELECT * FROM assignments WHERE repo = ? AND status IN (${ACTIVE_STATUSES.map(() => "?").join(",")}) ORDER BY id DESC LIMIT 1`
      )
      .get(payload.repo, ...ACTIVE_STATUSES) as Record<string, unknown> | undefined;

    if (existingActive) {
      sendError(
        context.res,
        409,
        `Repo already has active assignment #${existingActive.id}`,
        "REPO_ALREADY_ASSIGNED"
      );
      return;
    }

    let agent = context.db
      .prepare("SELECT agent_id FROM agents WHERE agent_id = ?")
      .get(payload.agent_id) as { agent_id: string } | undefined;

    if (!agent && (payload.agent_id === "claude" || payload.agent_id === "cursor")) {
      const cli = payload.agent_id === "claude" ? "claude" : "agent";
      agent = context.db
        .prepare("SELECT agent_id FROM agents WHERE cli_command = ? ORDER BY created_at DESC LIMIT 1")
        .get(cli) as { agent_id: string } | undefined;
    }

    if (!agent) {
      sendError(context.res, 404, "Agent not found", "AGENT_NOT_FOUND");
      return;
    }

    const insert = context.db.prepare(`
      INSERT INTO assignments (agent_id, issue_id, repo, branch, status, assigned_at)
      VALUES (?, ?, ?, ?, 'planning', datetime('now'))
    `);

    const resolvedAgentId = agent.agent_id;
    const result = insert.run(resolvedAgentId, payload.issue_id, payload.repo, payload.branch ?? defaultBranch(payload.issue_id));
    context.db
      .prepare("UPDATE agents SET agent_status = 'planning' WHERE agent_id = ?")
      .run(resolvedAgentId);

    const created = context.db
      .prepare("SELECT * FROM assignments WHERE id = ?")
      .get(result.lastInsertRowid) as Record<string, unknown>;

    sendJson(context.res, 201, created);
    void getLifecycle().startPlanning(Number(created.id));
  } catch (error) {
    sendError(context.res, 400, (error as Error).message, "ASSIGNMENT_CREATE_FAILED");
  }
}

export async function stopAssignmentRoute(context: RouteContext): Promise<void> {
  const assignmentId = parseIntegerParam(context.params.id);
  if (assignmentId == null) {
    sendError(context.res, 400, "Invalid assignment id", "INVALID_ASSIGNMENT_ID");
    return;
  }

  const assignment = context.db
    .prepare("SELECT * FROM assignments WHERE id = ?")
    .get(assignmentId) as Record<string, unknown> | undefined;

  if (!assignment) {
    sendError(context.res, 404, "Assignment not found", "ASSIGNMENT_NOT_FOUND");
    return;
  }

  getLifecycle().stopAssignment(assignmentId);

  sendJson(context.res, 200, {
    id: assignmentId,
    status: "stopped"
  });
}

export async function createDraftPrRoute(context: RouteContext): Promise<void> {
  const assignmentId = parseIntegerParam(context.params.id);
  if (assignmentId == null) {
    sendError(context.res, 400, "Invalid assignment id", "INVALID_ASSIGNMENT_ID");
    return;
  }

  const assignment = context.db
    .prepare("SELECT * FROM assignments WHERE id = ?")
    .get(assignmentId) as Record<string, unknown> | undefined;

  if (!assignment) {
    sendError(context.res, 404, "Assignment not found", "ASSIGNMENT_NOT_FOUND");
    return;
  }

  try {
    const result = await createDraftPrForAssignment(context.db, assignmentId);
    sendJson(context.res, 200, {
      assignment_id: assignmentId,
      draft_pr: result
    });
  } catch (error) {
    sendError(context.res, 400, (error as Error).message, "DRAFT_PR_FAILED");
  }
}
