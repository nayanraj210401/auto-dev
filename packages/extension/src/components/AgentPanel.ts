import { createAssignment, listAgents, stopAssignment } from "../lib/api.js";
import { renderStatusBadge } from "./StatusBadge.js";

interface AgentPanelInput {
  repo: string;
  issueId: number;
  assignmentId: number | null;
  status: string | null;
  onAssigned: () => void;
  onStopped: () => void;
}

export async function renderAgentPanel(input: AgentPanelInput): Promise<HTMLElement> {
  const root = document.createElement("section");
  root.className = "autodev-card";

  const title = document.createElement("h3");
  title.textContent = "Auto-Dev Agent";
  root.appendChild(title);

  if (input.status) {
    root.appendChild(renderStatusBadge(input.status));
  }

  const agents = await listAgents().catch(() => []);

  const select = document.createElement("select");
  for (const agent of agents) {
    const option = document.createElement("option");
    option.value = agent.agent_id;
    option.textContent = agent.display_name;
    select.appendChild(option);
  }
  root.appendChild(select);

  const actions = document.createElement("div");
  actions.className = "autodev-row";

  const assignButton = document.createElement("button");
  assignButton.className = "autodev-button autodev-button-primary";
  assignButton.textContent = "Assign";
  assignButton.onclick = async () => {
    if (!select.value) {
      return;
    }
    assignButton.disabled = true;
    try {
      await createAssignment({
        agent_id: select.value,
        issue_id: input.issueId,
        repo: input.repo
      });
      input.onAssigned();
    } finally {
      assignButton.disabled = false;
    }
  };

  const stopButton = document.createElement("button");
  stopButton.className = "autodev-button";
  stopButton.textContent = "Stop";
  stopButton.disabled = input.assignmentId == null;
  stopButton.onclick = async () => {
    if (input.assignmentId == null) {
      return;
    }
    stopButton.disabled = true;
    try {
      await stopAssignment(input.assignmentId);
      input.onStopped();
    } finally {
      stopButton.disabled = false;
    }
  };

  actions.append(assignButton, stopButton);
  root.appendChild(actions);
  return root;
}
