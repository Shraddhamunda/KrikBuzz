import type { Bucket } from '../../server/src/engine/buckets';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'fan' | 'admin';
}
export interface Session {
  token: string;
  user: User;
}
export interface Prediction {
  runId: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
}
export interface LeaderboardRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correct: number;
  predictions: number;
}
export interface ChatMessage {
  id: number;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export const MATCH_ID = 'demo';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, options: { token?: string | undefined; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'The server had a problem. Try again in a moment.');
  return data as T;
}
