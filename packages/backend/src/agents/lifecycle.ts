import type Database from "better-sqlite3";
import { ensureBranch, isGitRepository } from "./git-ops.js";
import { resolveRepoDir } from "./repo-path.js";
import { stopAgentRunByAssignment } from "./spawner.js";
import { executeApprovedPlan } from "../orchestrator/coder.js";
import { generatePlanForAssignment } from "../orchestrator/planner.js";
import type { AutoDevWsServer } from "../ws/server.js";
import { appendAgentLog } from "./registry.js";
import { log } from "../log.js";

interface LifecycleDeps {
  db: Database.Database;
  ws: AutoDevWsServer;
}

class LifecycleManager {
  private readonly db: Database.Database;
  private readonly ws: AutoDevWsServer;

  constructor(deps: LifecycleDeps) {
    this.db = deps.db;
    this.ws = deps.ws;
  }

  private isStoppedAssignment(assignmentId: number): boolean {
    const row = this.db
      .prepare("SELECT status FROM assignments WHERE id = ?")
      .get(assignmentId) as { status: string } | undefined;
    return row?.status === "stopped";
  }

  async startPlanning(assignmentId: number): Promise<void> {
    try {
      const assignment = this.db
        .prepare("SELECT repo, branch, agent_id FROM assignments WHERE id = ?")
        .get(assignmentId) as { repo: string; branch: string; agent_id: string } | undefined;
      if (!assignment) {
        throw new Error(`Assignment ${assignmentId} not found`);
      }

      const projectsDirRow = this.db
        .prepare("SELECT value FROM config WHERE key = 'projects_dir'")
        .get() as { value: string } | undefined;
      const projectsDir = projectsDirRow?.value?.trim();
      if (projectsDir) {
        const repoDir = resolveRepoDir(projectsDir, assignment.repo);
        if (isGitRepository(repoDir)) {
          await ensureBranch(repoDir, assignment.branch);
        } else {
          appendAgentLog(
            this.db,
            assignment.agent_id,
            assignmentId,
            "warn",
            `Repo directory has no .git (${repoDir}); skipping branch setup and proceeding with directory context`
          );
        }
      }

      await generatePlanForAssignment({ db: this.db, ws: this.ws }, assignmentId);
    } catch (error) {
      if (this.isStoppedAssignment(assignmentId)) {
        return;
      }
      this.markAssignmentError(assignmentId, "PLANNING_FAILED", (error as Error).message);
    }
  }

  async replanFromEdits(assignmentId: number, edits: string): Promise<void> {
    try {
      await generatePlanForAssignment({ db: this.db, ws: this.ws }, assignmentId, edits);
    } catch (error) {
      if (this.isStoppedAssignment(assignmentId)) {
        return;
      }
      this.markAssignmentError(assignmentId, "REPLAN_FAILED", (error as Error).message);
    }
  }

  async startCoding(assignmentId: number): Promise<void> {
    try {
      await executeApprovedPlan({ db: this.db, ws: this.ws }, assignmentId);
    } catch (error) {
      if (this.isStoppedAssignment(assignmentId)) {
        return;
      }
      this.markAssignmentError(assignmentId, "CODING_FAILED", (error as Error).message);
    }
  }

  stopAssignment(assignmentId: number): void {
    stopAgentRunByAssignment(assignmentId);
    this.db.prepare("UPDATE assignments SET status = 'stopped', completed_at = datetime('now') WHERE id = ?").run(assignmentId);

    const assignment = this.db
      .prepare("SELECT agent_id FROM assignments WHERE id = ?")
      .get(assignmentId) as { agent_id: string } | undefined;

    if (assignment) {
      this.db.prepare("UPDATE agents SET agent_status = 'idle' WHERE agent_id = ?").run(assignment.agent_id);
      appendAgentLog(this.db, assignment.agent_id, assignmentId, "info", "Assignment stopped by user");
      log("info", "Assignment stopped", { assignment_id: assignmentId, agent_id: assignment.agent_id });
      this.ws.broadcast({
        type: "agent_status_changed",
        payload: {
          assignment_id: assignmentId,
          agent_id: assignment.agent_id,
          status: "stopped",
          event_at: new Date().toISOString()
        }
      });
    }
  }

  private markAssignmentError(assignmentId: number, code: string, message: string): void {
    const assignment = this.db
      .prepare("SELECT agent_id FROM assignments WHERE id = ?")
      .get(assignmentId) as { agent_id: string } | undefined;

    this.db.prepare("UPDATE assignments SET status = 'error' WHERE id = ?").run(assignmentId);

    if (assignment) {
      this.db.prepare("UPDATE agents SET agent_status = 'error' WHERE agent_id = ?").run(assignment.agent_id);
      appendAgentLog(this.db, assignment.agent_id, assignmentId, "error", message);
    }
    log("error", "Assignment marked as error", {
      assignment_id: assignmentId,
      agent_id: assignment?.agent_id ?? null,
      code,
      message
    });

    this.ws.broadcast({
      type: "error",
      payload: {
        assignment_id: assignmentId,
        code,
        message,
        event_at: new Date().toISOString()
      }
    });
  }
}

let lifecycle: LifecycleManager | null = null;

export function initLifecycle(deps: LifecycleDeps): LifecycleManager {
  lifecycle = new LifecycleManager(deps);
  return lifecycle;
}

export function getLifecycle(): LifecycleManager {
  if (!lifecycle) {
    throw new Error("Lifecycle manager not initialized");
  }

  return lifecycle;
}
