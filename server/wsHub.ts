import type { Server as HttpServer, IncomingMessage } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { matchService } from './matchService.ts';
import { pubSubHub } from './pubsub.ts';
import type { WsServerMessage } from '../shared/types.ts';

interface ClientEntry {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  replaying: boolean;
  highestSentSeq: number;
  pendingLiveQueue: WsServerMessage[];
}

export class MatchWebSocketHub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<ClientEntry>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private unsubscribePubSub: (() => void) | null = null;

  constructor(httpServer: HttpServer) {
    this.wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (request: IncomingMessage, socket, head) => {
      try {
        const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
        if (url.pathname !== '/ws') {
          return;
        }

        const matchId = (url.searchParams.get('matchId') || 'demo').trim();
        const match = matchService.getMatchRow(matchId);
        if (!match) {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
          return;
        }

        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.handleConnection(ws, url, matchId);
        });
      } catch {
        socket.destroy();
      }
    });

    // Subscribe to PubSubHub (Redis pub/sub when REDIS_URL is set, in-memory otherwise)
    this.unsubscribePubSub = pubSubHub.subscribe((matchId, payload) => {
      this.fanOut(matchId, payload);
    });

    // Keep-alive ping every 25s to detect dropped mobile connections
    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.isAlive) {
            client.ws.terminate();
            clients.delete(client);
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25_000);
  }

  private handleConnection(ws: WebSocket, url: URL, matchId: string): void {
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam.trim() !== '';
    const parsedSince = hasSince ? Number.parseInt(sinceParam!, 10) : NaN;
    const sinceSeq = Number.isFinite(parsedSince) && parsedSince >= 0 ? parsedSince : null;

    const entry: ClientEntry = {
      ws,
      matchId,
      isAlive: true,
      replaying: sinceSeq !== null,
      highestSentSeq: sinceSeq ?? matchService.getLastSeq(matchId),
      pendingLiveQueue: [],
    };

    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set<ClientEntry>();
      this.rooms.set(matchId, room);
    }
    room.add(entry);

    ws.on('pong', () => {
      entry.isAlive = true;
    });

    ws.on('close', () => {
      room?.delete(entry);
      if (room && room.size === 0) {
        this.rooms.delete(matchId);
      }
    });

    ws.on('error', () => {
      room?.delete(entry);
    });

    // M3 Reconnect Replay: send every missed ball after `since` in strict ascending seq order BEFORE live balls
    if (sinceSeq !== null) {
      const missedBalls = matchService.getBallsSince(matchId, sinceSeq);
      for (const ball of missedBalls) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (ball.seq > entry.highestSentSeq) {
          ws.send(JSON.stringify(ball));
          entry.highestSentSeq = ball.seq;
        }
      }

      // Flush any live messages that arrived during the replay window, deduplicating by seq
      const queued = entry.pendingLiveQueue.splice(0, entry.pendingLiveQueue.length);
      for (const msg of queued) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (msg.type === 'ball') {
          if (msg.seq <= entry.highestSentSeq) continue;
          entry.highestSentSeq = msg.seq;
        }
        ws.send(JSON.stringify(msg));
      }

      entry.replaying = false;

      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'replay_complete',
            matchId,
            replayedCount: missedBalls.length,
            lastSeq: entry.highestSentSeq,
          })
        );
      }
    }
  }

  private fanOut(matchId: string, payload: WsServerMessage): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    const serialized = JSON.stringify(payload);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        client.pendingLiveQueue.push(payload);
        continue;
      }

      if (payload.type === 'ball') {
        if (payload.seq <= client.highestSentSeq) continue;
        client.highestSentSeq = payload.seq;
      }

      try {
        client.ws.send(serialized);
      } catch {
        room.delete(client);
      }
    }
  }

  public getConnectedCount(matchId?: string): number {
    if (matchId) {
      return this.rooms.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.size;
    }
    return total;
  }

  public close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.unsubscribePubSub) {
      this.unsubscribePubSub();
      this.unsubscribePubSub = null;
    }
    this.wss.close();
  }
}
