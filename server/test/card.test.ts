/** The web app builds its scorecard from balls. It must match the engine's exactly. */
import { expect, it } from 'vitest';
import { buildCards } from '../../web/src/card.js';
import { formatOvers } from '../src/engine/scoring.js';
import { bowlNextBall, newRandomMatch, seededRng } from '../src/engine/simulator.js';
import type { BallMessage } from '../src/engine/types.js';

it('matches the engine for 60 whole matches', { timeout: 60_000 }, () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rng = seededRng(seed);
    let state = newRandomMatch(rng);
    const balls: BallMessage[] = [];
    while (!state.complete) {
      const next = bowlNextBall(state, rng);
      state = next.state;
      balls.push({ type: 'ball', seq: balls.length + 1, matchId: 'x', runId: 1, createdAt: '', ...next.ball });
    }
    expect(balls.length).toBeLessThan(320); // the page keeps 320, so a whole match always fits

    const cards = buildCards(balls);
    expect(cards).toHaveLength(2);
    for (const [i, card] of cards.entries()) {
      const innings = state.innings[i]!;
      const { wides, noBalls, byes, legByes } = innings.extras;
      expect(card).toMatchObject({ runs: innings.runs, wickets: innings.wickets, overs: formatOvers(innings.legalBalls), extras: wides + noBalls + byes + legByes });
      const batted = innings.batters.filter((b) => b.status !== 'yet to bat').map(({ status, ...line }) => line);
      expect([...card.batting].sort((a, b) => a.name.localeCompare(b.name))).toEqual(batted.sort((a, b) => a.name.localeCompare(b.name)));
      expect(card.bowling).toEqual(innings.bowlers);
    }
  }
});
