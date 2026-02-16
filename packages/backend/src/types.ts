import type { AssignmentStatus, PlanStatus } from "@auto-dev/shared/types";

export interface DbIssue {
  id: number;
  repo: string;
  title: string;
  body: string;
  labels: string;
  assignees: string;
  status: string;
  created_at: string;
  last_viewed: string;
}

export interface DbAssignment {
  id: number;
  agent_id: string;
  issue_id: number;
  repo: string;
  branch: string;
  session_id: string | null;
  status: AssignmentStatus;
  assigned_at: string;
  completed_at: string | null;
}

export interface DbPlan {
  id: number;
  assignment_id: number;
  version: number;
  content: string;
  status: PlanStatus;
  user_edits: string | null;
  created_at: string;
}
