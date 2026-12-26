/** Contract endpoints 7, 8 and 9: predictions, leaderboard and chat. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createAi } from '../src/ai/index.js';
import { Auth } from '../src/auth.js';
import { RateLimiter } from '../src/chat.js';
import { openDb, type Db } from '../src/db.js';
import { pointsFor, type Bucket } from '../src/engine/buckets.js';
import { seededRng } from '../src/engine/simulator.js';
import type { BallMessage } from '../src/engine/types.js';
import { playBall, seedMatches } from '../src/matches.js';
import { isAbusive } from '../src/moderation.js';
import { MatchRunner } from '../src/runner.js';
import { startServer } from '../src/server.js';

const rng = seededRng(23);
let db: Db;
let runner: MatchRunner;
let server: Awaited<ReturnType<typeof startServer>>;
let fanCount = 0;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function newFan(): Promise<{ token: string; user: { id: string; name: string } }> {
  fanCount += 1;
  const email = `fan${fanCount}@fans.dev`;
  return (await call('POST', '/api/auth/signup', { email, password: 'secret1', name: `Fan ${fanCount}` })).body;
}

/** Bowls one ball and tells the server about it, as the match timer would. */
async function bowl(): Promise<BallMessage> {
  const step = await playBall(db, 'demo', { rng, minGapMs: 0 });
  if (step.status !== 'bowled') throw new Error(step.status);
  runner.emit('ball', step.ball);
  return step.ball;
}
async function bowlUntil(done: (ball: BallMessage) => boolean): Promise<BallMessage> {
  for (;;) {
    const ball = await bowl();
    if (done(ball)) return ball;
  }
}
/** Ends at the first ball of an over with at least one more full over to come. */
const midInnings = () => bowlUntil((b) => b.ball === 1 && b.legal && b.over >= 2 && b.over <= 6 && !b.inningsComplete);

const predict = (token: string | undefined, innings: number, over: number, bucket: string) =>
  call('POST', '/api/matches/demo/predictions', { innings, over, bucket }, token);

beforeAll(async () => {
  db = await openDb({ url: process.env.TEST_DATABASE_URL });
  await seedMatches(db);
  runner = new MatchRunner(db, 1000, rng);
  server = await startServer({ db, auth: new Auth(db, 'test'), runner, ai: createAi(db, { writer: 'w', fast: 'f' }), port: 0 });
  await bowl();
});

afterAll(async () => {
  await server.stop();
  await db.close();
});

describe('7. POST /api/matches/:id/predictions', () => {
  it('needs a login, a real match and a valid guess', async () => {
    const { token } = await newFan();
    expect((await predict(undefined, 1, 2, '6-10')).status).toBe(401);
    expect((await call('POST', '/api/matches/nope/predictions', { innings: 1, over: 2, bucket: '6-10' }, token)).status).toBe(404);
    for (const [innings, over, bucket] of [[1, 2, '6 to 10'], [3, 2, '6-10'], [1, 21, '6-10'], [1, 0, '6-10'], [1, 2.5, '6-10']] as const) {
      expect((await predict(token, innings, over, bucket)).status).toBe(400);
    }
  });

  it('accepts the next over and refuses overs that have started', async () => {
    const { token } = await newFan();
    const ball = await midInnings();
    const saved = await predict(token, ball.innings, ball.over + 1, '11+');
    expect(saved.status).toBe(201);
    expect(saved.body.prediction).toEqual({
      runId: ball.runId, innings: ball.innings, over: ball.over + 1, bucket: '11+', points: null,
    });
    expect((await predict(token, ball.innings, ball.over, '11+')).body.code).toBe('prediction_locked');
    expect((await predict(token, ball.innings, ball.over - 1, '11+')).status).toBe(409);
  });

  it('locks on the first delivery, even if it is a wide', async () => {
    const { token } = await newFan();
    // A wide first up: the over has started although no legal ball has been bowled.
    const ball = await bowlUntil((b) => !b.legal && b.ball === 1 && !b.inningsComplete);
    expect((await predict(token, ball.innings, ball.over, '0-5')).status).toBe(409);
  });

  it('stays open between overs', async () => {
    const { token } = await newFan();
    const ball = await bowlUntil((b) => b.overComplete && !b.inningsComplete);
    expect((await predict(token, ball.innings, ball.over + 1, '0-5')).status).toBe(201);
  });

  it('takes only one guess per over, even from ten taps at once', async () => {
    const { token } = await newFan();
    const ball = await midInnings();
    const taps = await Promise.all(
      Array.from({ length: 10 }, (_, i) => predict(token, ball.innings, ball.over + 1, i % 2 ? '0-5' : '11+')),
    );
    expect(taps.map((t) => t.status).sort()).toEqual([201, ...Array(9).fill(409)]);
  });

  it('gives 10, 3 or 0 when the over ends, and shows fans their own guesses', async () => {
    const buckets: Bucket[] = ['0-5', '6-10', '11+'];
    const fans = await Promise.all(buckets.map(newFan));
    const ball = await midInnings();
    const over = ball.over + 1;
    await Promise.all(fans.map((fan, i) => predict(fan.token, ball.innings, over, buckets[i]!)));
    const end = await bowlUntil((b) => b.inningsComplete || (b.over === over && b.overComplete));
    if (end.over !== over) throw new Error('Pick another seed: the innings ended before the over was bowled');

    for (const [i, fan] of fans.entries()) {
      const mine = (await call('GET', '/api/matches/demo/predictions', undefined, fan.token)).body.predictions;
      expect(mine).toEqual([{ runId: end.runId, innings: end.innings, over, bucket: buckets[i], points: pointsFor(buckets[i]!, end.overRuns) }]);
    }
  });

  it('scores an over that is cut short by the end of the innings', async () => {
    const { token } = await newFan();
    for (;;) {
      const start = await bowlUntil((b) => !b.inningsComplete && b.over >= 12 && b.overComplete);
      await predict(token, start.innings, start.over + 1, '0-5');
      const end = await bowlUntil((b) => b.inningsComplete || b.overComplete);
      if (!end.inningsComplete || end.overComplete) continue;
      const [row] = await db.query<{ points: number }>(
        'SELECT points FROM predictions WHERE run_id = $1 AND innings = $2 AND over = $3 AND bucket = $4 AND points IS NOT NULL LIMIT 1',
        [end.runId, end.innings, end.over, '0-5'],
      );
      expect(row!.points).toBe(pointsFor('0-5', end.overRuns));
      return;
    }
  }, 60_000);

  it('allows the same over again when the match loops', async () => {
    const { token } = await newFan();
    const end = await bowlUntil((b) => b.matchComplete);
    const next = await predict(token, 1, 1, '6-10');
    expect(next.status).toBe(201);
    expect(next.body.prediction.runId).toBe(end.runId + 1);
    expect((await bowl()).runId).toBe(end.runId + 1);
    expect((await predict(token, 1, 1, '6-10')).status).toBe(409);
  }, 30_000);
});

describe('8. GET /api/matches/:id/leaderboard', () => {
  it('ranks fans by points, without exposing emails', async () => {
    const { status, body } = await call('GET', '/api/matches/demo/leaderboard');
    expect(status).toBe(200);
    const points = body.leaderboard.map((row: any) => row.points);
    expect(points.length).toBeGreaterThan(3);
    expect(points).toEqual([...points].sort((a, b) => b - a));
    expect(body.leaderboard[0].rank).toBe(1);
    expect(JSON.stringify(body)).not.toContain('@');
  });

  it('can show only the current match, and rejects an unknown one', async () => {
    const { body } = await call('GET', '/api/matches/demo/leaderboard?scope=match');
    expect(body.scope).toBe('match');
    expect((await call('GET', '/api/matches/nope/leaderboard')).status).toBe(404);
  });
});

describe('9. POST /api/matches/:id/chat', () => {
  const say = (token: string | undefined, text: unknown) => call('POST', '/api/matches/demo/chat', { text }, token);

  async function listen() {
    const messages: any[] = [];
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws?matchId=demo`);
    socket.on('message', (data) => messages.push(JSON.parse(String(data))));
    await new Promise((resolve) => socket.once('open', resolve));
    return { messages, close: () => socket.close() };
  }

  it('reaches every fan of the match and is kept in the history', async () => {
    const [fan, one, two] = await Promise.all([newFan(), listen(), listen()]);
    const sent = await say(fan.token, '  What a catch!  ');
    expect(sent.status).toBe(201);
    expect(sent.body.message).toMatchObject({ name: fan.user.name, text: 'What a catch!' });
    for (const { messages } of [one, two]) {
      await vi.waitFor(() => expect(messages).toContainEqual({ type: 'chat', matchId: 'demo', message: sent.body.message }));
    }
    expect((await call('GET', '/api/matches/demo/chat')).body.messages.at(-1)).toEqual(sent.body.message);
    one.close();
    two.close();
  });

  it('needs a login and a message of sensible length', async () => {
    const { token } = await newFan();
    expect((await say(undefined, 'hi')).status).toBe(401);
    expect((await say(token, '   ')).status).toBe(400);
    expect((await say(token, 'x'.repeat(301))).status).toBe(400);
    expect((await say(token, 42)).status).toBe(400);
  });

  it('allows 5 messages in 10 seconds, then answers 429, per fan', async () => {
    const [busy, quiet] = await Promise.all([newFan(), newFan()]);
    const sent = await Promise.all(Array.from({ length: 7 }, (_, i) => say(busy.token, `message ${i}`)));
    expect(sent.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 429, 429]);
    expect((await say(quiet.token, 'hello')).status).toBe(201);
  });

  it('blocks abuse with 422 and never shows it', async () => {
    const { token } = await newFan();
    expect((await say(token, 'you are a f u c k ing idiot')).status).toBe(422);
    const { messages } = (await call('GET', '/api/matches/demo/chat')).body;
    expect(messages.some((m: any) => m.text.includes('idiot'))).toBe(false);
  });

  it('sends the leaderboard when an over ends', async () => {
    const fan = await listen();
    const end = await bowlUntil((b) => b.overComplete);
    await vi.waitFor(() =>
      expect(fan.messages).toContainEqual(expect.objectContaining({ type: 'leaderboard', runId: end.runId, leaderboard: expect.any(Array) })),
    );
    fan.close();
  });
});

describe('rate limiter', () => {
  it('frees up as old messages leave the window', () => {
    const limiter = new RateLimiter(2, 1000);
    expect([limiter.take('a', 0), limiter.take('a', 400), limiter.take('a', 900)]).toEqual([0, 0, 100]);
    expect(limiter.take('a', 1001)).toBe(0);
    expect(limiter.take('a', 1002)).toBeGreaterThan(0);
  });
});

describe('word filter', () => {
  it.each(['FUCK this', 'fuuuuck', 'f.u.c.k', 'sh1t umpire', 'bitch!', 'teri maa', 'tu chutiya hai', 'kill yourself', 'f*ck off'])('blocks "%s"', (text) => {
    expect(isAbusive(text)).toBe(true);
  });
  it.each([
    'What a class knock', 'Scunthorpe fan here', '4 1 0 2 6 wow', 'He is killing it today', 'Kya shot maara yaar!', 'a b good', 'out bc of the umpire', 'Gooooal, I mean SIX!!!', 'assist from the bowler', 'शानदार छक्का',
  ])('allows "%s"', (text) => {
    expect(isAbusive(text)).toBe(false);
  });
});
