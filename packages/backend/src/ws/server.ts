import type http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { WsMessage } from "@auto-dev/shared/types";
import { log, truncateForLog } from "../log.js";

export interface WsPeer {
  id: string;
  socket: WebSocket;
}

export type WsMessageHandler = (peer: WsPeer, message: WsMessage) => Promise<void>;

function makePeerId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class AutoDevWsServer {
  private readonly wss: WebSocketServer;
  private readonly peers = new Map<WebSocket, WsPeer>();
  private messageHandler: WsMessageHandler | null = null;

  constructor(server: http.Server) {
    this.wss = new WebSocketServer({ server, path: "/ws" });
    this.wss.on("connection", (socket) => {
      const peer: WsPeer = { id: makePeerId(), socket };
      this.peers.set(socket, peer);
      log("info", "WS peer connected", { peer_id: peer.id, peers: this.peers.size });

      socket.on("message", async (raw) => {
        if (!this.messageHandler) {
          return;
        }

        try {
          const parsed = JSON.parse(raw.toString("utf8")) as WsMessage;
          log("debug", "WS message received", { peer_id: peer.id, type: parsed.type });
          await this.messageHandler(peer, parsed);
        } catch {
          log("warn", "WS bad message payload", {
            peer_id: peer.id,
            payload: truncateForLog(raw.toString("utf8"), 300)
          });
          this.send(peer, {
            type: "error",
            payload: {
              code: "WS_BAD_MESSAGE",
              message: "Invalid websocket message payload"
            }
          });
        }
      });

      socket.on("close", () => {
        this.peers.delete(socket);
        log("info", "WS peer disconnected", { peer_id: peer.id, peers: this.peers.size });
      });
    });
  }

  setMessageHandler(handler: WsMessageHandler): void {
    this.messageHandler = handler;
  }

  send(peer: WsPeer, message: WsMessage): void {
    if (peer.socket.readyState !== peer.socket.OPEN) {
      log("debug", "WS send skipped; socket not open", { peer_id: peer.id, type: message.type });
      return;
    }

    log("debug", "WS send", { peer_id: peer.id, type: message.type });
    peer.socket.send(JSON.stringify(message));
  }

  broadcast(message: WsMessage): void {
    const payload = JSON.stringify(message);
    let delivered = 0;
    for (const peer of this.peers.values()) {
      if (peer.socket.readyState === peer.socket.OPEN) {
        peer.socket.send(payload);
        delivered += 1;
      }
    }
    log("debug", "WS broadcast", { type: message.type, peers: delivered });
  }

  close(): void {
    log("info", "WS server closing", { peers: this.peers.size });
    for (const peer of this.peers.values()) {
      peer.socket.close();
    }
    this.peers.clear();
    this.wss.close();
  }
}
