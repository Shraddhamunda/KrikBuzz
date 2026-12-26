import { describe, expect, it } from 'vitest';
import { bucketFor, pointsFor } from '../src/engine/buckets.js';
import { applyOutcome, createMatch, currentInnings, eligibleBowlers, formatOvers, runRate, setBowler, startSecondInnings } from '../src/engine/scoring.js';
import { bowlNextBall, newRandomMatch, seededRng } from '../src/engine/simulator.js';
import { TEAMS } from '../src/engine/teams.js';
import type { MatchState, Outcome, ScoredBall } from '../src/engine/types.js';

const hit = (batRuns: number): Outcome => ({ batRuns, extra: null, extraRuns: 0, wicket: null });
const wide = (extraRuns = 1): Outcome => ({ batRuns: 0, extra: 'wide', extraRuns, wicket: null });
const noBall = (batRuns = 0): Outcome => ({ batRuns, extra: 'noball', extraRuns: 1, wicket: null });
const bye = (extraRuns: number): Outcome => ({ batRuns: 0, extra: 'bye', extraRuns, wicket: null });
const bowled: Outcome = { batRuns: 0, extra: null, extraRuns: 0, wicket: { kind: 'bowled', fielder: null } };
const runOut: Outcome = { batRuns: 0, extra: null, extraRuns: 0, wicket: { kind: 'run out', fielder: 'Someone' } };

const newMatch = () => createMatch([TEAMS[0]!, TEAMS[1]!], 0);

/** Plays exact outcomes, choosing any allowed bowler for each over. */
function play(start: MatchState, outcomes: Outcome[]): { state: MatchState; balls: ScoredBall[] } {
  let state = start;
  const balls: ScoredBall[] = [];
  for (const outcome of outcomes) {
    if (currentInnings(state).currentBowler === null) {
      const least = eligibleBowlers(state).sort((a, b) => a.legalBalls - b.legalBalls)[0]!;
      state = setBowler(state, least.name);
    }
    const result = applyOutcome(state, outcome);
    state = result.state;
    balls.push(result.ball);
  }
  return { state, balls };
}

const times = (n: number, outcome: Outcome) => Array.from({ length: n }, () => outcome);

describe('overs and run rate', () => {
  it('counts six balls to an over', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(27)).toBe('4.3');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('works the run rate out from balls, not from the decimal', () => {
    expect(runRate(45, 27)).toBe(10); // 45 / 4.3 would wrongly give 10.47
    expect(runRate(5, 0)).toBe(0);
  });
});

describe('scoring a ball', () => {
  it('does not count wides and no-balls towards the over', () => {
    const { state, balls } = play(newMatch(), [hit(1), wide(), noBall(4), hit(0)]);
    const innings = currentInnings(state);
    expect(innings.legalBalls).toBe(2);
    expect(innings.runs).toBe(1 + 1 + 5 + 0);
    expect(balls.map((b) => b.label)).toEqual(['0.1', '0.2', '0.2', '0.2']);
    expect(balls.map((b) => b.legal)).toEqual([true, false, false, true]);
  });

  it('ends the over after six legal balls and counts extras in its runs', () => {
    const { state, balls } = play(newMatch(), [hit(1), hit(4), wide(), hit(0), hit(2), hit(1), hit(1)]);
    expect(balls.at(-1)).toMatchObject({ overComplete: true, overRuns: 10, over: 1 });
    expect(balls.slice(0, -1).every((b) => !b.overComplete)).toBe(true);
    expect(currentInnings(state)).toMatchObject({ overRuns: 0, currentBowler: null });
  });

  it('swaps strike on odd runs and at the end of the over', () => {
    const [one, two] = TEAMS[0]!.players as [string, string];
    const { balls } = play(newMatch(), [hit(1), hit(2), hit(1), hit(0), hit(0), hit(0), hit(0)]);
    expect(balls.map((b) => b.batter)).toEqual([one, two, two, one, one, one, two]);
  });

  it('does not swap strike for the wide penalty run', () => {
    const { balls } = play(newMatch(), [wide(), hit(0)]);
    expect(balls[1]!.batter).toBe(balls[0]!.batter);
  });

  it('does not charge byes to the bowler or batter', () => {
    const { state } = play(newMatch(), [bye(4)]);
    const innings = currentInnings(state);
    expect(innings.runs).toBe(4);
    expect(innings.bowlers[0]!.runs).toBe(0);
    expect(innings.batters[0]).toMatchObject({ runs: 0, balls: 1 });
  });

  it('counts a no-ball as a ball faced, but not a wide', () => {
    const { state } = play(newMatch(), [wide(), noBall(0)]);
    expect(currentInnings(state).batters[0]!.balls).toBe(1);
  });

  it('gives the bowler credit for bowled but not for a run out', () => {
    const { state } = play(newMatch(), [bowled, runOut]);
    const innings = currentInnings(state);
    expect(innings.wickets).toBe(2);
    expect(innings.bowlers[0]!.wickets).toBe(1);
  });

  it('brings the next batter in on strike', () => {
    const { balls } = play(newMatch(), [bowled, hit(0)]);
    expect(balls[1]!.batter).toBe(TEAMS[0]!.players[2]);
  });

  it('allows only a run out on a free hit, and keeps the free hit after a wide', () => {
    const safe = play(newMatch(), [noBall(), wide(), bowled, bowled]);
    expect(safe.balls.map((b) => b.freeHit)).toEqual([false, true, true, false]);
    expect(safe.balls.map((b) => b.wicket !== null)).toEqual([false, false, false, true]);
    expect(currentInnings(play(newMatch(), [noBall(), runOut]).state).wickets).toBe(1);
  });

  it('never changes the state it was given', () => {
    const before = setBowler(newMatch(), TEAMS[1]!.bowlers[0]!);
    const copy = structuredClone(before);
    applyOutcome(before, hit(4));
    expect(before).toEqual(copy);
  });
});

describe('bowling limits', () => {
  it('stops a bowler from bowling two overs in a row', () => {
    const { state, balls } = play(newMatch(), times(6, hit(0)));
    expect(() => setBowler(state, balls[0]!.bowler)).toThrow();
  });
});

describe('innings and result', () => {
  const chase = (first: Outcome[]) => startSecondInnings(play(newMatch(), first).state);

  it('ends an innings after 120 legal balls', () => {
    const { state } = play(newMatch(), times(120, hit(1)));
    expect(currentInnings(state)).toMatchObject({ complete: true, runs: 120 });
    expect(state.complete).toBe(false);
  });

  it('ends an innings after ten wickets', () => {
    const { state, balls } = play(newMatch(), times(10, bowled));
    expect(currentInnings(state).complete).toBe(true);
    expect(balls.at(-1)).toMatchObject({ inningsComplete: true, matchComplete: false });
  });

  it('ends the chase as soon as the target is reached, even on a wide', () => {
    const { state, balls } = play(chase([hit(4), ...times(10, bowled)]), [hit(4), wide()]);
    expect(balls.at(-1)!.matchComplete).toBe(true);
    expect(state.result).toBe(`${TEAMS[1]!.name} won by 10 wickets`);
  });

  it('reports a win by runs and a tie', () => {
    const first = [hit(4), ...times(10, bowled)];
    expect(play(chase(first), [hit(3), ...times(10, bowled)]).state.result).toBe(`${TEAMS[0]!.name} won by 1 run`);
    expect(play(chase(first), [hit(4), ...times(10, bowled)]).state.result).toBe('Match tied');
  });
});

describe('500 simulated matches', () => {
  it('always add up', {timeout : 60_000} , () => {
    for (let seed = 1; seed <= 500; seed++) {
      const rng = seededRng(seed);
      let state = newRandomMatch(rng);
      const balls: ScoredBall[] = [];
      while (!state.complete) {
        const next = bowlNextBall(state, rng);
        state = next.state;
        balls.push(next.ball);
      }

      expect(state.innings).toHaveLength(2);
      for (const innings of state.innings) {
        const mine = balls.filter((b) => b.innings === innings.number);
        const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
        const { wides, noBalls, byes, legByes } = innings.extras;

        expect(sum(mine.map((b) => b.runs.total))).toBe(innings.runs);
        expect(sum(innings.batters.map((b) => b.runs)) + wides + noBalls + byes + legByes).toBe(innings.runs);
        expect(sum(innings.bowlers.map((b) => b.runs)) + byes + legByes).toBe(innings.runs);
        expect(mine.filter((b) => b.legal)).toHaveLength(innings.legalBalls);
        expect(sum(innings.bowlers.map((b) => b.legalBalls))).toBe(innings.legalBalls);
        expect(mine.filter((b) => b.wicket)).toHaveLength(innings.wickets);
        expect(innings.batters.filter((b) => b.status === 'out')).toHaveLength(innings.wickets);
        expect(innings.legalBalls).toBeLessThanOrEqual(120);
        expect(innings.wickets).toBeLessThanOrEqual(10);
        expect(innings.bowlers.every((b) => b.legalBalls <= 24)).toBe(true);
      }
    }
  });
});

describe('prediction buckets', () => {
  it('puts runs in the right bucket', () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });

  it('gives 10 for the right bucket, 3 for a neighbour, 0 otherwise', () => {
    expect([4, 9, 14].map((runs) => pointsFor('0-5', runs))).toEqual([10, 3, 0]);
    expect([4, 9, 14].map((runs) => pointsFor('6-10', runs))).toEqual([3, 10, 3]);
    expect([4, 9, 14].map((runs) => pointsFor('11+', runs))).toEqual([0, 3, 10]);
  });
});
