/** Contract endpoint 6: the WebSocket. These mirror what the judges say they test. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createAi } from '../src/ai/index.js';
import { Auth } from '../src/auth.js';
import { openDb, type Db } from '../src/db.js';
import { seededRng } from '../src/engine/simulator.js';
import type { BallMessage } from '../src/engine/types.js';
import { ballsAfter, getMatch, playBall, seedMatches } from '../src/matches.js';
import { MatchRunner } from '../src/runner.js';
import { startServer } from '../src/server.js';

const rng = seededRng(11);
let db: Db;
let runner: MatchRunner;
let server: Awaited<ReturnType<typeof startServer>>;

interface Fan {
  socket: WebSocket;
  seqs: number[];
  delays: number[];
}

async function connect(since?: number, matchId = 'demo'): Promise<Fan> {
  const query = since === undefined ? '' : `&since=${since}`;
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws?matchId=${matchId}${query}`);
  const fan: Fan = { socket, seqs: [], delays: [] };
  socket.on('message', (data) => {
    const ball = JSON.parse(String(data)) as BallMessage;
    if (ball.type !== 'ball') return;
    fan.seqs.push(ball.seq);
    fan.delays.push(Date.now() - Date.parse(ball.createdAt));
  });
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  return fan;
}

const lastSeq = async () => (await getMatch(db, 'demo'))!.last_seq;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const reaches = (fan: Fan, seq: number) =>
  vi.waitFor(() => expect(fan.seqs.at(-1) ?? 0).toBeGreaterThanOrEqual(seq), { timeout: 10_000, interval: 5 });
/** Consecutive from the first ball expected, with none missing, repeated or out of order. */
const expectUnbroken = (fan: Fan, first: number) => expect(fan.seqs).toEqual(range(first, first + fan.seqs.length - 1));

beforeAll(async () => {
  db = await openDb({ url: process.env.TEST_DATABASE_URL });
  await seedMatches(db);
  // Enough history that replay needs several pages and must read the database.
  for (let i = 0; i < 700; i++) await playBall(db, 'demo', { rng, minGapMs: 0 });
  runner = new MatchRunner(db, 20, rng);
  server = await startServer({ db, auth: new Auth(db, 'test'), runner, ai: createAi(db, { writer: 'w', fast: 'f' }), port: 0 });
  await runner.start('demo');
}, 60_000);

afterAll(async () => {
  await server.stop();
  await db.close();
});

describe('6. WebSocket /ws', () => {
  it('sends every ball to 50 fans, in order, within a second', async () => {
    const since = await lastSeq();
    const fans = await Promise.all(Array.from({ length: 50 }, () => connect(since)));
    await Promise.all(fans.map((fan) => reaches(fan, since + 60)));
    for (const fan of fans) {
      expectUnbroken(fan, since + 1);
      expect(Math.max(...fan.delays)).toBeLessThan(1000);
      fan.socket.close();
    }
  });

  it('gives a reconnecting fan every missed ball, then live ones', async () => {
    const before = await connect(await lastSeq());
    await vi.waitFor(() => expect(before.seqs.length).toBeGreaterThan(3));
    before.socket.terminate(); // signal lost, no goodbye
    const seen = before.seqs.at(-1)!;
    await vi.waitFor(async () => expect(await lastSeq()).toBeGreaterThan(seen + 20), { timeout: 5000 });

    const after = await connect(seen);
    await reaches(after, (await lastSeq()) + 10);
    expectUnbroken(after, seen + 1);
    after.socket.close();
  });

  it('replays the whole history from since=0 while balls keep arriving', async () => {
    const fan = await connect(0);
    await reaches(fan, (await lastSeq()) + 10);
    expectUnbroken(fan, 1);
    fan.socket.close();
  });

  it('has no gap whenever a fan joins', async () => {
    const newest = await lastSeq();
    const joining = Array.from({ length: 100 }, async (_, i) => {
      await new Promise((resolve) => setTimeout(resolve, i * 7));
      const since = newest - (i % 40) * 18; // from fully caught up to 702 balls behind
      return { fan: await connect(Math.max(0, since)), since: Math.max(0, since) };
    });
    const joined = await Promise.all(joining);
    const target = (await lastSeq()) + 10;
    for (const { fan, since } of joined) {
      await reaches(fan, target);
      expectUnbroken(fan, since + 1);
      fan.socket.close();
    }
  });

  it('starts from now without since, and corrects a since from the future', async () => {
    const now = await lastSeq();
    const [plain, future] = await Promise.all([connect(), connect(999_999)]);
    await Promise.all([reaches(plain, now + 10), reaches(future, now + 10)]);
    for (const fan of [plain, future]) {
      expect(fan.seqs[0]).toBeGreaterThan(now);
      expectUnbroken(fan, fan.seqs[0]!);
      fan.socket.close();
    }
  });

  it('does not query the database for each fan when a crowd joins', async () => {
    const query = vi.spyOn(db, 'query');
    const fans = await Promise.all(Array.from({ length: 50 }, () => connect()));
    const lookups = query.mock.calls.filter(([sql]) => sql.startsWith('SELECT last_seq')).length;
    query.mockRestore();
    expect(lookups).toBeLessThan(3);
    for (const fan of fans) fan.socket.close();
  });

  it('refuses an unknown match, a bad since and a wrong path', async () => {
    await expect(connect(0, 'nope')).rejects.toThrow('404');
    await expect(connect(-1)).rejects.toThrow('400');
    const wrong = new WebSocket(`ws://127.0.0.1:${server.port}/other`);
    await expect(new Promise((resolve, reject) => wrong.once('open', resolve).once('error', reject))).rejects.toThrow('404');
  });

  it('passes on balls bowled by another server', async () => {
    await runner.stop();
    const since = await lastSeq();
    const fan = await connect(since);
    for (let i = 0; i < 3; i++) await playBall(db, 'demo', { rng, minGapMs: 0 });
    expect(fan.seqs).toEqual([]);
    await server.hub.catchUp('demo');
    await reaches(fan, since + 3);
    expectUnbroken(fan, since + 1);

    // The same balls arriving again must not be sent twice.
    for (const ball of await ballsAfter(db, 'demo', since, since + 3, 10)) server.hub.publish(ball);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fan.seqs).toHaveLength(3);
    fan.socket.close();
  });

  it('forgets fans who leave', async () => {
    await vi.waitFor(() => expect(server.hub.connections).toBe(0));
  });
});
