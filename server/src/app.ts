/** HTTP routes. Paths and field names are fixed by docs/API_CONTRACT.md. */
import { once } from 'node:events';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Auth } from './auth.js';
import type { Db } from './db.js';
import { HttpError } from './errors.js';
import { ballsAfter, getMatch, listMatches, scorecard, summarize, type MatchRow } from './matches.js';
import type { MatchRunner } from './runner.js';

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email').max(254));
const signupBody = z.object({
  email,
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1, 'Enter your name').max(60),
});
const loginBody = z.object({ email, password: z.string().min(1).max(128) });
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

export function createApp({ db, auth, runner }: { db: Db; auth: Auth; runner: MatchRunner }) {
  const app = express();
  app.disable('x-powered-by');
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
