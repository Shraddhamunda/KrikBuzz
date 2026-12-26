/**
 * The scoring engine. Pure functions only: no database, no clock, no randomness.
 * Give it the match state and what happened on a ball, and it returns the new
 * state and the scored ball.
 */
import type { InningsState, MatchState, Outcome, ScoredBall, Team } from './types.js';

export const OVERS_PER_INNINGS = 20;
export const BALLS_PER_OVER = 6;
export const MAX_LEGAL_BALLS = OVERS_PER_INNINGS * BALLS_PER_OVER;
export const MAX_WICKETS = 10;
export const MAX_OVERS_PER_BOWLER = 4;

/** 27 legal balls -> "4.3" (four overs and three balls). */
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

/** Runs per over. Uses balls, not "4.3" as a decimal, which would be wrong. */
export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Math.round(((runs * BALLS_PER_OVER) / legalBalls) * 100) / 100;
}

function newInnings(number: number, battingTeam: 0 | 1, team: Team, target: number | null): InningsState {
  return {
    number,
    battingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batters: team.players.map((name, i) => ({
      name,
      status: i < 2 ? 'batting' : 'yet to bat',
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      dismissal: null,
    })),
    striker: 0,
    nonStriker: 1,
    bowlers: [],
    currentBowler: null,
    lastBowler: null,
    overRuns: 0,
    freeHit: false,
    target,
    complete: false,
  };
}

export function createMatch(teams: [Team, Team], battingFirst: 0 | 1): MatchState {
  return {
    teams,
    innings: [newInnings(1, battingFirst, teams[battingFirst], null)],
    complete: false,
    result: null,
  };
}

export function currentInnings(state: MatchState): InningsState {
  const innings = state.innings.at(-1);
  if (!innings) throw new Error('Match has no innings');
  return innings;
}

/** How many overs have had at least one delivery, counting a wide as a delivery. */
export function oversStarted(innings: InningsState): number {
  const completed = Math.floor(innings.legalBalls / BALLS_PER_OVER);
  return innings.currentBowler === null ? completed : completed + 1;
}

/** Starts the chase. The target is one more than the first innings total. */
export function startSecondInnings(state: MatchState): MatchState {
  const first = currentInnings(state);
  if (state.innings.length !== 1 || !first.complete) {
    throw new Error('The second innings can only start after the first ends');
  }
  const next = structuredClone(state);
  const batting = first.battingTeam === 0 ? 1 : 0;
  next.innings.push(newInnings(2, batting, state.teams[batting], first.runs + 1));
  return next;
}

/** Bowlers allowed to bowl the next over: not two in a row, and four overs at most. */
export function eligibleBowlers(state: MatchState): { name: string; legalBalls: number }[] {
  const innings = currentInnings(state);
  const team = state.teams[innings.battingTeam === 0 ? 1 : 0];
  return team.bowlers
    .map((name) => ({
      name,
      legalBalls: innings.bowlers.find((b) => b.name === name)?.legalBalls ?? 0,
    }))
    .filter((b) => b.name !== innings.lastBowler && b.legalBalls < MAX_OVERS_PER_BOWLER * BALLS_PER_OVER);
}

export function setBowler(state: MatchState, name: string): MatchState {
  if (!eligibleBowlers(state).some((b) => b.name === name)) {
    throw new Error(`${name} cannot bowl this over`);
  }
  const next = structuredClone(state);
  const innings = currentInnings(next);
  innings.currentBowler = name;
  if (!innings.bowlers.some((b) => b.name === name)) {
    innings.bowlers.push({ name, legalBalls: 0, runs: 0, wickets: 0 });
  }
  return next;
}

function describeDismissal(wicket: NonNullable<Outcome['wicket']>, bowler: string): string {
  switch (wicket.kind) {
    case 'caught':
      return wicket.fielder === bowler ? `c & b ${bowler}` : `c ${wicket.fielder} b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'bowled':
      return `b ${bowler}`;
    case 'run out':
      return `run out (${wicket.fielder})`;
  }
}

function describeResult(state: MatchState): string {
  const chase = currentInnings(state);
  const chasing = state.teams[chase.battingTeam].name;
  const defending = state.teams[chase.battingTeam === 0 ? 1 : 0].name;
  const target = chase.target!;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  if (chase.runs >= target) return `${chasing} won by ${plural(MAX_WICKETS - chase.wickets, 'wicket')}`;
  if (chase.runs === target - 1) return 'Match tied';
  return `${defending} won by ${plural(target - 1 - chase.runs, 'run')}`;
}

export function applyOutcome(prev: MatchState, outcome: Outcome): { state: MatchState; ball: ScoredBall } {
  if (prev.complete || currentInnings(prev).complete) throw new Error('This innings is over');

  const state = structuredClone(prev);
  const innings = currentInnings(state);
  const striker = innings.batters[innings.striker]!;
  const bowler = innings.bowlers.find((b) => b.name === innings.currentBowler);
  if (!bowler) throw new Error('Choose a bowler before the over starts');

  const { batRuns, extra, extraRuns } = outcome;
  // On a free hit the batter can only be run out.
  const wicket = innings.freeHit && outcome.wicket?.kind !== 'run out' ? null : outcome.wicket;
  const legal = extra !== 'wide' && extra !== 'noball';
  const total = batRuns + extraRuns;

  const over = Math.floor(innings.legalBalls / BALLS_PER_OVER) + 1;
  const ballInOver = (innings.legalBalls % BALLS_PER_OVER) + 1;
  const wasFreeHit = innings.freeHit;

  // --- Totals ---
  innings.runs += total;
  innings.overRuns += total;
  if (legal) innings.legalBalls += 1;
  if (extra === 'wide') innings.extras.wides += extraRuns;
  if (extra === 'noball') innings.extras.noBalls += extraRuns;
  if (extra === 'bye') innings.extras.byes += extraRuns;
  if (extra === 'legbye') innings.extras.legByes += extraRuns;

  // --- Batter: a wide is not a ball faced, but a no-ball is ---
  striker.runs += batRuns;
  if (extra !== 'wide') striker.balls += 1;
  if (batRuns === 4) striker.fours += 1;
  if (batRuns === 6) striker.sixes += 1;

  // --- Bowler: byes and leg byes are not the bowler's fault ---
  if (legal) bowler.legalBalls += 1;
  bowler.runs += extra === 'bye' || extra === 'legbye' ? 0 : total;
  if (wicket && wicket.kind !== 'run out') bowler.wickets += 1;

  // --- Strike: swap when the batters ran an odd number ---
  const penalty = extra === 'wide' || extra === 'noball' ? 1 : 0;
  if ((total - penalty) % 2 === 1) {
    [innings.striker, innings.nonStriker] = [innings.nonStriker, innings.striker];
  }

  // --- Wicket: the next batter comes in on strike ---
  if (wicket) {
    innings.wickets += 1;
    striker.status = 'out';
    striker.dismissal = describeDismissal(wicket, bowler.name);
    const nextIn = innings.batters.findIndex((b) => b.status === 'yet to bat');
    if (nextIn !== -1) {
      const outIndex = innings.batters.indexOf(striker);
      if (innings.striker === outIndex) innings.striker = nextIn;
      else innings.nonStriker = nextIn;
      innings.batters[nextIn]!.status = 'batting';
    }
  }

  // --- A free hit follows a no-ball, and carries over if the free hit is a wide ---
  innings.freeHit = extra === 'noball' || (wasFreeHit && extra === 'wide');

  // --- End of over, innings and match ---
  const overRuns = innings.overRuns;
  const overComplete = legal && innings.legalBalls % BALLS_PER_OVER === 0;
  innings.complete =
    innings.wickets === MAX_WICKETS ||
    innings.legalBalls === MAX_LEGAL_BALLS ||
    (innings.target !== null && innings.runs >= innings.target);

  if (overComplete) {
    [innings.striker, innings.nonStriker] = [innings.nonStriker, innings.striker];
    innings.lastBowler = innings.currentBowler;
    innings.currentBowler = null;
    innings.overRuns = 0;
  }
  if (innings.complete && innings.number === 2) {
    state.complete = true;
    state.result = describeResult(state);
  }

  const atCrease = [innings.striker, innings.nonStriker]
    .map((index) => ({ index, batter: innings.batters[index]! }))
    .filter(({ batter }) => batter.status === 'batting');

  return {
    state,
    ball: {
      innings: innings.number,
      over,
      ball: ballInOver,
      label: `${over - 1}.${ballInOver}`,
      battingTeam: state.teams[innings.battingTeam].name,
      bowlingTeam: state.teams[innings.battingTeam === 0 ? 1 : 0].name,
      batter: striker.name,
      bowler: bowler.name,
      legal,
      freeHit: wasFreeHit,
      runs: { bat: batRuns, extras: extraRuns, total },
      extraType: extra,
      wicket: wicket ? { player: striker.name, ...wicket } : null,
      score: {
        runs: innings.runs,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        overs: formatOvers(innings.legalBalls),
        runRate: runRate(innings.runs, innings.legalBalls),
        target: innings.target,
        batters: atCrease.map(({ index, batter }) => ({
          name: batter.name,
          runs: batter.runs,
          balls: batter.balls,
          onStrike: index === innings.striker,
        })),
        bowler: {
          name: bowler.name,
          overs: formatOvers(bowler.legalBalls),
          runs: bowler.runs,
          wickets: bowler.wickets,
        },
      },
      overRuns,
      overComplete,
      inningsComplete: innings.complete,
      matchComplete: state.complete,
      result: state.result,
    },
  };
}
