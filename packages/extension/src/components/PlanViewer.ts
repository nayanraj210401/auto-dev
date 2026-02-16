import { approvePlan, editPlan } from "../lib/api.js";

interface PlanViewerInput {
  assignmentId: number;
  content: string;
  onApprove: () => void;
  onEditSubmitted: () => void;
}

export function renderPlanViewer(input: PlanViewerInput): HTMLElement {
  const root = document.createElement("section");
  root.className = "autodev-card";

  const title = document.createElement("h3");
  title.textContent = "Implementation Plan";
  root.appendChild(title);

  const pre = document.createElement("pre");
  pre.className = "autodev-pre";
  pre.textContent = input.content;
  root.appendChild(pre);

  const textarea = document.createElement("textarea");
  textarea.className = "autodev-textarea";
  textarea.placeholder = "Edit plan before approval...";
  root.appendChild(textarea);

  const actions = document.createElement("div");
  actions.className = "autodev-row";

  const editButton = document.createElement("button");
  editButton.className = "autodev-button";
  editButton.textContent = "Submit Edits";
  editButton.onclick = async () => {
    if (!textarea.value.trim()) {
      return;
    }

    editButton.disabled = true;
    try {
      await editPlan(input.assignmentId, { user_edits: textarea.value.trim() });
      input.onEditSubmitted();
    } finally {
      editButton.disabled = false;
    }
  };

  const approveButton = document.createElement("button");
  approveButton.className = "autodev-button autodev-button-primary";
  approveButton.textContent = "Approve";
  approveButton.onclick = async () => {
    approveButton.disabled = true;
    try {
      await approvePlan(input.assignmentId);
      input.onApprove();
    } finally {
      approveButton.disabled = false;
    }
  };

  actions.append(editButton, approveButton);
  root.appendChild(actions);

  return root;
}
