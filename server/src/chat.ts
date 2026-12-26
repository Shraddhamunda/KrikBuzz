import type { Queryable } from './db.js';

export interface ChatMessage {
  id: number;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

interface Row extends Omit<ChatMessage, 'createdAt'> {
  createdAt: Date;
}
const toMessage = (row: Row): ChatMessage => ({ ...row, createdAt: row.createdAt.toISOString() });

export async function saveChat(
  db: Queryable,
  matchId: string,
  user: { id: string; name: string },
  text: string,
): Promise<ChatMessage> {
  const [row] = await db.query<Row>(
    `INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3)
     RETURNING id, user_id AS "userId", $4::text AS name, text, created_at AS "createdAt"`,
    [matchId, user.id, text, user.name],
  );
  return toMessage(row!);
}

/** The newest messages, oldest first. */
export async function recentChat(db: Queryable, matchId: string, limit: number): Promise<ChatMessage[]> {
  const rows = await db.query<Row>(
    `SELECT c.id, c.user_id AS "userId", u.name, c.text, c.created_at AS "createdAt"
     FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2`,
    [matchId, limit],
  );
  return rows.reverse().map(toMessage);
}

/** Allows `limit` actions in any `windowMs`, per key. Refused attempts do not count. */
export class RateLimiter {
  private readonly history = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Returns 0 if allowed, or how many milliseconds to wait. */
  take(key: string, now = Date.now()): number {
    const recent = (this.history.get(key) ?? []).filter((at) => at > now - this.windowMs);
    if (recent.length >= this.limit) {
      this.history.set(key, recent);
      return recent[0]! + this.windowMs - now;
    }
    recent.push(now);
    this.history.set(key, recent);
    if (this.history.size > 10_000) this.forgetIdle(now);
    return 0;
  }

  private forgetIdle(now: number): void {
    for (const [key, times] of this.history) {
      if (times.at(-1)! <= now - this.windowMs) this.history.delete(key);
    }
  }
}
