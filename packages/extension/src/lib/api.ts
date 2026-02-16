import type { ConfigState, IssueRef, PlanRef } from "@auto-dev/shared/types";
import { sendRuntimeMessage } from "./messaging.js";

interface BackendRequestPayload {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
}

interface BackendResponse<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

async function request<T>(method: BackendRequestPayload["method"], path: string, body?: unknown): Promise<T> {
  const response = await sendRuntimeMessage<BackendResponse<T>, BackendRequestPayload>({
    type: "backend_request",
    payload: {
      method,
      path,
      body
    }
  });

  if (!response.ok) {
    throw new Error(response.error ?? `Request failed (${response.status})`);
  }

  return response.data as T;
}

export function getConfig(): Promise<ConfigState> {
  return request("GET", "/api/config");
}

export function putConfig(payload: Partial<ConfigState>): Promise<ConfigState> {
  return request("PUT", "/api/config", payload);
}

export function listIssues(): Promise<IssueRef[]> {
  return request("GET", "/api/issues");
}

export function upsertIssue(payload: {
  id: number;
  repo: string;
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
  status?: string;
}): Promise<IssueRef> {
  return request("POST", "/api/issues", payload);
}

export function getIssue(repo: string, id: number): Promise<{ issue: IssueRef; assignment: Record<string, unknown> | null; plan: PlanRef | null }> {
  return request("GET", `/api/issues/${encodeURIComponent(repo)}/${id}`);
}

export function listAgents(): Promise<Array<{ agent_id: string; display_name: string }>> {
  return request("GET", "/api/agents");
}

export function createAssignment(payload: {
  agent_id: string;
  issue_id: number;
  repo: string;
  branch?: string;
}): Promise<Record<string, unknown>> {
  return request("POST", "/api/assignments", payload);
}

export function stopAssignment(id: number): Promise<{ id: number; status: string }> {
  return request("DELETE", `/api/assignments/${id}`);
}

export function getPlan(assignmentId: number): Promise<PlanRef> {
  return request("GET", `/api/plans/${assignmentId}`);
}

export function editPlan(assignmentId: number, payload: { content?: string; user_edits?: string }): Promise<Record<string, unknown>> {
  return request("POST", `/api/plans/${assignmentId}/edit`, payload);
}

export function approvePlan(assignmentId: number): Promise<Record<string, unknown>> {
  return request("POST", `/api/plans/${assignmentId}/approve`);
}

export function createDraftPr(assignmentId: number): Promise<{ assignment_id: number; draft_pr: { number: number; url: string } }> {
  return request("POST", `/api/assignments/${assignmentId}/create-pr`);
}
