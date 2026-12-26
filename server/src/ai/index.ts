import type { Db } from '../db.js';
import { Moderator } from '../moderation.js';
import { Ask } from './ask.js';
import { AiClient } from './client.js';
import { Commentator } from './commentary.js';

export interface AiSettings {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  /** Writes commentary. */
  writer: string;
  /** Sorts questions and checks chat. A separate model has its own quota on Groq. */
  fast: string;
}

export function createAi(db: Db, settings: AiSettings, send?: typeof fetch) {
  const client = new AiClient(settings.apiKey, settings.baseUrl, send);
  return {
    client,
    commentator: new Commentator(db, client, settings.writer),
    ask: new Ask(db, client, settings.fast),
    moderator: new Moderator(client, settings.fast),
  };
}
export type Ai = ReturnType<typeof createAi>;
