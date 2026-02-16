import { createDraftPr } from "../lib/api.js";

interface StatusPanelInput {
  assignmentId: number;
  status: string;
  logs: string[];
  commits: Array<{ commit_hash: string; message: string }>;
  onCreatePr: (url: string) => void;
}

export function renderStatusPanel(input: StatusPanelInput): HTMLElement {
  const root = document.createElement("section");
  root.className = "autodev-card";

  const title = document.createElement("h3");
  title.textContent = "Coding Status";
  root.appendChild(title);

  const status = document.createElement("p");
  status.textContent = `Status: ${input.status}`;
  root.appendChild(status);

  if (input.logs.length > 0) {
    const logsTitle = document.createElement("h4");
    logsTitle.textContent = "Progress";
    root.appendChild(logsTitle);

    const logList = document.createElement("ul");
    for (const line of input.logs.slice(-8)) {
      const item = document.createElement("li");
      item.textContent = line;
      logList.appendChild(item);
    }
    root.appendChild(logList);
  }

  if (input.commits.length > 0) {
    const commitsTitle = document.createElement("h4");
    commitsTitle.textContent = "Commits";
    root.appendChild(commitsTitle);

    const commitList = document.createElement("ul");
    for (const commit of input.commits.slice(-5)) {
      const item = document.createElement("li");
      item.textContent = `${commit.commit_hash.slice(0, 7)} ${commit.message}`;
      commitList.appendChild(item);
    }
    root.appendChild(commitList);
  }

  if (input.status === "done") {
    const createPrButton = document.createElement("button");
    createPrButton.className = "autodev-button autodev-button-primary";
    createPrButton.textContent = "Create Draft PR";
    createPrButton.onclick = async () => {
      createPrButton.disabled = true;
      try {
        const result = await createDraftPr(input.assignmentId);
        input.onCreatePr(result.draft_pr.url);
      } finally {
        createPrButton.disabled = false;
      }
    };
    root.appendChild(createPrButton);
  }

  return root;
}
