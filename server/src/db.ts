/**
 * One small database interface with two drivers:
 * - Postgres, when DATABASE_URL is set (production).
 * - PGlite, a real Postgres that runs inside Node, for local work and tests.
 */
import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { SCHEMA } from './schema.js';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Everything inside succeeds together or is undone together. */
  tx<T>(work: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

async function openPostgres(url: string): Promise<Db> {
  // Render's external address needs TLS; its internal address does not offer it.
  const needsTls = /\.render\.com/.test(url) && !/sslmode=/.test(url);
  const pool = new pg.Pool({ connectionString: url, max: 10, ...(needsTls ? { ssl: true } : {}) });
  pool.on('error', (error) => console.error('Idle database connection failed:', error.message));
  await pool.query(SCHEMA);

  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[],
    tx: async (work) => {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await work({
          query: async <T>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[],
        });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {
          broken = true;
        });
        throw error;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dir?: string): Promise<Db> {
  if (dir) mkdirSync(dir, { recursive: true });
  // Loaded only when used, so production does not spend memory on it.
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = await PGlite.create(dir);
  await lite.exec(SCHEMA);

  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await lite.query<T>(sql, params)).rows,
    tx: async <T>(work: (q: Queryable) => Promise<T>) =>
      (await lite.transaction((t) =>
        work({ query: async <R>(sql: string, params: unknown[] = []) => (await t.query<R>(sql, params)).rows }),
      )) as T,
    close: () => lite.close(),
  };
}

export function openDb(options: { url?: string | undefined; dir?: string | undefined } = {}): Promise<Db> {
  return options.url ? openPostgres(options.url) : openPglite(options.dir);
}
