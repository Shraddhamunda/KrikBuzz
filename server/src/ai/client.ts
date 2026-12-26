/**
 * A small client for Groq, or any service with the same API. It keeps an eye on the
 * free quota, which Groq reports with every reply, and never throws away more time
 * than the caller allows. Callers must always have an answer ready for when it fails.
 */
import type { z } from 'zod';

export interface AiRequest<T> {
  model: string;
  system: string;
  user: string;
  /** Checks the reply again on our side, because a model's output is never trusted. */
  schema: z.ZodType<T>;
  jsonSchema: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
}

interface Quota {
  limit: number | null;
  remaining: number | null;
  pausedUntil: number;
}

export class AiUnavailable extends Error {}

export class AiClient {
  private readonly quotas = new Map<string, Quota>();

  constructor(
    private readonly apiKey: string | undefined,
    private readonly baseUrl = 'https://api.groq.com/openai/v1',
    private readonly send: typeof fetch = fetch,
  ) {}

  get enabled(): boolean {
    return Boolean(this.apiKey);
  }

  /** `reserve` is the share of the day's requests to leave for more important work. */
  canSpend(model: string, reserve = 0): boolean {
    if (!this.enabled) return false;
    const quota = this.quotas.get(model);
    if (!quota) return true;
    if (Date.now() < quota.pausedUntil) return false;
    if (quota.limit === null || quota.remaining === null) return true;
    return quota.remaining > quota.limit * reserve;
  }

  quota(model: string): Readonly<Quota> | undefined {
    return this.quotas.get(model);
  }

  async json<T>(request: AiRequest<T>): Promise<T> {
    const { model } = request;
    if (!this.canSpend(model)) throw new AiUnavailable('No AI key, or the quota is used up for now');

    let res: Response;
    try {
      res = await this.send(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(request.timeoutMs),
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
          max_completion_tokens: request.maxTokens,
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
          response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: request.jsonSchema } },
        }),
      });
    } catch (error) {
      throw new AiUnavailable(`AI request failed: ${(error as Error).message}`);
    }

    this.noteQuota(model, res);
    if (!res.ok) throw new AiUnavailable(`AI answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    try {
      const body = (await res.json()) as { choices: { message: { content: string } }[] };
      return request.schema.parse(JSON.parse(body.choices[0]!.message.content));
    } catch (error) {
      throw new AiUnavailable(`AI reply was not usable: ${(error as Error).message.slice(0, 200)}`);
    }
  }

  private noteQuota(model: string, res: Response): void {
    const read = (name: string): number | null => {
      const value = res.headers.get(name);
      return value !== null && Number.isFinite(Number(value)) ? Number(value) : null;
    };
    const waitSeconds = res.status === 429 ? (read('retry-after') ?? 60) : 0;
    this.quotas.set(model, {
      limit: read('x-ratelimit-limit-requests'),
      remaining: read('x-ratelimit-remaining-requests'),
      pausedUntil: Date.now() + waitSeconds * 1000,
    });
  }
}
