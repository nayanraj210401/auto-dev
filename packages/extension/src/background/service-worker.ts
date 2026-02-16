import type { WsMessage } from "@auto-dev/shared/types";

const BACKEND_HTTP = "http://127.0.0.1:8787";
const BACKEND_WS = "ws://127.0.0.1:8787/ws";
const KEEPALIVE_ALARM = "auto-dev-keepalive";

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;

function broadcast(message: unknown): void {
  void chrome.runtime.sendMessage(message).catch(() => undefined);
  void chrome.tabs.query({ url: ["https://github.com/*"] }, (tabs) => {
    for (const tab of tabs) {
      if (tab.id != null) {
        void chrome.tabs.sendMessage(tab.id, message).catch(() => undefined);
      }
    }
  });
}

function connectWs(): void {
  if (socket && socket.readyState <= WebSocket.OPEN) {
    return;
  }

  socket = new WebSocket(BACKEND_WS);

  socket.addEventListener("open", () => {
    broadcast({ type: "backend_ws_state", payload: { connected: true } });
  });

  socket.addEventListener("message", (event) => {
    try {
      const parsed = JSON.parse(String(event.data)) as WsMessage;
      broadcast({ type: "backend_ws_message", payload: parsed });
    } catch {
      broadcast({
        type: "backend_ws_message",
        payload: {
          type: "error",
          payload: {
            code: "WS_PARSE_FAILED",
            message: "Failed to parse backend websocket message"
          }
        }
      });
    }
  });

  socket.addEventListener("close", () => {
    broadcast({ type: "backend_ws_state", payload: { connected: false } });
    if (reconnectTimer != null) {
      clearTimeout(reconnectTimer);
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectWs();
    }, 2000) as unknown as number;
  });

  socket.addEventListener("error", () => {
    socket?.close();
  });
}

async function handleBackendRequest(payload: {
  method: string;
  path: string;
  body?: unknown;
}): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const response = await fetch(`${BACKEND_HTTP}${payload.path}`, {
    method: payload.method,
    headers: {
      "content-type": "application/json"
    },
    body: payload.body ? JSON.stringify(payload.body) : undefined
  });

  const isJson = response.headers.get("content-type")?.includes("application/json");
  const data = isJson ? await response.json() : await response.text();

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: typeof data === "object" && data && "error" in data ? String((data as any).error?.message ?? "Request failed") : String(data)
    };
  }

  return {
    ok: true,
    status: response.status,
    data
  };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
  connectWs();
});

chrome.runtime.onStartup.addListener(() => {
  connectWs();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    connectWs();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "backend_request") {
    void handleBackendRequest(message.payload)
      .then((result) => sendResponse(result))
      .catch((error) => {
        sendResponse({
          ok: false,
          status: 500,
          error: (error as Error).message
        });
      });
    return true;
  }

  if (message?.type === "ws_send") {
    connectWs();

    const wsPayload = message.payload as WsMessage;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(wsPayload));
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: "WebSocket not connected" });
    return;
  }

  if (message?.type === "ws_reconnect") {
    connectWs();
    sendResponse({ ok: true });
    return;
  }

  if (message?.type === "keepalive_ping") {
    connectWs();
    sendResponse({ ok: true, connected: socket?.readyState === WebSocket.OPEN });
    return;
  }
});

connectWs();
