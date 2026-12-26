/**
 * The WebSocket hub: sends every ball to every connected fan.
 *
 * Each fan has a cursor, the last seq sent to them. There are two states:
 *   catching up: a loop sends missed balls until the cursor reaches the newest ball
 *   live:        new balls are sent the moment they are published
 *
 * The switch from catching up to live happens with no `await` between checking the
 * cursor and setting `live`, so no ball can slip in between. That is the whole trick
 * that makes reconnecting gap-free, in order and without repeats.
 */
import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { Commentary } from './ai/commentary.js';
import type { Db } from './db.js';
import type { BallMessage } from './engine/types.js';
import { ballsAfter, newestSeq } from './matches.js';

/** About 20 minutes of balls. Most reconnects are served from here, not the database. */
const RECENT_BALLS = 600;
const PAGE_SIZE = 200;
/** Longer than the gap between balls, so it always holds while the match is running here. */
const FRESH_MS = 3000;
const HEARTBEAT_MS = 25_000;
/** A live fan with this much unsent data is too slow. We drop them, and they reconnect and catch up. */
const MAX_UNSENT_BYTES = 1_000_000;

interface Saved {
  seq: number;
  text: string;
}

interface Client {
  socket: WebSocket;
  cursor: number;
  live: boolean;
  /** Set to false by each ping, and back to true by the reply. */
  responding: boolean;
}

interface Room {
  matchId: string;
  clients: Set<Client>;
  lastSeq: number;
  /** When this server last sent a ball here. */
  publishedAt: number;
  /** The newest balls, with no gaps, already turned into JSON text. */
  recent: Saved[];
}

export class Hub {
  private readonly rooms = new Map<string, Room>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  private readonly heartbeat = setInterval(() => this.checkConnections(), HEARTBEAT_MS);

  constructor(private readonly db: Db) {
    this.heartbeat.unref();
  }

  get connections(): number {
    return this.wss.clients.size;
  }

  /** Handles GET /ws?matchId=<id>&since=<seq>. */
  async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const ignore = () => {};
    socket.on('error', ignore);
    const reject = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws') return void reject('404 Not Found');
      const since = url.searchParams.get('since');
      if (since !== null && !/^\d{1,9}$/.test(since)) return void reject('400 Bad Request');

      const matchId = url.searchParams.get('matchId') ?? '';
      const newest = await this.newest(matchId);
      if (newest === null) return void reject('404 Not Found');
      const room = this.room(matchId);
      if (newest > room.lastSeq) {
        if (room.clients.size === 0) Object.assign(room, { recent: [], lastSeq: newest });
        else await this.catchUp(matchId);
      }
      if (socket.destroyed) return;

      // Without `since`, start from now. A `since` far in the future is brought back to the newest ball.
      // One slightly ahead is kept: another server may have sent that fan a ball we are about to fetch.
      const wanted = since === null ? room.lastSeq : Number(since);
      const cursor = wanted > room.lastSeq + 20 ? room.lastSeq : wanted;
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        socket.off('error', ignore);
        this.join(room, ws, cursor);
      });
    } catch (error) {
      console.error('WebSocket connection failed:', error);
      reject('500 Internal Server Error');
    }
  }

  /** Sends a saved ball to everyone watching. Safe to call twice with the same ball. */
  publish(ball: BallMessage): void {
    const room = this.room(ball.matchId);
    if (ball.seq <= room.lastSeq) return;
    if (ball.seq !== room.lastSeq + 1) room.recent = [];

    const text = JSON.stringify(ball); // once, however many fans there are
    room.recent.push({ seq: ball.seq, text });
    if (room.recent.length > RECENT_BALLS) room.recent.shift();
    room.lastSeq = ball.seq;
    room.publishedAt = Date.now();

    for (const client of room.clients) {
      if (!client.live) continue; // the catch-up loop will reach this ball
      if (client.cursor !== ball.seq - 1) {
        void this.replay(room, client);
      } else if (client.socket.bufferedAmount > MAX_UNSENT_BYTES) {
        client.socket.terminate();
      } else {
        client.socket.send(text);
        client.cursor = ball.seq;
      }
    }
  }

  /** Sends anything other than a ball, such as chat. These have no seq and are not replayed. */
  broadcast(matchId: string, message: { type: string; [field: string]: unknown }): void {
    const text = JSON.stringify(message);
    for (const { socket } of this.room(matchId).clients) {
      if (socket.bufferedAmount <= MAX_UNSENT_BYTES) socket.send(text);
    }
  }

  /** Swaps in a better line for a ball already sent, for fans watching now and for replays. */
  updateCommentary(matchId: string, seq: number, change: Commentary): void {
    const saved = this.rooms.get(matchId)?.recent.find((ball) => ball.seq === seq);
    if (saved) saved.text = JSON.stringify({ ...JSON.parse(saved.text), ...change });
    this.broadcast(matchId, { type: 'commentary', matchId, ballSeq: seq, ...change });
  }

  viewers(matchId: string): number {
    return this.rooms.get(matchId)?.clients.size ?? 0;
  }

  /** Publishes balls that another server saved, for example while a deploy swaps servers. */
  async catchUp(matchId: string): Promise<void> {
    const room = this.rooms.get(matchId);
    if (!room || room.clients.size === 0) return;
    for (;;) {
      const balls = await ballsAfter(this.db, matchId, room.lastSeq, 2 ** 31 - 1, PAGE_SIZE);
      for (const ball of balls) this.publish(ball);
      if (balls.length < PAGE_SIZE) return;
    }
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const socket of this.wss.clients) socket.close(1001, 'Server restarting');
    this.wss.close();
  }

  /**
   * The newest seq of a match, or null if there is no such match. When this server has just
   * sent a ball it already knows, so a crowd joining at once does not become a crowd of
   * queries. If another server is bowling, the next ball shows the gap and fills it.
   */
  private async newest(matchId: string): Promise<number | null> {
    const room = this.rooms.get(matchId);
    if (room && Date.now() - room.publishedAt < FRESH_MS) return room.lastSeq;
    return newestSeq(this.db, matchId);
  }

  private room(matchId: string): Room {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = { matchId, clients: new Set(), lastSeq: 0, publishedAt: 0, recent: [] };
      this.rooms.set(matchId, room);
    }
    return room;
  }

  private join(room: Room, socket: WebSocket, cursor: number): void {
    const client: Client = { socket, cursor, live: false, responding: true };
    room.clients.add(client);
    socket.on('pong', () => (client.responding = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => room.clients.delete(client));
    void this.replay(room, client);
  }

  private async replay(room: Room, client: Client): Promise<void> {
    client.live = false;
    try {
      while (client.socket.readyState === WebSocket.OPEN) {
        if (client.cursor >= room.lastSeq) {
          client.live = true;
          return;
        }
        const page = await this.missedBalls(room, client.cursor);
        if (page.length === 0) throw new Error(`No balls found after ${client.cursor} in ${room.matchId}`);
        await this.sendPage(client, page);
      }
    } catch (error) {
      console.error('Replay failed:', error);
      client.socket.close(1011, 'Please reconnect');
    }
  }

  private async missedBalls(room: Room, cursor: number): Promise<Saved[]> {
    const oldest = room.recent[0]?.seq;
    if (oldest !== undefined && oldest <= cursor + 1) {
      const start = cursor + 1 - oldest;
      return room.recent.slice(start, start + PAGE_SIZE);
    }
    const balls = await ballsAfter(this.db, room.matchId, cursor, room.lastSeq, PAGE_SIZE);
    return balls.map((ball) => ({ seq: ball.seq, text: JSON.stringify(ball) }));
  }

  /** Waits for each page to leave the server, so a slow phone cannot fill our memory. */
  private async sendPage(client: Client, page: Saved[]): Promise<void> {
    const { socket } = client;
    const sent = new Promise<void>((resolve) => {
      page.forEach((ball, i) => {
        socket.send(ball.text, i === page.length - 1 ? () => resolve() : undefined);
      });
    });
    client.cursor = page.at(-1)!.seq;
    const waiting = new AbortController();
    await Promise.race([sent, once(socket, 'close', { signal: waiting.signal })]);
    waiting.abort(); // remove the listener, or long replays would pile them up
  }

  /** Phones that lose signal never say goodbye, so ping everyone and drop those who stay silent. */
  private checkConnections(): void {
    for (const room of this.rooms.values()) {
      for (const client of room.clients) {
        if (!client.responding) {
          client.socket.terminate();
          continue;
        }
        client.responding = false;
        client.socket.ping();
      }
    }
  }
}
