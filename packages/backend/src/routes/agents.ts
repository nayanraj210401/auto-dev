import { parseIntegerParam, sendError, sendJson, type RouteContext } from "./_http.js";

export async function listAgentsRoute(context: RouteContext): Promise<void> {
  const rows = context.db
    .prepare("SELECT * FROM agents ORDER BY created_at DESC")
    .all() as Array<Record<string, unknown>>;

  const byCli = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const cli = String(row.cli_command ?? "");
    if (cli !== "claude" && cli !== "agent") {
      continue;
    }

    const existing = byCli.get(cli);
    if (!existing || String(row.agent_id) === (cli === "claude" ? "claude" : "cursor")) {
      byCli.set(cli, {
        ...row,
        agent_id: cli === "claude" ? "claude" : "cursor",
        display_name: cli === "claude" ? "Claude" : "Cursor"
      });
    }
  }

  const agents = Array.from(byCli.values()).sort((a, b) => {
    return String(a.display_name).localeCompare(String(b.display_name));
  });
  sendJson(context.res, 200, agents);
}

export async function getAgentLogsRoute(context: RouteContext): Promise<void> {
  const agentId = context.params.id;
  if (!agentId) {
    sendError(context.res, 400, "Agent id is required", "INVALID_AGENT_ID");
    return;
  }

  const reqUrl = new URL(context.req.url ?? "", "http://localhost");
  const limitParam = parseIntegerParam(reqUrl.searchParams.get("limit") ?? undefined);
  const assignmentIdParam = parseIntegerParam(reqUrl.searchParams.get("assignment_id") ?? undefined);
  const limit = Math.min(Math.max(limitParam ?? 100, 1), 500);

  const rows =
    assignmentIdParam == null
      ? (context.db
          .prepare("SELECT * FROM agent_logs WHERE agent_id = ? ORDER BY id DESC LIMIT ?")
          .all(agentId, limit) as Array<Record<string, unknown>>)
      : (context.db
          .prepare("SELECT * FROM agent_logs WHERE agent_id = ? AND assignment_id = ? ORDER BY id DESC LIMIT ?")
          .all(agentId, assignmentIdParam, limit) as Array<Record<string, unknown>>);

  sendJson(context.res, 200, {
    agent_id: agentId,
    assignment_id: assignmentIdParam,
    logs: rows.reverse()
  });
}
