export interface DetectedIssue {
  repo: string;
  id: number;
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
}

function text(selector: string): string {
  return document.querySelector<HTMLElement>(selector)?.innerText?.trim() ?? "";
}

export function detectIssueFromPage(): DetectedIssue | null {
  const match = window.location.pathname.match(/^\/([^/]+)\/([^/]+)\/issues\/(\d+)$/);
  if (!match) {
    return null;
  }

  const owner = match[1];
  const repoName = match[2];
  const id = Number.parseInt(match[3], 10);

  if (Number.isNaN(id)) {
    return null;
  }

  const title = text('[data-testid="issue-title"]') || text("h1");
  const body = text('[data-testid="issue-body-viewer"] .markdown-body') || text(".markdown-body");

  const labels = Array.from(document.querySelectorAll('[data-testid="issue-labels"] a'))
    .map((node) => node.textContent?.trim() ?? "")
    .filter((value) => value.length > 0);

  const assignees = Array.from(document.querySelectorAll('[data-testid="sidebar-assignees-section"] a[href]'))
    .map((node) => node.textContent?.trim() ?? "")
    .filter((value) => value.length > 0);

  return {
    repo: `${owner}/${repoName}`,
    id,
    title,
    body,
    labels,
    assignees
  };
}
