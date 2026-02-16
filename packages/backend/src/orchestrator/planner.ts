import type Database from "better-sqlite3";
import { appendAgentLog, setAgentStatus } from "../agents/registry.js";
import { resolveRepoDir as resolveRepoDirFromProjects } from "../agents/repo-path.js";
import { runAgent, type SpawnEvent } from "../agents/spawner.js";
import { createOrchestratorModel } from "./llm.js";
import { parseIssueContext, scanLocalRepos } from "./tools.js";
import type { AutoDevWsServer } from "../ws/server.js";
import { log, truncateForLog } from "../log.js";
import { config } from "../config.js";

interface PlannerDeps {
  db: Database.Database;
  ws: AutoDevWsServer;
}

interface AssignmentRow {
  id: number;
  agent_id: string;
  issue_id: number;
  repo: string;
  branch: string;
  session_id: string | null;
}

interface IssueRow {
  id: number;
  repo: string;
  title: string;
  body: string;
  labels: string;
}

const MAX_PLAN_VERSIONS = 5;

function getConfigValue(db: Database.Database, key: string): string | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) {
    return null;
  }

  const value = row.value?.trim();
  return value?.length ? value : null;
}

function parseJsonArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function resolveRepoDir(db: Database.Database, repo: string): string {
  const projectsDir = getConfigValue(db, "projects_dir");
  return resolveRepoDirFromProjects(projectsDir, repo);
}

function buildFallbackPlan(issue: IssueRow): string {
  return [
    `# Plan for ${issue.repo}#${issue.id}`,
    "",
    "## Goal",
    issue.title,
    "",
    "## Steps",
    "1. Inspect affected files and existing patterns.",
    "2. Implement the smallest safe change to satisfy the issue.",
    "3. Add or update tests to validate behavior.",
    "4. Run validation commands and summarize outputs.",
    "",
    "## Notes",
    issue.body.trim().length > 0 ? issue.body : "No issue body provided."
  ].join("\n");
}

function buildPrompt(args: {
  issue: IssueRow;
  labels: string[];
  userEdits?: string;
  projectsDir: string | null;
  orchestratorBrief?: string;
}): string {
  const issueContext = parseIssueContext({
    title: args.issue.title,
    body: args.issue.body,
    labels: args.labels
  });

  const availableRepos = args.projectsDir ? scanLocalRepos(args.projectsDir).slice(0, 40) : [];
  const repoHints = availableRepos.map((repo) => `- ${repo.name}${repo.description ? `: ${repo.description}` : ""}`).join("\n");

  if (args.userEdits) {
    return [
      `Issue #${args.issue.id}: ${args.issue.title}`,
      "",
      args.issue.body,
      "",
      "User edits to previous plan:",
      args.userEdits,
      "",
      "Re-plan based on these edits. Keep this strictly as an implementation plan (markdown only).",
      "",
      `Mentioned repos in issue: ${issueContext.mentionedRepos.join(", ") || "none"}`,
      `Issue labels: ${args.labels.join(", ") || "none"}`,
      `Available local repos (${availableRepos.length}):`,
      repoHints || "- none",
      "",
      "Orchestrator guidance:",
      args.orchestratorBrief ?? "No additional orchestrator guidance."
    ].join("\n");
  }

  return [
    `Issue #${args.issue.id}: ${args.issue.title}`,
    "",
    args.issue.body,
    "",
    "Create an implementation plan only. Do not write code.",
    "Return markdown with sections: Goal, Scope, Steps, Risks, Validation.",
    "",
    `Mentioned repos in issue: ${issueContext.mentionedRepos.join(", ") || "none"}`,
    `Issue labels: ${args.labels.join(", ") || "none"}`,
    `Available local repos (${availableRepos.length}):`,
    repoHints || "- none",
    "",
    "Orchestrator guidance:",
    args.orchestratorBrief ?? "No additional orchestrator guidance."
  ].join("\n");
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

async function buildOrchestratorBrief(args: {
  db: Database.Database;
  issue: IssueRow;
  labels: string[];
}): Promise<string | null> {
  try {
    const model = createOrchestratorModel(args.db);
    const response = await model.invoke([
      [
        "system",
        "You are an orchestration assistant. Return concise planning guidance only."
      ],
      [
        "human",
        `Issue #${args.issue.id}: ${args.issue.title}\n\nLabels: ${args.labels.join(", ") || "none"}\n\n${args.issue.body}`
      ]
    ]);

    const text =
      typeof response.content === "string"
        ? response.content
        : Array.isArray(response.content)
          ? response.content
              .map((chunk) => (typeof chunk === "string" ? chunk : ""))
              .join("\n")
              .trim()
          : "";

    return text || null;
  } catch {
    return null;
  }
}

export async function generatePlanForAssignment(
  deps: PlannerDeps,
  assignmentId: number,
  userEdits?: string
): Promise<void> {
  const assignment = deps.db
    .prepare("SELECT id, agent_id, issue_id, repo, branch, session_id FROM assignments WHERE id = ?")
    .get(assignmentId) as AssignmentRow | undefined;

  if (!assignment) {
    throw new Error(`Assignment ${assignmentId} not found`);
  }

  const issue = deps.db
    .prepare("SELECT id, repo, title, body, labels FROM issues WHERE repo = ? AND id = ?")
    .get(assignment.repo, assignment.issue_id) as IssueRow | undefined;

  if (!issue) {
    throw new Error(`Issue ${assignment.repo}#${assignment.issue_id} not found`);
  }

  const cli = deps.db
    .prepare("SELECT cli_command FROM agents WHERE agent_id = ?")
    .get(assignment.agent_id) as { cli_command: "claude" | "agent" } | undefined;

  if (!cli) {
    throw new Error(`Agent ${assignment.agent_id} not registered`);
  }

  const existingPlanCount = deps.db
    .prepare("SELECT COUNT(*) as count FROM plans WHERE assignment_id = ?")
    .get(assignment.id) as { count: number };

  if (existingPlanCount.count >= MAX_PLAN_VERSIONS) {
    throw new Error(`Maximum plan versions reached (${MAX_PLAN_VERSIONS})`);
  }

  deps.db.prepare("UPDATE assignments SET status = 'planning' WHERE id = ?").run(assignment.id);
  setAgentStatus(deps.db, assignment.agent_id, "planning");
  appendAgentLog(deps.db, assignment.agent_id, assignment.id, "info", "Planning started");
  log("info", "Planning started", {
    assignment_id: assignment.id,
    agent_id: assignment.agent_id,
    repo: assignment.repo,
    issue_id: assignment.issue_id
  });

  const projectsDir = getConfigValue(deps.db, "projects_dir");
  const labels = parseJsonArray(issue.labels);
  const orchestratorBrief = await buildOrchestratorBrief({
    db: deps.db,
    issue,
    labels
  });
  const prompt = buildPrompt({
    issue,
    labels,
    userEdits,
    projectsDir,
    orchestratorBrief: orchestratorBrief ?? undefined
  });

  const repoDir = resolveRepoDir(deps.db, assignment.repo);
  let planContent = "";
  let nextSessionId: string | null = assignment.session_id;

  try {
    let lastEventLogAt = 0;
    const result = await runAgent(
      {
        assignment_id: assignment.id,
        agent_id: assignment.agent_id,
        cli: cli.cli_command,
        mode: "plan",
        prompt,
        cwd: repoDir,
        sessionId: userEdits && assignment.session_id ? assignment.session_id : undefined,
        maxTurns: 10,
        tools: ["Read", "Grep", "Glob"],
        timeoutMs: config.plannerTimeoutMs
      },
      (event) => {
        deps.ws.broadcast({
          type: "coding_progress",
          payload: {
            assignment_id: assignment.id,
            stage: "planning",
            message: event.raw,
            event_at: new Date().toISOString()
          }
        });

        const now = Date.now();
        if (event.kind === "stderr" || now - lastEventLogAt >= 1200) {
          const level = event.kind === "stderr" ? "warn" : "info";
          appendAgentLog(deps.db, assignment.agent_id, assignment.id, level, `Planning: ${summarizeSpawnEvent(event)}`);
          lastEventLogAt = now;
        }
      }
    );

    if (result.exitCode !== 0 || result.textOutput.trim().length === 0) {
      planContent = buildFallbackPlan(issue);
      appendAgentLog(deps.db, assignment.agent_id, assignment.id, "warn", "Planner returned empty output; used fallback plan");
    } else {
      planContent = result.textOutput;
    }

    if (result.sessionId) {
      nextSessionId = result.sessionId;
    }
    appendAgentLog(deps.db, assignment.agent_id, assignment.id, "info", "Planning completed");
  } catch (error) {
    planContent = buildFallbackPlan(issue);
    appendAgentLog(deps.db, assignment.agent_id, assignment.id, "error", `Planner failed: ${(error as Error).message}`);
    log("error", "Planning failed", {
      assignment_id: assignment.id,
      agent_id: assignment.agent_id,
      message: (error as Error).message
    });
  }

  const latest = deps.db
    .prepare("SELECT id, version FROM plans WHERE assignment_id = ? ORDER BY version DESC LIMIT 1")
    .get(assignment.id) as { id: number; version: number } | undefined;

  const version = latest ? latest.version + 1 : 1;
  const status = userEdits ? "edited" : "draft";

  const insert = deps.db.prepare(
    "INSERT INTO plans (assignment_id, version, content, status, user_edits, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))"
  );
  const insertResult = insert.run(assignment.id, version, planContent, status, userEdits ?? null);

  deps.db
    .prepare("UPDATE assignments SET status = 'awaiting_approval', session_id = ? WHERE id = ?")
    .run(nextSessionId, assignment.id);
  setAgentStatus(deps.db, assignment.agent_id, "awaiting_approval");

  const planId = Number(insertResult.lastInsertRowid);
  deps.ws.broadcast({
    type: userEdits ? "plan_updated" : "plan_ready",
    payload: {
      assignment_id: assignment.id,
      plan_id: planId,
      version,
      content: planContent,
      session_id: nextSessionId,
      event_at: new Date().toISOString()
    }
  });
  deps.ws.broadcast({
    type: "agent_status_changed",
    payload: {
      assignment_id: assignment.id,
      agent_id: assignment.agent_id,
      status: "awaiting_approval",
      event_at: new Date().toISOString()
    }
  });
  log("info", "Plan ready and awaiting approval", {
    assignment_id: assignment.id,
    agent_id: assignment.agent_id,
    version
  });
}
