import { renderAgentPanel } from "../components/AgentPanel.js";
import { renderPlanViewer } from "../components/PlanViewer.js";
import { renderStatusPanel } from "../components/StatusPanel.js";
import { getIssue, upsertIssue } from "../lib/api.js";
import { onRuntimeMessage, sendRuntimeMessage } from "../lib/messaging.js";
import { detectIssueFromPage } from "./detector.js";
import "./styles.css";

interface UiState {
  assignmentId: number | null;
  status: string | null;
  planContent: string | null;
  logs: string[];
  commits: Array<{ commit_hash: string; message: string }>;
  lastEventAt: string;
}

const state: UiState = {
  assignmentId: null,
  status: null,
  planContent: null,
  logs: [],
  commits: [],
  lastEventAt: new Date().toISOString()
};

let sidebarMount: HTMLElement | null = null;
let mainMount: HTMLElement | null = null;
let currentIssueKey = "";
let refreshTimer: number | null = null;
let keepaliveTimer: number | null = null;

function normalizeDbTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) {
    return null;
  }

  const raw = value.trim();
  if (raw.includes("T")) {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }

  // SQLite datetime('now') shape: YYYY-MM-DD HH:MM:SS (timezone-less).
  const isoLike = raw.replace(" ", "T");
  const parsed = Date.parse(isoLike);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function findSidebarSectionAnchor(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="sidebar-development-section"]');
}

function findStickySidebar(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="sticky-sidebar"]');
}

function findMainAnchor(): Element | null {
  return document.querySelector('[data-testid="issue-body"]') ?? document.querySelector('[data-testid="issue-body-viewer"]');
}

function findMainTimelineContainer(): { parent: Element; before: Element | null } | null {
  const timeline = document.querySelector<HTMLElement>('#issue-timeline[data-testid="issue-timeline-container"]');
  if (timeline) {
    return {
      parent: timeline,
      before: null
    };
  }

  return null;
}

function ensureMountPoints(): boolean {
  const sidebarSectionAnchor = findSidebarSectionAnchor();
  const stickySidebar = findStickySidebar();
  const mainAnchor = findMainAnchor();
  const mainTimelineContainer = findMainTimelineContainer();
  if ((!sidebarSectionAnchor && !stickySidebar) || !mainAnchor) {
    return false;
  }

  if (!sidebarMount) {
    sidebarMount = document.createElement("div");
    sidebarMount.id = "autodev-sidebar-root";
    sidebarMount.className = "autodev-sidebar-section";

    if (sidebarSectionAnchor?.parentElement) {
      sidebarSectionAnchor.parentElement.insertBefore(sidebarMount, sidebarSectionAnchor.nextSibling);
    } else if (stickySidebar) {
      stickySidebar.appendChild(sidebarMount);
    }
  }

  if (!mainMount) {
    mainMount = document.createElement("div");
    mainMount.id = "autodev-main-root";

    if (mainTimelineContainer) {
      mainTimelineContainer.parent.insertBefore(mainMount, mainTimelineContainer.before);
    } else {
      mainAnchor.parentElement?.insertBefore(mainMount, mainAnchor.nextSibling);
    }
  }

  return true;
}

function parseEventTimestampFromNode(node: Element): number | null {
  const value = node.querySelector<HTMLElement>("relative-time[datetime]")?.getAttribute("datetime");
  if (!value) {
    return null;
  }

  const ts = Date.parse(value);
  return Number.isNaN(ts) ? null : ts;
}

function placeMainMountInTimelineByTime(): void {
  if (!mainMount) {
    return;
  }

  const timeline = document.querySelector<HTMLElement>('#issue-timeline[data-testid="issue-timeline-container"]');
  if (!timeline) {
    return;
  }

  const targetTs = Date.parse(state.lastEventAt);
  if (Number.isNaN(targetTs)) {
    timeline.appendChild(mainMount);
    return;
  }

  const siblings = Array.from(timeline.children).filter((child) => child !== mainMount);
  for (const sibling of siblings) {
    const siblingTs = parseEventTimestampFromNode(sibling);
    if (siblingTs != null && siblingTs > targetTs) {
      timeline.insertBefore(mainMount, sibling);
      return;
    }
  }

  timeline.appendChild(mainMount);
}

function renderCurrentView(issue: { repo: string; id: number }): void {
  if (!sidebarMount || !mainMount) {
    return;
  }

  sidebarMount.replaceChildren();
  mainMount.replaceChildren();

  void renderAgentPanel({
    repo: issue.repo,
    issueId: issue.id,
    assignmentId: state.assignmentId,
    status: state.status,
    onAssigned: () => void refreshFromBackend(issue.repo, issue.id),
    onStopped: () => void refreshFromBackend(issue.repo, issue.id)
  }).then((panel: HTMLElement) => sidebarMount?.appendChild(panel));

  const timelineRow = document.createElement("div");
  timelineRow.className = "autodev-timeline-row";

  const avatarWrap = document.createElement("div");
  avatarWrap.className = "autodev-timeline-avatar-wrap";
  const avatar = document.createElement("img");
  avatar.className = "autodev-timeline-avatar";
  avatar.alt = "Auto-Dev";
  avatar.src = chrome.runtime.getURL("icons/icon48.png");
  avatarWrap.appendChild(avatar);

  const timelineEvent = document.createElement("article");
  timelineEvent.className = "autodev-timeline-event";

  const header = document.createElement("header");
  header.className = "autodev-timeline-header";
  header.innerHTML = `<strong>Auto-Dev</strong> <span>${state.status ?? "idle"}</span> `;

  const when = document.createElement("relative-time");
  when.setAttribute("datetime", state.lastEventAt);
  when.setAttribute("title", new Date(state.lastEventAt).toLocaleString());
  when.textContent = "just now";
  header.appendChild(when);

  const body = document.createElement("div");
  body.className = "autodev-timeline-body";

  if (state.assignmentId && state.planContent && (state.status === "awaiting_approval" || state.status === "planning")) {
    body.appendChild(
      renderPlanViewer({
        assignmentId: state.assignmentId,
        content: state.planContent,
        onApprove: () => void refreshFromBackend(issue.repo, issue.id),
        onEditSubmitted: () => void refreshFromBackend(issue.repo, issue.id)
      })
    );
    timelineEvent.append(header, body);
    timelineRow.append(avatarWrap, timelineEvent);
    mainMount.appendChild(timelineRow);
    placeMainMountInTimelineByTime();
    return;
  }

  if (state.assignmentId && state.status) {
    body.appendChild(
      renderStatusPanel({
        assignmentId: state.assignmentId,
        status: state.status,
        logs: state.logs,
        commits: state.commits,
        onCreatePr: (url: string) => {
          const link = document.createElement("a");
          link.href = url;
          link.target = "_blank";
          link.rel = "noreferrer";
          link.textContent = `Draft PR: ${url}`;
          mainMount?.appendChild(link);
        }
      })
    );
    timelineEvent.append(header, body);
    timelineRow.append(avatarWrap, timelineEvent);
    mainMount.appendChild(timelineRow);
    placeMainMountInTimelineByTime();
  }
}

function clearTimers(): void {
  if (refreshTimer != null) {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }
  if (keepaliveTimer != null) {
    window.clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function startBackgroundSync(issue: { repo: string; id: number }): void {
  if (keepaliveTimer == null) {
    keepaliveTimer = window.setInterval(() => {
      void sendRuntimeMessage({ type: "keepalive_ping" }).catch(() => undefined);
    }, 15000);
  }

  const needsFrequentRefresh =
    state.assignmentId != null &&
    (state.status === "planning" || state.status === "awaiting_approval" || state.status === "coding");

  if (!needsFrequentRefresh) {
    if (refreshTimer != null) {
      window.clearInterval(refreshTimer);
      refreshTimer = null;
    }
    return;
  }

  if (refreshTimer == null) {
    refreshTimer = window.setInterval(() => {
      void refreshFromBackend(issue.repo, issue.id);
    }, 5000);
  }
}

async function refreshFromBackend(repo: string, issueId: number): Promise<void> {
  const payload = await getIssue(repo, issueId).catch(() => null);
  if (!payload) {
    return;
  }

  state.assignmentId = payload.assignment ? Number(payload.assignment.id) : null;
  state.status = payload.assignment ? String(payload.assignment.status) : null;
  state.planContent = payload.plan?.content ?? null;
  const planCreatedAt = normalizeDbTimestamp(payload.plan?.created_at);
  const completedAt = normalizeDbTimestamp(payload.assignment?.completed_at);
  const assignedAt = normalizeDbTimestamp(payload.assignment?.assigned_at);
  state.lastEventAt = planCreatedAt ?? completedAt ?? assignedAt ?? new Date().toISOString();

  renderCurrentView({ repo, id: issueId });
  startBackgroundSync({ repo, id: issueId });
}

async function bootstrapIssuePage(): Promise<void> {
  const detected = detectIssueFromPage();
  if (!detected) {
    return;
  }

  const issueKey = `${detected.repo}#${detected.id}`;
  if (currentIssueKey === issueKey && sidebarMount && mainMount) {
    return;
  }

  currentIssueKey = issueKey;
  sidebarMount = null;
  mainMount = null;
  state.assignmentId = null;
  state.status = null;
  state.planContent = null;
  state.logs = [];
  state.commits = [];
  state.lastEventAt = new Date().toISOString();
  clearTimers();

  if (!ensureMountPoints()) {
    return;
  }

  await upsertIssue({
    id: detected.id,
    repo: detected.repo,
    title: detected.title,
    body: detected.body,
    labels: detected.labels,
    assignees: detected.assignees
  }).catch(() => undefined);

  await sendRuntimeMessage({
    type: "ws_send",
    payload: {
      type: "issue_detected",
      payload: detected
    }
  }).catch(() => undefined);

  await refreshFromBackend(detected.repo, detected.id);
}

onRuntimeMessage((message: { type: string; payload?: unknown }) => {
  if (message.type === "backend_ws_state") {
    const issue = detectIssueFromPage();
    const connected = Boolean((message.payload as { connected?: boolean } | undefined)?.connected);
    if (!connected) {
      void sendRuntimeMessage({ type: "ws_reconnect" }).catch(() => undefined);
      if (issue) {
        void refreshFromBackend(issue.repo, issue.id);
      }
    }
    return;
  }

  if (message.type !== "backend_ws_message") {
    return;
  }

  const wsMessage = message.payload as { type: string; payload: any };
  const issue = detectIssueFromPage();
  if (!issue || state.assignmentId == null) {
    return;
  }

  const assignmentIdFromMessage = Number(wsMessage.payload?.assignment_id);
  if (!Number.isNaN(assignmentIdFromMessage) && assignmentIdFromMessage !== state.assignmentId) {
    return;
  }

  if (wsMessage.type === "plan_ready" || wsMessage.type === "plan_updated") {
    state.planContent = String(wsMessage.payload?.content ?? "");
    state.status = "awaiting_approval";
    state.lastEventAt = String(wsMessage.payload?.event_at ?? new Date().toISOString());
    renderCurrentView(issue);
    startBackgroundSync(issue);
    return;
  }

  if (wsMessage.type === "coding_progress") {
    const line = String(wsMessage.payload?.message ?? "").trim();
    if (line) {
      state.logs.push(line);
      state.status = state.status ?? "coding";
      state.lastEventAt = String(wsMessage.payload?.event_at ?? new Date().toISOString());
      renderCurrentView(issue);
      startBackgroundSync(issue);
    }
    return;
  }

  if (wsMessage.type === "new_commit") {
    state.commits.push({
      commit_hash: String(wsMessage.payload?.commit_hash ?? ""),
      message: String(wsMessage.payload?.message ?? "")
    });
    state.lastEventAt = String(wsMessage.payload?.event_at ?? new Date().toISOString());
    renderCurrentView(issue);
    startBackgroundSync(issue);
    return;
  }

  if (wsMessage.type === "coding_complete") {
    state.status = "done";
    state.lastEventAt = String(wsMessage.payload?.event_at ?? new Date().toISOString());
    renderCurrentView(issue);
    startBackgroundSync(issue);
    return;
  }

  if (wsMessage.type === "agent_status_changed") {
    state.status = String(wsMessage.payload?.status ?? state.status ?? "");
    state.lastEventAt = String(wsMessage.payload?.event_at ?? new Date().toISOString());
    renderCurrentView(issue);
    startBackgroundSync(issue);
  }
});

const observer = new MutationObserver(() => {
  void bootstrapIssuePage();
});

observer.observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener("popstate", () => void bootstrapIssuePage());
void bootstrapIssuePage();
