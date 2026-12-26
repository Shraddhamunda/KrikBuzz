import { createAi } from './ai/index.js';
import { Auth } from './auth.js';
import { config } from './config.js';
import { openDb } from './db.js';
import { seedMatches } from './matches.js';
import { MatchRunner } from './runner.js';
import { startServer } from './server.js';

const db = await openDb({ url: config.databaseUrl, dir: '.data/pglite' });
await seedMatches(db);

const auth = new Auth(db, config.jwtSecret);
if (config.adminEmail && config.adminPassword) await auth.seedAdmin(config.adminEmail, config.adminPassword);

const ai = createAi(db, config.ai);
await ai.commentator.load();
if (!ai.client.enabled) console.warn('GROQ_API_KEY is not set: commentary, chat checks and Ask will run without AI');

const runner = new MatchRunner(db, config.ballIntervalMs, Math.random, (ball) => ai.commentator.lineFor(ball));
const server = await startServer({ db, auth, runner, ai, port: config.port });
await runner.resumeAll();
ai.commentator.startGrowing();
console.log(`Krikbuzz Live is running on http://localhost:${server.port}`);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await server.stop();
  await db.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
