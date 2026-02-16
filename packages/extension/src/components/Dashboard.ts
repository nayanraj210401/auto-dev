import { getIssue, listIssues } from "../lib/api.js";

export async function renderDashboard(): Promise<HTMLElement> {
  const root = document.createElement("section");
  root.className = "autodev-card";

  const title = document.createElement("h2");
  title.textContent = "Tracked Issues";
  root.appendChild(title);

  const issues = await listIssues().catch(() => []);
  if (issues.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "No issues tracked yet.";
    root.appendChild(empty);
    return root;
  }

  const list = document.createElement("ul");
  for (const issue of issues.slice(0, 20)) {
    const item = document.createElement("li");
    const details = await getIssue(issue.repo, issue.id).catch(() => null);
    const assignmentStatus = details?.assignment ? String(details.assignment.status) : "idle";
    item.textContent = `${issue.repo}#${issue.id} [${assignmentStatus}] ${issue.title}`;
    list.appendChild(item);
  }

  root.appendChild(list);
  return root;
}
