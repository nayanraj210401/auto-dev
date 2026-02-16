import http from "node:http";
import { config } from "./config.js";
import { closeDb, getDb } from "./db/connection.js";
import { initLifecycle } from "./agents/lifecycle.js";
import { seedDefaultAgents } from "./agents/registry.js";
import { listAgentsRoute, getAgentLogsRoute } from "./routes/agents.js";
import { createAssignmentRoute, createDraftPrRoute, stopAssignmentRoute } from "./routes/assignments.js";
import { getConfigRoute, putConfigRoute } from "./routes/config.js";
import { sendError, sendJson, type RouteContext } from "./routes/_http.js";
import { getIssueRoute, listIssuesRoute, patchIssueRoute, upsertIssueRoute } from "./routes/issues.js";
import { approvePlanRoute, editPlanRoute, getPlanRoute } from "./routes/plans.js";
import { createWsMessageHandler } from "./ws/handlers.js";
import { AutoDevWsServer } from "./ws/server.js";
import { log } from "./log.js";

type RouteHandler = (context: RouteContext) => Promise<void>;

interface RouteDef {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: RegExp;
  handler: RouteHandler;
}

const db = getDb();
seedDefaultAgents(db);

const routes: RouteDef[] = [
  { method: "GET", path: /^\/api\/health$/, handler: async ({ res }) => sendJson(res, 200, { ok: true }) },
  { method: "GET", path: /^\/api\/config$/, handler: getConfigRoute },
  { method: "PUT", path: /^\/api\/config$/, handler: putConfigRoute },
  { method: "GET", path: /^\/api\/issues$/, handler: listIssuesRoute },
  { method: "GET", path: /^\/api\/issues\/([^/]+)\/(\d+)$/, handler: getIssueRoute },
  { method: "POST", path: /^\/api\/issues$/, handler: upsertIssueRoute },
  { method: "PATCH", path: /^\/api\/issues\/([^/]+)\/(\d+)$/, handler: patchIssueRoute },
  { method: "GET", path: /^\/api\/agents$/, handler: listAgentsRoute },
  { method: "GET", path: /^\/api\/agents\/([^/]+)\/logs$/, handler: getAgentLogsRoute },
  { method: "POST", path: /^\/api\/assignments$/, handler: createAssignmentRoute },
  { method: "DELETE", path: /^\/api\/assignments\/(\d+)$/, handler: stopAssignmentRoute },
  { method: "POST", path: /^\/api\/assignments\/(\d+)\/create-pr$/, handler: createDraftPrRoute },
  { method: "GET", path: /^\/api\/plans\/(\d+)$/, handler: getPlanRoute },
  { method: "POST", path: /^\/api\/plans\/(\d+)\/edit$/, handler: editPlanRoute },
  { method: "POST", path: /^\/api\/plans\/(\d+)\/approve$/, handler: approvePlanRoute }
];

function setCorsHeaders(res: http.ServerResponse): void {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
}

function buildParams(pathRegex: RegExp, pathname: string): Record<string, string> {
  const match = pathname.match(pathRegex);
  if (!match) {
    return {};
  }

  if (pathRegex.source.includes("\\/api\\/issues\\/([^/]+)\\/(\\d+)")) {
    return { repo: match[1], id: match[2] };
  }

  if (pathRegex.source.includes("\\/api\\/agents\\/([^/]+)\\/logs")) {
    return { id: match[1] };
  }

  if (pathRegex.source.includes("\\/api\\/assignments\\/(\\d+)")) {
    return { id: match[1] };
  }

  if (pathRegex.source.includes("\\/api\\/plans\\/(\\d+)")) {
    return { assignment_id: match[1] };
  }

  return {};
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);
  const startedAt = Date.now();

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (!req.method || !req.url) {
    sendError(res, 400, "Invalid request", "INVALID_REQUEST");
    return;
  }

  const reqUrl = new URL(req.url, `http://${config.host}:${config.port}`);
  log("debug", "HTTP request", { method: req.method, path: reqUrl.pathname });

  const route = routes.find((candidate) => {
    return candidate.method === req.method && candidate.path.test(reqUrl.pathname);
  });

  if (!route) {
    log("warn", "HTTP route not found", { method: req.method, path: reqUrl.pathname });
    sendError(res, 404, "Not found", "ROUTE_NOT_FOUND");
    return;
  }

  const params = buildParams(route.path, reqUrl.pathname);

  try {
    await route.handler({
      req,
      res,
      db,
      params
    });
    log("debug", "HTTP route handled", {
      method: req.method,
      path: reqUrl.pathname,
      duration_ms: Date.now() - startedAt
    });
  } catch (error) {
    log("error", "HTTP route failed", {
      method: req.method,
      path: reqUrl.pathname,
      duration_ms: Date.now() - startedAt,
      message: (error as Error).message
    });
    sendError(res, 500, (error as Error).message, "UNHANDLED_ROUTE_ERROR");
  }
});

const wsServer = new AutoDevWsServer(server);
initLifecycle({ db, ws: wsServer });
wsServer.setMessageHandler(createWsMessageHandler(db, wsServer));

server.listen(config.port, config.host, () => {
  log("info", "Backend listening", { url: `http://${config.host}:${config.port}`, log_level: config.logLevel });
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    log("info", "Shutdown signal received", { signal });
    server.close(() => {
      wsServer.close();
      closeDb();
      log("info", "Backend shutdown complete");
      process.exit(0);
    });
  });
}
