import type Database from "better-sqlite3";
import type { AgentStatus } from "@auto-dev/shared/types";

export interface AgentDefinition {
  agent_id: string;
  display_name: string;
  cli_command: "claude" | "agent";
  agent_type: "planner" | "coder";
}

const DEFAULT_AGENTS: AgentDefinition[] = [
  {
    agent_id: "claude",
    display_name: "Claude",
    cli_command: "claude",
    agent_type: "coder"
  },
  {
    agent_id: "cursor",
    display_name: "Cursor",
    cli_command: "agent",
    agent_type: "coder"
  }
];

export function seedDefaultAgents(db: Database.Database): void {
  const upsert = db.prepare(`
    INSERT INTO agents (agent_id, display_name, cli_command, agent_type, agent_status)
    VALUES (?, ?, ?, ?, 'idle')
    ON CONFLICT(agent_id) DO UPDATE SET
      display_name = excluded.display_name,
      cli_command = excluded.cli_command,
      agent_type = excluded.agent_type
  `);

  const tx = db.transaction(() => {
    for (const agent of DEFAULT_AGENTS) {
      upsert.run(agent.agent_id, agent.display_name, agent.cli_command, agent.agent_type);
    }
  });

  tx();
}

export function setAgentStatus(db: Database.Database, agentId: string, status: AgentStatus): void {
  db.prepare("UPDATE agents SET agent_status = ? WHERE agent_id = ?").run(status, agentId);
}

export function appendAgentLog(
  db: Database.Database,
  agentId: string,
  assignmentId: number | null,
  level: "info" | "warn" | "error",
  message: string
): void {
  db.prepare(
    "INSERT INTO agent_logs (agent_id, assignment_id, level, message, created_at) VALUES (?, ?, ?, ?, datetime('now'))"
  ).run(agentId, assignmentId, level, message);
}
