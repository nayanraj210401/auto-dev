export function renderStatusBadge(status: string): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "autodev-status-badge";
  badge.dataset.status = status;
  badge.textContent = status.replaceAll("_", " ");
  return badge;
}
