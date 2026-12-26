/**
 * Builds the full scorecard from the balls the page already has. It needs no request,
 * so it is always in step with the feed and works with no connection.
 */
import type { BallMessage } from '../../server/src/engine/types.js';

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** Null while not out. */
  dismissal: string | null;
}
export interface BowlerLine {
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
}
export interface InningsCard {
  number: number;
  team: string;
  runs: number;
  wickets: number;
  overs: string;
  extras: number;
  batting: BatterLine[];
  bowling: BowlerLine[];
}

function dismissal({ wicket, bowler }: BallMessage): string {
  switch (wicket!.kind) {
    case 'caught':
      return wicket!.fielder === bowler ? `c & b ${bowler}` : `c ${wicket!.fielder} b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'bowled':
      return `b ${bowler}`;
    case 'run out':
      return `run out (${wicket!.fielder})`;
  }
}

export function buildCards(balls: BallMessage[]): InningsCard[] {
  const cards: InningsCard[] = [];
  for (const ball of balls) {
    let card = cards.at(-1);
    if (card?.number !== ball.innings) {
      card = { number: ball.innings, team: ball.battingTeam, runs: 0, wickets: 0, overs: '0.0', extras: 0, batting: [], bowling: [] };
      cards.push(card);
    }
    const { batting, bowling } = card;
    const batterLine = (name: string): BatterLine => {
      let line = batting.find((b) => b.name === name);
      if (!line) batting.push((line = { name, runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null }));
      return line;
    };

    const batter = batterLine(ball.batter);
    batter.runs += ball.runs.bat;
    if (ball.extraType !== 'wide') batter.balls += 1;
    if (ball.runs.bat === 4) batter.fours += 1;
    if (ball.runs.bat === 6) batter.sixes += 1;
    if (ball.wicket) batter.dismissal = dismissal(ball);
    // Adds a partner who has not faced a ball yet.
    for (const { name } of ball.score.batters) batterLine(name);

    let bowler = bowling.find((b) => b.name === ball.bowler);
    if (!bowler) bowling.push((bowler = { name: ball.bowler, legalBalls: 0, runs: 0, wickets: 0 }));
    if (ball.legal) bowler.legalBalls += 1;
    if (ball.extraType !== 'bye' && ball.extraType !== 'legbye') bowler.runs += ball.runs.total;
    if (ball.wicket && ball.wicket.kind !== 'run out') bowler.wickets += 1;

    card.extras += ball.runs.extras;
    card.runs = ball.score.runs;
    card.wickets = ball.score.wickets;
    card.overs = ball.score.overs;
  }
  return cards;
}
