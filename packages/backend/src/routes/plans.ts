import { getLifecycle } from "../agents/lifecycle.js";
import { parseIntegerParam, readJsonBody, sendError, sendJson, type RouteContext } from "./_http.js";

interface EditPlanPayload {
  content?: string;
  user_edits?: string | null;
}

const MAX_PLAN_VERSIONS = 5;

function getLatestPlan(context: RouteContext, assignmentId: number): Record<string, unknown> | undefined {
  return context.db
    .prepare("SELECT * FROM plans WHERE assignment_id = ? ORDER BY version DESC LIMIT 1")
    .get(assignmentId) as Record<string, unknown> | undefined;
}

export async function getPlanRoute(context: RouteContext): Promise<void> {
  const assignmentId = parseIntegerParam(context.params.assignment_id);
  if (assignmentId == null) {
    sendError(context.res, 400, "Invalid assignment id", "INVALID_ASSIGNMENT_ID");
    return;
  }

  const plan = getLatestPlan(context, assignmentId);
  if (!plan) {
    sendError(context.res, 404, "Plan not found", "PLAN_NOT_FOUND");
    return;
  }

  sendJson(context.res, 200, plan);
}

export async function editPlanRoute(context: RouteContext): Promise<void> {
  try {
    const assignmentId = parseIntegerParam(context.params.assignment_id);
    if (assignmentId == null) {
      sendError(context.res, 400, "Invalid assignment id", "INVALID_ASSIGNMENT_ID");
      return;
    }

    const payload = await readJsonBody<EditPlanPayload>(context.req);
    const edits = payload.user_edits ?? payload.content;
    if (!edits || edits.trim().length === 0) {
      sendError(context.res, 400, "Plan edits are required", "INVALID_PLAN_EDIT");
      return;
    }

    const assignment = context.db
      .prepare("SELECT id FROM assignments WHERE id = ?")
      .get(assignmentId) as { id: number } | undefined;

    if (!assignment) {
      sendError(context.res, 404, "Assignment not found", "ASSIGNMENT_NOT_FOUND");
      return;
    }

    const countRow = context.db
      .prepare("SELECT COUNT(*) as count FROM plans WHERE assignment_id = ?")
      .get(assignmentId) as { count: number };

    if (countRow.count >= MAX_PLAN_VERSIONS) {
      sendError(context.res, 409, "Maximum plan versions reached", "PLAN_VERSION_LIMIT_REACHED");
      return;
    }

    sendJson(context.res, 202, {
      assignment_id: assignmentId,
      status: "replanning"
    });
    void getLifecycle().replanFromEdits(assignmentId, edits);
  } catch (error) {
    sendError(context.res, 400, (error as Error).message, "PLAN_EDIT_FAILED");
  }
}

export async function approvePlanRoute(context: RouteContext): Promise<void> {
  const assignmentId = parseIntegerParam(context.params.assignment_id);
  if (assignmentId == null) {
    sendError(context.res, 400, "Invalid assignment id", "INVALID_ASSIGNMENT_ID");
    return;
  }

  const latest = getLatestPlan(context, assignmentId);
  if (!latest) {
    sendError(context.res, 404, "Plan not found", "PLAN_NOT_FOUND");
    return;
  }

  const tx = context.db.transaction(() => {
    context.db
      .prepare("UPDATE plans SET status = 'rejected' WHERE assignment_id = ? AND status = 'approved'")
      .run(assignmentId);

    context.db
      .prepare("UPDATE plans SET status = 'approved' WHERE id = ?")
      .run(Number(latest.id));

    context.db.prepare("UPDATE assignments SET status = 'coding' WHERE id = ?").run(assignmentId);
  });

  tx();
  sendJson(context.res, 200, {
    assignment_id: assignmentId,
    plan_id: Number(latest.id),
    status: "approved"
  });
  void getLifecycle().startCoding(assignmentId);
}
