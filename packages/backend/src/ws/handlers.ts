import type Database from "better-sqlite3";
import type { AssignmentStatus, WsMessage } from "@auto-dev/shared/types";
import { getLifecycle } from "../agents/lifecycle.js";
import { createDraftPrForAssignment } from "../orchestrator/pr-creator.js";
import { log } from "../log.js";
import type { AutoDevWsServer, WsPeer } from "./server.js";

interface IssueDetectedPayload {
  id: number;
  repo: string;
  title: string;
  body?: string;
  labels?: string[];
  assignees?: string[];
  status?: string;
}

interface AssignAgentPayload {
  agent_id: string;
  issue_id: number;
  repo: string;
  branch?: string;
}

const ACTIVE_ASSIGNMENT_STATUSES: AssignmentStatus[] = ["planning", "awaiting_approval", "coding"];

function parseIntSafe(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }

  return null;
}

export function createWsMessageHandler(db: Database.Database, ws: AutoDevWsServer) {
  return async (peer: WsPeer, message: WsMessage): Promise<void> => {
    log("debug", "WS handler invoked", { peer_id: peer.id, type: message.type });
    switch (message.type) {
      case "issue_detected": {
        const payload = message.payload as IssueDetectedPayload;
        db.prepare(
          `INSERT INTO issues (id, repo, title, body, labels, assignees, status, created_at, last_viewed)
           VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
           ON CONFLICT(id, repo) DO UPDATE SET
             title = excluded.title,
             body = excluded.body,
             labels = excluded.labels,
             assignees = excluded.assignees,
             status = excluded.status,
             last_viewed = datetime('now')`
        ).run(
          payload.id,
          payload.repo,
          payload.title,
          payload.body ?? "",
          JSON.stringify(payload.labels ?? []),
          JSON.stringify(payload.assignees ?? []),
          payload.status ?? "open"
        );

        ws.send(peer, {
          type: "issue_detected",
          payload: { ok: true }
        });
        log("info", "Issue detected upserted", { peer_id: peer.id, repo: payload.repo, issue_id: payload.id });
        return;
      }

      case "assign_agent": {
        const payload = message.payload as AssignAgentPayload;
        if (!payload.agent_id || !payload.issue_id || !payload.repo) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "INVALID_ASSIGNMENT_PAYLOAD",
              message: "agent_id, issue_id and repo are required"
            }
          });
          return;
        }

        const existing = db
          .prepare(
            `SELECT id FROM assignments WHERE repo = ? AND status IN (${ACTIVE_ASSIGNMENT_STATUSES.map(() => "?").join(",")}) LIMIT 1`
          )
          .get(payload.repo, ...ACTIVE_ASSIGNMENT_STATUSES) as { id: number } | undefined;

        if (existing) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "REPO_ALREADY_ASSIGNED",
              message: `Repo already has active assignment #${existing.id}`
            }
          });
          return;
        }

        const result = db
          .prepare(
            "INSERT INTO assignments (agent_id, issue_id, repo, branch, status, assigned_at) VALUES (?, ?, ?, ?, 'planning', datetime('now'))"
          )
          .run(
            payload.agent_id,
            payload.issue_id,
            payload.repo,
            payload.branch ?? `feature/issue-${payload.issue_id}`
          );

        const assignmentId = Number(result.lastInsertRowid);
        log("info", "Assignment created from WS", {
          peer_id: peer.id,
          assignment_id: assignmentId,
          agent_id: payload.agent_id,
          repo: payload.repo,
          issue_id: payload.issue_id
        });
        ws.broadcast({
          type: "agent_status_changed",
          payload: {
            assignment_id: assignmentId,
            agent_id: payload.agent_id,
            status: "planning",
            event_at: new Date().toISOString()
          }
        });

        void getLifecycle().startPlanning(assignmentId);
        ws.send(peer, {
          type: "assign_agent",
          payload: {
            assignment_id: assignmentId,
            event_at: new Date().toISOString()
          }
        });
        return;
      }

      case "stop_agent": {
        const payload = message.payload as { assignment_id: number | string };
        const assignmentId = parseIntSafe(payload.assignment_id);
        if (assignmentId == null) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "INVALID_ASSIGNMENT_ID",
              message: "assignment_id is required"
            }
          });
          return;
        }

        getLifecycle().stopAssignment(assignmentId);
        log("info", "Stop assignment requested", { peer_id: peer.id, assignment_id: assignmentId });
        return;
      }

      case "edit_plan": {
        const payload = message.payload as { assignment_id: number | string; user_edits: string };
        const assignmentId = parseIntSafe(payload.assignment_id);
        if (assignmentId == null || !payload.user_edits) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "INVALID_EDIT_PAYLOAD",
              message: "assignment_id and user_edits are required"
            }
          });
          return;
        }

        void getLifecycle().replanFromEdits(assignmentId, payload.user_edits);
        log("info", "Replan requested", { peer_id: peer.id, assignment_id: assignmentId });
        return;
      }

      case "approve_plan": {
        const payload = message.payload as { assignment_id: number | string };
        const assignmentId = parseIntSafe(payload.assignment_id);
        if (assignmentId == null) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "INVALID_ASSIGNMENT_ID",
              message: "assignment_id is required"
            }
          });
          return;
        }

        const latest = db
          .prepare("SELECT id FROM plans WHERE assignment_id = ? ORDER BY version DESC LIMIT 1")
          .get(assignmentId) as { id: number } | undefined;
        if (!latest) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "PLAN_NOT_FOUND",
              message: "No plan exists for this assignment"
            }
          });
          return;
        }

        db.prepare("UPDATE plans SET status = 'rejected' WHERE assignment_id = ? AND status = 'approved'").run(assignmentId);
        db.prepare("UPDATE plans SET status = 'approved' WHERE id = ?").run(latest.id);
        db.prepare("UPDATE assignments SET status = 'coding' WHERE id = ?").run(assignmentId);
        ws.broadcast({
          type: "agent_status_changed",
          payload: {
            assignment_id: assignmentId,
            status: "coding",
            event_at: new Date().toISOString()
          }
        });
        void getLifecycle().startCoding(assignmentId);
        log("info", "Plan approved; coding started", { peer_id: peer.id, assignment_id: assignmentId });
        return;
      }

      case "create_draft_pr": {
        const payload = message.payload as { assignment_id: number | string };
        const assignmentId = parseIntSafe(payload.assignment_id);
        if (assignmentId == null) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "INVALID_ASSIGNMENT_ID",
              message: "assignment_id is required"
            }
          });
          return;
        }

        try {
          const pr = await createDraftPrForAssignment(db, assignmentId);
          log("info", "Draft PR created via WS", { peer_id: peer.id, assignment_id: assignmentId, url: pr.url });
          ws.send(peer, {
            type: "draft_pr_created",
            payload: {
              assignment_id: assignmentId,
              ...pr,
              event_at: new Date().toISOString()
            }
          });
        } catch (error) {
          log("error", "Draft PR creation failed", {
            peer_id: peer.id,
            assignment_id: assignmentId,
            message: (error as Error).message
          });
          ws.send(peer, {
            type: "error",
            payload: {
              code: "DRAFT_PR_FAILED",
              message: (error as Error).message
            }
          });
        }
        return;
      }

      case "get_agent_logs": {
        const payload = message.payload as { agent_id: string; limit?: number };
        if (!payload.agent_id) {
          ws.send(peer, {
            type: "error",
            payload: {
              code: "INVALID_AGENT_ID",
              message: "agent_id is required"
            }
          });
          return;
        }

        const limit = Math.min(Math.max(parseIntSafe(payload.limit) ?? 100, 1), 500);
        const rows = db
          .prepare("SELECT * FROM agent_logs WHERE agent_id = ? ORDER BY id DESC LIMIT ?")
          .all(payload.agent_id, limit) as Array<Record<string, unknown>>;

        ws.send(peer, {
          type: "agent_logs",
          payload: {
            agent_id: payload.agent_id,
            logs: rows.reverse()
          }
        });
        log("debug", "Agent logs requested", { peer_id: peer.id, agent_id: payload.agent_id, limit });
        return;
      }

      default:
        log("warn", "Unknown WS message type", { peer_id: peer.id, type: message.type });
        ws.send(peer, {
          type: "error",
          payload: {
            code: "UNKNOWN_WS_MESSAGE",
            message: `Unsupported message type: ${message.type}`
          }
        });
    }
  };
}
