/** Keeps matches moving: one timer per live match, one ball per tick. */
import { EventEmitter } from 'node:events';
import type { Db } from './db.js';
import type { Rng } from './engine/simulator.js';
import type { BallMessage } from './engine/types.js';
import { getMatch, listMatches, playBall, startRun, type PlayOptions } from './matches.js';

interface Events {
  /** Fired only after the ball is safely in the database. */
  ball: [BallMessage];
  /** Another server bowled this one, so ours needs to fetch it. */
  behind: [matchId: string];
}

export class MatchRunner extends EventEmitter<Events> {
  private readonly timers = new Map<string, NodeJS.Timeout | null>();
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly db: Db,
    private readonly intervalMs: number,
    private readonly rng: Rng = Math.random,
    private readonly comment?: PlayOptions['comment'],
  ) {
    super();
  }

  /** Called on boot: the looping match always runs, and interrupted matches carry on. */
  async resumeAll(): Promise<void> {
    for (const match of await listMatches(this.db)) {
      if (match.loops || match.status === 'live') this.run(match.id);
    }
  }

  async start(matchId: string): Promise<'started' | 'already_running'> {
    if (this.timers.has(matchId)) return 'already_running';
    const match = await getMatch(this.db, matchId);
    if (match && !match.loops) await startRun(this.db, matchId, this.rng);
    return this.run(matchId) ? 'started' : 'already_running';
  }

  async stop(): Promise<void> {
    for (const timer of this.timers.values()) if (timer) clearTimeout(timer);
    this.timers.clear();
    await Promise.allSettled(this.inFlight);
  }

  private run(matchId: string): boolean {
    if (this.timers.has(matchId)) return false;
    this.schedule(matchId, 0);
    return true;
  }

  private schedule(matchId: string, delay: number): void {
    this.timers.set(
      matchId,
      setTimeout(() => {
        const step = this.tick(matchId);
        this.inFlight.add(step);
        void step.finally(() => this.inFlight.delete(step));
      }, delay),
    );
  }

  private async tick(matchId: string): Promise<void> {
    const startedAt = Date.now();
    let finished = false;
    try {
      const result = await playBall(this.db, matchId, { rng: this.rng, minGapMs: this.intervalMs * 0.6, comment: this.comment });
      finished = result.status === 'finished';
      if (result.status === 'skipped') this.emit('behind', matchId);
      if (result.status === 'bowled') {
        finished = result.ball.matchComplete && !(await getMatch(this.db, matchId))?.loops;
        this.emit('ball', result.ball);
      }
    } catch (error) {
      // A database hiccup must not kill the match. Nothing was saved, so try again next tick.
      console.error(`Ball failed for ${matchId}:`, error);
    }
    if (!this.timers.has(matchId)) return; // stopped while this ball was being saved
    if (finished) {
      this.timers.delete(matchId);
      return;
    }
    // Take off the time this ball took, so slow saves do not stretch the gap between balls.
    const elapsed = Date.now() - startedAt;
    this.schedule(matchId, Math.max(this.intervalMs * 0.7, this.intervalMs - elapsed));
  }
}
