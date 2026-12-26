/** HTTP routes. Paths and field names are fixed by docs/API_CONTRACT.md. */
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Ai } from './ai/index.js';
import type { Auth, User } from './auth.js';
import { RateLimiter, recentChat, saveChat } from './chat.js';
import type { Db } from './db.js';
import { BUCKETS } from './engine/buckets.js';
import { OVERS_PER_INNINGS } from './engine/scoring.js';
import { HttpError } from './errors.js';
import type { Hub } from './hub.js';
import { ballsAfter, getMatch, listMatches, scorecard, summarize, type MatchRow } from './matches.js';
import { leaderboard, myPredictions, predict } from './predictions.js';
import type { MatchRunner } from './runner.js';

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email').max(254));
const signupBody = z.object({
  email,
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1, 'Enter your name').max(60),
});
const loginBody = z.object({ email, password: z.string().min(1).max(128) });
const predictionBody = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(OVERS_PER_INNINGS),
  bucket: z.enum(BUCKETS),
});
const chatBody = z.object({
  text: z.string().trim().min(1, 'Write a message first').max(300, 'Keep messages under 300 characters'),
});
const askBody = z.object({
  question: z.string().trim().min(1, 'Ask a question first').max(300, 'Keep questions under 300 characters'),
});
const sinceParam = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform(Number)
  .default(0);

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw new HttpError(400, 'invalid_input', [issue.path.join('.'), issue.message].filter(Boolean).join(': '));
}

/** Removes leftover event listeners after a race between two events. */
function stopListening() {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort() };
}

const PAGE_SIZE = 500;
/** The built web app. The path is the same from src/ and dist/. */
const WEB_APP = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function createApp({ db, auth, runner, hub, ai }: { db: Db; auth: Auth; runner: MatchRunner; hub: Hub; ai: Ai }) {
  const chatLimit = new RateLimiter(5, 10_000);
  const askLimit = new RateLimiter(30, 60_000);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render puts one proxy in front, so req.ip is the fan's address
  app.use((_req, res, next) => {
    res.set({
      // Only our own files may run, so a script hidden in a name or chat message cannot.
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    next();
  });
  // Built files have a fingerprint in their name, so browsers can keep them for good.
  app.use('/assets', express.static(`${WEB_APP}/assets`, { immutable: true, maxAge: '1y' }));
  app.use(express.static(WEB_APP));
  app.use(express.json({ limit: '16kb' }));

  const findMatch = async (id: string): Promise<MatchRow> => {
    const match = await getMatch(db, id);
    if (!match) throw new HttpError(404, 'match_not_found', 'No match with this id');
    return match;
  };

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.post('/api/auth/signup', async (req, res) => {
    res.status(201).json(await auth.signup(parse(signupBody, req.body)));
  });

  app.post('/api/auth/login', async (req, res) => {
    res.json(await auth.login(parse(loginBody, req.body)));
  });

  app.get('/api/matches', async (_req, res) => {
    res.json({ matches: (await listMatches(db)).map(summarize) });
  });

  app.get('/api/matches/:id', async (req, res) => {
    const match = await findMatch(req.params.id);
    res.json({ match: summarize(match), scorecard: scorecard(match) });
  });

  app.get('/api/matches/:id/balls', async (req, res) => {
    let since = parse(sinceParam, req.query.since);
    const { id, last_seq: upTo } = await findMatch(req.params.id);

    // The demo match runs for days, so send the history in pages instead of loading it all into memory.
    let page = await ballsAfter(db, id, since, upTo, PAGE_SIZE);
    res.type('json').write('{"balls":[');
    let separator = '';
    while (page.length > 0 && !res.destroyed) {
      const chunk = separator + page.map((ball) => JSON.stringify(ball)).join(',');
      separator = ',';
      if (!res.write(chunk)) {
        const { signal, abort } = stopListening();
        await Promise.race([once(res, 'drain', { signal }), once(res, 'close', { signal })]);
        abort();
      }
      since = page.at(-1)!.seq;
      page = page.length < PAGE_SIZE ? [] : await ballsAfter(db, id, since, upTo, PAGE_SIZE);
    }
    res.end(']}');
  });

  app.post('/api/matches/:id/predictions', auth.requireUser, async (req, res) => {
    const match = await findMatch(req.params.id as string);
    const guess = parse(predictionBody, req.body);
    res.status(201).json({ prediction: await predict(db, match.id, (res.locals.user as User).id, guess) });
  });

  app.get('/api/matches/:id/predictions', auth.requireUser, async (req, res) => {
    const match = await findMatch(req.params.id as string);
    res.json({ predictions: await myPredictions(db, match.id, (res.locals.user as User).id, match.run_id) });
  });

  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    const match = await findMatch(req.params.id);
    const scope = req.query.scope === 'match' ? 'match' : 'all';
    res.json({ scope, leaderboard: await leaderboard(db, match.id, scope === 'match' ? match.run_id : null, 100) });
  });

  app.get('/api/matches/:id/chat', async (req, res) => {
    const match = await findMatch(req.params.id);
    res.json({ messages: await recentChat(db, match.id, 50) });
  });

  app.post('/api/matches/:id/chat', auth.requireUser, async (req, res) => {
    const match = await findMatch(req.params.id as string);
    const { text } = parse(chatBody, req.body);
    const user = res.locals.user as User;

    const waitMs = chatLimit.take(user.id);
    if (waitMs > 0) {
      const seconds = Math.ceil(waitMs / 1000);
      res.set('Retry-After', String(seconds));
      throw new HttpError(429, 'too_many_messages', `You can send 5 messages every 10 seconds. Try again in ${seconds}s`);
    }
    if (await ai.moderator.blocks(text)) {
      throw new HttpError(422, 'message_blocked', 'This message was blocked because it looks abusive');
    }
    const message = await saveChat(db, match.id, user, text);
    hub.broadcast(match.id, { type: 'chat', matchId: match.id, message });
    res.status(201).json({ message });
  });

  // Open to everyone, like watching. The limit protects the AI quota.
  app.post('/api/matches/:id/ask', async (req, res) => {
    const match = await findMatch(req.params.id);
    const { question } = parse(askBody, req.body);
    if (askLimit.take(req.ip ?? 'unknown') > 0) {
      throw new HttpError(429, 'too_many_questions', 'That is a lot of questions. Wait a minute and ask again');
    }
    res.json({ answer: await ai.ask.answer(match, question) });
  });

  app.post('/api/matches/:id/simulate', auth.requireUser, auth.requireAdmin, async (req, res) => {
    const match = await findMatch(req.params.id as string);
    res.json({ matchId: match.id, status: await runner.start(match.id) });
  });

  app.use('/api', () => {
    throw new HttpError(404, 'not_found', 'No such endpoint');
  });

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    // Express marks its own bad-request errors, such as broken JSON, with a 4xx status.
    const status = (error as { status?: number }).status ?? 500;
    if (status >= 400 && status < 500) {
      res.status(status).json({ error: 'The request could not be read', code: 'bad_request' });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'Something went wrong on our side', code: 'server_error' });
  });

  return app;
}
