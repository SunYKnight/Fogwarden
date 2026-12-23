import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { rebuildPlayerMessage } from '@/sync/protocol';
import {
  parseViewFrame,
  RELAY_DM_PROTOCOL,
  RELAY_LINK_REVOKED,
  viewFrame,
  type RelayStatus,
  type RelayUploads,
} from '@/sync/relayApi';
import { requestUrl, secretMatches } from './http';
import type { LinkTable } from './links';

/** A note of `PLAYER_NOTE_MAX` characters, each escaped to six bytes, and its envelope fit (`lan.rs` has the same). */
const PLAYER_MESSAGE_LIMIT = 128 * 1024;
/** Sockets one link may have open, room for a player's devices and tabs; `lan.rs` has the same. */
const SOCKETS_PER_LINK = 8;
/** Full map messages carry base64 terrain heights and can reach several MB. */
const DM_MESSAGE_LIMIT = 64 * 1024 * 1024;
/** A player this far behind is dropped and reconnects for a fresh resend. */
const PLAYER_BACKLOG_LIMIT = 16 * 1024 * 1024;
/** Below nginx's default 60 s proxy timeout, so idle sockets stay open; `lan.rs` has the same. */
const HEARTBEAT_MS = 30_000;
const CLOSE_POLICY = 1008;
const CLOSE_UNSUPPORTED = 1003;
const CLOSE_AGAIN = 1013;

function reject(socket: Duplex, status: number, reason: string): void {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** The DM's and the players' WebSockets on `/ws` and the frames between them. */
export class RelaySockets {
  private readonly dms = new WebSocketServer({
    noServer: true,
    maxPayload: DM_MESSAGE_LIMIT,
    handleProtocols: () => RELAY_DM_PROTOCOL,
  });
  private readonly playerServer = new WebSocketServer({ noServer: true, maxPayload: PLAYER_MESSAGE_LIMIT });
  private readonly alive = new WeakSet<WebSocket>();
  private readonly players = new Map<WebSocket, { token: string; view: string }>();
  // Half-open connections (a player's phone going to sleep) never send a
  // close; unanswered pings find them.
  private readonly heartbeat = setInterval(() => this.ping(), HEARTBEAT_MS);

  constructor(
    private readonly dmKey: string,
    private readonly links: LinkTable,
    private readonly uploadsFrame: () => RelayUploads,
  ) {}

  get playerCount(): number {
    return this.players.size;
  }

  private all(): WebSocket[] {
    return [...this.dms.clients, ...this.playerServer.clients];
  }

  private ping(): void {
    for (const socket of this.all()) {
      if (this.alive.has(socket)) {
        this.alive.delete(socket);
        socket.ping();
      } else {
        socket.terminate();
      }
    }
  }

  private status(): RelayStatus {
    const views = new Map<string, number>();
    for (const { view } of this.players.values()) {
      views.set(view, (views.get(view) ?? 0) + 1);
    }
    // fromEntries defines own keys, so a view named __proto__ stays a key.
    return { relay: { players: this.players.size, views: Object.fromEntries(views) } };
  }

  tellDms(notice: RelayStatus | RelayUploads | string): void {
    const text = typeof notice === 'string' ? notice : JSON.stringify(notice);
    for (const dm of this.dms.clients) {
      dm.send(text);
    }
  }

  /** Closes the sockets whose link was withdrawn or moved to another view. */
  linksChanged(): void {
    for (const [socket, { token, view }] of this.players) {
      const current = this.links.viewOf(token);
      if (current !== view) {
        // Dropped here already, so no frame of the old view reaches it while
        // the close handshake runs.
        this.players.delete(socket);
        if (current === undefined) {
          socket.close(RELAY_LINK_REVOKED, 'link revoked');
        } else {
          socket.close(CLOSE_AGAIN, 'view changed, reconnect');
        }
      }
    }
    this.tellDms(this.status());
  }

  private watch(socket: WebSocket): void {
    this.alive.add(socket);
    socket.on('pong', () => this.alive.add(socket));
    // Without a listener, a protocol error (oversized frame, bad UTF-8)
    // throws and ends the process; ws closes the socket itself.
    socket.on('error', (error) => console.error('WebSocket error:', error.message));
  }

  private acceptDm(socket: WebSocket): void {
    this.watch(socket);
    socket.send(JSON.stringify(this.status()));
    socket.send(JSON.stringify(this.uploadsFrame()));
    socket.on('message', (data: RawData, isBinary: boolean) => {
      // Only the view list is decoded; the message, up to several MB, goes
      // out as the very bytes received.
      const frame = data as Buffer;
      const end = frame.indexOf('\n');
      const parsed = parseViewFrame(frame.subarray(0, end + 1).toString());
      if (isBinary) {
        socket.close(CLOSE_UNSUPPORTED, 'text messages only');
      } else if (parsed === null) {
        socket.close(CLOSE_POLICY, 'frames must start with a view list');
      } else {
        this.forward(new Set(parsed.views), frame.subarray(end + 1));
      }
    });
  }

  private forward(audience: Set<string>, message: Buffer): void {
    for (const [player, { view }] of this.players) {
      if (audience.has(view) && player.bufferedAmount > PLAYER_BACKLOG_LIMIT) {
        player.close(CLOSE_AGAIN, 'fell behind, reconnect');
      } else if (audience.has(view)) {
        player.send(message, { binary: false });
      }
    }
  }

  private acceptPlayer(socket: WebSocket, token: string, view: string): void {
    this.players.set(socket, { token, view });
    this.watch(socket);
    this.tellDms(this.status());
    socket.on('close', () => {
      this.players.delete(socket);
      this.tellDms(this.status());
    });
    socket.on('message', (data: RawData, isBinary: boolean) => {
      // A withdrawn or moved socket leaves `players` at once but still
      // receives messages until its close handshake ends.
      if (this.players.has(socket)) {
        const message = isBinary ? null : rebuildPlayerMessage(data.toString(), view);
        if (message === null) {
          socket.close(CLOSE_POLICY, 'not a valid player message');
        } else if (this.links.allow('message', token)) {
          this.tellDms(viewFrame([view], message));
        }
      }
    });
  }

  private socketsOf(token: string): number {
    return [...this.players.values()].filter((player) => player.token === token).length;
  }

  /** Handles the HTTP server's `upgrade` event. */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    // Node leaves the socket to this handler: an 'error' nobody listens to,
    // such as a client reset during a refusal, would end the process.
    socket.on('error', () => socket.destroy());
    // Thrown here, an invalid URL would end the process: anyone may send one.
    const url = requestUrl(request);
    const protocols = (request.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
    const asDm = protocols[0] === RELAY_DM_PROTOCOL;
    const token = url?.searchParams.get('token') ?? '';
    const view = this.links.viewOf(token);
    if (url === null) {
      reject(socket, 400, 'Bad Request');
    } else if (url.pathname !== '/ws') {
      reject(socket, 404, 'Not Found');
    } else if (asDm && secretMatches(this.dmKey, protocols[1] ?? '')) {
      this.dms.handleUpgrade(request, socket, head, (ws) => this.acceptDm(ws));
    } else if (asDm || view === undefined) {
      reject(socket, 401, 'Unauthorized');
    } else if (this.socketsOf(token) >= SOCKETS_PER_LINK) {
      reject(socket, 429, 'Too Many Requests');
    } else {
      this.playerServer.handleUpgrade(request, socket, head, (ws) => this.acceptPlayer(ws, token, view));
    }
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const socket of this.all()) {
      socket.terminate();
    }
  }
}
