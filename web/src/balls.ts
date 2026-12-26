export { describe } from '../../server/src/engine/describe';
import type { BallMessage } from '../../server/src/engine/types';

/** What goes on the small disc for a ball. */
export function symbol(ball: BallMessage): { text: string; kind: 'wicket' | 'six' | 'four' | 'extra' | 'dot' | 'runs' } {
  if (ball.wicket) return { text: 'W', kind: 'wicket' };
  const { total, bat } = ball.runs;
  if (ball.extraType === 'wide') return { text: total === 1 ? 'wd' : `${total}wd`, kind: 'extra' };
  if (ball.extraType === 'noball') return { text: total === 1 ? 'nb' : `${total}nb`, kind: 'extra' };
  if (ball.extraType === 'bye') return { text: `${total}b`, kind: 'extra' };
  if (ball.extraType === 'legbye') return { text: `${total}lb`, kind: 'extra' };
  if (bat === 6) return { text: '6', kind: 'six' };
  if (bat === 4) return { text: '4', kind: 'four' };
  return { text: String(bat), kind: bat === 0 ? 'dot' : 'runs' };
}

export interface Over {
  key: string;
  innings: number;
  over: number;
  runs: number;
  complete: boolean;
  /** Oldest first. */
  balls: BallMessage[];
}

/** Oldest over first. */
export function groupOvers(balls: BallMessage[]): Over[] {
  const overs: Over[] = [];
  for (const ball of balls) {
    const key = `${ball.runId}-${ball.innings}-${ball.over}`;
    let over = overs.at(-1);
    if (over?.key !== key) {
      over = { key, innings: ball.innings, over: ball.over, runs: 0, complete: false, balls: [] };
      overs.push(over);
    }
    over.balls.push(ball);
    over.runs = ball.overRuns;
    over.complete = ball.overComplete || ball.inningsComplete;
  }
  return overs;
}

/** The over fans can predict now, or null when no more are coming in this match. */
export function nextOver(last: BallMessage): { runId: number; innings: number; over: number } | null {
  const { runId, innings, over } = last;
  if (last.matchComplete) return { runId: runId + 1, innings: 1, over: 1 };
  if (last.inningsComplete || (innings === 1 && over === 20)) return { runId, innings: 2, over: 1 };
  return over === 20 ? null : { runId, innings, over: over + 1 };
}
