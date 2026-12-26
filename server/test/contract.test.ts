/** Checks the running server against docs/API_CONTRACT.md. Endpoint numbers match that file. */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createAi } from '../src/ai/index.js';
import { Auth } from '../src/auth.js';
import { openDb, type Db } from '../src/db.js';
import { seededRng } from '../src/engine/simulator.js';
import type { BallMessage } from '../src/engine/types.js';
import { Hub } from '../src/hub.js';
import { getMatch, playBall, seedMatches } from '../src/matches.js';
import { MatchRunner } from '../src/runner.js';

let db: Db;
let server: Server;
let runner: MatchRunner;
let base: string;
const rng = seededRng(7);

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

const bowl = async (count: number, matchId = 'demo') => {
  for (let i = 0; i < count; i++) await playBall(db, matchId, { rng, minGapMs: 0 });
};

beforeAll(async () => {
  // Set TEST_DATABASE_URL to run the same tests on a real, empty Postgres.
  db = await openDb({ url: process.env.TEST_DATABASE_URL });
  await seedMatches(db);
  const auth = new Auth(db, 'test-secret');
  await auth.seedAdmin('Admin@Test.dev', 'admin-password');
  runner = new MatchRunner(db, 5, rng);
  server = createApp({ db, auth, runner, hub: new Hub(db), ai: createAi(db, { writer: 'w', fast: 'f' }) }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await runner.stop();
  server.close();
  await db.close();
});

describe('1. GET /api/health', () => {
  it('is exactly { status: "ok" }', async () => {
    expect(await call('GET', '/api/health')).toEqual({ status: 200, body: { status: 'ok' } });
  });
});

describe('2 and 3. signup and login', () => {
  const fan = { email: 'fan@test.dev', password: 'secret1', name: 'Fan' };

  it('returns a token and user from both', async () => {
    const signup = await call('POST', '/api/auth/signup', fan);
    expect(signup.status).toBe(201);
    expect(signup.body).toEqual({
      token: expect.any(String),
      user: { id: expect.any(String), email: fan.email, name: 'Fan', role: 'fan' },
    });
    const login = await call('POST', '/api/auth/login', { email: ' FAN@test.dev ', password: fan.password });
    expect(login.status).toBe(200);
    expect(login.body).toEqual({ token: expect.any(String), user: signup.body.user });
  });

  it('rejects a repeated email, wrong password, unknown email and bad input', async () => {
    expect((await call('POST', '/api/auth/signup', { ...fan, email: 'FAN@test.dev' })).status).toBe(409);
    expect((await call('POST', '/api/auth/login', { ...fan, password: 'wrong-one' })).status).toBe(401);
    expect((await call('POST', '/api/auth/login', { email: 'no@test.dev', password: 'secret1' })).status).toBe(401);
    expect((await call('POST', '/api/auth/signup', { email: 'nope', password: 'secret1', name: 'X' })).status).toBe(400);
    expect((await call('POST', '/api/auth/signup')).status).toBe(400);
  });

  it('does not let anyone sign up as an admin', async () => {
    const { body } = await call('POST', '/api/auth/signup', { ...fan, email: 'sneaky@test.dev', role: 'admin' });
    expect(body.user.role).toBe('fan');
    expect((await call('POST', '/api/matches/demo/simulate', {}, body.token)).status).toBe(403);
  });

  it('never stores the password itself', async () => {
    const [row] = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE email = $1', [fan.email]);
    expect(row!.password_hash).not.toContain(fan.password);
  });
});

describe('4. GET /api/matches', () => {
  it('includes the demo match', async () => {
    const { status, body } = await call('GET', '/api/matches');
    expect(status).toBe(200);
    expect(body.matches[0].id).toBe('demo');
  });
});

describe('5. GET /api/matches/:id/balls', () => {
  it('returns every ball after seq, in order, with no gaps', async () => {
    await bowl(620); // more than one page, and more than one full match
    const all = (await call('GET', '/api/matches/demo/balls?since=0')).body.balls as BallMessage[];
    expect(all.map((b) => b.seq)).toEqual(Array.from({ length: 620 }, (_, i) => i + 1));
    expect(all.every((b) => b.type === 'ball')).toBe(true);
    expect(new Set(all.map((b) => b.runId)).size).toBeGreaterThan(1);

    const later = (await call('GET', '/api/matches/demo/balls?since=615')).body.balls as BallMessage[];
    expect(later.map((b) => b.seq)).toEqual([616, 617, 618, 619, 620]);
    expect((await call('GET', '/api/matches/demo/balls?since=620')).body).toEqual({ balls: [] });
    expect((await call('GET', '/api/matches/demo/balls')).body.balls).toHaveLength(620);
  });

  it('rejects a bad since and an unknown match', async () => {
    expect((await call('GET', '/api/matches/demo/balls?since=abc')).status).toBe(400);
    expect((await call('GET', '/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await call('GET', '/api/matches/nope/balls')).status).toBe(404);
  });

  it('agrees with the scorecard', async () => {
    const { match, scorecard } = (await call('GET', '/api/matches/demo')).body;
    const balls = ((await call('GET', '/api/matches/demo/balls')).body.balls as BallMessage[]).filter((b) => b.runId === match.runId);
    for (const innings of scorecard.innings) {
      const mine = balls.filter((b) => b.innings === innings.innings);
      expect(mine.reduce((sum, b) => sum + b.runs.total, 0)).toBe(innings.runs);
      expect(mine.at(-1)!.score.overs).toBe(innings.overs);
    }
  });
});

describe('11. POST /api/matches/:id/simulate', () => {
  it('needs a valid token', async () => {
    expect((await call('POST', '/api/matches/exhibition/simulate')).status).toBe(401);
    expect((await call('POST', '/api/matches/exhibition/simulate', {}, 'not-a-token')).status).toBe(401);
  });

  it('lets an admin play a match to the end', async () => {
    const { token } = (await call('POST', '/api/auth/login', { email: 'admin@test.dev', password: 'admin-password' })).body;
    expect((await call('POST', '/api/matches/nope/simulate', {}, token)).status).toBe(404);

    const lastBall = new Promise<BallMessage>((resolve) => {
      runner.on('ball', (ball) => ball.matchId === 'exhibition' && ball.matchComplete && resolve(ball));
    });
    const started = await Promise.all([
      call('POST', '/api/matches/exhibition/simulate', {}, token),
      call('POST', '/api/matches/exhibition/simulate', {}, token),
    ]);
    expect(started.map((r) => r.body.status).sort()).toEqual(['already_running', 'started']);
    await lastBall;
    expect((await getMatch(db, 'exhibition'))!.status).toBe('completed');
  }, 30_000);
});

describe('saving balls', () => {
  it('never repeats a seq when two servers bowl at once', async () => {
    const before = (await getMatch(db, 'demo'))!.last_seq;
    await Promise.all(Array.from({ length: 20 }, () => bowl(1)));
    const { balls } = (await call('GET', `/api/matches/demo/balls?since=${before}`)).body;
    expect(balls.map((b: BallMessage) => b.seq)).toEqual(Array.from({ length: 20 }, (_, i) => before + 1 + i));
  });

  it('waits if another server has just bowled', async () => {
    await bowl(1);
    expect((await playBall(db, 'demo', { rng, minGapMs: 60_000 })).status).toBe('skipped');
  });

  it('carries on from the saved ball after a restart', async () => {
    const before = (await getMatch(db, 'demo'))!.last_seq;
    const restarted = new MatchRunner(db, 5, rng);
    const first = new Promise<BallMessage>((resolve) => restarted.once('ball', resolve));
    await restarted.resumeAll();
    expect((await first).seq).toBe(before + 1);
    await restarted.stop();
  });
});

describe('bad requests', () => {
  it('answers broken JSON and unknown endpoints with JSON errors', async () => {
    const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
    expect((await call('GET', '/api/nope')).status).toBe(404);
  });
});
