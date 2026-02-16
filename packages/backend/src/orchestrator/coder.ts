import type Database from "better-sqlite3";
import { appendAgentLog, setAgentStatus } from "../agents/registry.js";
import { listRecentCommits } from "../agents/git-ops.js";
import { resolveRepoDir as resolveRepoDirFromProjects } from "../agents/repo-path.js";
import { runAgent, type SpawnEvent } from "../agents/spawner.js";
import { resolveCrossRepoDirs } from "./tools.js";
import type { AutoDevWsServer } from "../ws/server.js";
import { log, truncateForLog } from "../log.js";
import { config } from "../config.js";

interface CoderDeps {
  db: Database.Database;
  ws: AutoDevWsServer;
}

interface AssignmentRow {
  id: number;
  agent_id: string;
  issue_id: number;
  repo: string;
  branch: string;
}

function getConfigValue(db: Database.Database, key: string): string | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) {
    return null;
  }

  const value = row.value?.trim();
  return value?.length ? value : null;
}

function resolveRepoDir(db: Database.Database, repo: string): string {
  const projectsDir = getConfigValue(db, "projects_dir");
  return resolveRepoDirFromProjects(projectsDir, repo);
}

function summarizeSpawnEvent(event: SpawnEvent): string {
  if (event.kind === "stderr") {
    return `stderr: ${truncateForLog(event.raw, 220)}`;
  }

  if (event.kind === "json") {
    const eventType = typeof event.data?.type === "string" ? event.data.type : "json";
    return `event:${eventType} ${truncateForLog(event.raw, 180)}`;
  }

  return truncateForLog(event.raw, 200);
}

export async function executeApprovedPlan(deps: CoderDeps, assignmentId: number): Promise<void> {
  const assignment = deps.db
    .prepare("SELECT id, agent_id, issue_id, repo, branch FROM assignments WHERE id = ?")
    .get(assignmentId) as AssignmentRow | undefined;

  if (!assignment) {
    throw new Error(`Assignment ${assignmentId} not found`);
  }

  const plan = deps.db
    .prepare("SELECT id, content FROM plans WHERE assignment_id = ? AND status = 'approved' ORDER BY version DESC LIMIT 1")
    .get(assignment.id) as { id: number; content: string } | undefined;

  if (!plan) {
    throw new Error(`No approved plan for assignment ${assignment.id}`);
  }

  const cli = deps.db
    .prepare("SELECT cli_command FROM agents WHERE agent_id = ?")
    .get(assignment.agent_id) as { cli_command: "claude" | "agent" } | undefined;

  if (!cli) {
    throw new Error(`Agent ${assignment.agent_id} not registered`);
  }

  deps.db.prepare("UPDATE assignments SET status = 'coding' WHERE id = ?").run(assignment.id);
  setAgentStatus(deps.db, assignment.agent_id, "coding");
  appendAgentLog(deps.db, assignment.agent_id, assignment.id, "info", "Coding started");
  log("info", "Coding started", {
    assignment_id: assignment.id,
    agent_id: assignment.agent_id,
    repo: assignment.repo,
    issue_id: assignment.issue_id
  });

  deps.ws.broadcast({
    type: "agent_status_changed",
    payload: {
      assignment_id: assignment.id,
      agent_id: assignment.agent_id,
      status: "coding",
      event_at: new Date().toISOString()
    }
  });

  const repoDir = resolveRepoDir(deps.db, assignment.repo);
  const issue = deps.db
    .prepare("SELECT body FROM issues WHERE repo = ? AND id = ?")
    .get(assignment.repo, assignment.issue_id) as { body: string } | undefined;
  const projectsDir = getConfigValue(deps.db, "projects_dir");
  const addDirs = resolveCrossRepoDirs({
    targetRepo: assignment.repo,
    projectsDir,
    issueBody: issue?.body ?? ""
  });

  const seenCommitHashes = new Set<string>();
  const existingCommitRows = deps.db
    .prepare("SELECT commit_hash FROM agent_commits WHERE assignment_id = ?")
    .all(assignment.id) as Array<{ commit_hash: string }>;
  for (const row of existingCommitRows) {
    seenCommitHashes.add(row.commit_hash);
  }

  let commitPoller: NodeJS.Timeout | null = null;
  const pollAndBroadcastCommits = async (): Promise<void> => {
    const latest = await listRecentCommits(repoDir, assignment.branch, 30).catch(() => []);
    for (const commit of latest) {
      if (seenCommitHashes.has(commit.commit_hash)) {
        continue;
      }
      seenCommitHashes.add(commit.commit_hash);

      deps.db
        .prepare(
          "INSERT OR IGNORE INTO agent_commits (assignment_id, commit_hash, message, agent_id, issue_id, repo, files_changed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .run(
          assignment.id,
          commit.commit_hash,
          commit.message,
          assignment.agent_id,
          assignment.issue_id,
          assignment.repo,
          commit.files_changed,
          commit.created_at
        );

      deps.ws.broadcast({
        type: "new_commit",
        payload: {
          assignment_id: assignment.id,
          ...commit,
          event_at: new Date().toISOString()
        }
      });
      appendAgentLog(
        deps.db,
        assignment.agent_id,
        assignment.id,
        "info",
        `Commit: ${commit.commit_hash.slice(0, 7)} ${truncateForLog(commit.message, 140)}`
      );
    }
  };

  commitPoller = setInterval(() => {
    void pollAndBroadcastCommits();
  }, 5000);

  let lastEventLogAt = 0;
  let result;
  try {
    result = await runAgent(
      {
        assignment_id: assignment.id,
        agent_id: assignment.agent_id,
        cli: cli.cli_command,
        mode: "code",
        prompt: `Execute this approved plan for issue #${assignment.issue_id}.\n\n${plan.content}`,
        cwd: repoDir,
        maxTurns: 50,
        systemPromptAppend: "Execute the approved plan. Make coherent commits and summarize changes at the end.",
        addDirs,
        timeoutMs: config.coderTimeoutMs
      },
      (event) => {
        deps.ws.broadcast({
          type: "coding_progress",
          payload: {
            assignment_id: assignment.id,
            message: event.raw,
            event_at: new Date().toISOString()
          }
        });

        const now = Date.now();
        if (event.kind === "stderr" || now - lastEventLogAt >= 1200) {
          const level = event.kind === "stderr" ? "warn" : "info";
          appendAgentLog(deps.db, assignment.agent_id, assignment.id, level, `Coding: ${summarizeSpawnEvent(event)}`);
          lastEventLogAt = now;
        }
      }
    );
  } finally {
    if (commitPoller) {
      clearInterval(commitPoller);
    }
  }

  if (result.exitCode !== 0) {
    deps.db.prepare("UPDATE assignments SET status = 'error' WHERE id = ?").run(assignment.id);
    setAgentStatus(deps.db, assignment.agent_id, "error");
    appendAgentLog(deps.db, assignment.agent_id, assignment.id, "error", "Coding agent exited with non-zero status");
    log("error", "Coding failed with non-zero exit", {
      assignment_id: assignment.id,
      agent_id: assignment.agent_id,
      exit_code: result.exitCode
    });
    deps.ws.broadcast({
      type: "error",
      payload: {
        assignment_id: assignment.id,
        code: "CODING_FAILED",
        message: "Coding agent exited with non-zero status",
        event_at: new Date().toISOString()
      }
    });
    return;
  }

  await pollAndBroadcastCommits();
  const commits = deps.db
    .prepare("SELECT commit_hash FROM agent_commits WHERE assignment_id = ?")
    .all(assignment.id) as Array<{ commit_hash: string }>;

  deps.db.prepare("UPDATE assignments SET status = 'done', completed_at = datetime('now') WHERE id = ?").run(assignment.id);
  setAgentStatus(deps.db, assignment.agent_id, "done");

  deps.ws.broadcast({
    type: "coding_complete",
    payload: {
      assignment_id: assignment.id,
      event_at: new Date().toISOString()
    }
  });
  appendAgentLog(deps.db, assignment.agent_id, assignment.id, "info", "Coding completed");
  log("info", "Coding completed", {
    assignment_id: assignment.id,
    agent_id: assignment.agent_id,
    commit_count: commits.length
  });
}
