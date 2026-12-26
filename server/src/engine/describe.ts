import type { ScoredBall } from './types.js';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A plain description using only what is in the ball. */
export function describe(ball: ScoredBall): string {
  const { wicket, runs, extraType, batter, bowler } = ball;
  if (wicket) {
    const how = {
      bowled: `bowled by ${bowler}`,
      lbw: `lbw to ${bowler}`,
      caught: wicket.fielder === bowler ? `caught and bowled by ${bowler}` : `caught by ${wicket.fielder}`,
      'run out': `run out by ${wicket.fielder}`,
    }[wicket.kind];
    return `Out! ${wicket.player} is ${how}.`;
  }
  switch (extraType) {
    case 'wide':
      return runs.total === 1 ? 'Wide.' : `Wide, and it runs away for ${runs.total}.`;
    case 'noball':
      return `No-ball${runs.bat ? `, and ${count(runs.bat, 'run')} off the bat` : ''}. The next ball is a free hit.`;
    case 'bye':
      return `${count(runs.total, 'bye')}.`;
    case 'legbye':
      return `${count(runs.total, 'leg bye')}.`;
  }
  if (runs.bat === 6) return `Six! ${batter} clears the rope.`;
  if (runs.bat === 4) return `Four! ${batter} finds the boundary.`;
  if (runs.bat === 0) return 'No run.';
  return `${count(runs.bat, 'run')}.`;
}
