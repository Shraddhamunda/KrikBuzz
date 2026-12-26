/** Joins the parts together: HTTP API, WebSocket hub and match runner. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import type { Auth } from './auth.js';
import type { Db } from './db.js';
import { Hub } from './hub.js';
import type { MatchRunner } from './runner.js';

export async function startServer(parts: { db: Db; auth: Auth; runner: MatchRunner; port: number }) {
  const { db, auth, runner, port } = parts;
  const hub = new Hub(db);
  runner.on('ball', (ball) => hub.publish(ball));
  runner.on('behind', (matchId) => {
    hub.catchUp(matchId).catch((error) => console.error('Catch-up failed:', error));
  });

  const http = createServer(createApp({ db, auth, runner }));
  http.on('upgrade', (req, socket, head) => void hub.handleUpgrade(req, socket, head));
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, resolve);
  });

  return {
    hub,
    port: (http.address() as AddressInfo).port,
    /** Lets the ball being saved finish, then says goodbye to every fan. */
    async stop(): Promise<void> {
      http.close();
      await runner.stop();
      hub.close();
      http.closeIdleConnections();
    },
  };
}
