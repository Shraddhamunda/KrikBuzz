/**
 * The simulator decides WHAT happens on each ball. The scoring engine decides
 * what it means for the score. Randomness comes in through `rng`, so tests can
 * replay the same match every time.
 */
import { applyOutcome, createMatch, currentInnings, eligibleBowlers, setBowler, startSecondInnings } from './scoring.js';
import { TEAMS } from './teams.js';
import type { MatchState, Outcome, ScoredBall, Team } from './types.js';

export type Rng = () => number;

/** A small seeded random generator (mulberry32), used by tests and `npm run play`. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)]!;
}

function pickWeighted<T>(options: readonly (readonly [T, number])[], rng: Rng): T {
  const total = options.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng() * total;
  for (const [value, weight] of options) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return options.at(-1)![0];
}

export function newRandomMatch(rng: Rng): MatchState {
  const first = pick(TEAMS, rng);
  const second = pick(TEAMS.filter((t) => t !== first), rng);
  return createMatch([first, second], rng() < 0.5 ? 0 : 1);
}

export function randomOutcome(state: MatchState, rng: Rng): Outcome {
  const innings = currentInnings(state);
  const fielding: Team = state.teams[innings.battingTeam === 0 ? 1 : 0];
  const over = Math.floor(innings.legalBalls / 6) + 1;

  const tailender = innings.striker >= 7;
  const powerplay = over <= 6;
  const deathOvers = over >= 16;
  const boundary = (tailender ? 0.5 : 1) * (powerplay ? 1.15 : 1) * (deathOvers ? 1.4 : 1);
  const danger = (tailender ? 1.8 : 1) * (deathOvers ? 1.4 : 1);

  const event = pickWeighted(
    [
      ['0', 33],
      ['1', 37],
      ['2', 7],
      ['3', 0.6],
      ['4', 11 * boundary],
      ['6', 5 * boundary],
      ['wicket', 4.6 * danger],
      ['wide', 3],
      ['noball', 0.6],
      ['bye', 0.5],
      ['legbye', 1.2],
    ] as const,
    rng,
  );

  const plain: Outcome = { batRuns: 0, extra: null, extraRuns: 0, wicket: null };
  switch (event) {
    case 'wicket': {
      const kind = pickWeighted(
        [
          ['caught', 60],
          ['bowled', 20],
          ['lbw', 12],
          ['run out', 8],
        ] as const,
        rng,
      );
      const needsFielder = kind === 'caught' || kind === 'run out';
      return { ...plain, wicket: { kind, fielder: needsFielder ? pick(fielding.players, rng) : null } };
    }
    case 'wide':
      return { ...plain, extra: 'wide', extraRuns: rng() < 0.93 ? 1 : 5 };
    case 'noball':
      return { ...plain, extra: 'noball', extraRuns: 1, batRuns: pick([0, 0, 1, 1, 2, 4, 6], rng) };
    case 'bye':
      return { ...plain, extra: 'bye', extraRuns: rng() < 0.8 ? 1 : 4 };
    case 'legbye':
      return { ...plain, extra: 'legbye', extraRuns: rng() < 0.9 ? 1 : 4 };
    default:
      return { ...plain, batRuns: Number(event) };
  }
}

/** Share the overs out: choose among the eligible bowlers who have bowled least. */
function chooseBowler(state: MatchState, rng: Rng): string {
  const eligible = eligibleBowlers(state);
  const fewest = Math.min(...eligible.map((b) => b.legalBalls));
  return pick(eligible.filter((b) => b.legalBalls === fewest), rng).name;
}

/** Bowls the next ball of an unfinished match, starting an innings or over if needed. */
export function bowlNextBall(state: MatchState, rng: Rng): { state: MatchState; ball: ScoredBall } {
  let next = state;
  if (currentInnings(next).complete) next = startSecondInnings(next);
  if (currentInnings(next).currentBowler === null) next = setBowler(next, chooseBowler(next, rng));
  return applyOutcome(next, randomOutcome(next, rng));
}
