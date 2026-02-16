export type AgentStatus =
  | "idle"
  | "planning"
  | "awaiting_approval"
  | "coding"
  | "done"
  | "blocked"
  | "error"
  | "stopped";

export type AssignmentStatus =
  | "planning"
  | "awaiting_approval"
  | "coding"
  | "done"
  | "stopped"
  | "error";

export type PlanStatus = "draft" | "edited" | "approved" | "rejected";

export type LlmProvider = "openai" | "anthropic" | "ollama" | "openrouter";

export interface IssueRef {
  id: number;
  repo: string;
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
  status: string;
  created_at: string;
  last_viewed: string;
}

export interface AgentRef {
  agent_id: string;
  display_name: string;
  cli_command: "claude" | "agent";
  agent_type: "planner" | "coder";
  agent_status: AgentStatus;
  created_at: string;
}

export interface AssignmentRef {
  id: number;
  agent_id: string;
  issue_id: number;
  repo: string;
  branch: string;
  status: AssignmentStatus;
  assigned_at: string;
  completed_at: string | null;
}

export interface PlanRef {
  id: number;
  assignment_id: number;
  version: number;
  content: string;
  status: PlanStatus;
  user_edits: string | null;
  created_at: string;
}

export interface ConfigState {
  github_username: string | null;
  github_pat: string | null;
  projects_dir: string | null;
  llm_provider: LlmProvider | null;
  llm_model: string | null;
  llm_api_key: string | null;
  ollama_base_url: string | null;
  setup_complete: boolean;
}

export interface WsMessage<T = unknown> {
  type: string;
  payload: T;
}

export type WsOutboundType =
  | "agent_status_changed"
  | "plan_ready"
  | "plan_updated"
  | "coding_progress"
  | "new_commit"
  | "coding_complete"
  | "draft_pr_created"
  | "agent_logs"
  | "error";

export type WsInboundType =
  | "issue_detected"
  | "assign_agent"
  | "stop_agent"
  | "edit_plan"
  | "approve_plan"
  | "create_draft_pr"
  | "get_agent_logs";
